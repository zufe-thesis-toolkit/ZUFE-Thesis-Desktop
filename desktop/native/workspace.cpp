#include "workspace.h"

int wmain(int argc, wchar_t** argv) {
  if (argc != 2 || FAILED(CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED))) return 1;
  ComPtr<IFileOpenDialog> picker;
  int code = 1;
  if (SUCCEEDED(CoCreateInstance(CLSID_FileOpenDialog, nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(&picker)))) {
    code = choose(reinterpret_cast<HWND>(_wcstoui64(argv[1], nullptr, 10)), picker.Get());
    picker.Reset();
  }
  CoUninitialize();
  return code;
}
