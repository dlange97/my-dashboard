@echo off
rem MyDashboard: uruchomienie bez zmiany polityki PowerShell. Uzycie: dev [up^|down^|logs^|ps^|reset^|mobile^|mobile-stop^|emulator^|emulator-setup^|fixtures^|fixtures-clean]
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0dev.ps1" %*
set RC=%ERRORLEVEL%
if "%~1"=="" if not "%RC%"=="0" pause
exit /b %RC%
