"""Pipeline visi komputer untuk pengukuran dimensi objek.

Alur kerja:

1. Segmentasi latar (warna latar diambil dari pinggiran frame, jarak warna
   dihitung di ruang CIELAB, ambang otomatis dengan Otsu).
2. Pencarian kontur dan penyaringan berdasarkan luas minimum.
3. ``cv2.minAreaRect`` dipakai untuk mendapatkan kotak pembatas yang ikut
   berputar, sehingga objek miring tetap terukur.
4. Hasil piksel dikonversi ke cm memakai kalibrasi (skala atau homografi).
"""

from __future__ import annotations

import copy
import math
from dataclasses import dataclass
from typing import Any

import cv2
import numpy as np

from .calibration import Calibration

MAX_PROC_DIM = 1280
MIN_AUTO_THRESHOLD = 14.0  # jarak warna minimum (satuan LAB) untuk mode otomatis
LAB_DIST_RANGE = 120.0


@dataclass
class DetectionSettings:
    blur: int = 5
    threshold: float | None = None  # None = otomatis (Otsu)
    min_area_ratio: float = 0.0015
    max_objects: int = 12
    reject_border: bool = True

    def normalized(self) -> "DetectionSettings":
        blur = int(round(float(self.blur)))
        if blur % 2 == 0:
            blur += 1
        blur = max(1, min(31, blur))
        threshold = None if self.threshold is None else min(1.0, max(0.01, float(self.threshold)))
        return DetectionSettings(
            blur=blur,
            threshold=threshold,
            min_area_ratio=min(0.25, max(0.00002, float(self.min_area_ratio))),
            max_objects=int(min(50, max(1, int(self.max_objects)))),
            reject_border=bool(self.reject_border),
        )

    def as_dict(self) -> dict[str, Any]:
        return {
            "blur": self.blur,
            "threshold": self.threshold,
            "min_area_ratio": round(self.min_area_ratio, 6),
            "max_objects": self.max_objects,
            "reject_border": self.reject_border,
        }

    @classmethod
    def from_dict(cls, data: dict[str, Any] | None) -> "DetectionSettings":
        data = data or {}
        base = cls()

        def number(key: str, default: float) -> float:
            try:
                return float(data.get(key, default))
            except (TypeError, ValueError):
                return default

        raw_threshold = data.get("threshold", base.threshold)
        if raw_threshold is None or raw_threshold == "" or raw_threshold == "auto":
            threshold = None
        else:
            threshold = number("threshold", base.threshold or 0.35)

        border = data.get("reject_border", base.reject_border)
        if isinstance(border, str):
            border = border.strip().lower() in {"1", "true", "yes", "on"}

        return cls(
            blur=int(number("blur", base.blur)),
            threshold=threshold,
            min_area_ratio=number("min_area_ratio", base.min_area_ratio),
            max_objects=int(number("max_objects", base.max_objects)),
            reject_border=bool(border),
        ).normalized()


# ---------------------------------------------------------------------------
# Segmentasi
# ---------------------------------------------------------------------------


def _border_background(lab: np.ndarray) -> np.ndarray:
    """Perkirakan warna latar dari pita di sekeliling frame (median)."""

    height, width = lab.shape[:2]
    band = max(4, int(round(min(height, width) * 0.05)))
    pixels = np.concatenate(
        [
            lab[:band].reshape(-1, 3),
            lab[-band:].reshape(-1, 3),
            lab[:, :band].reshape(-1, 3),
            lab[:, -band:].reshape(-1, 3),
        ],
        axis=0,
    )
    return np.median(pixels, axis=0)


def _segment(image: np.ndarray, settings: DetectionSettings) -> np.ndarray:
    """Hasilkan mask biner: objek putih/terang di atas latar gelap."""

    height, width = image.shape[:2]
    working = image
    if settings.blur > 1:
        working = cv2.GaussianBlur(image, (settings.blur, settings.blur), 0)

    lab = cv2.cvtColor(working, cv2.COLOR_BGR2LAB).astype(np.float32)
    background = _border_background(lab)
    distance = np.linalg.norm(lab - background.reshape(1, 1, 3), axis=2)
    distance = np.clip(distance, 0.0, LAB_DIST_RANGE)
    distance_u8 = (distance / LAB_DIST_RANGE * 255.0).astype(np.uint8)

    if settings.threshold is None:
        otsu, _ = cv2.threshold(distance_u8, 0, 255, cv2.THRESH_BINARY | cv2.THRESH_OTSU)
        cutoff = max(float(otsu), MIN_AUTO_THRESHOLD / LAB_DIST_RANGE * 255.0)
    else:
        cutoff = settings.threshold * 255.0

    mask = (distance_u8 > cutoff).astype(np.uint8) * 255
    coverage = float((mask > 0).mean())

    # Cadangan: bila segmentasi warna menghasilkan cakupan tidak masuk akal,
    # pakai Otsu pada citra grayscale (latar gelap, objek terang).
    if coverage < 0.002 or coverage > 0.75:
        gray = cv2.cvtColor(working, cv2.COLOR_BGR2GRAY)
        _, gray_mask = cv2.threshold(gray, 0, 255, cv2.THRESH_BINARY | cv2.THRESH_OTSU)
        gray_coverage = float((gray_mask > 0).mean())
        if 0.002 < gray_coverage < 0.75:
            mask = gray_mask

    kernel_close = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (5, 5))
    kernel_open = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (3, 3))
    mask = cv2.morphologyEx(mask, cv2.MORPH_CLOSE, kernel_close, iterations=2)
    mask = cv2.morphologyEx(mask, cv2.MORPH_OPEN, kernel_open, iterations=1)
    return mask


# ---------------------------------------------------------------------------
# Geometri
# ---------------------------------------------------------------------------


def _order_box(points: np.ndarray) -> np.ndarray:
    """Urutkan 4 sudut searah jarum jam mulai dari sudut paling atas."""

    points = np.asarray(points, dtype=np.float32).reshape(4, 2)
    center = points.mean(axis=0)
    angles = np.arctan2(points[:, 1] - center[1], points[:, 0] - center[0])
    ordered = points[np.argsort(angles)]
    start = int(np.lexsort((ordered[:, 0], ordered[:, 1]))[0])
    return np.roll(ordered, -start, axis=0)


def _side_lengths(box: np.ndarray) -> np.ndarray:
    """Panjang sisi [p0-p1, p1-p2, p2-p3, p3-p0]."""

    return np.linalg.norm(np.roll(box, -1, axis=0) - box, axis=1)


def _norm_angle(degrees: float) -> float:
    while degrees <= -90.0:
        degrees += 180.0
    while degrees > 90.0:
        degrees -= 180.0
    return degrees


def _simplify_contour(contour: np.ndarray, max_points: int = 48) -> list[list[float]]:
    perimeter = cv2.arcLength(contour, True)
    epsilon = max(1.0, perimeter * 0.004)
    approx = cv2.approxPolyDP(contour, epsilon, True).reshape(-1, 2)
    if len(approx) > max_points:
        indices = np.linspace(0, len(approx) - 1, max_points).astype(int)
        approx = approx[indices]
    return [[round(float(x), 1), round(float(y), 1)] for x, y in approx]


# ---------------------------------------------------------------------------
# Pengukuran
# ---------------------------------------------------------------------------


def _measure_cm(
    contour: np.ndarray,
    long_px: float,
    short_px: float,
    area_px: float,
    frame_w: float,
    frame_h: float,
    calibration: Calibration,
) -> dict[str, float] | None:
    if calibration.mode == "scale" and calibration.px_per_cm:
        scale = float(calibration.px_per_cm)
        long_px = float(long_px)
        short_px = float(short_px)
        area_px = float(area_px)
        return {
            "long": round(long_px / scale, 2),
            "short": round(short_px / scale, 2),
            "area": round(area_px / (scale * scale), 2),
            "perimeter": round(2.0 * (long_px + short_px) / scale, 2),
        }

    if calibration.mode == "homography" and calibration.homography:
        matrix = np.array(calibration.homography, dtype=np.float64)
        if matrix.shape != (3, 3) or not np.all(np.isfinite(matrix)):
            return None
        normalized = contour.reshape(-1, 1, 2).astype(np.float64)
        normalized = normalized / np.array([float(frame_w), float(frame_h)], dtype=np.float64)
        warped = cv2.perspectiveTransform(normalized, matrix).reshape(-1, 2)
        if warped.shape[0] < 3 or not np.all(np.isfinite(warped)):
            return None
        rect = cv2.minAreaRect(warped.astype(np.float32))
        box = cv2.boxPoints(rect)
        edges = _side_lengths(box)
        first = float((edges[0] + edges[2]) / 2.0)
        second = float((edges[1] + edges[3]) / 2.0)
        long_cm, short_cm = max(first, second), min(first, second)
        area_cm = abs(float(cv2.contourArea(warped.astype(np.float32).reshape(-1, 1, 2))))
        perimeter = float(cv2.arcLength(box.reshape(-1, 1, 2), True))
        return {
            "long": round(long_cm, 2),
            "short": round(short_cm, 2),
            "area": round(area_cm, 2),
            "perimeter": round(perimeter, 2),
        }

    return None


def _build_detection(
    contour: np.ndarray,
    box: np.ndarray,
    area_px: float,
    frame_w: float,
    frame_h: float,
    calibration: Calibration,
    touches_border: bool,
) -> dict[str, Any]:
    edges = _side_lengths(box)
    first = (edges[0] + edges[2]) / 2.0
    second = (edges[1] + edges[3]) / 2.0
    if first >= second:
        long_px, short_px = first, second
        long_edge = box[1] - box[0]
    else:
        long_px, short_px = second, first
        long_edge = box[2] - box[1]

    angle = _norm_angle(math.degrees(math.atan2(float(long_edge[1]), float(long_edge[0]))))

    hull_area = float(cv2.contourArea(cv2.convexHull(contour)))
    solidity = area_px / hull_area if hull_area > 0 else 0.0
    rectangle_area = max(float(long_px * short_px), 1e-6)
    fill = float(area_px) / rectangle_area

    box_perimeter = float(cv2.arcLength(box.reshape(-1, 1, 2), True))

    return {
        "center": [round(float(box[:, 0].mean()), 1), round(float(box[:, 1].mean()), 1)],
        "box": [[round(float(x), 1), round(float(y), 1)] for x, y in box],
        "contour": _simplify_contour(contour),
        "angle": round(angle, 1),
        "px": {
            "long": round(float(long_px), 1),
            "short": round(float(short_px), 1),
            "area": round(float(area_px), 1),
            "perimeter": round(box_perimeter, 1),
        },
        "cm": _measure_cm(contour, long_px, short_px, area_px, frame_w, frame_h, calibration),
        "quality": {
            "solidity": round(min(1.0, max(0.0, solidity)), 3),
            "fill": round(min(1.5, max(0.0, fill)), 3),
            "touches_border": bool(touches_border),
        },
    }


# ---------------------------------------------------------------------------
# API utama
# ---------------------------------------------------------------------------


def detect_objects(
    image: np.ndarray,
    settings: DetectionSettings | None = None,
    calibration: Calibration | None = None,
) -> dict[str, Any]:
    """Deteksi objek dan hitung dimensinya pada satu frame BGR."""

    if image is None or image.size == 0:
        raise ValueError("Frame kosong.")

    settings = (settings or DetectionSettings()).normalized()
    calibration = calibration or Calibration()

    frame_h, frame_w = image.shape[:2]
    scale = 1.0
    longest = max(frame_w, frame_h)
    if longest > MAX_PROC_DIM:
        scale = MAX_PROC_DIM / float(longest)
        working = cv2.resize(
            image,
            (max(1, int(round(frame_w * scale))), max(1, int(round(frame_h * scale)))),
            interpolation=cv2.INTER_AREA,
        )
    else:
        working = image

    proc_h, proc_w = working.shape[:2]
    mask = _segment(working, settings)
    contours, _ = cv2.findContours(mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)

    min_area = settings.min_area_ratio * proc_w * proc_h
    detections: list[dict[str, Any]] = []

    for contour in contours:
        area = float(cv2.contourArea(contour))
        if area < min_area:
            continue
        x, y, w, h = cv2.boundingRect(contour)
        touches_border = x <= 2 or y <= 2 or x + w >= proc_w - 2 or y + h >= proc_h - 2
        if settings.reject_border and touches_border:
            continue

        rectangle = cv2.minAreaRect(contour)
        box = _order_box(cv2.boxPoints(rectangle))

        contour_original = contour.reshape(-1, 2).astype(np.float32) / scale
        box_original = box.astype(np.float32) / scale

        detections.append(
            _build_detection(
                contour_original,
                box_original,
                area / (scale * scale),
                float(frame_w),
                float(frame_h),
                calibration,
                touches_border,
            )
        )

    detections.sort(key=lambda item: item["px"]["area"], reverse=True)
    detections = detections[: settings.max_objects]
    for index, detection in enumerate(detections, start=1):
        detection["id"] = index

    return {
        "detections": detections,
        "frame": {"width": frame_w, "height": frame_h},
        "proc": {"width": proc_w, "height": proc_h, "scale": round(scale, 4)},
        "mask_coverage": round(float((mask > 0).mean()), 4),
        "calibration_active": calibration.active,
    }


# ---------------------------------------------------------------------------
# Penghalusan antar frame
# ---------------------------------------------------------------------------


def _blend(previous: Any, current: Any, alpha: float) -> Any:
    if isinstance(previous, dict) and isinstance(current, dict):
        return {key: _blend(previous[key], current[key], alpha) for key in current if key in previous}
    if (
        isinstance(previous, list)
        and isinstance(current, list)
        and len(previous) == len(current)
    ):
        return [_blend(a, b, alpha) for a, b in zip(previous, current)]
    if (
        isinstance(previous, (int, float))
        and isinstance(current, (int, float))
        and not isinstance(previous, bool)
        and not isinstance(current, bool)
    ):
        return round(float(previous) + (float(current) - float(previous)) * alpha, 2)
    return current


def _blend_angle(previous: float, current: float, alpha: float) -> float:
    delta = ((current - previous + 90.0) % 180.0) - 90.0
    return round(_norm_angle(previous + delta * alpha), 1)


class SmoothingTracker:
    """Stabilkan posisi dan angka antar frame, sekaligus menjaga id objek."""

    def __init__(self, alpha: float = 0.55, max_match_ratio: float = 0.15) -> None:
        self.alpha = min(0.95, max(0.05, float(alpha)))
        self.max_match_ratio = max_match_ratio
        self._tracks: dict[int, dict[str, Any]] = {}
        self._next_id = 1

    def reset(self) -> None:
        self._tracks.clear()
        self._next_id = 1

    def apply(
        self,
        detections: list[dict[str, Any]],
        frame_w: float,
        frame_h: float,
    ) -> list[dict[str, Any]]:
        diagonal = math.hypot(frame_w, frame_h) or 1.0
        limit = diagonal * self.max_match_ratio
        used: set[int] = set()
        results: list[dict[str, Any]] = []

        for detection in detections:
            match_id: int | None = None
            best = limit
            for track_id, previous in self._tracks.items():
                if track_id in used:
                    continue
                distance = math.dist(previous["center"], detection["center"])
                if distance < best:
                    match_id, best = track_id, distance

            if match_id is None:
                merged = copy.deepcopy(detection)
                merged["id"] = self._next_id
                self._next_id += 1
            else:
                previous = self._tracks[match_id]
                merged = copy.deepcopy(detection)
                for key in ("center", "box", "contour", "px", "cm", "quality"):
                    if key in previous and key in detection:
                        merged[key] = _blend(previous[key], detection[key], self.alpha)
                merged["angle"] = _blend_angle(
                    float(previous.get("angle", detection["angle"])),
                    float(detection["angle"]),
                    self.alpha,
                )
                merged["id"] = match_id

            used.add(int(merged["id"]))
            results.append(merged)
            self._tracks[int(merged["id"])] = merged

        for track_id in list(self._tracks):
            if track_id not in used:
                self._tracks.pop(track_id, None)

        return results


# ---------------------------------------------------------------------------
# Gambar beranotasi (dipakai server untuk pratinjau / unduhan)
# ---------------------------------------------------------------------------


def annotate_image(
    image: np.ndarray,
    detections: list[dict[str, Any]],
    show_dimensions: bool = True,
) -> np.ndarray:
    """Gambar kontur, kotak, dan garis dimensi ke atas frame (BGR)."""

    canvas = image.copy()
    height, width = canvas.shape[:2]
    scale = max(1.0, width / 900.0)
    thickness = max(1, int(round(2 * scale)))
    font = cv2.FONT_HERSHEY_SIMPLEX

    for detection in detections:
        contour = np.array(detection["contour"], dtype=np.int32).reshape(-1, 1, 2)
        box = np.array(detection["box"], dtype=np.float32).reshape(4, 2)

        cv2.polylines(canvas, [contour], True, (94, 197, 34), thickness, cv2.LINE_AA)
        cv2.polylines(
            canvas,
            [box.astype(np.int32).reshape(-1, 1, 2)],
            True,
            (182, 114, 244),
            thickness,
            cv2.LINE_AA,
        )

        if not show_dimensions:
            continue

        edges = _side_lengths(box)
        first = (edges[0] + edges[2]) / 2.0
        second = (edges[1] + edges[3]) / 2.0
        long_index = 0 if first >= second else 1
        center = box.mean(axis=0)
        offset = max(18.0, width / 55.0)

        for index, key in ((long_index, "long"), ((long_index + 1) % 4, "short")):
            start = box[index]
            end = box[(index + 1) % 4]
            midpoint = (start + end) / 2.0
            normal = np.array([-(end[1] - start[1]), end[0] - start[0]], dtype=np.float32)
            norm = float(np.linalg.norm(normal)) or 1.0
            normal /= norm
            if float(np.dot(midpoint - center, normal)) < 0:
                normal = -normal

            a = start + normal * offset
            b = end + normal * offset
            color = (255, 214, 244)
            cv2.line(canvas, tuple(a.astype(int)), tuple(b.astype(int)), color, thickness, cv2.LINE_AA)
            cv2.arrowedLine(
                canvas,
                tuple(a.astype(int)),
                tuple(b.astype(int)),
                color,
                thickness,
                cv2.LINE_AA,
                tipLength=0.04,
            )
            cv2.arrowedLine(
                canvas,
                tuple(b.astype(int)),
                tuple(a.astype(int)),
                color,
                thickness,
                cv2.LINE_AA,
                tipLength=0.04,
            )

            measured = detection.get("cm")
            if measured:
                label = f"{measured[key]:.1f}cm"
            else:
                label = f"{detection['px'][key]:.0f}px"

            text_scale = 0.62 * scale
            text_thickness = max(1, int(round(1.6 * scale)))
            (text_w, text_h), baseline = cv2.getTextSize(label, font, text_scale, text_thickness)
            anchor = midpoint + normal * (offset + 10 * scale)
            top_left = (
                int(anchor[0] - text_w / 2 - 6 * scale),
                int(anchor[1] - text_h - 6 * scale),
            )
            bottom_right = (
                int(anchor[0] + text_w / 2 + 6 * scale),
                int(anchor[1] + baseline + 2 * scale),
            )
            cv2.rectangle(canvas, top_left, bottom_right, (32, 22, 12), -1)
            cv2.rectangle(canvas, top_left, bottom_right, (255, 214, 244), 1, cv2.LINE_AA)
            cv2.putText(
                canvas,
                label,
                (int(anchor[0] - text_w / 2), int(anchor[1] - 2 * scale)),
                font,
                text_scale,
                (255, 214, 244),
                text_thickness,
                cv2.LINE_AA,
            )

    return canvas


# ---------------------------------------------------------------------------
# Helper gambar
# ---------------------------------------------------------------------------


def decode_image_bytes(data: bytes) -> np.ndarray | None:
    """Decode JPEG/PNG/BMP bytes menjadi frame BGR."""

    if not data:
        return None
    buffer = np.frombuffer(data, dtype=np.uint8)
    if buffer.size == 0:
        return None
    image = cv2.imdecode(buffer, cv2.IMREAD_COLOR)
    return image if image is not None and image.size > 0 else None


def encode_jpeg(image: np.ndarray, quality: int = 78) -> bytes:
    ok, buffer = cv2.imencode(".jpg", image, [int(cv2.IMWRITE_JPEG_QUALITY), int(quality)])
    if not ok:
        raise ValueError("Gagal meng-encode gambar.")
    return buffer.tobytes()
