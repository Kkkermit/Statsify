; Hooks into Tauri's NSIS installer (`bundle > windows > nsis > installerHooks` in tauri.conf.json).
;
; Tauri includes this file before it defines PRODUCTNAME and the rest, so keep everything inside the
; macros, which expand where its template inserts them.

; An update replaces Statsify.exe at the same path, and Explorer goes on drawing the icon it cached for
; that path (a blank one, if it looked meanwhile). SHCNE_ASSOCCHANGED (0x08000000) drops the cached
; icons. SHCNF_FLUSHNOWAIT (0x3000) doesn't wait for Explorer, so a hung one can't stall the installer.
!macro StatsifyRefreshShellIcons
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0x3000, p 0, p 0)'
!macroend

; After the files, the Start menu shortcut and, in silent and passive installs, the desktop shortcut.
!macro NSIS_HOOK_POSTINSTALL
  !insertmacro StatsifyRefreshShellIcons
!macroend

; The interactive installer makes the desktop shortcut later, on its finish page.
!macro NSIS_HOOK_PREFINISHPAGE
  !undef MUI_FINISHPAGE_SHOWREADME_FUNCTION
  !define MUI_FINISHPAGE_SHOWREADME_FUNCTION StatsifyCreateDesktopShortcut

  Function StatsifyCreateDesktopShortcut
    Call CreateOrUpdateDesktopShortcut
    !insertmacro StatsifyRefreshShellIcons
  FunctionEnd
!macroend
