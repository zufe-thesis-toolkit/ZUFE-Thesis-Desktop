#!/usr/bin/env node
/** Build the exact native renderer used by the pinned ZUFE template. */
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync, existsSync, copyFileSync, chmodSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const cache = resolve(root, '.cache/toolchains');
const source = resolve(cache, 'typst-0.15.1+zufe.1');
const patchDir = resolve(root, 'resources/typst-patches');
const cargo = process.env.CARGO || 'cargo';
const rustc = process.env.RUSTC || 'rustc';
function run(program, args, cwd = root, env = {}) {
  const result = spawnSync(program, args, {
    cwd, stdio: 'inherit', env: { ...process.env, ...env },
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${program} failed (${result.status})`);
}
async function download(name, url, expected) {
  const destination = resolve(cache, name);
  if (!existsSync(destination)) {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`Download failed (${response.status}): ${url}`);
    writeFileSync(destination, Buffer.from(await response.arrayBuffer()));
  }
  const actual = createHash('sha256').update(readFileSync(destination)).digest('hex');
  if (actual !== expected) throw new Error(`Checksum mismatch for ${destination}; remove that cache file before retrying`);
  return destination;
}

mkdirSync(cache, { recursive: true });
const versionOutput = spawnSync(rustc, ['-vV'], { encoding: 'utf8' });
if (versionOutput.error || versionOutput.status !== 0) throw new Error('Install Rust first (rustup), then rerun npm run compiler:build');
const host = versionOutput.stdout.match(/^host: (.+)$/m)?.[1];
const target = process.env.TARGET || host;
if (!target) throw new Error('Could not determine the Rust target');
const typstArchive = await download('typst-0.15.1.tar.gz',
  'https://codeload.github.com/typst/typst/tar.gz/refs/tags/v0.15.1',
  'c07909e01a2a6941e52c9b616e48c209c755eed416d62bcf5583c37a4aca01a3');
const krillaArchive = await download('krilla-0.8.2.crate',
  'https://static.crates.io/crates/krilla/krilla-0.8.2.crate',
  '27da593198b20eeba65caeb73c2bbeec3e53ab08fa549898312ce81c4fce5e33');
const marker = resolve(source, '.zufe-patches-applied');
const patchFiles = ['typst.patch', 'krilla.patch', 'desktop-layout.patch', 'regex-source.patch', 'zufe-layout.rs', 'zufe-server.rs'];
const patchHash = createHash('sha256');
for (const name of patchFiles) patchHash.update(name).update(readFileSync(resolve(patchDir, name)));
const patchIdentity = patchHash.digest('hex');
if (!existsSync(marker) || readFileSync(marker, 'utf8').trim() !== patchIdentity) {
  mkdirSync(source, { recursive: true });
  run('tar', ['-xzf', typstArchive, '--strip-components=1', '-C', source]);
  const krilla = resolve(source, 'vendor/krilla');
  mkdirSync(krilla, { recursive: true });
  run('tar', ['-xzf', krillaArchive, '--strip-components=1', '-C', krilla]);
  run('git', ['apply', resolve(patchDir, 'typst.patch')], source);
  run('git', ['apply', '--directory=vendor/krilla', resolve(patchDir, 'krilla.patch')], source);
  run('git', ['apply', resolve(patchDir, 'desktop-layout.patch')], source);
  run('git', ['apply', resolve(patchDir, 'regex-source.patch')], source);
  copyFileSync(resolve(patchDir, 'zufe-layout.rs'), resolve(source, 'crates/typst-cli/src/zufe_layout.rs'));
  copyFileSync(resolve(patchDir, 'zufe-server.rs'), resolve(source, 'crates/typst-cli/src/zufe_server.rs'));
  writeFileSync(marker, `${patchIdentity}\n`);
}
run(cargo, ['build', '--release', '--locked', '-p', 'typst-cli', '--target', target], source, {
  TYPST_VERSION: '0.15.1+zufe.1', CARGO_PROFILE_RELEASE_LTO: 'false',
  CARGO_TARGET_DIR: resolve(source, 'target'),
  CARGO_PROFILE_RELEASE_CODEGEN_UNITS: '16', CARGO_BUILD_JOBS: process.env.CARGO_BUILD_JOBS || '4',
});
const extension = target.includes('windows') ? '.exe' : '';
const binaryDirectory = resolve(root, 'src-tauri/binaries');
mkdirSync(binaryDirectory, { recursive: true });
const binary = resolve(binaryDirectory, `zufe-typst-${target}${extension}`);
copyFileSync(resolve(source, 'target', target, 'release', `typst${extension}`), binary);
if (!extension) chmodSync(binary, 0o755);
console.log(`Built ${binary}`);
if (target === host) run(binary, ['--version']);
