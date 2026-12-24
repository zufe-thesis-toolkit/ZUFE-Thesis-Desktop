// Assemble redistribution notices offline after npm ci, prepare:native and prepare:runtime.
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const destination = join(root, 'runtime/licenses');
const read = (path) => readFileSync(join(root, path), 'utf8');
const lock = JSON.parse(read('package-lock.json')).packages;
const packages = new Map();
const native = new Set([
  'node_modules/@theia/ffmpeg',
  'node_modules/keytar',
  'node_modules/native-keymap',
  'node_modules/drivelist',
]);

// Some packages distribute only an SPDX identifier or put the license inside the README.
function supplement(name, path) {
  if (name.startsWith('@theia/')) return 'See current/theia-1.78.0/ for project notices and licenses.';
  if (name.startsWith('@lumino/')) return 'See current/lumino-LICENSE.';
  if (name.startsWith('@msgpackr-extract/')) return read('node_modules/msgpackr-extract/LICENSE');
  if (name.startsWith('@napi-rs/canvas-')) return read('node_modules/@napi-rs/canvas/LICENSE');
  if (name === 'fuzzy') return read('resources/licenses/current/fuzzy-LICENSE-MIT');
  if (name === '@tootallnate/once') return read('resources/licenses/current/once-LICENSE');
  if (name === 'resolve-package-path') return read('resources/licenses/current/resolve-package-path-LICENSE');
  if (name === 'font-awesome')
    return (
      'Font Awesome by Dave Gandy, https://fontawesome.io/\n' +
      'Font: current/OFL-1.1.txt. CSS, LESS and Sass: current/MIT.txt.'
    );
  if (name === 'use-composed-ref')
    return 'Andarist and contributors, https://github.com/Andarist/use-composed-ref\nSee current/MIT.txt.';
  if (existsSync(join(root, path, 'README.md'))) {
    const match = read(join(path, 'README.md')).match(
      /Copyright [^\n]+\n+Permission is hereby granted,[\s\S]+?DEALINGS IN THE SOFTWARE\./i,
    );
    if (match) return match[0].replaceAll('&lt;', '<').replaceAll('&gt;', '>');
  }
  return '';
}

function texts(path) {
  return readdirSync(join(root, path), { withFileTypes: true })
    .filter(
      (f) =>
        f.isFile() &&
        /^(licen[sc]e|notice|copyright|copying|third[-_ ]?party[-_ ]?notices?|unlicense)/i.test(f.name),
    )
    .map((f) => f.name)
    .sort()
    .map((name) => name + '\n\n' + read(join(path, name)));
}

for (const [path, entry] of Object.entries(lock)) {
  if (!path.includes('node_modules/') || entry.link || (entry.dev && !native.has(path))) continue;
  if (entry.optional && !existsSync(join(root, path, 'package.json'))) continue;
  const { name, version, license, licenses } = JSON.parse(read(join(path, 'package.json')));
  if (version !== entry.version) throw new Error('Installed version differs from package-lock.json for ' + path);
  const id = name + '@' + version;
  if (packages.has(id)) continue;
  const files = texts(path);
  if (name === 'pdfjs-dist') files.push(...texts(join(path, 'standard_fonts')), ...texts(join(path, 'wasm')));
  const notice = files.join('\n\n') || supplement(name, path);
  if (!notice) console.warn('Review missing package license text: ' + id);
  const terms = license ?? licenses?.map((item) => item.type).join(' OR ') ?? 'See package metadata';
  packages.set(id, [id, terms, 'https://www.npmjs.com/package/' + name + '/v/' + version, '', notice].join('\n'));
}

mkdirSync(destination, { recursive: true });
for (const path of [
  'LICENSE',
  '.github/NOTICE',
  '.github/THIRD_PARTY_NOTICES.md',
  'resources/licenses/current',
  'resources/licenses/krilla-Apache-2.0.txt',
  'resources/licenses/krilla-ICC-LICENSE.txt',
  'resources/licenses/krilla-MIT.txt',
  'resources/licenses/krilla-NOTICE.md',
  'node_modules/electron/dist/LICENSE',
  'node_modules/electron/dist/LICENSES.chromium.html',
  'runtime/typst/LICENSE',
  'runtime/typst/NOTICE',
  'runtime/tinymist/LICENSE.txt',
  'runtime/template/LICENSE',
  'runtime/template/LICENSE-MIT',
  'runtime/template/.zufe/SOURCES.md',
]) {
  const dest = path
    .replace(/^(?:\.github|resources\/licenses)\//, '')
    .replace(/^node_modules\/electron\/dist\//, 'electron/')
    .replace(/^runtime\//, '');
  cpSync(join(root, path), join(destination, dest), { recursive: true });
}
const report = [...packages.keys()]
  .sort()
  .map((id) => packages.get(id))
  .join('\n\n' + '='.repeat(72) + '\n\n');
writeFileSync(join(destination, 'npm.txt'), report + '\n');
console.log('Collected notices for ' + packages.size + ' installed runtime packages, Electron and native tools.');
