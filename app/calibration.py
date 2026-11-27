"""Model kalibrasi dan penyimpanannya.

Ada dua cara mengubah piksel menjadi sentimeter:

``scale``
    Satu faktor skala (piksel per cm) yang dihitung dari sebuah objek
    referensi yang ukuran aslinya diketahui, misalnya kartu 19 cm x 8 cm.

``homography``
    Empat titik sudut objek referensi (lebar x tinggi diketahui). OpenCV
    menghitung transformasi perspektif dari bidang gambar ke bidang cm,
    sehingga pengukuran tetap benar walaupun kamera miring / objek
    terlihat trapesium.

Titik referensi disimpan dalam koordinat ternormalisasi (0..1) terhadap
ukuran frame saat kalibrasi. Dengan begitu kalibrasi tetap berlaku bila
resolusi frame berubah (mis. kamera berganti dari 1280x720 ke 960x540).
"""

from __future__ import annotations

import json
import math
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import cv2
import numpy as np

DATA_DIR = Path(__file__).resolve().parent.parent / "data"
CALIBRATION_FILE = DATA_DIR / "calibration.json"

MIN_PX_PER_CM = 0.5
MAX_PX_PER_CM = 20000.0
ASPECT_TOLERANCE = 0.08  # 8% selisih rasio sebelum memunculkan peringatan


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def _positive(value: Any, name: str) -> float:
    try:
        number = float(value)
    except (TypeError, ValueError):
        raise ValueError(f"{name} harus berupa angka.") from None
    if not math.isfinite(number) or number <= 0:
        raise ValueError(f"{name} harus lebih besar dari 0.")
    return number


@dataclass
class Calibration:
    """Status kalibrasi yang dipakai saat mengukur objek."""

    mode: str = "none"  # "none" | "scale" | "homography"
    px_per_cm: float | None = None
    homography: list[list[float]] | None = None
    src_points: list[list[float]] | None = None  # ternormalisasi 0..1
    ref_size_cm: list[float] | None = None  # [panjang, lebar]
    frame: dict[str, float] | None = None
    note: str = ""
    updated_at: str | None = None

    @property
    def active(self) -> bool:
        if self.mode == "scale":
            return bool(self.px_per_cm and self.px_per_cm > 0)
        if self.mode == "homography":
            return bool(self.homography)
        return False

    def summary(self) -> str:
        if self.mode == "scale" and self.px_per_cm:
            text = f"Skala {self.px_per_cm:.2f} px/cm"
            if self.ref_size_cm:
                text += f" (referensi {self.ref_size_cm[0]:g} x {self.ref_size_cm[1]:g} cm)"
            return text
        if self.mode == "homography" and self.homography:
            text = "Perspektif 4 titik"
            if self.ref_size_cm:
                text += f" (referensi {self.ref_size_cm[0]:g} x {self.ref_size_cm[1]:g} cm)"
            return text
        return "Belum terkalibrasi"

    def to_dict(self) -> dict[str, Any]:
        return {
            "mode": self.mode,
            "active": self.active,
            "px_per_cm": round(self.px_per_cm, 4) if self.px_per_cm else None,
            "ref_size_cm": [round(v, 2) for v in self.ref_size_cm] if self.ref_size_cm else None,
            "src_points": self.src_points,
            "homography": self.homography,
            "frame": self.frame,
            "note": self.note,
            "updated_at": self.updated_at,
            "summary": self.summary(),
        }

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> "Calibration":
        mode = str(data.get("mode") or "none")
        if mode not in {"none", "scale", "homography"}:
            mode = "none"
        cal = cls(
            mode=mode,
            px_per_cm=float(data["px_per_cm"]) if data.get("px_per_cm") else None,
            homography=data.get("homography") or None,
            src_points=data.get("src_points") or None,
            ref_size_cm=[float(v) for v in data["ref_size_cm"]] if data.get("ref_size_cm") else None,
            frame=data.get("frame") or None,
            note=str(data.get("note") or ""),
            updated_at=data.get("updated_at"),
        )
        if cal.mode == "homography" and cal.homography is not None:
            matrix = np.array(cal.homography, dtype=np.float64)
            if matrix.shape != (3, 3) or not np.all(np.isfinite(matrix)):
                return cls()
        return cal


def calibration_from_reference(
    px_long: Any, px_short: Any, cm_long: Any, cm_short: Any
) -> tuple[Calibration, list[str]]:
    """Hitung skala dari satu objek referensi yang sudah terdeteksi."""

    px_long = _positive(px_long, "Panjang objek di gambar (piksel)")
    px_short = _positive(px_short, "Lebar objek di gambar (piksel)")
    cm_long = _positive(cm_long, "Panjang referensi (cm)")
    cm_short = _positive(cm_short, "Lebar referensi (cm)")

    warnings: list[str] = []
    if cm_long < cm_short:
        cm_long, cm_short = cm_short, cm_long
        warnings.append("Panjang dan lebar ditukar otomatis agar sesuai orientasi objek.")
    if px_long < px_short:
        px_long, px_short = px_short, px_long

    ratio_px = px_long / px_short
    ratio_cm = cm_long / cm_short
    if abs(ratio_px - ratio_cm) / ratio_cm > ASPECT_TOLERANCE:
        warnings.append(
            f"Rasio objek di gambar ({ratio_px:.2f}) berbeda dengan rasio ukuran "
            f"referensi ({ratio_cm:.2f}). Pastikan objek dan angkanya benar."
        )

    scale_long = px_long / cm_long
    scale_short = px_short / cm_short
    px_per_cm = (scale_long + scale_short) / 2.0
    if not MIN_PX_PER_CM <= px_per_cm <= MAX_PX_PER_CM:
        raise ValueError(
            "Nilai skala tidak wajar. Periksa kembali ukuran referensi yang dimasukkan."
        )

    calibration = Calibration(
        mode="scale",
        px_per_cm=px_per_cm,
        ref_size_cm=[cm_long, cm_short],
        note=f"Referensi {cm_long:g} x {cm_short:g} cm ({px_long:.0f} x {px_short:.0f} px)",
        updated_at=_now(),
    )
    return calibration, warnings


def calibration_from_points(
    points: Any,
    frame_w: Any,
    frame_h: Any,
    cm_w: Any,
    cm_h: Any,
) -> tuple[Calibration, list[str]]:
    """Hitung homografi dari 4 sudut objek referensi."""

    cm_w = _positive(cm_w, "Lebar referensi (cm)")
    cm_h = _positive(cm_h, "Tinggi referensi (cm)")
    frame_w = _positive(frame_w, "Lebar frame")
    frame_h = _positive(frame_h, "Tinggi frame")

    try:
        pts = np.array(points, dtype=np.float64)
    except (TypeError, ValueError):
        raise ValueError("Titik sudut tidak valid.") from None
    if pts.shape != (4, 2) or not np.all(np.isfinite(pts)):
        raise ValueError("Butuh tepat 4 titik sudut (x, y).")
    if np.any(pts[:, 0] < 0) or np.any(pts[:, 1] < 0):
        raise ValueError("Titik sudut harus berada di dalam gambar.")

    polygon = pts.astype(np.int32).reshape(-1, 1, 2)
    if not cv2.isContourConvex(polygon):
        raise ValueError(
            "Titik membentuk poligon tidak cembung. Klik berurutan mengelilingi objek "
            "(kiri-atas, kanan-atas, kanan-bawah, kiri-bawah)."
        )
    area_px = abs(float(cv2.contourArea(pts.astype(np.float32))))
    if area_px < 200.0:
        raise ValueError("Area referensi terlalu kecil. Tandai objek yang lebih besar.")

    # Sisi pertama (titik 0 -> 1) dan sisi kedua (titik 1 -> 2) menentukan
    # orientasi bidang. Agar urutan klik tidak menukar sumbu panjang/lebar
    # (yang membuat bidang terdistorsi), sisi yang lebih panjang selalu
    # dipetakan ke ukuran referensi yang lebih besar.
    edge_first = float(np.linalg.norm(pts[1] - pts[0]))
    edge_second = float(np.linalg.norm(pts[2] - pts[1]))
    long_cm, short_cm = max(cm_w, cm_h), min(cm_w, cm_h)
    if edge_second > edge_first:
        dst = np.array(
            [[0, 0], [short_cm, 0], [short_cm, long_cm], [0, long_cm]], dtype=np.float32
        )
    else:
        dst = np.array(
            [[0, 0], [long_cm, 0], [long_cm, short_cm], [0, short_cm]], dtype=np.float32
        )

    src = (pts / np.array([frame_w, frame_h], dtype=np.float64)).astype(np.float32)
    matrix = cv2.getPerspectiveTransform(src, dst)
    if not np.all(np.isfinite(matrix)):
        raise ValueError("Gagal menghitung transformasi perspektif.")

    projected = cv2.perspectiveTransform(src.reshape(-1, 1, 2), matrix).reshape(-1, 2)
    if not np.allclose(projected, dst, atol=1e-2):
        raise ValueError("Kalibrasi perspektif tidak stabil. Ulangi penandaan titik.")

    warnings: list[str] = []
    ratio = long_cm / short_cm
    if abs(ratio - edge_second / edge_first) > 0.08 * ratio and abs(
        ratio - edge_first / edge_second
    ) > 0.08 * ratio:
        warnings.append(
            "Rasio kotak yang ditandai tidak cocok dengan ukuran referensi. "
            "Periksa kembali angka lebar/tinggi."
        )

    calibration = Calibration(
        mode="homography",
        homography=[[float(v) for v in row] for row in matrix],
        src_points=[[round(float(x), 6), round(float(y), 6)] for x, y in src],
        ref_size_cm=[long_cm, short_cm],
        frame={"width": frame_w, "height": frame_h},
        note=f"4 titik, referensi {long_cm:g} x {short_cm:g} cm",
        updated_at=_now(),
    )
    return calibration, warnings


def calibration_from_manual(px_per_cm: Any) -> Calibration:
    """Kalibrasi manual memakai nilai piksel per cm yang sudah diketahui."""

    value = _positive(px_per_cm, "Piksel per cm")
    if not MIN_PX_PER_CM <= value <= MAX_PX_PER_CM:
        raise ValueError("Nilai piksel per cm tidak wajar.")
    return Calibration(
        mode="scale",
        px_per_cm=value,
        note=f"Manual {value:.2f} px/cm",
        updated_at=_now(),
    )


def load_calibration() -> Calibration:
    """Baca kalibrasi tersimpan; kembalikan kalibrasi kosong bila gagal."""

    try:
        raw = CALIBRATION_FILE.read_text(encoding="utf-8")
        return Calibration.from_dict(json.loads(raw))
    except FileNotFoundError:
        return Calibration()
    except (OSError, ValueError, TypeError):
        return Calibration()


def save_calibration(calibration: Calibration) -> None:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    CALIBRATION_FILE.write_text(
        json.dumps(calibration.to_dict(), indent=2, ensure_ascii=False),
        encoding="utf-8",
    )


def clear_calibration() -> None:
    try:
        CALIBRATION_FILE.unlink()
    except FileNotFoundError:
        pass
    except OSError:
        pass
