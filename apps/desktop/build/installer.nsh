; Extra steps for electron-builder's Windows uninstaller. The app registers zamu:// links and Open at login
; itself, when it runs, and electron-updater keeps the last installer in its own folder, so the stock
; uninstaller knows none of them. Without this, Windows keeps a startup entry and a link handler that point
; at a deleted Zamu.exe, and the CLI's marker file keeps `zamu open` on zamu:// links.
;
; An update runs the old version's uninstaller too, with --updated. Nothing here may happen then.

!macro customUnInstall
  ${ifNot} ${isUpdated}
    Push $R0

    ; Open at login (Electron names the value after the app's AppUserModelID) and Windows' own switch for it.
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "${APP_ID}"
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run" "${APP_ID}"

    ; zamu:// links, unless another build of the app has taken them over.
    ReadRegStr $R0 HKCU "Software\Classes\zamu\shell\open\command" ""
    ${if} $R0 == '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" "%1"'
      DeleteRegKey HKCU "Software\Classes\zamu"
    ${endif}

    ; The updater's downloads (electron-builder's updaterCacheDirName).
    RMDir /r "$LOCALAPPDATA\${APP_PACKAGE_NAME}-updater"

    ; The marker file for `zamu open` (src/main/marker.ts). The CLI keeps its own files next to it.
    ReadEnvStr $R0 XDG_STATE_HOME
    ${if} $R0 == ""
      StrCpy $R0 "$PROFILE\.local\state"
    ${endif}
    Delete "$R0\zamu\desktop.json"

    Pop $R0
    ClearErrors
  ${endif}
!macroend
