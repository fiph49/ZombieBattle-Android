@echo off
chcp 65001 >nul
cd /d "%~dp0"
if not exist "android" (
  echo Сначала запустите setup_android.bat
  pause
  exit /b 1
)
call npx cap sync android
if errorlevel 1 goto error
call npx cap open android
if errorlevel 1 goto error
pause
exit /b 0
:error
echo Не удалось обновить Android-проект.
pause
exit /b 1
