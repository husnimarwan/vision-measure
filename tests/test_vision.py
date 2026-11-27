"""Test pipeline deteksi dan akurasi kalibrasi."""

from __future__ import annotations

import cv2
import numpy as np
import pytest

from app.calibration import (
    Calibration,
    calibration_from_manual,
    calibration_from_points,
    calibration_from_reference,
)
from app.demo import make_scene
from app.vision import DetectionSettings, SmoothingTracker, detect_objects

SETTINGS = DetectionSettings(blur=5, min_area_ratio=0.0005, reject_border=False)


def _sizes(detections: list[dict]) -> list[tuple[float, float]]:
    return sorted(
        ((det["cm"]["long"], det["cm"]["short"]) for det in detections), reverse=True
    )


def _find_by_size(detections: list[dict], long_cm: float, short_cm: float) -> dict:
    for det in detections:
        if abs(det["cm"]["long"] - long_cm) < 0.6 and abs(det["cm"]["short"] - short_cm) < 0.6:
            return det
    raise AssertionError(f"Objek {long_cm}x{short_cm} cm tidak ditemukan")


def test_detects_three_objects_without_calibration() -> None:
    scene = make_scene(px_per_cm=12.0)
    result = detect_objects(scene["image"], SETTINGS)

    assert len(result["detections"]) == 3
    assert result["calibration_active"] is False
    for detection in result["detections"]:
        assert detection["cm"] is None
        assert detection["px"]["long"] > detection["px"]["short"] or np.isclose(
            detection["px"]["long"], detection["px"]["short"]
        )

    pixel_sizes = sorted((det["px"]["long"], det["px"]["short"]) for det in result["detections"])
    expected = sorted([(19 * 12, 8 * 12), (10 * 12, 5 * 12), (6 * 12, 6 * 12)])
    for (long_px, short_px), (expected_long, expected_short) in zip(pixel_sizes, expected):
        assert abs(long_px - expected_long) <= 3.0
        assert abs(short_px - expected_short) <= 3.0


def test_scale_calibration_recovers_real_sizes() -> None:
    scene = make_scene(px_per_cm=12.0)
    uncalibrated = detect_objects(scene["image"], SETTINGS)
    reference = max(uncalibrated["detections"], key=lambda det: det["px"]["area"])
    assert reference["px"]["long"] == pytest.approx(228, abs=3)

    calibration, warnings = calibration_from_reference(
        reference["px"]["long"], reference["px"]["short"], 19.0, 8.0
    )
    assert calibration.active
    assert calibration.px_per_cm == pytest.approx(12.0, rel=0.03)
    assert not warnings

    result = detect_objects(scene["image"], SETTINGS, calibration)
    sizes = _sizes(result["detections"])
    expected = [(19.0, 8.0), (10.0, 5.0), (6.0, 6.0)]

    for (long_cm, short_cm), (expected_long, expected_short) in zip(sizes, expected):
        assert long_cm == pytest.approx(expected_long, rel=0.03)
        assert short_cm == pytest.approx(expected_short, rel=0.03)


def test_homography_calibration_handles_perspective() -> None:
    scene = make_scene(px_per_cm=12.0, perspective=True)
    result = detect_objects(scene["image"], SETTINGS)
    assert len(result["detections"]) == 3

    reference_truth = next(item for item in scene["objects"] if item["cm"] == (19.0, 8.0))
    points = reference_truth["box"]

    calibration, warnings = calibration_from_points(
        points, scene["width"], scene["height"], 19.0, 8.0
    )
    assert calibration.active
    assert calibration.mode == "homography"

    measured = detect_objects(scene["image"], SETTINGS, calibration)
    reference = _find_by_size(measured["detections"], 19.0, 8.0)
    assert reference["cm"]["area"] == pytest.approx(19 * 8, rel=0.06)

    small = _find_by_size(measured["detections"], 10.0, 5.0)
    assert small["cm"]["long"] == pytest.approx(10.0, rel=0.06)
    assert small["cm"]["short"] == pytest.approx(5.0, rel=0.06)

    square = _find_by_size(measured["detections"], 6.0, 6.0)
    assert square["cm"]["long"] == pytest.approx(6.0, rel=0.06)


def test_reference_calibration_warns_on_aspect_mismatch() -> None:
    calibration, warnings = calibration_from_reference(200, 100, 19.0, 2.0)
    assert calibration.active
    assert warnings


def test_calibration_rejects_invalid_values() -> None:
    with pytest.raises(ValueError):
        calibration_from_reference(0, 100, 19.0, 8.0)
    with pytest.raises(ValueError):
        calibration_from_reference(200, 100, 0, 8.0)
    with pytest.raises(ValueError):
        calibration_from_manual(-3)
    with pytest.raises(ValueError):
        calibration_from_points([[0, 0], [10, 10], [0, 10], [10, 0]], 100, 100, 5, 5)


def test_border_objects_are_rejected_when_enabled() -> None:
    image = np.full((240, 320, 3), (60, 70, 60), dtype=np.uint8)
    cv2.rectangle(image, (0, 40), (120, 200), (235, 238, 240), -1)

    permissive = detect_objects(image, DetectionSettings(min_area_ratio=0.0005, reject_border=False))
    assert len(permissive["detections"]) == 1

    strict = detect_objects(image, DetectionSettings(min_area_ratio=0.0005, reject_border=True))
    assert strict["detections"] == []


def test_tracker_keeps_ids_stable() -> None:
    scene = make_scene(px_per_cm=12.0)
    first = detect_objects(scene["image"], SETTINGS)["detections"]
    tracker = SmoothingTracker(alpha=0.5)
    ids_first = sorted(det["id"] for det in tracker.apply(first, 1080, 624))

    shifted = cv2.warpAffine(
        scene["image"].copy(),
        np.float32([[1, 0, 4], [0, 1, 3]]),
        (scene["image"].shape[1], scene["image"].shape[0]),
        borderMode=cv2.BORDER_REPLICATE,
    )
    second = detect_objects(shifted, SETTINGS)["detections"]
    ids_second = sorted(det["id"] for det in tracker.apply(second, 1080, 624))

    assert ids_first == ids_second
    assert len(ids_first) == 3


def test_manual_calibration_produces_centimetres() -> None:
    scene = make_scene(px_per_cm=10.0)
    calibration = calibration_from_manual(10.0)
    result = detect_objects(scene["image"], SETTINGS, calibration)
    assert all(det["cm"] is not None for det in result["detections"])
    reference = max(result["detections"], key=lambda det: det["px"]["area"])
    assert reference["cm"]["long"] == pytest.approx(19.0, rel=0.03)
    assert reference["cm"]["short"] == pytest.approx(8.0, rel=0.03)


def test_empty_calibration_has_no_measurement() -> None:
    scene = make_scene()
    result = detect_objects(scene["image"], SETTINGS, Calibration())
    assert all(det["cm"] is None for det in result["detections"])
