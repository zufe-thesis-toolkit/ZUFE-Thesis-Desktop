import { requestThesisDialog, useThesisStore } from "@/features/zufe/store";
import { useFilesStore } from "@/store/files";
import { logError } from "@/lib/log";

export function openTypstExport(): void {
  if (useThesisStore.getState().session?.projectId === useFilesStore.getState().projectId) { requestThesisDialog("export"); return; }
  void import("./TypstExportDialog")
    .then((module) => module.showTypstExportDialog())
    .catch((error: unknown) => logError("open Typst export", error));
}
