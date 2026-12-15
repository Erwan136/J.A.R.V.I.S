@echo off
setlocal
cd /d "%~dp0"
set "SITE=https://jarvis-de-poche.erwanprevost9.workers.dev"
if not exist "agent_pc.py" (
  echo Telechargement de agent_pc.py...
  where curl.exe >nul 2>nul
  if not errorlevel 1 (
    curl.exe -fsSL "%SITE%/agent-pc.py" -o "agent_pc.py"
  ) else (
    powershell -NoProfile -ExecutionPolicy Bypass -Command "try { [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12; Invoke-WebRequest -UseBasicParsing -Uri '%SITE%/agent-pc.py' -OutFile 'agent_pc.py' } catch { exit 1 }"
  )
)
if exist "agent_pc.py" for %%F in ("agent_pc.py") do if %%~zF LSS 1000 del /f /q "agent_pc.py" >nul 2>nul
if not exist "agent_pc.py" (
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
%PY% agent_pc.py --boucle
if errorlevel 1 pause
