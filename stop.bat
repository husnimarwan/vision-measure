@echo off
setlocal EnableExtensions EnableDelayedExpansion
cd /d "%~dp0"
title Vision Measure - Stop

set "PIDFILE=%~dp0.server.pid"
set "URLFILE=%~dp0.server.url"
set "STOPPED="
set "PID="

echo ============================================================
echo   Vision Measure - Menghentikan server
echo ============================================================
echo.

if exist "%PIDFILE%" (
    set /p PID=<"%PIDFILE%"
)

REM ---------- 1. Hentikan proses yang tercatat ----------
if defined PID (
    taskkill /PID !PID! /T /F >nul 2>&1
    if not errorlevel 1 (
        echo [v] Proses server ^(PID !PID!^) dihentikan.
        set "STOPPED=1"
    )
)

REM ---------- 2. Cari sisa proses server project ini ----------
if not defined STOPPED (
    for /f "usebackq delims=" %%A in (`powershell -NoProfile -Command "$py = '%~dp0.venv\Scripts\python.exe'; Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath -eq $py -and $_.CommandLine -match 'run\.py' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force; $_.ProcessId }"`) do (
        echo [v] Proses server ^(PID %%A^) dihentikan.
        set "STOPPED=1"
    )
)

del /q "%PIDFILE%" "%URLFILE%" >nul 2>&1

echo.
if defined STOPPED (
    echo Server sudah dihentikan. Jalankan start.bat untuk menyalakan lagi.
) else (
    echo Tidak ada server Vision Measure yang sedang berjalan.
)
echo.
ping -n 4 127.0.0.1 >nul
endlocal
exit /b 0
