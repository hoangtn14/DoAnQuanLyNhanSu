@echo off
setlocal
cd /d "%~dp0.."
php tests\attendance_engine_test.php
if errorlevel 1 (
  echo.
  echo KIEM THU THAT BAI. Hay doc cac dong loi phia tren.
  exit /b 1
)
echo.
echo KIEM THU HOAN TAT.
endlocal
