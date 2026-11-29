@echo off
title Synchronisation Ecole Directe
cd /d "%~dp0"
if exist ".venv\Scripts\python.exe" (set "PY=.venv\Scripts\python.exe") else (set "PY=python")
"%PY%" -c "import curl_cffi, requests" 2>nul || "%PY%" -m pip install --quiet requests curl_cffi
"%PY%" ecole_pc.py
echo.
echo Termine. Appuie sur une touche pour fermer.
pause >nul
