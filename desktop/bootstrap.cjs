const { app, Menu } = require('electron');
const path = require('node:path');
const fs = require('node:fs');

const root = app.isPackaged ? process.resourcesPath : path.dirname(__dirname);
const runtime = path.join(root, 'runtime');
const data = app.getPath('userData');
if (!fs.existsSync(path.join(runtime, 'template', '.zufe', 'lib.typ'))) {
  throw new Error('缺少论文运行环境。开发环境请运行 npm run prepare:runtime。');
}
process.env.ZUFE_RUNTIME = runtime;
process.env.ZUFE_DATA = data;
process.env.THEIA_CONFIG_DIR = path.join(data, 'workbench');
process.env.THEIA_DEFAULT_PLUGINS = 'local-dir:' + path.join(runtime, 'plugins');
delete process.env.THEIA_PLUGINS;
delete process.env.THEIA_PLUGIN_PATH;
if (app.isPackaged) delete process.env.ZUFE_FONT_PATH;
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
