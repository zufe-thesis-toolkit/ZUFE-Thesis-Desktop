// Dispatch the committed source only. The three native jobs share a GitHub
// run, never a dependency directory, app bundle or runtime.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { installer, sha256, targets } from './targets.mjs';

export async function buildAll(root, ref, run) {
  if (run('git', '--no-optional-locks', 'status', '--porcelain=v1', '--untracked-files=normal'))
    throw new Error('工作区有未提交的更改，请提交并推送后再构建。');
  const head = run('git', 'rev-parse', 'HEAD');
  ref ??= run('git', 'branch', '--show-current');
  if (!ref) throw new Error('请用 --ref 指定远程分支或标签。');

  const api = (path, ...args) => run('gh', 'api', 'repos/{owner}/{repo}/' + path, ...args);
  if (api('commits/' + encodeURIComponent(ref), '--jq', '.sha') !== head)
    throw new Error('远程分支或标签与本地 HEAD 不一致，请检查 --ref 和推送状态。');
  const { workflow_run_id: id, html_url } = JSON.parse(
    api(
      'actions/workflows/ci.yml/dispatches',
      '-H',
      'X-GitHub-Api-Version: 2026-03-10',
      '-X',
      'POST',
      '-f',
      'ref=' + ref,
      '-f',
      'inputs[expected_sha]=' + head,
    ),
  );
  if (!Number.isSafeInteger(id)) throw new Error('未收到构建编号，请到 GitHub Actions 查看。');
  console.log('正在构建', head, html_url);
  for (;;) {
    const { head_sha, status, conclusion } = JSON.parse(api('actions/runs/' + id));
    if (head_sha !== head) throw new Error('远程构建使用了其他提交。');
    if (status === 'completed') {
      if (conclusion !== 'success') throw new Error('构建未通过，请查看 ' + html_url);
      break;
    }
    await wait(15000);
  }

  const { version } = JSON.parse(readFileSync(join(root, 'desktop/package.json'), 'utf8'));
  const output = join(root, 'release/runs');
  mkdirSync(output, { recursive: true });
  const temp = mkdtempSync(join(output, '.pending-'));
  try {
    for (const target of Object.keys(targets)) {
      const dir = join(temp, target);
      const name = installer(target, version);
      run('gh', 'run', 'download', String(id), '--name', 'zufe-' + target, '--dir', dir);
      const path = join(dir, name);
      if (readFileSync(path + '.sha256', 'utf8').trim() !== (await sha256(path)) + '  ' + name)
        throw new Error('安装包校验失败 ' + name);
    }
    const result = join(output, String(id));
    renameSync(temp, result);
    return result;
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const { values } = parseArgs({ options: { ref: { type: 'string' } } });
  const run = (command, ...args) => execFileSync(command, args, { cwd: root, encoding: 'utf8' }).trim();
  buildAll(root, values.ref, run)
    .then(console.log)
    .catch((error) => {
      console.error(error.message);
      process.exitCode = 1;
    });
}
