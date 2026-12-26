{
  "target_defaults": {
    "defines": ["UNICODE", "_UNICODE"],
    "libraries": ["ole32.lib", "shell32.lib", "uuid.lib", "user32.lib"],
    "msvs_settings": {
      "VCCLCompilerTool": { "RuntimeLibrary": 0, "AdditionalOptions": ["/utf-8"] }
    }
  },
  "targets": [
    {
      "target_name": "workspace",
      "type": "executable",
      "win_delay_load_hook": "false",
      "sources": ["workspace.cpp"]
    },
    {
      "target_name": "test-picker",
      "type": "executable",
      "win_delay_load_hook": "false",
      "sources": ["../../tests/windows-picker.cpp"]
    }
  ]
}
