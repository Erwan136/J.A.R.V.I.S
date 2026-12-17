@echo off
setlocal
cd /d "%~dp0"
set "SITE=https://jarvis-de-poche.erwanprevost9.workers.dev"
echo Verification de skydive_pc.py...
if exist "skydive_pc.py.neuf" del /f /q "skydive_pc.py.neuf" >nul 2>nul
where curl.exe >nul 2>nul
if not errorlevel 1 (
  curl.exe -fsSL "%SITE%/skydive-pc.py" -o "skydive_pc.py.neuf"
) else (
  powershell -NoProfile -ExecutionPolicy Bypass -Command "try { [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12; Invoke-WebRequest -UseBasicParsing -Uri '%SITE%/skydive-pc.py' -OutFile 'skydive_pc.py.neuf' } catch { exit 1 }"
)
if exist "skydive_pc.py.neuf" (
  findstr /c:"def principal(" "skydive_pc.py.neuf" >nul 2>nul
  if not errorlevel 1 for %%F in ("skydive_pc.py.neuf") do if %%~zF GEQ 1000 move /Y "skydive_pc.py.neuf" "skydive_pc.py" >nul
)
if exist "skydive_pc.py.neuf" del /f /q "skydive_pc.py.neuf" >nul 2>nul
if not exist "skydive_pc.py" (
  echo Echec du telechargement. Verifie la connexion Internet puis relance ce fichier.
  pause
  exit /b 1
)
set "PY="
python --version >nul 2>nul
if not errorlevel 1 set "PY=python"
if not defined PY (
  py -3 --version >nul 2>nul
  if not errorlevel 1 set "PY=py -3"
)
if not defined PY (
  echo Python est introuvable. Installe Python 3 depuis python.org en cochant "Add python.exe to PATH".
  pause
  exit /b 1
)
%PY% skydive_pc.py --boucle
if errorlevel 1 pause
