{
  "targets": [{
    "target_name": "workspace",
    "type": "executable",
    "sources": ["workspace.cpp"],
    "defines": ["UNICODE", "_UNICODE"],
    "libraries": ["ole32.lib", "shell32.lib", "uuid.lib", "user32.lib"],
    "msvs_settings": {
      "VCCLCompilerTool": { "RuntimeLibrary": 0, "AdditionalOptions": ["/utf-8"] }
    }
  }]
}
