; A second launch during an update must never force-close an editor.
!macro customCheckAppRunning
  Push $R0
  ${nsProcess::FindProcess} "${APP_EXECUTABLE_FILENAME}" $R0
  ${If} $R0 == 0
    Sleep 1500
    ${nsProcess::FindProcess} "${APP_EXECUTABLE_FILENAME}" $R0
    ${If} $R0 == 0
      MessageBox MB_ICONEXCLAMATION|MB_OK "请先保存论文并退出 ZUFE Thesis Desktop。" /SD IDOK
      SetErrorLevel 1
      Quit
    ${EndIf}
  ${EndIf}
  Pop $R0
!macroend
