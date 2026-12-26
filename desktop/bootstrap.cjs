const { app, BrowserWindow, Menu, dialog, ipcMain, net, shell } = require('electron');
const { createUpdater } = require('./update/index.cjs');
const { fileURLToPath } = require('node:url');
const path = require('node:path');
const fs = require('node:fs');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');

const root = app.isPackaged ? process.resourcesPath : path.dirname(__dirname);
const runtime = path.join(root, 'runtime');
const data = app.getPath('userData');
if (!fs.existsSync(path.join(runtime, 'template', '.zufe', 'lib.typ'))) {
  throw new Error('缺少论文运行环境。开发环境请运行 npm run prepare:runtime。');
}
process.env.ZUFE_RUNTIME = runtime;
process.env.ZUFE_DATA = data;
process.env.THEIA_CONFIG_DIR = path.join(data, 'workbench');
if (app.isPackaged) {
  delete process.env.ZUFE_FONT_PATH;
  process.env.ZUFE_INSTALL_DIR =
    process.platform === 'darwin' ? path.dirname(path.dirname(root)) : path.dirname(process.execPath);
}

// Only the window that chose this destination can act on its most recent PDF.
// Never forward arbitrary renderer paths, URLs or shell commands to the OS.
const destinations = new WeakMap();
function isWorkspace({ sender, senderFrame }) {
  return (
    senderFrame &&
    senderFrame === sender.mainFrame &&
    senderFrame.url.startsWith('file:') &&
    path.relative(__dirname, fileURLToPath(senderFrame.url)) === path.join('lib', 'frontend', 'index.html')
  );
}

// Finder treats a registered .zufe package as one document. Windows uses
// Explorer's native file dialog with a folder navigation event sink.
ipcMain.handle('zufe:workspace:choose', async (event) => {
  if (!isWorkspace(event)) return;
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win) return;
  if (process.platform === 'win32') {
    const helper = path.join(__dirname, app.isPackaged ? 'workspace.exe' : 'native/build/Release/workspace.exe');
    const owner = win.getNativeWindowHandle().readBigUInt64LE().toString();
    const { stdout } = await promisify(execFile)(helper, [owner], { encoding: 'buffer', windowsHide: true });
    return stdout.toString('utf16le') || undefined;
  }
  const { canceled, filePaths } = await dialog.showOpenDialog(win, {
    title: '打开 .zufe 论文工作区',
    buttonLabel: '打开',
    properties: ['openFile'],
    filters: [{ name: 'ZUFE 论文工作区', extensions: ['zufe'] }],
  });
  if (!canceled) return filePaths[0];
});

// Theia acquires the single-instance lock before opening the first editor.
// Never run an installer while windows are open or a draft write can veto quit.
let updater;
let cleanExit = false;
let crashed = false;
function startUpdates() {
  if (updater || !app.isPackaged || !app.hasSingleInstanceLock()) return;
  updater = createUpdater({
    root: process.env.ZUFE_INSTALL_DIR,
    cache: path.join(data, 'desktop-updates'),
    current: app.getVersion(),
    target: process.platform + '-' + process.arch,
    request: (url, init) => net.fetch(url, init),
  });
  void updater.check();
  setInterval(() => void updater.check(), 12 * 60 * 60 * 1000).unref();
}
app.on('render-process-gone', (_event, _contents, details) => {
  if (details.reason !== 'clean-exit') crashed = true;
});
app.on('will-quit', (event) => {
  const pending = updater?.staging();
  if (pending && !crashed) {
    event.preventDefault();
    void pending.then(() => app.quit());
    return;
  }
  cleanExit = true;
});
app.on('quit', (_event, code) => updater?.quit(code === 0 && cleanExit && !crashed));
ipcMain.handle('zufe:update:status', (event, manual) => {
  if (!isWorkspace(event) || !updater) return { status: 'disabled' };
  if (manual === true) void updater.check();
  return updater.state();
});

let pendingWorkspace;
let recipient;
app.on('open-file', (event, file) => {
  event.preventDefault();
  if (!path.isAbsolute(file) || path.extname(file).toLowerCase() !== '.zufe') return;
  if (!recipient || recipient.isDestroyed() || recipient.isLoading()) pendingWorkspace = file;
  else recipient.send('zufe:workspace:open', file);
});
ipcMain.on('zufe:workspace:ready', (event) => {
  if (!isWorkspace(event)) return;
  recipient = event.sender;
  startUpdates();
  if (pendingWorkspace) recipient.send('zufe:workspace:open', pendingWorkspace);
  pendingWorkspace = undefined;
});

ipcMain.handle('zufe:pdf:choose', async (event, name) => {
  if (!isWorkspace(event) || typeof name !== 'string') return;
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win) return;
  destinations.delete(event.sender);
  const { canceled, filePath } = await dialog.showSaveDialog(win, {
    title: '导出 PDF',
    buttonLabel: '导出',
    defaultPath: path.basename(name),
    filters: [{ name: 'PDF', extensions: ['pdf'] }],
  });
  if (canceled || !filePath) return;
  // The export service reports invalid names in the editor, before writing.
  if (path.isAbsolute(filePath) && path.extname(filePath).toLowerCase() === '.pdf') {
    destinations.set(event.sender, filePath);
  }
  return filePath;
});

ipcMain.handle('zufe:pdf:action', async (event, file, action) => {
  if (
    !isWorkspace(event) ||
    !file ||
    file !== destinations.get(event.sender) ||
    (action !== 'open' && action !== 'reveal')
  ) {
    return '请重新导出 PDF 后再试。';
  }
  try {
    if (!(await fs.promises.lstat(file)).isFile()) return '导出位置的文件已更改，请重新导出 PDF。';
    if (action === 'reveal') shell.showItemInFolder(file);
    else if (await shell.openPath(file)) return '无法打开 PDF。请尝试使用其他 PDF 阅读器。';
  } catch (error) {
    if (error.code === 'ENOENT') return '找不到导出的 PDF。文件可能已移动或删除。';
    return '无法访问导出的 PDF。请检查文件权限。';
  }
});

app.whenReady().then(() => {
  const mac = process.platform === 'darwin';
  Menu.setApplicationMenu(
    mac
      ? Menu.buildFromTemplate([
          {
            label: app.name,
            submenu: [
              { role: 'about', label: '关于 ZUFE Thesis Desktop' },
              { type: 'separator' },
              { role: 'hide', label: '隐藏' },
              { role: 'quit', label: '退出' },
            ],
          },
          {
            label: '编辑',
            submenu: [
              { role: 'undo', label: '撤销' },
              { role: 'redo', label: '重做' },
              { type: 'separator' },
              { role: 'cut', label: '剪切' },
              { role: 'copy', label: '复制' },
              { role: 'paste', label: '粘贴' },
              { role: 'selectAll', label: '全选' },
            ],
          },
          {
            label: '窗口',
            submenu: [
              { role: 'minimize', label: '最小化' },
              { role: 'togglefullscreen', label: '切换全屏' },
              { role: 'close', label: '关闭窗口', accelerator: 'Cmd+Shift+W' },
            ],
          },
        ])
      : null,
  );
});
app.on('browser-window-created', (_, win) => {
  win.on('page-title-updated', (event) => event.preventDefault());
  win.setTitle('ZUFE Thesis Desktop');
});
void import('./lib/backend/electron-main.js');
