@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo === Установка зависимостей Zombie Battle ===
call npm install
if errorlevel 1 goto error
if not exist "android" (
  echo === Создание Android-проекта ===
  call npx cap add android
  if errorlevel 1 goto error
)
echo === Копирование игры в Android-проект ===
call npx cap sync android
if errorlevel 1 goto error
echo === Открытие Android Studio ===
call npx cap open android
if errorlevel 1 goto error
echo Готово. В Android Studio соберите APK через Build ^> Build Bundle(s) / APK(s) ^> Build APK(s).
pause
exit /b 0
:error
echo.
echo Не удалось выполнить шаг. Проверьте Node.js, Android Studio и подключение к интернету.
pause
exit /b 1
