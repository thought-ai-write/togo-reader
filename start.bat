@echo off
cd /d "%~dp0"
where py >nul 2>nul
if %errorlevel%==0 (
  start "Folio Reader Server" /min py server.py
) else (
  start "Folio Reader Server" /min python server.py
)
timeout /t 2 /nobreak >nul
start "" http://127.0.0.1:8000
echo Folio Reader should now be open in your browser.
echo Keep the Folio Reader Server window open while using the app.
pause
