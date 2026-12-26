{
  "target_defaults": {
    "type": "executable",
    "defines": ["UNICODE", "_UNICODE"],
    "libraries": ["ole32.lib", "shell32.lib", "uuid.lib", "user32.lib"],
    "msvs_settings": {
      "VCCLCompilerTool": { "RuntimeLibrary": 0, "AdditionalOptions": ["/utf-8"] }
    }
  },
  "targets": [
    { "target_name": "workspace", "sources": ["workspace.cpp"] },
    { "target_name": "test-picker", "sources": ["../../tests/windows-picker.cpp"] }
  ]
}
