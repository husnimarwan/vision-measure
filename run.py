"""Jalankan server Vision Measure.

Contoh:
    python run.py                 # http://127.0.0.1:8000
    python run.py --port 9000
    python run.py --no-browser

Saat berjalan, file ``.server.pid`` dan ``.server.url`` ditulis di folder
project supaya ``stop.bat`` bisa menghentikan proses yang tepat.
"""

from __future__ import annotations

import argparse
import atexit
import os
import socket
import threading
import time
import webbrowser
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent
PID_FILE = BASE_DIR / ".server.pid"
URL_FILE = BASE_DIR / ".server.url"


def _free_port(host: str, preferred: int, attempts: int = 20) -> int:
    for offset in range(attempts):
        port = preferred + offset
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as probe:
            probe.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            try:
                probe.bind((host, port))
            except OSError:
                continue
            return port
    raise SystemExit(f"Tidak ada port kosong di sekitar {preferred}.")


def _write_status(url: str) -> None:
    try:
        PID_FILE.write_text(str(os.getpid()), encoding="utf-8")
        URL_FILE.write_text(url, encoding="utf-8")
    except OSError:
        pass


def _clear_status() -> None:
    for path in (PID_FILE, URL_FILE):
        try:
            path.unlink()
        except OSError:
            pass


def _open_browser_later(url: str, delay: float = 1.2) -> None:
    time.sleep(delay)
    try:
        webbrowser.open(url)
    except Exception:
        pass


def main() -> None:
    parser = argparse.ArgumentParser(description="Vision Measure - pengukur dimensi objek")
    parser.add_argument("--host", default="127.0.0.1", help="alamat bind (default: 127.0.0.1)")
    parser.add_argument("--port", type=int, default=8000, help="port (default: 8000)")
    parser.add_argument("--no-browser", action="store_true", help="jangan buka browser otomatis")
    parser.add_argument("--reload", action="store_true", help="auto-reload saat kode berubah")
    args = parser.parse_args()

    import uvicorn

    port = _free_port(args.host, args.port)
    url = f"http://{args.host}:{port}"

    print("=" * 62)
    print("  Vision Measure - pengukur dimensi objek (OpenCV)")
    print(f"  Buka: {url}")
    print("  Tekan Ctrl+C untuk berhenti, atau jalankan stop.bat")
    print("=" * 62)

    _write_status(url)
    atexit.register(_clear_status)

    if not args.no_browser and not args.reload:
        threading.Thread(target=_open_browser_later, args=(url,), daemon=True).start()

    uvicorn.run(
        "app.main:app",
        host=args.host,
        port=port,
        reload=args.reload,
        log_level="info",
    )


if __name__ == "__main__":
    main()
