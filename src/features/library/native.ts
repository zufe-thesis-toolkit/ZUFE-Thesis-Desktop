import { invoke } from "@tauri-apps/api/core";
import type { ThesisSession } from "@/features/zufe/store";
export interface LibraryPaper {
  projectId: string;
  name: string;
  updatedAt: number;
}
export const listPapers = () => invoke<LibraryPaper[]>("zufe_project_list");
export async function importPaper(): Promise<ThesisSession | null> {
  const paths = await invoke<string[] | null>("pick_open_paths", {
    options: { title: "打开 ZUFE 论文文件夹", directory: true, multiple: false },
  });
  return paths?.[0] ? invoke<ThesisSession>("zufe_project_import", { directory: paths[0] }) : null;
}
