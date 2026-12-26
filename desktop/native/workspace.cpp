// Let Explorer navigate folders normally, stopping only at the boundary
// of a .zufe workspace. The backend still verifies the chosen directory.
#include <windows.h>
#include <shobjidl.h>
#include <wrl.h>
#include <string>

using namespace Microsoft::WRL;

static std::wstring workspace(IShellItem* item) {
  SFGAOF flags = 0;
  if (!item || FAILED(item->GetAttributes(SFGAO_FOLDER, &flags)) || !(flags & SFGAO_FOLDER)) return {};
  PWSTR path = nullptr;
  if (FAILED(item->GetDisplayName(SIGDN_FILESYSPATH, &path))) return {};
  std::wstring result(path);
  CoTaskMemFree(path);
  const auto start = result.find_last_of(L"\\/") + 1;
  if (result.size() - start <= 5 || _wcsicmp(result.c_str() + result.size() - 5, L".zufe")) return {};
  return result;
}

class WorkspaceEvents final : public RuntimeClass<RuntimeClassFlags<ClassicCom>, IFileDialogEvents> {
public:
  std::wstring selected;
  HRESULT STDMETHODCALLTYPE OnFolderChanging(IFileDialog* dialog, IShellItem* folder) override {
    const auto path = workspace(folder);
    if (path.empty()) return S_OK;
    selected = path;
    dialog->Close(S_OK);
    return E_ABORT;
  }
  HRESULT STDMETHODCALLTYPE OnFileOk(IFileDialog* dialog) override {
    ComPtr<IShellItem> current;
    if (FAILED(dialog->GetCurrentSelection(&current))) return S_FALSE;
    selected = workspace(current.Get());
    return selected.empty() ? S_FALSE : S_OK;
  }
  HRESULT STDMETHODCALLTYPE OnFolderChange(IFileDialog*) override { return S_OK; }
  HRESULT STDMETHODCALLTYPE OnSelectionChange(IFileDialog*) override { return S_OK; }
  HRESULT STDMETHODCALLTYPE OnTypeChange(IFileDialog*) override { return S_OK; }
  HRESULT STDMETHODCALLTYPE OnShareViolation(IFileDialog*, IShellItem*, FDE_SHAREVIOLATION_RESPONSE* response) override {
    *response = FDESVR_DEFAULT;
    return S_OK;
  }
  HRESULT STDMETHODCALLTYPE OnOverwrite(IFileDialog*, IShellItem*, FDE_OVERWRITE_RESPONSE* response) override {
    *response = FDEOR_DEFAULT;
    return S_OK;
  }
};

static int choose(HWND owner) {
  ComPtr<IFileOpenDialog> picker;
  if (FAILED(CoCreateInstance(CLSID_FileOpenDialog, nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(&picker)))) return 1;
  COMDLG_FILTERSPEC filter = {L"ZUFE 论文工作区", L"*.zufe"};
  FILEOPENDIALOGOPTIONS options;
  if (FAILED(picker->GetOptions(&options)) ||
      FAILED(picker->SetOptions(options | FOS_FORCEFILESYSTEM | FOS_NOCHANGEDIR | FOS_DONTADDTORECENT)) ||
      FAILED(picker->SetTitle(L"打开 .zufe 论文工作区")) ||
      FAILED(picker->SetFileTypes(1, &filter))) return 1;
  auto events = Make<WorkspaceEvents>();
  DWORD cookie;
  if (!events || FAILED(picker->Advise(events.Get(), &cookie))) return 1;
  const HRESULT result = picker->Show(owner);
  picker->Unadvise(cookie);
  if (result == HRESULT_FROM_WIN32(ERROR_CANCELLED)) return 0;
  if (FAILED(result) || events->selected.empty()) return 1;
  const DWORD bytes = static_cast<DWORD>(events->selected.size() * sizeof(wchar_t));
  DWORD written = 0;
  return WriteFile(GetStdHandle(STD_OUTPUT_HANDLE), events->selected.data(), bytes, &written, nullptr) && written == bytes ? 0 : 1;
}

int wmain(int argc, wchar_t** argv) {
  if (argc != 2 || FAILED(CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED))) return 1;
  const int code = choose(reinterpret_cast<HWND>(_wcstoui64(argv[1], nullptr, 10)));
  CoUninitialize();
  return code;
}
