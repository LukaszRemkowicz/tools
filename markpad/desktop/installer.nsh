# Markpad is never killed by its installer or uninstaller: unsaved text would be lost. The user closes it, or nothing happens.
# UTF-8 with BOM for the Polish text.
!macro customCheckAppRunning
  markpad_check:
  nsExec::Exec `"$CmdPath" /C tasklist /FI "USERNAME eq %USERNAME%" /FI "IMAGENAME eq ${APP_EXECUTABLE_FILENAME}" /FO CSV /NH | "$SYSDIR\findstr.exe" /B /I /C:"\"${APP_EXECUTABLE_FILENAME}\""`
  Pop $R0
  ${if} $R0 == "0"
    ${if} ${Silent}
      SetErrorLevel 2
      Quit
    ${endIf}
    ${if} $LANGUAGE == 1045
      MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "Markpad jest otwarty. Zapisz pracę i zamknij go, a potem kliknij „Ponów próbę”." IDRETRY markpad_check
    ${else}
      MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "Markpad is open. Save your work and close it, then click Retry." IDRETRY markpad_check
    ${endIf}
    SetErrorLevel 2
    Quit
  ${endIf}
!macroend
