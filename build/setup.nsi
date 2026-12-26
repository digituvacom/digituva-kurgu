Unicode true
!include "MUI2.nsh"
!include "LogicLib.nsh"
!include "x64.nsh"
!define NAME "Digituva Kurgu"
!define VER "1.2.1"
!define UNKEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\DigituvaKurgu"
Name "${NAME}"
OutFile "${OUT}"
InstallDir "$LOCALAPPDATA\Programs\DigituvaKurgu"
RequestExecutionLevel user
SetCompressor /SOLID lzma
SetCompressorDictSize 128
BrandingText "Digituva Yazılım - digituva.com"
VIProductVersion "${VER}.0"
VIAddVersionKey "ProductName" "${NAME}"
VIAddVersionKey "CompanyName" "Digituva Yazılım"
VIAddVersionKey "FileDescription" "${NAME} Kurulumu"
VIAddVersionKey "FileVersion" "${VER}"
VIAddVersionKey "LegalCopyright" "Digituva Yazılım"
!define MUI_ICON "setup.ico"
!define MUI_UNICON "setup.ico"
!define MUI_WELCOMEFINISHPAGE_BITMAP "side.bmp"
!define MUI_ABORTWARNING
!define MUI_WELCOMEPAGE_TITLE "Digituva Kurgu ${VER}"
!define MUI_WELCOMEPAGE_TEXT "Claude'a yazarak Premiere Pro'da düğün videosu kurgula.$\r$\n$\r$\nGerekenler:$\r$\n- Windows 10 veya 11 (64 bit)$\r$\n- Adobe Premiere Pro 25.6 veya üzeri$\r$\n- Claude masaüstü uygulaması$\r$\n$\r$\nDevam etmeden önce Premiere Pro'daki projeni kaydet, Premiere'i ve Claude'u kapat.$\r$\n$\r$\nBu bir deneme sürümüdür. Önce kliplerinin kopyasıyla dene."
!define MUI_FINISHPAGE_TITLE "Kurulum bitti"
!define MUI_FINISHPAGE_TEXT "$DONE"
!define MUI_FINISHPAGE_SHOWREADME "$INSTDIR\OKU.txt"
!define MUI_FINISHPAGE_SHOWREADME_TEXT "Kullanım notlarını aç"
!define MUI_FINISHPAGE_SHOWREADME_NOTCHECKED
Var DONE
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "Turkish"
Var UPIA
Var CODE

!macro CheckPremiere un
Function ${un}CheckPremiere
  again:
  nsExec::Exec 'cmd /c tasklist /FI "IMAGENAME eq Adobe Premiere Pro.exe" | find /I "Adobe Premiere"'
  Pop $CODE
  ${If} $CODE == 0
    MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "Premiere Pro açık. Projeni kaydedip Premiere'i kapat, sonra Yeniden Dene'ye bas." /SD IDCANCEL IDRETRY again
    Abort
  ${EndIf}
FunctionEnd
!macroend
!macro CheckClaude un
; Claude rewrites its settings from memory when it closes, so it must not be running while they change.
Function ${un}CheckClaude
  again:
  nsExec::Exec `powershell -NoProfile -ExecutionPolicy Bypass -Command "if (Get-Process claude -ErrorAction SilentlyContinue | Where-Object { $$_.Path -match 'WindowsApps|AnthropicClaude' }) { exit 0 } else { exit 1 }"`
  Pop $CODE
  ${If} $CODE == 0
    MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "Claude uygulaması açık.$\r$\n$\r$\nSaatin yanındaki Claude simgesine sağ tıkla, Çık (Quit) de. Pencereyi kapatmak yetmez. Sonra Yeniden Dene'ye bas." /SD IDCANCEL IDRETRY again
    Abort
  ${EndIf}
FunctionEnd
!macroend
!insertmacro CheckClaude ""
!insertmacro CheckClaude "un."
!insertmacro CheckPremiere ""
!insertmacro CheckPremiere "un."

Function .onInit
  ${IfNot} ${RunningX64}
    MessageBox MB_ICONSTOP "Bu program 64 bit Windows gerektirir." /SD IDOK
    Abort
  ${EndIf}
FunctionEnd

; exit code 0 in $CODE when the plugin is listed by Adobe's installer
Function IsPanelInstalled
  nsExec::Exec 'cmd /c ""$UPIA" /list all | find /I "Digituva Kurgu""'
  Pop $CODE
FunctionEnd

Section "Kurulum"
  Call CheckPremiere
  Call CheckClaude
  ; left over from 1.1
  Delete "$INSTDIR\DigituvaKurgu-Claude.mcpb"
  Delete "$SMPROGRAMS\Digituva Kurgu\Claude bağlantısını kur.lnk"
  RMDir /r "$INSTDIR\app"
  SetOutPath "$INSTDIR\app"
  File /r "${APP}\*.*"
  SetOutPath "$INSTDIR"
  SetOverwrite on
  File "${SRC}\DigituvaKurgu-Premiere.ccx"
  File "/oname=DigituvaKurgu-Premiere-2.ccx" "${SRC}\yedek\DigituvaKurgu-Premiere-2.ccx"
  File "${SRC}\OKU.txt"
  File /r "${SRC}\lisanslar"
  WriteUninstaller "$INSTDIR\Kaldir.exe"
  CreateDirectory "$SMPROGRAMS\Digituva Kurgu"
  CreateShortcut "$SMPROGRAMS\Digituva Kurgu\Premiere panelini kur.lnk" "$INSTDIR\DigituvaKurgu-Premiere.ccx"
  CreateShortcut "$SMPROGRAMS\Digituva Kurgu\Kullanım notları.lnk" "$INSTDIR\OKU.txt"
  CreateShortcut "$SMPROGRAMS\Digituva Kurgu\Kaldır.lnk" "$INSTDIR\Kaldir.exe"
  WriteRegStr HKCU "${UNKEY}" "DisplayName" "${NAME}"
  WriteRegStr HKCU "${UNKEY}" "DisplayVersion" "${VER}"
  WriteRegStr HKCU "${UNKEY}" "Publisher" "Digituva Yazılım"
  WriteRegStr HKCU "${UNKEY}" "URLInfoAbout" "https://github.com/digituvacom/digituva-kurgu"
  WriteRegStr HKCU "${UNKEY}" "UninstallString" '"$INSTDIR\Kaldir.exe"'
  WriteRegStr HKCU "${UNKEY}" "InstallLocation" "$INSTDIR"
  WriteRegDWORD HKCU "${UNKEY}" "NoModify" 1
  WriteRegDWORD HKCU "${UNKEY}" "NoRepair" 1

  DetailPrint "Claude bağlantısı kaydediliyor..."
  nsExec::ExecToLog '"$INSTDIR\app\node.exe" "$INSTDIR\app\claude-kaydi.mjs" ekle "$INSTDIR\app\node.exe" "$INSTDIR\app\server\src\index.mjs"'
  Pop $CODE
  StrCpy $DONE "1. Claude uygulamasını aç.$\r$\n$\r$\n2. Premiere Pro'da bir proje aç, sonra üst menüden Window > UXP Plugins > Digituva Kurgu panelini aç. Birkaç saniyede bağlanır.$\r$\n$\r$\n3. Claude'a şunu yaz:$\r$\nDigituva Kurgu bağlantısını kontrol et"
  ${If} $CODE == 4
    StrCpy $DONE "Claude masaüstü uygulaması bu bilgisayarda bulunamadı.$\r$\n$\r$\nclaude.com/download adresinden kur, bir kez aç ve hesabına gir. Sonra Claude'u kapatıp bu kurulumu yeniden çalıştır."
  ${ElseIf} $CODE != 0
    StrCpy $DONE "Claude'un ayar dosyası değiştirilemedi, bağlantı kurulamayabilir.$\r$\n$\r$\nKullanıcı klasöründeki DigituvaKurgu\kurulum-kaydi.txt dosyasını destek için gönder."
  ${EndIf}

  DetailPrint "Premiere paneli kuruluyor..."
  StrCpy $UPIA "$COMMONFILES64\Adobe\Adobe Desktop Common\RemoteComponents\UPI\UnifiedPluginInstallerAgent\UnifiedPluginInstallerAgent.exe"
  ${If} ${FileExists} "$UPIA"
    nsExec::ExecToLog '"$UPIA" /install "$INSTDIR\DigituvaKurgu-Premiere.ccx"'
    Pop $0
    Call IsPanelInstalled
    ${If} $CODE != 0
      nsExec::ExecToLog '"$UPIA" /install "$INSTDIR\DigituvaKurgu-Premiere-2.ccx"'
      Pop $0
      Call IsPanelInstalled
    ${EndIf}
  ${Else}
    StrCpy $CODE 1
  ${EndIf}
  ${If} $CODE == 0
    DetailPrint "Premiere paneli kuruldu."
  ${Else}
    DetailPrint "Panel otomatik kurulamadı, Creative Cloud açılıyor."
    ${IfNot} ${Silent}
      ClearErrors
      ExecShell "open" "$INSTDIR\DigituvaKurgu-Premiere.ccx"
      ${If} ${Errors}
        MessageBox MB_ICONEXCLAMATION "Adobe Creative Cloud bulunamadı. Creative Cloud'u ve Premiere Pro'yu kurduktan sonra Başlat menüsünden Digituva Kurgu > Premiere panelini kur seçeneğini aç."
      ${Else}
        MessageBox MB_ICONINFORMATION "Creative Cloud penceresi açılıyor. Orada Yükle (Install) düğmesine bas, bitince buraya dönüp Tamam'a bas."
      ${EndIf}
    ${EndIf}
  ${EndIf}
SectionEnd

Section "Uninstall"
  Call un.CheckPremiere
  Call un.CheckClaude
  nsExec::ExecToLog '"$INSTDIR\app\node.exe" "$INSTDIR\app\claude-kaydi.mjs" sil'
  Pop $0
  RMDir /r "$INSTDIR\app"
  StrCpy $UPIA "$COMMONFILES64\Adobe\Adobe Desktop Common\RemoteComponents\UPI\UnifiedPluginInstallerAgent\UnifiedPluginInstallerAgent.exe"
  ${If} ${FileExists} "$UPIA"
    nsExec::ExecToLog '"$UPIA" /remove "Digituva Kurgu"'
    Pop $0
  ${EndIf}
  Delete "$INSTDIR\DigituvaKurgu-Premiere.ccx"
  Delete "$INSTDIR\DigituvaKurgu-Premiere-2.ccx"
  Delete "$INSTDIR\OKU.txt"
  Delete "$INSTDIR\lisanslar\*.txt"
  RMDir "$INSTDIR\lisanslar"
  Delete "$INSTDIR\Kaldir.exe"
  RMDir "$INSTDIR"
  Delete "$SMPROGRAMS\Digituva Kurgu\*.lnk"
  RMDir "$SMPROGRAMS\Digituva Kurgu"
  DeleteRegKey HKCU "${UNKEY}"
  MessageBox MB_ICONINFORMATION "Kaldırıldı.$\r$\n$\r$\nKullanıcı klasöründeki DigituvaKurgu klasörüne dokunulmadı, çünkü eski projelerin oradaki yazı ve müzik dosyalarını kullanıyor olabilir." /SD IDOK
SectionEnd
