"""Adegan uji sintetis supaya aplikasi bisa dicoba tanpa kamera.

Latar dibuat menyerupai alas gelap pada contoh (hijau kebiruan), lalu
ditempel tiga objek terang dengan ukuran dan rotasi yang sudah diketahui:

* 19 cm x 8 cm  -> objek referensi
* 10 cm x 5 cm
* 6 cm x 6 cm

Dengan skala ``px_per_cm`` tetap, ukuran sebenarnya bisa diverifikasi
oleh test otomatis.
"""

from __future__ import annotations

from typing import Any

import cv2
import numpy as np

REFERENCE_CM = (19.0, 8.0)

SCENE_OBJECTS: list[dict[str, Any]] = [
    {"cm": (19.0, 8.0), "center": (0.30, 0.30), "angle": 22.0, "label": "referensi 19x8"},
    {"cm": (10.0, 5.0), "center": (0.70, 0.42), "angle": -12.0, "label": "10x5"},
    {"cm": (6.0, 6.0), "center": (0.40, 0.72), "angle": 35.0, "label": "6x6"},
]


def make_scene(
    px_per_cm: float = 12.0,
    width_cm: float = 90.0,
    height_cm: float = 52.0,
    perspective: bool = False,
    seed: int = 3,
) -> dict[str, Any]:
    """Buat frame sintetis beserta ground truth kotak tiap objek."""

    rng = np.random.default_rng(seed)
    width = int(round(width_cm * px_per_cm))
    height = int(round(height_cm * px_per_cm))

    yy, xx = np.mgrid[0:height, 0:width].astype(np.float32)
    base = np.zeros((height, width, 3), dtype=np.float32)
    base[..., 0] = 52.0 + 22.0 * (xx / width)  # B
    base[..., 1] = 70.0 + 20.0 * (yy / height)  # G
    base[..., 2] = 58.0 + 14.0 * (xx / width)  # R
    noise = rng.normal(0.0, 2.6, (height, width, 1)).astype(np.float32)
    image = np.clip(base + noise, 0, 255).astype(np.uint8)

    truth: list[dict[str, Any]] = []
    for item in SCENE_OBJECTS:
        cm_w, cm_h = item["cm"]
        center = (item["center"][0] * width, item["center"][1] * height)
        rect = (center, (cm_w * px_per_cm, cm_h * px_per_cm), item["angle"])
        box = cv2.boxPoints(rect).astype(np.float32)

        cv2.fillPoly(image, [box.astype(np.int32)], (236, 238, 240))

        # Bayangan tipis di dalam objek (tidak menambah ukuran kontur).
        center = box.mean(axis=0)
        inset = center + (box - center) * 0.94
        cv2.polylines(
            image, [inset.astype(np.int32)], True, (214, 217, 222), 2, cv2.LINE_AA
        )

        truth.append({"cm": item["cm"], "box": box.tolist(), "label": item["label"]})

    if perspective:
        source = np.float32([[0, 0], [width, 0], [width, height], [0, height]])
        destination = np.float32(
            [
                [width * 0.08, height * 0.07],
                [width * 0.93, height * 0.02],
                [width * 0.99, height * 0.94],
                [width * 0.03, height * 0.90],
            ]
        )
        matrix = cv2.getPerspectiveTransform(source, destination)
        image = cv2.warpPerspective(image, matrix, (width, height), borderValue=(72, 82, 74))
        for item in truth:
            points = np.array(item["box"], dtype=np.float32).reshape(-1, 1, 2)
            item["box"] = cv2.perspectiveTransform(points, matrix).reshape(-1, 2).tolist()

    return {
        "image": image,
        "objects": truth,
        "px_per_cm": px_per_cm,
        "width": width,
        "height": height,
        "perspective": perspective,
    }
