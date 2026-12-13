@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo == Connexion Google pour JARVIS ==
echo.

where py >nul 2>nul
if errorlevel 1 (
  where python >nul 2>nul
  if errorlevel 1 (
    echo Python n'est pas installe sur ce PC.
    echo.
    echo 1. Ouvre https://www.python.org/downloads/
    echo 2. Installe Python en cochant "Add python.exe to PATH".
    echo 3. Relance ce fichier.
    echo.
    pause
    exit /b 1
  )
  set "PY=python"
) else (
  set "PY=py"
)

if not exist ".venv\Scripts\python.exe" (
  echo Preparation de l'environnement Python...
  %PY% -m venv .venv
  if errorlevel 1 (
    echo Impossible de creer l'environnement. Verifie l'installation de Python.
    pause
    exit /b 1
  )
)

echo Installation des bibliotheques Google...
".venv\Scripts\python.exe" -m pip install --quiet --upgrade pip
".venv\Scripts\python.exe" -m pip install --quiet google-api-python-client google-auth-httplib2 google-auth-oauthlib
if errorlevel 1 (
  echo L'installation des bibliotheques a echoue. Verifie ta connexion Internet.
  pause
  exit /b 1
)

echo.
".venv\Scripts\python.exe" connecter_google.py
echo.
echo Si une page Google s'est ouverte, autorise Gmail, Agenda et Drive.
echo Le fichier google_token.json doit apparaitre dans ce dossier.
pause
