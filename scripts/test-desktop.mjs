// All destructive UI checks use this launcher. Always isolate userData,
// the service data directory and every file chosen through a native dialog.
import assert from 'node:assert/strict';
import { mkdir, realpath, readdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { _electron } from 'playwright-core';

const button = (scope, name) => scope.getByRole('button', { name, exact: true });

export async function focusManuscriptEnd(page, scope = page) {
  // Monaco moves .view-lines while scrolling and pins headings over the top
  // of the viewport. Click halfway down, near the left edge to avoid links.
  const viewport = scope.locator('.monaco-editor .editor-scrollable');
  await viewport.waitFor({ state: 'visible' });
  const y = await viewport.evaluate((el) => Math.floor(el.clientHeight / 2));
  await viewport.click({ position: { x: 12, y } });
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+ArrowDown' : 'Control+End');
}

export async function closeDesktop(app) {
  if (!app) return;
  await app.evaluate(({ app }) => app.exit(0)).catch(() => {});
  await app.close().catch(() => {});
}

export async function launchDesktop({ profile, executablePath, project, output, fontDir }) {
  let app;
  try {
    await mkdir(profile, { recursive: true });
    const env = { ...process.env, FRONTEND_CONNECTION_TIMEOUT: '0' };
    // Even in development, exercise the same settings UI used in a packaged app.
    delete env.ZUFE_FONT_PATH;
    app = await _electron.launch({
      executablePath,
      args: [...(executablePath ? [] : [resolve('desktop')]), '--user-data-dir=' + profile],
      env,
      timeout: 60_000,
    });
    const paths = await app.evaluate(
      ({ app, dialog, ipcMain, net }, { fontDir, project, output }) => {
        const request = net.fetch.bind(net);
        net.fetch = async (url, init) => {
          if (String(url).endsWith('/releases/latest/download/update.json'))
            return new Response('', { status: 503 });
          return request(url, init);
        };
        if (process.platform === 'win32') {
          ipcMain.removeHandler('zufe:workspace:choose');
          ipcMain.handle('zufe:workspace:choose', () => project);
        }
        dialog.showOpenDialog = async (...args) => {
          const { title, properties, filters } = args.at(-1);
          if (
            title === '打开 .zufe 论文工作区' &&
            (properties.join() !== 'openFile' || filters[0].extensions.join() !== 'zufe')
          )
            throw new Error('只能选择 .zufe 论文工作区。');
          const folder = title.includes('字体')
            ? fontDir
            : title === '打开 .zufe 论文工作区'
              ? project
              : undefined;
          return { canceled: !folder, filePaths: folder ? [folder] : [] };
        };
        dialog.showSaveDialog = async (...args) => {
          const { title, defaultPath, filters } = args.at(-1);
          if (title === '新建 .zufe 论文工作区') {
            if (!defaultPath.toLowerCase().endsWith('.zufe') || filters[0].extensions[0] !== 'zufe')
              throw new Error('工作区默认名称或类型不正确。');
            // Simulate deleting the suggested extension in the system dialog.
            return { canceled: false, filePath: project.slice(0, -5) };
          }
          const filePath = title === '导出 PDF' ? output : undefined;
          return { canceled: !filePath, filePath };
        };
        return [app.getPath('userData'), process.env.ZUFE_DATA];
      },
      { fontDir, project, output },
    );
    for (const path of paths) assert.equal(await realpath(path), await realpath(profile));

    const page = await app.firstWindow({ timeout: 60_000 });
    page.setDefaultTimeout(30_000);
    const errors = [];
    page.on('crash', () => errors.push('渲染进程已退出'));
    await app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0];
      win?.on('unresponsive', () => console.error('ZufeTestWindowUnresponsive'));
    });
    app.on('console', (message) => {
      if (message.text().includes('ZufeTestWindowUnresponsive')) errors.push('窗口失去响应');
    });
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (message) => {
      if (
        message.type() === 'error' &&
        /TypeError|ReferenceError|RangeError|Maximum update depth|Unhandled Promise|Uncaught/.test(message.text())
      )
        errors.push(message.text().slice(0, 300));
    });
    await button(page, '新建论文').first().waitFor();
    assert.equal(await page.getByRole('region', { name: '跟练引导' }).count(), 0);

    return { app, page, errors };
  } catch (error) {
    await closeDesktop(app);
    throw error;
  }
}
export async function checkFonts(page, profile, fontDir) {
  await button(page.getByRole('navigation', { name: '论文工具' }), '设置').click();
  const dialog = page.getByRole('dialog', { name: '设置' });
  await button(dialog, '论文字体').click();
  await dialog.getByText('SimSun', { exact: true }).waitFor();
  const rows = dialog.locator('.zt-fonts .zt-row');
  assert.equal(await rows.count(), 10);
  assert.equal(await button(rows, '下载').count(), 5);
  const builtins = rows.filter({ has: page.locator('[aria-label="已内置"]') });
  assert.equal(await builtins.count(), 5);
  assert.equal(await builtins.filter({ hasText: 'Times New Roman' }).count(), 1);
  assert.equal(await builtins.locator('button,select').count(), 0);
  const song = dialog.getByLabel('SimSun 字体来源');
  assert.match(await song.locator('option:checked').innerText(), /^自动（.+）$/);
  const choose = async (name) => {
    await song.selectOption(name);
    await song.locator('option:checked[value="' + name + '"]').waitFor({ state: 'attached' });
    assert.equal(await song.inputValue(), name);
  };
  if (process.env.ZUFE_TEST_FONT_DOWNLOAD === '1') {
    await button(dialog, '下载全部').click();
    const result = dialog.getByRole('status').or(dialog.getByRole('alert'));
    assert.match(await result.innerText({ timeout: 240000 }), /已启用下载版/);
    assert.equal(await rows.locator('option[value="downloaded"]:checked').count(), 5);
    assert.equal(await button(rows, '重新下载').count(), 5);
    await choose('auto');
    await choose('downloaded');
    console.log('PASS 五种中文字体下载与切换、五种内置字体锁定');
  }
  if (fontDir) {
    await button(dialog, '导入字体').click();
    const result = dialog.getByRole('status').or(dialog.getByRole('alert'));
    assert.equal(await result.innerText(), '已导入字体。');
    assert.ok((await readdir(join(profile, 'fonts'))).length, '应在临时用户目录中找到导入的字体');
  }
  const missing = await rows.filter({ has: page.locator('[aria-label="缺少"]') }).allTextContents();
  if (fontDir) assert.deepEqual(missing, [], '请检查 ZUFE_FONT_PATH 是否包含所有论文字体');
  for (const font of missing) assert.match(font, /下载/);
  await button(dialog, '关闭').click();
  return missing.length === 0;
}
