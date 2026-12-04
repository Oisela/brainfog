; Puts the version into the title bar of the installer, so every page says what is being installed.
; The file name already carries it (Brainfog_<version>_x64-setup.exe, from the bundler).
;
; Tauri includes this file before its template defines ${VERSION}, and it offers no hook that runs
; when the installer opens. So the number is read at compile time from app/package.json, the one
; place it is kept. The template sets no Caption of its own.
!searchparse /file "${__FILEDIR__}\..\..\package.json" `"version": "` LERN_VERSION `"`
Caption "Brainfog ${LERN_VERSION} Setup"

; An AI client keeps lern-mcp.exe running, and the installer checks only for the app itself. A
; running file cannot be overwritten, but Windows lets it be renamed: the server goes on, its
; client gets the new one at the next start. If it still runs, what is left over goes next time.
!macro NSIS_HOOK_PREINSTALL
  Delete "$INSTDIR\lern-mcp.exe.alt"
  IfFileExists "$INSTDIR\lern-mcp.exe" 0 +2
    Rename "$INSTDIR\lern-mcp.exe" "$INSTDIR\lern-mcp.exe.alt"
!macroend

!macro NSIS_HOOK_POSTINSTALL
  Delete "$INSTDIR\lern-mcp.exe.alt"
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  Delete "$INSTDIR\lern-mcp.exe.alt"
!macroend
