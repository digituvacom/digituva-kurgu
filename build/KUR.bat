@echo off
chcp 65001 >nul
setlocal
title Digituva Kurgu Kurulumu
cd /d "%~dp0"
echo.
echo  DIGITUVA KURGU KURULUMU
echo  -----------------------
echo.
if not exist "DigituvaKurgu-Premiere.ccx" goto eksik
if not exist "DigituvaKurgu-Claude.mcpb" goto eksik
echo  Premiere Pro açıksa projeni kaydedip kapat, sonra bir tuşa bas.
pause >nul
echo.
echo  1/2  Premiere eklentisi kuruluyor...
set "UPIA=%CommonProgramFiles%\Adobe\Adobe Desktop Common\RemoteComponents\UPI\UnifiedPluginInstallerAgent\UnifiedPluginInstallerAgent.exe"
if not exist "%UPIA%" goto cift
"%UPIA%" /install "%~dp0DigituvaKurgu-Premiere.ccx"
"%UPIA%" /list all | findstr /i "Digituva" >nul
if not errorlevel 1 goto kuruldu
"%UPIA%" /install "%~dp0yedek\DigituvaKurgu-Premiere-2.ccx"
"%UPIA%" /list all | findstr /i "Digituva" >nul
if errorlevel 1 goto cift
:kuruldu
echo       Kuruldu.
goto claude
:cift
echo       Creative Cloud penceresi açılacak, "Yerel olarak yükle" / "Install" de.
start "" "%~dp0DigituvaKurgu-Premiere.ccx"
echo       Kurulum bitince buraya dönüp bir tuşa bas.
pause >nul
:claude
echo.
echo  2/2  Claude bağlantısı açılıyor...
echo       Claude penceresinde "Yükle" / "Install" düğmesine bas.
start "" "%~dp0DigituvaKurgu-Claude.mcpb"
echo.
echo  Son adım: Premiere Pro'yu aç, bir proje aç,
echo  üst menüden Window - UXP Plugins - Digituva Kurgu paneline tıkla.
echo.
pause
exit /b 0
:eksik
echo  Kurulum dosyaları bulunamadı.
echo  Önce ZIP dosyasına sağ tıklayıp "Tümünü ayıkla" de, sonra KUR.bat dosyasını oradan çalıştır.
echo.
pause
exit /b 1
