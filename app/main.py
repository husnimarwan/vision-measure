"""Server web Vision Measure: REST API + WebSocket untuk aliran frame."""

from __future__ import annotations

import asyncio
import base64
import json
import platform
import threading
import time
from pathlib import Path
from typing import Any

import cv2
import numpy as np
from fastapi import FastAPI, File, Form, HTTPException, UploadFile, WebSocket, WebSocketDisconnect
from fastapi.responses import FileResponse, Response
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from . import calibration as calibration_module
from .calibration import Calibration
from .demo import make_scene
from .vision import (
    DetectionSettings,
    SmoothingTracker,
    annotate_image,
    decode_image_bytes,
    detect_objects,
    encode_jpeg,
)

APP_VERSION = "1.0.0"
BASE_DIR = Path(__file__).resolve().parent.parent
WEB_DIR = BASE_DIR / "web"
DATA_DIR = BASE_DIR / "data"
SETTINGS_FILE = DATA_DIR / "settings.json"


def _load_settings() -> DetectionSettings:
    try:
        return DetectionSettings.from_dict(json.loads(SETTINGS_FILE.read_text(encoding="utf-8")))
    except (OSError, ValueError, TypeError):
        return DetectionSettings().normalized()


def _save_settings(settings: DetectionSettings) -> None:
    try:
        DATA_DIR.mkdir(parents=True, exist_ok=True)
        SETTINGS_FILE.write_text(
            json.dumps(settings.as_dict(), indent=2), encoding="utf-8"
        )
    except OSError:
        pass


class Runtime:
    """Status global aplikasi (dipakai bersama REST dan WebSocket)."""

    def __init__(self) -> None:
        self.lock = threading.RLock()
        self.settings = _load_settings()
        self.calibration = calibration_module.load_calibration()

    def snapshot(self) -> tuple[DetectionSettings, Calibration]:
        with self.lock:
            return self.settings, self.calibration


runtime = Runtime()

app = FastAPI(title="Vision Measure", version=APP_VERSION)
app.mount("/assets", StaticFiles(directory=str(WEB_DIR)), name="assets")


# ---------------------------------------------------------------------------
# Halaman
# ---------------------------------------------------------------------------


@app.get("/", include_in_schema=False)
def index() -> FileResponse:
    return FileResponse(WEB_DIR / "index.html", headers={"Cache-Control": "no-store"})


@app.get("/api/health")
def health() -> dict[str, Any]:
    settings, calibration = runtime.snapshot()
    return {
        "status": "ok",
        "app": "vision-measure",
        "version": APP_VERSION,
        "opencv": cv2.__version__,
        "numpy": np.__version__,
        "python": platform.python_version(),
        "platform": platform.platform(),
        "settings": settings.as_dict(),
        "calibration": calibration.to_dict(),
    }


# ---------------------------------------------------------------------------
# Pengaturan deteksi
# ---------------------------------------------------------------------------


class SettingsPayload(BaseModel):
    blur: int | None = None
    threshold: float | None = None
    min_area_ratio: float | None = None
    max_objects: int | None = None
    reject_border: bool | None = None


@app.get("/api/settings")
def get_settings() -> dict[str, Any]:
    return runtime.snapshot()[0].as_dict()


@app.post("/api/settings")
def update_settings(payload: SettingsPayload) -> dict[str, Any]:
    with runtime.lock:
        merged = runtime.settings.as_dict()
        merged.update(payload.model_dump(exclude_unset=True))
        settings = DetectionSettings.from_dict(merged)
        runtime.settings = settings
        _save_settings(settings)
    return settings.as_dict()


# ---------------------------------------------------------------------------
# Kalibrasi
# ---------------------------------------------------------------------------


class CalibrationPayload(BaseModel):
    mode: str
    px_long: float | None = None
    px_short: float | None = None
    cm_long: float | None = None
    cm_short: float | None = None
    px_per_cm: float | None = None
    points: list[list[float]] | None = None
    frame: list[float] | None = None
    cm_w: float | None = None
    cm_h: float | None = None


@app.get("/api/calibration")
def get_calibration() -> dict[str, Any]:
    return runtime.snapshot()[1].to_dict()


@app.post("/api/calibration")
def set_calibration(payload: CalibrationPayload) -> dict[str, Any]:
    warnings: list[str] = []
    try:
        if payload.mode == "reference":
            missing = [
                name
                for name, value in (
                    ("px_long", payload.px_long),
                    ("px_short", payload.px_short),
                    ("cm_long", payload.cm_long),
                    ("cm_short", payload.cm_short),
                )
                if value is None
            ]
            if missing:
                raise ValueError(f"Data kalibrasi kurang: {', '.join(missing)}.")
            calibration, warnings = calibration_module.calibration_from_reference(
                payload.px_long, payload.px_short, payload.cm_long, payload.cm_short
            )
        elif payload.mode == "points":
            if not payload.points or not payload.frame:
                raise ValueError("Titik sudut dan ukuran frame wajib dikirim.")
            calibration, warnings = calibration_module.calibration_from_points(
                payload.points,
                payload.frame[0],
                payload.frame[1],
                payload.cm_w,
                payload.cm_h,
            )
        elif payload.mode == "manual":
            if payload.px_per_cm is None:
                raise ValueError("Nilai piksel per cm wajib diisi.")
            calibration = calibration_module.calibration_from_manual(payload.px_per_cm)
        elif payload.mode == "none":
            calibration = Calibration()
        else:
            raise ValueError("Mode kalibrasi tidak dikenal.")
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    with runtime.lock:
        runtime.calibration = calibration
        if calibration.active:
            calibration_module.save_calibration(calibration)
        else:
            calibration_module.clear_calibration()

    return {"calibration": calibration.to_dict(), "warnings": warnings}


@app.delete("/api/calibration")
def delete_calibration() -> dict[str, Any]:
    with runtime.lock:
        runtime.calibration = Calibration()
        calibration_module.clear_calibration()
    return {"calibration": runtime.calibration.to_dict(), "warnings": []}


# ---------------------------------------------------------------------------
# Analisis satu gambar
# ---------------------------------------------------------------------------


@app.post("/api/analyze")
async def analyze(
    file: UploadFile = File(...),
    annotate: bool = Form(False),
    settings: str | None = Form(None),
) -> dict[str, Any]:
    raw = await file.read()
    if not raw:
        raise HTTPException(status_code=400, detail="Berkas gambar kosong.")
    image = decode_image_bytes(raw)
    if image is None:
        raise HTTPException(status_code=400, detail="Format gambar tidak didukung.")

    current_settings, calibration = runtime.snapshot()
    if settings:
        try:
            current_settings = DetectionSettings.from_dict(json.loads(settings))
        except (ValueError, TypeError, json.JSONDecodeError) as exc:
            raise HTTPException(status_code=400, detail="Payload pengaturan tidak valid.") from exc

    started = time.perf_counter()
    result = await asyncio.to_thread(detect_objects, image, current_settings, calibration)
    result["elapsed_ms"] = round((time.perf_counter() - started) * 1000.0, 2)
    result["calibration"] = calibration.to_dict()

    if annotate:
        annotated = await asyncio.to_thread(
            annotate_image, image, result["detections"]
        )
        ok, buffer = cv2.imencode(".jpg", annotated, [int(cv2.IMWRITE_JPEG_QUALITY), 88])
        if ok:
            result["image"] = base64.b64encode(buffer.tobytes()).decode("ascii")

    return result


@app.get("/api/demo")
def demo_image(perspective: bool = False) -> Response:
    scene = make_scene(perspective=perspective)
    ok, buffer = cv2.imencode(".jpg", scene["image"], [int(cv2.IMWRITE_JPEG_QUALITY), 92])
    if not ok:
        raise HTTPException(status_code=500, detail="Gagal membuat gambar contoh.")
    return Response(
        content=buffer.tobytes(),
        media_type="image/jpeg",
        headers={"Cache-Control": "no-store"},
    )


# ---------------------------------------------------------------------------
# WebSocket: frame dari browser
# ---------------------------------------------------------------------------


def _process_frame(
    image: np.ndarray, tracker: SmoothingTracker | None = None
) -> dict[str, Any]:
    settings, calibration = runtime.snapshot()
    started = time.perf_counter()
    result = detect_objects(image, settings, calibration)
    if tracker is not None:
        result["detections"] = tracker.apply(
            result["detections"],
            float(result["frame"]["width"]),
            float(result["frame"]["height"]),
        )
    result["elapsed_ms"] = round((time.perf_counter() - started) * 1000.0, 2)
    result["calibration"] = calibration.to_dict()
    result["type"] = "result"
    return result


@app.websocket("/ws/stream")
async def websocket_stream(websocket: WebSocket) -> None:
    await websocket.accept()
    tracker = SmoothingTracker(alpha=0.55)
    try:
        while True:
            message = await websocket.receive()
            if message.get("type") == "websocket.disconnect":
                break
            payload = message.get("bytes")
            if payload:
                image = decode_image_bytes(payload)
                if image is None:
                    await websocket.send_json(
                        {"type": "error", "message": "Frame tidak dapat dibaca."}
                    )
                    continue
                result = await asyncio.to_thread(_process_frame, image, tracker)
                await websocket.send_json(result)
                continue
            text = message.get("text")
            if text:
                try:
                    command = json.loads(text)
                except json.JSONDecodeError:
                    continue
                if command.get("type") == "reset":
                    tracker.reset()
    except WebSocketDisconnect:
        pass
    except RuntimeError:
        pass


# ---------------------------------------------------------------------------
# WebSocket: kamera yang terpasang di server
# ---------------------------------------------------------------------------


def _open_camera(index: int) -> cv2.VideoCapture | None:
    backends = [cv2.CAP_DSHOW, cv2.CAP_ANY] if platform.system() == "Windows" else [cv2.CAP_ANY]
    for backend in backends:
        try:
            capture = cv2.VideoCapture(index, backend)
        except cv2.error:
            continue
        if capture.isOpened():
            capture.set(cv2.CAP_PROP_FRAME_WIDTH, 1280)
            capture.set(cv2.CAP_PROP_FRAME_HEIGHT, 720)
            capture.set(cv2.CAP_PROP_BUFFERSIZE, 1)
            return capture
        capture.release()
    return None


@app.websocket("/ws/server")
async def websocket_server_camera(websocket: WebSocket, index: int = 0) -> None:
    await websocket.accept()
    capture = await asyncio.to_thread(_open_camera, index)
    if capture is None:
        await websocket.send_json(
            {
                "type": "error",
                "message": f"Kamera server indeks {index} tidak dapat dibuka. "
                "Gunakan webcam browser atau unggah gambar.",
            }
        )
        await websocket.close()
        return

    tracker = SmoothingTracker(alpha=0.6)
    try:
        while True:
            ok, frame = await asyncio.to_thread(capture.read)
            if not ok or frame is None:
                await websocket.send_json(
                    {"type": "error", "message": "Gagal membaca frame dari kamera server."}
                )
                break
            result = await asyncio.to_thread(_process_frame, frame, tracker)
            result["frame_jpeg"] = base64.b64encode(encode_jpeg(frame, 72)).decode("ascii")
            await websocket.send_json(result)
            await asyncio.sleep(0.005)
    except (WebSocketDisconnect, RuntimeError):
        pass
    finally:
        await asyncio.to_thread(capture.release)
