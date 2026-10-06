@echo off
rem Doppelklick: baut Dayboard, erhoeht die Version um eins und veroeffentlicht
rem sie auf GitHub. Installierte Apps bieten das Update danach selbst an.
chcp 65001 >nul
cd /d "%~dp0"
echo.
echo   Dayboard - neues Release
echo   ========================
echo.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0release.ps1" -Upload
echo.
if errorlevel 1 (
  echo   Es ist ein Fehler aufgetreten - siehe oben.
) else (
  echo   Fertig. Die neue Version ist auf GitHub.
)
echo.
pause
