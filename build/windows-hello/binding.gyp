{
  "targets": [{
    "target_name": "infinitykeys_hello",
    "sources": ["hello.cc"],
    "libraries": ["runtimeobject.lib", "user32.lib"],
    "defines": ["NOMINMAX", "WIN32_LEAN_AND_MEAN"],
    "msvs_settings": {
      "VCCLCompilerTool": {
        "ExceptionHandling": 1,
        "AdditionalOptions": ["/std:c++20", "/Zc:__cplusplus", "/bigobj", "/permissive-"]
      }
    }
  }]
}
