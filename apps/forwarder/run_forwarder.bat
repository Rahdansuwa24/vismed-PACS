@echo off
setlocal
title VisMed ECG Forwarder Gateway
cd /d "%~dp0"

if not exist ".env" (
    echo [ERROR] File .env tidak ditemukan. Salin .env.example lalu isi konfigurasi.
    exit /b 1
)

rem Fast launcher guard. forwarder.py also owns a Windows mutex for the
rem race condition when two launchers run at the same moment.
powershell -NoProfile -Command "$running = Get-CimInstance Win32_Process | Where-Object { $_.Name -match '^python(w)?\.exe$' -and $_.CommandLine -match 'forwarder\.py' }; if ($running) { exit 0 } else { exit 1 }"
if not errorlevel 1 (
    echo [INFO] VisMed ECG Forwarder sudah berjalan.
    exit /b 0
)

if not exist ".\.venv\Scripts\python.exe" (
    echo [ERROR] Environment .venv belum dibuat.
    echo Jalankan: python -m venv .venv
    echo Lalu: .venv\Scripts\python.exe -m pip install -r requirements.txt
    exit /b 1
)

".\.venv\Scripts\python.exe" forwarder.py

set EXIT_CODE=%ERRORLEVEL%
if not "%EXIT_CODE%"=="0" echo [ERROR] Forwarder berhenti dengan kode %EXIT_CODE%.
exit /b %EXIT_CODE%
