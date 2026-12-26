@echo off
title SARS Experiment 01 v2
cd /d "%~dp0"
if not exist ".venv\Scripts\python.exe" (
  py -3 -m venv .venv
  if errorlevel 1 python -m venv .venv
  if errorlevel 1 goto failed
)
if not exist ".venv\installed.ok" (
  ".venv\Scripts\python.exe" -m pip install -r requirements.txt
  if errorlevel 1 goto failed
  type nul > ".venv\installed.ok"
)
".venv\Scripts\python.exe" Experiment_App.py
if errorlevel 1 goto failed
exit /b 0
:failed
echo Could not start the app. Install Python 3.10 or later and check the messages above.
pause
exit /b 1
