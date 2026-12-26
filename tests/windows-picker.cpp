// Exercise Explorer itself, including its event ordering. The modal dialog
// pumps timer messages on this STA, so no keyboard or UI focus is needed.
#include "../desktop/native/workspace.h"

static IFileOpenDialog* dialog;
static IShellItem* ordinary;
static IShellItem* paper;

static void CALLBACK navigate(HWND, UINT, UINT_PTR timer, DWORD) {
  static int tick = 0;
  if (++tick == 1) {
    dialog->SetFolder(ordinary);
  } else if (tick == 2) {
    ComPtr<IShellItem> folder;
    int order = 1;
    if (SUCCEEDED(dialog->GetFolder(&folder)) &&
        SUCCEEDED(folder->Compare(ordinary, SICHINT_CANONICAL, &order)) && order == 0)
      dialog->SetFolder(paper);
  } else if (tick == 10) {
    KillTimer(nullptr, timer);
    dialog->Close(E_FAIL);
  }
}

static int exercise(wchar_t** paths) {
  ComPtr<IFileOpenDialog> picker;
  ComPtr<IShellItem> parent, valid, fake, hidden;
  if (FAILED(CoCreateInstance(CLSID_FileOpenDialog, nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(&picker)))) return 2;
  if (FAILED(SHCreateItemFromParsingName(paths[1], nullptr, IID_PPV_ARGS(&parent))) ||
      FAILED(SHCreateItemFromParsingName(paths[2], nullptr, IID_PPV_ARGS(&valid))) ||
      FAILED(SHCreateItemFromParsingName(paths[3], nullptr, IID_PPV_ARGS(&fake))) ||
      FAILED(SHCreateItemFromParsingName(paths[4], nullptr, IID_PPV_ARGS(&hidden)))) return 3;
  if (!workspace(parent.Get()).empty() || !workspace(fake.Get()).empty() ||
      !workspace(hidden.Get()).empty() || workspace(valid.Get()).empty()) return 4;
  dialog = picker.Get();
  ordinary = parent.Get();
  paper = valid.Get();
  const UINT_PTR timer = SetTimer(nullptr, 0, 500, navigate);
  if (!timer) return 5;
  const int code = choose(nullptr, dialog);
  KillTimer(nullptr, timer);
  return code;
}

int wmain(int argc, wchar_t** argv) {
  if (argc != 5 || FAILED(CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED))) return 6;
  const int code = exercise(argv);
  CoUninitialize();
  return code;
}
