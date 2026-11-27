@echo off
setlocal EnableExtensions EnableDelayedExpansion
cd /d "%~dp0"
title Vision Measure - Start

set "PY=%~dp0.venv\Scripts\python.exe"
set "LOG=%~dp0logs\server.log"
set "ERRLOG=%~dp0logs\server.err.log"
set "URLFILE=%~dp0.server.url"
set "PIDFILE=%~dp0.server.pid"

echo ============================================================
echo   Vision Measure - Pengukur Dimensi Objek (OpenCV)
echo ============================================================
echo.

REM ---------- 1. Siapkan virtual environment ----------
if not exist "%PY%" (
    echo [1/4] Membuat virtual environment .venv ...
    set "PY_CMD="
    where python >nul 2>&1 && set "PY_CMD=python"
    if not defined PY_CMD (
        where py >nul 2>&1 && set "PY_CMD=py -3"
    )
    if not defined PY_CMD (
        echo.
        echo [X] Python tidak ditemukan di PATH.
        echo     Instal Python 3.10+ dari https://www.python.org/downloads/
        echo     ^(centang "Add python.exe to PATH"^), lalu jalankan start.bat lagi.
        goto :fail
    )
    %PY_CMD% -m venv "%~dp0.venv"
    if errorlevel 1 (
        echo [X] Gagal membuat virtual environment.
        goto :fail
    )
    echo       Memasang dependensi, sekali saja dan perlu internet ...
    "%PY%" -m pip install --upgrade pip >nul 2>&1
    "%PY%" -m pip install -r "%~dp0requirements.txt"
    if errorlevel 1 (
        echo [X] Gagal memasang dependensi.
        goto :fail
    )
) else (
    REM ---------- 2. Pastikan dependensi lengkap ----------
    "%PY%" -c "import cv2, numpy, fastapi, uvicorn" >nul 2>&1
    if errorlevel 1 (
        echo [2/4] Memasang dependensi yang belum ada ...
        "%PY%" -m pip install -r "%~dp0requirements.txt"
        if errorlevel 1 (
            echo [X] Gagal memasang dependensi.
            goto :fail
        )
    )
)

REM ---------- 3. Sudah berjalan? ----------
if exist "%URLFILE%" (
    set /p EXISTING=<"%URLFILE%"
    call :health "!EXISTING!"
    if "!HEALTH!"=="200" (
        echo [i] Server sudah berjalan di !EXISTING!
        echo     Membuka browser ...
        start "" "!EXISTING!"
        goto :done
    )
    echo [i] Membersihkan status lama yang tidak terpakai ...
    del /q "%URLFILE%" "%PIDFILE%" >nul 2>&1
)

REM ---------- 4. Jalankan server di latar belakang ----------
if not exist "%~dp0logs" mkdir "%~dp0logs"
echo [3/4] Menjalankan server ...
powershell -NoProfile -ExecutionPolicy Bypass -Command "$p = Start-Process -FilePath '%PY%' -ArgumentList 'run.py','--no-browser' -WorkingDirectory '%~dp0' -WindowStyle Hidden -RedirectStandardOutput '%LOG%' -RedirectStandardError '%ERRLOG%' -PassThru; $p.Id | Set-Content -Encoding ascii '%PIDFILE%'"
if errorlevel 1 (
    echo [X] Gagal menjalankan proses server.
    goto :fail
)

set "URL="
for /l %%I in (1,1,25) do (
    if not defined URL (
        if exist "%URLFILE%" (
            set /p URL=<"%URLFILE%"
        ) else (
            ping -n 2 127.0.0.1 >nul
        )
    )
)

if not defined URL (
    echo [X] Server tidak menyala. Periksa log:
    echo     %ERRLOG%
    goto :fail
)

call :health "!URL!"
if not "!HEALTH!"=="200" (
    echo [X] Server berjalan tetapi belum merespons di !URL!
    echo     Periksa log: %ERRLOG%
    goto :fail
)

echo [4/4] Server siap.
echo.
echo   URL  : !URL!
echo   Log  : %LOG%
echo   Stop : jalankan stop.bat
echo.
start "" "!URL!"
goto :done

REM ---------- Cek status server (HTTP 200 = hidup) ----------
:health
set "HEALTH="
for /f "usebackq delims=" %%A in (`powershell -NoProfile -Command "try { (Invoke-WebRequest -UseBasicParsing -TimeoutSec 3 -Uri '%~1/api/health').StatusCode } catch { 0 }"`) do set "HEALTH=%%A"
exit /b 0

:fail
echo.
echo Server TIDAK berjalan.
ping -n 8 127.0.0.1 >nul
endlocal
exit /b 1

:done
ping -n 5 127.0.0.1 >nul
endlocal
exit /b 0
