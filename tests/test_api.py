"""Test API HTTP dan WebSocket."""

from __future__ import annotations

import io

import cv2
import numpy as np
import pytest
from fastapi.testclient import TestClient

from app import calibration as calibration_module
from app.calibration import Calibration
from app.demo import make_scene
from app.vision import DetectionSettings


@pytest.fixture()
def client(tmp_path, monkeypatch):
    import app.main as main_module

    monkeypatch.setattr(calibration_module, "DATA_DIR", tmp_path)
    monkeypatch.setattr(calibration_module, "CALIBRATION_FILE", tmp_path / "calibration.json")
    monkeypatch.setattr(main_module, "DATA_DIR", tmp_path)
    monkeypatch.setattr(main_module, "SETTINGS_FILE", tmp_path / "settings.json")
    main_module.runtime.settings = DetectionSettings()
    main_module.runtime.calibration = Calibration()
    with TestClient(main_module.app) as test_client:
        yield test_client


def _jpeg_bytes(image: np.ndarray) -> bytes:
    ok, buffer = cv2.imencode(".jpg", image, [int(cv2.IMWRITE_JPEG_QUALITY), 92])
    assert ok
    return buffer.tobytes()


def test_health(client: TestClient) -> None:
    response = client.get("/api/health")
    assert response.status_code == 200
    payload = response.json()
    assert payload["status"] == "ok"
    assert payload["calibration"]["active"] is False
    assert "opencv" in payload


def test_index_page(client: TestClient) -> None:
    response = client.get("/")
    assert response.status_code == 200
    assert "Vision Measure" in response.text


def test_analyze_demo_image(client: TestClient) -> None:
    image = make_scene(px_per_cm=12.0)["image"]
    response = client.post(
        "/api/analyze", files={"file": ("scene.jpg", _jpeg_bytes(image), "image/jpeg")}
    )
    assert response.status_code == 200
    payload = response.json()
    assert len(payload["detections"]) == 3
    assert payload["frame"]["width"] == image.shape[1]
    assert payload["detections"][0]["cm"] is None
    assert payload["elapsed_ms"] >= 0


def test_analyze_rejects_bad_file(client: TestClient) -> None:
    response = client.post(
        "/api/analyze", files={"file": ("notes.txt", b"bukan gambar", "text/plain")}
    )
    assert response.status_code == 400


def test_calibration_reference_roundtrip(client: TestClient) -> None:
    image = make_scene(px_per_cm=12.0)["image"]
    analysis = client.post(
        "/api/analyze", files={"file": ("scene.jpg", _jpeg_bytes(image), "image/jpeg")}
    ).json()
    reference = max(analysis["detections"], key=lambda det: det["px"]["area"])

    response = client.post(
        "/api/calibration",
        json={
            "mode": "reference",
            "px_long": reference["px"]["long"],
            "px_short": reference["px"]["short"],
            "cm_long": 19,
            "cm_short": 8,
        },
    )
    assert response.status_code == 200
    payload = response.json()
    assert payload["calibration"]["active"] is True
    assert payload["calibration"]["px_per_cm"] == pytest.approx(12.0, rel=0.03)

    measured = client.post(
        "/api/analyze", files={"file": ("scene.jpg", _jpeg_bytes(image), "image/jpeg")}
    ).json()
    sizes = sorted(
        (det["cm"]["long"], det["cm"]["short"]) for det in measured["detections"]
    )
    assert any(abs(long_cm - 19.0) < 0.4 and abs(short_cm - 8.0) < 0.4 for long_cm, short_cm in sizes)
    assert any(abs(long_cm - 10.0) < 0.4 and abs(short_cm - 5.0) < 0.4 for long_cm, short_cm in sizes)

    assert client.get("/api/calibration").json()["active"] is True
    assert client.delete("/api/calibration").json()["calibration"]["active"] is False


def test_calibration_points_validation(client: TestClient) -> None:
    response = client.post(
        "/api/calibration",
        json={
            "mode": "points",
            "points": [[10, 10], [200, 10], [200, 120], [10, 120]],
            "frame": [640, 480],
            "cm_w": 21,
            "cm_h": 29.7,
        },
    )
    assert response.status_code == 200
    assert response.json()["calibration"]["mode"] == "homography"

    crossed = client.post(
        "/api/calibration",
        json={
            "mode": "points",
            "points": [[10, 10], [200, 120], [200, 10], [10, 120]],
            "frame": [640, 480],
            "cm_w": 21,
            "cm_h": 29.7,
        },
    )
    assert crossed.status_code == 400


def test_settings_update(client: TestClient) -> None:
    response = client.post("/api/settings", json={"blur": 7, "min_area_ratio": 0.004})
    assert response.status_code == 200
    payload = response.json()
    assert payload["blur"] == 7
    assert payload["min_area_ratio"] == pytest.approx(0.004)

    auto = client.post("/api/settings", json={"threshold": None}).json()
    assert auto["threshold"] is None

    manual = client.post("/api/settings", json={"threshold": 0.4}).json()
    assert manual["threshold"] == pytest.approx(0.4)


def test_demo_endpoint_returns_jpeg(client: TestClient) -> None:
    response = client.get("/api/demo")
    assert response.status_code == 200
    assert response.headers["content-type"] == "image/jpeg"
    image = cv2.imdecode(np.frombuffer(response.content, np.uint8), cv2.IMREAD_COLOR)
    assert image is not None and image.shape[0] > 100


def test_websocket_stream_returns_detections(client: TestClient) -> None:
    image = make_scene(px_per_cm=12.0)["image"]
    with client.websocket_connect("/ws/stream") as websocket:
        websocket.send_bytes(_jpeg_bytes(image))
        payload = websocket.receive_json()
    assert payload["type"] == "result"
    assert len(payload["detections"]) == 3
    assert payload["frame"]["width"] == image.shape[1]
