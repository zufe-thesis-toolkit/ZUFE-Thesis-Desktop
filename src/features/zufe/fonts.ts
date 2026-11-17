import { invoke } from "@tauri-apps/api/core";

interface NativeFontFace { family: string; bytesBase64: string; style: string; weight: number }
let owner: string | null = null;
let generation = 0;
let installed: FontFace[] = [];

/** Uses the same selected font files as the compiler, only in the thesis surface. */
export async function refreshThesisFonts(projectId: string): Promise<void> {
  owner = projectId;
  const request = ++generation;
  const descriptions = await invoke<NativeFontFace[]>("zufe_font_faces", { projectId });
  if (generation !== request || owner !== projectId) return;
  const loaded = await Promise.all(descriptions.map(async description => {
    const binary = atob(description.bytesBase64);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
    const font = new FontFace(`ZUFE ${description.family}`, bytes.buffer, { style: description.style, weight: String(description.weight) });
    await font.load();
    return font;
  }));
  if (generation !== request || owner !== projectId) return;
  for (const font of installed) document.fonts.delete(font);
  for (const font of loaded) document.fonts.add(font);
  installed = loaded;
}

export function releaseThesisFonts(projectId: string): void {
  if (owner !== projectId) return;
  generation++;
  owner = null;
  for (const font of installed) document.fonts.delete(font);
  installed = [];
}
