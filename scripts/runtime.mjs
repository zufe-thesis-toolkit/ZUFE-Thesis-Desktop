// Only the build machine downloads the pinned runtime. Student projects
// cannot change the compiler or preview server.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { basename, join } from 'node:path';
import {
  chmodSync,
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
} from 'node:fs';
import { fileURLToPath } from 'node:url';
import { checkRuntime, hostTarget } from './targets.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const platform = hostTarget();
const lock = JSON.parse(readFileSync(new URL('./runtime-lock.json', import.meta.url)));
const manifest = lock[platform];

const windows = process.platform === 'win32';
const cache = join(root, '.cache', 'runtime');
const destination = join(root, 'runtime');
mkdirSync(cache, { recursive: true });
const build = mkdtempSync(join(root, '.cache', 'runtime-'));

function download({ url, checksum }) {
  const file = join(cache, basename(url));
  const valid = (path) =>
    existsSync(path) && createHash('sha256').update(readFileSync(path)).digest('hex') === checksum;
  if (!valid(file)) {
    const partial = join(build, basename(file) + '.part');
    execFileSync(
      windows ? 'curl.exe' : 'curl',
      ['-fSL', '--retry', '3', '--proto', '=https', '-o', partial, url],
      { stdio: 'inherit' },
    );
    if (!valid(partial)) throw new Error('下载校验失败 ' + basename(file));
    renameSync(partial, file);
  }
  return file;
}

function unpack(asset, dir, extra = []) {
  mkdirSync(dir, { recursive: true });
  // Both platforms ship bsdtar, which also reads .zip and .vsix archives.
  execFileSync(windows ? 'tar.exe' : 'tar', ['-xf', download(asset), '-C', dir, ...extra]);
}

try {
  const packages = join(build, 'font-packages');
  mkdirSync(packages);
  // Preserve the original distributions including their full manifests and license texts.
  for (const item of Object.values(lock.fonts)) copyFileSync(download(item), join(packages, basename(item.url)));
  copyFileSync(join(root, 'resources/licenses/current/corefonts.txt'), join(packages, 'corefonts.txt'));
  const fonts = join(build, 'fonts');
  unpack(lock.fonts.lm, fonts, [
    'lm/fonts/opentype/public/lm/lmmono9-regular.otf',
    'lm/fonts/opentype/public/lm/lmmono12-regular.otf',
    'lm/fonts/opentype/public/lm/lmsans10-regular.otf',
    'lm/doc/fonts/lm/GUST-FONT-LICENSE.TXT',
  ]);
  unpack(lock.fonts.math, fonts, ['lm-math/opentype/latinmodern-math.otf', 'lm-math/doc/GUST-FONT-LICENSE.txt']);
  unpack(manifest.typst, join(build, 'typst'), ['--strip-components', '1']);
  const exe = windows ? '.exe' : '';
  // The preview server uses stdio directly. No VS Code extension host or webviews are needed.
  const server = join(build, 'tinymist');
  unpack(manifest.tinymist, server, [
    '--strip-components',
    '1',
    'extension/out/tinymist' + exe,
    'extension/LICENSE.txt',
  ]);
  const tinymist = join(server, 'out', 'tinymist' + exe);
  const typst = join(build, 'typst', 'typst' + exe);
  if (!windows) chmodSync(tinymist, 0o755);
  checkRuntime(build, platform);
  for (const [binary, version] of [
    [typst, '0.15.1'],
    [tinymist, '0.15.14'],
  ]) {
    if (!existsSync(binary)) throw new Error('缺少运行组件 ' + binary);
    const id = execFileSync(binary, ['--version'], { encoding: 'utf8' }).split('\n')[0];
    if (!id.includes(version)) throw new Error('运行组件版本错误 ' + id);
    console.log(id);
  }
  cpSync(join(root, 'resources', 'template'), join(build, 'template'), {
    recursive: true,
    filter: (path) => !['fonts', '.DS_Store', '__pycache__'].includes(basename(path)),
  });
  const previous = build + '-previous';
  if (existsSync(destination)) renameSync(destination, previous);
  try {
    renameSync(build, destination);
  } catch (error) {
    if (existsSync(previous)) renameSync(previous, destination);
    throw error;
  }
  rmSync(previous, { recursive: true, force: true });
} finally {
  rmSync(build, { recursive: true, force: true });
}
