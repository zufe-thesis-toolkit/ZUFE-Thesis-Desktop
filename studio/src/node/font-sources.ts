import { copyFile, link, mkdir, readFile, symlink } from 'node:fs/promises';
import { basename, isAbsolute, join } from 'node:path';
import type { Font, FontSource } from '../common/protocol';
import { atomicWrite } from './files';

export const families = [
  'SimSun',
  'SimHei',
  'KaiTi',
  'FangSong',
  'LiSu',
  'Times New Roman',
  'Latin Modern Math',
  'Latin Modern Mono 9',
  'Latin Modern Mono 12',
  'Latin Modern Sans',
];
const priority: FontSource[] = ['project', 'imported', 'system', 'downloaded'];
export const isBundled = (name: string) => name === 'Times New Roman' || name.startsWith('Latin Modern ');
export type Preferences = Partial<Record<string, FontSource>>;
interface Face {
  family: string;
  path: string;
  variant: string;
}
export interface LocatedFace extends Face {
  source: FontSource;
}

// A family is available only if one source alone supplies every required face.
export function chooseFonts(faces: LocatedFace[], preferences: Preferences, packaged = false) {
  const files = new Set<string>();
  const fonts: Font[] = families.map((name) => {
    const variants =
      name === 'Times New Roman' ? ['Normal400', 'Normal700', 'Italic400', 'Italic700'] : ['Normal400'];
    const family = faces.filter((f) => f.family === name);
    // A damaged bundle must never silently pick up a different system face.
    const locked = isBundled(name) && (packaged || family.some((f) => f.source === 'bundled'));
    const allowed: FontSource[] = locked ? ['bundled'] : priority;
    const sources = allowed.filter((source) =>
      variants.every((variant) => family.some((f) => f.source === source && f.variant === variant)),
    );
    const preference = locked ? undefined : preferences[name];
    const selected: FontSource | undefined =
      preference && sources.includes(preference) ? preference : sources.at(0);
    if (selected) {
      for (const variant of variants)
        files.add(family.find((face) => face.source === selected && face.variant === variant)!.path);
    }
    return {
      name,
      available: !!selected,
      bundled: locked,
      optional: name === 'Latin Modern Sans',
      sources,
      selected,
      preference,
    };
  });
  return { fonts, files: [...files] };
}

export function parseFaces(output: string): Face[] {
  const result: Face[] = [];
  let family = '',
    path = '';
  for (const line of output.split(/\r?\n/)) {
    if (/^\S/.test(line)) family = line.trim();
    const file = /^  [├└] (.+?)(?: \(Variable\))?$/.exec(line);
    if (file) path = file[1];
    const style = /Style: (\w+), Weight: (\d+)/.exec(line);
    if (style && families.includes(family) && isAbsolute(path))
      result.push({ family, path, variant: style[1] + style[2] });
  }
  return result;
}

export async function preferences(data: string): Promise<Preferences> {
  const prefs: Preferences = {};
  try {
    const raw = JSON.parse(await readFile(join(data, 'font-sources.json'), 'utf8'));
    for (const name of families) if (priority.includes(raw?.[name])) prefs[name] = raw[name];
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error;
  }
  return prefs;
}

export async function savePreferences(data: string, prefs: Preferences) {
  await mkdir(data, { recursive: true, mode: 0o700 });
  await atomicWrite(join(data, 'font-sources.json'), JSON.stringify(prefs));
}

// Typst accepts directories, not individual font files. Expose just the
// chosen faces outside the manuscript root so two fonts from the same
// directory can use different sources. No administrator rights required.
export async function stageFaces(directory: string, files: string[]) {
  await mkdir(directory, { mode: 0o700 });
  for (const [index, file] of files.entries()) {
    const folder = join(directory, String(index).padStart(2, '0'));
    await mkdir(folder, { mode: 0o700 });
    const destination = join(folder, basename(file));
    if (process.platform === 'win32') {
      // Some system folders or cross-volume paths cannot be hard-linked.
      await link(file, destination).catch(() => copyFile(file, destination));
    } else await symlink(file, destination);
  }
}
