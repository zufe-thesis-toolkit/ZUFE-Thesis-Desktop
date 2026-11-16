#!/usr/bin/env node
/** Verify pinned upstream checkouts, or fetch clean copies into a NEW temp directory.
 * Never overwrites .cache/upstream, vendor/, src/, resources/, or an existing checkout.
 * No branch updates, merges, resets, commits, or pushes are performed.
 */
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { access, mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

const run = promisify(execFile);
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const pins = [
  { name: 'typst-wysiwyg', repository: 'https://github.com/ortic/typst-wysiwyg.git', revision: '0464c04d70a360535703481fe0b97a21ff453708' },
  { name: 'dbv-typst-editor', repository: 'https://github.com/davidbuenov/dbv-typst-editor.git', revision: '575c8fb100679f2b95a970223393c7269091cf63' },
  { name: 'Oleafly', repository: 'https://github.com/Oleafly/Oleafly.git', revision: 'c7589760b1153d2ee6a5b92849a8538c1bf9790c' },
  { name: 'ZUFE-Thesis-Typst', repository: 'https://github.com/zufe-thesis-toolkit/ZUFE-Thesis-Typst.git', revision: '019b424a0509662f3e12fa2205864b195fb84d52' },
];
const oleaflySnapshots = [
  'src/components/layout/TopToolbar.tsx',
  'src/components/layout/top-toolbar.css',
  'src/components/layout/Sidebar.tsx',
  'src/components/layout/SidebarSection.tsx',
  'src/components/layout/HomeBrandButton.tsx',
  'src/components/ui/button.tsx',
  'src/components/ui/input.tsx',
  'src/components/ui/dialog.tsx',
  'src/styles/globals.css',
];

let fetchCopies = false;
let asJson = false;
let cacheRoot = join(root, '.cache/upstream');
let selected;
const args = process.argv.slice(2);
for (let i = 0; i < args.length; i++) {
  const flag = args[i];
  if (flag === '--fetch') fetchCopies = true;
  else if (flag === '--check') { /* Explicit form of the default read-only mode. */ }
  else if (flag === '--json') asJson = true;
  else if (flag === '--cache-root' || flag === '--only') {
    const value = args[++i];
    if (!value || value.startsWith('--')) throw new Error(`${flag} needs a value`);
    if (flag === '--cache-root') cacheRoot = resolve(value);
    else selected = value;
  } else if (flag === '--help' || flag === '-h') {
    console.log(`Usage: node scripts/sync-upstreams.mjs [--check | --fetch] [--only NAME] [--cache-root PATH] [--json]

Default: verify the four .cache/upstream Git checkouts and pinned source snapshots.
--fetch: fetch exact commits into a new system temporary directory, then verify them.
         Existing checkouts and application source files are never overwritten.
--only:  ${pins.map(pin => pin.name).join(' | ')}
--cache-root: directory containing existing named checkouts (check mode only).
--json: machine-readable result. A failed check sets exit status 1.

Fetched copies are left in the printed temporary directory for manual review.
This script does not apply upstream changes to the desktop application.`);
    process.exit(0);
  } else throw new Error(`Unknown option ${flag}`);
}
const chosen = selected ? pins.filter(pin => pin.name === selected) : pins;
if (!chosen.length) throw new Error(`Unknown upstream ${selected}`);
if (fetchCopies) cacheRoot = await mkdtemp(join(tmpdir(), 'zufe-upstreams-'));

async function git(path, ...gitArgs) {
  const result = await run('git', ['-C', path, ...gitArgs], {
    encoding: 'utf8', maxBuffer: 8 * 1024 * 1024, timeout: 180_000,
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
  });
  return result.stdout.trim();
}

async function sameFile(first, second) {
  const [a, b] = await Promise.all([readFile(first), readFile(second)]);
  assert(a.equals(b), `Pinned snapshot differs: ${second}`);
}

async function verifySnapshots(pin, checkout) {
  if (pin.name === 'Oleafly') {
    for (const path of oleaflySnapshots) await sameFile(join(checkout, path), join(root, 'vendor/oleafly', path));
    return { exactSnapshotFiles: oleaflySnapshots.length };
  }
  if (pin.name !== 'ZUFE-Thesis-Typst') return {};
  const template = join(root, 'resources/template');
  const manifest = JSON.parse(await readFile(join(template, 'source-lock.json'), 'utf8'));
  assert.equal(manifest.revision, pin.revision, 'Template manifest and script pins diverged');
  let unchangedFiles = 0;
  for (const [path, expected] of Object.entries(manifest.upstreamFiles)) {
    const original = await readFile(join(checkout, path));
    const hash = createHash('sha256').update(original).digest('hex');
    assert.equal(hash, expected, `Original template hash differs: ${path}`);
    await access(join(template, path));
    if (!manifest.modified.includes(path)) {
      await sameFile(join(checkout, path), join(template, path));
      unchangedFiles++;
    }
  }
  for (const path of manifest.added) await access(join(template, path));
  for (const patch of ['typst.patch', 'krilla.patch']) {
    await sameFile(join(checkout, '.docker/patches', patch), join(root, 'resources/typst-patches', patch));
  }
  return { templateSourceHashes: Object.keys(manifest.upstreamFiles).length, unchangedTemplateFiles: unchangedFiles, compilerPatches: 2 };
}

const results = await Promise.all(chosen.map(async pin => {
  const checkout = join(cacheRoot, pin.name);
  try {
    if (fetchCopies) {
      // mkdtemp allocated a unique parent; init never touches the cached clones.
      await run('git', ['init', '--quiet', checkout], { encoding: 'utf8' });
      await git(checkout, 'remote', 'add', 'origin', pin.repository);
      await git(checkout, 'fetch', '--quiet', '--depth', '1', 'origin', pin.revision);
      await git(checkout, 'checkout', '--quiet', '--detach', pin.revision);
    }
    const [head, remote, dirty] = await Promise.all([
      git(checkout, 'rev-parse', 'HEAD'),
      git(checkout, 'remote', 'get-url', 'origin'),
      git(checkout, 'status', '--porcelain', '--untracked-files=all'),
    ]);
    assert.equal(head, pin.revision, `${pin.name}: HEAD must match the full pinned commit`);
    assert.equal(remote.replace(/\.git$/, ''), pin.repository.replace(/\.git$/, ''), `${pin.name}: origin differs`);
    assert.equal(dirty, '', `${pin.name}: checkout has local changes; left untouched`);
    return { ...pin, checkout, ok: true, ...await verifySnapshots(pin, checkout) };
  } catch (error) {
    return { ...pin, checkout, ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}));

if (asJson) console.log(JSON.stringify({ mode: fetchCopies ? 'temporary-fetch' : 'check', directory: cacheRoot, results }, null, 2));
else {
  for (const result of results) {
    console.log(`${result.ok ? 'OK' : 'FAIL'} ${result.name} ${result.revision}`);
    if (!result.ok) console.log(`  ${result.error}`);
    else if (result.exactSnapshotFiles) console.log(`  ${result.exactSnapshotFiles} original Oleafly snapshots match byte for byte`);
    else if (result.templateSourceHashes) console.log(`  ${result.templateSourceHashes} template source hashes, ${result.unchangedTemplateFiles} unchanged files, ${result.compilerPatches} compiler patches verified`);
  }
  if (fetchCopies) console.log(`Fetched copies retained for review: ${cacheRoot}`);
  if (results.some(result => !result.ok) && !fetchCopies) console.log('No files changed. Use --fetch to inspect fresh pinned copies in a new temporary directory.');
}
if (results.some(result => !result.ok)) process.exitCode = 1;
