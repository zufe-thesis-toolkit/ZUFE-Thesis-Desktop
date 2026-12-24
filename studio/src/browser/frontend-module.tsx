import { ConsoleLogger, ILoggerServer, LogLevel } from '@theia/core/lib/common/logger-protocol';
import { ContainerModule, injectable } from '@theia/core/shared/inversify';
import { FilterContribution, type ContributionFilterRegistry } from '@theia/core/lib/common';
import {
  FrontendApplicationContribution,
  KeybindingContribution,
  QuickAccessContribution,
  WebSocketConnectionProvider,
} from '@theia/core/lib/browser';
import { ElectronMenuContribution } from '@theia/core/lib/electron-browser/menu/electron-menu-contribution';
import { ElectronMainMenuFactory } from '@theia/core/lib/electron-browser/menu/electron-main-menu-factory';
import type {} from '@theia/filesystem/lib/electron-common/electron-api';
import type {} from '@theia/core/lib/electron-common/electron-api';
import { createRoot } from 'react-dom/client';
import { SERVICE_PATH, type Dialogs, type ThesisService } from '../common/protocol';
import { Workspace } from './Workspace';
import { projectClient } from './project-client';
import '../../src/browser/host.css';

const dialogs: Dialogs = {
  async folder(title) {
    const paths = await window.electronTheiaFilesystem.showOpenDialog({
      title,
      path: '',
      openFolders: true,
      modal: true,
      buttonLabel: '选择',
    });
    return paths?.[0];
  },
  async save(title, name) {
    const pdf = /\.pdf$/i.test(name);
    return window.electronTheiaFilesystem.showSaveDialog({
      title,
      path: name,
      modal: true,
      buttonLabel: pdf ? '导出' : '创建',
      filters: pdf ? [{ name: 'PDF', extensions: ['pdf'] }] : undefined,
    });
  },
};

// Keep the native menu from desktop/bootstrap.cjs across Theia keybinding changes.
@injectable()
class WritingMenuFactory extends ElectronMainMenuFactory {
  override doSetMenuBar(): void {}
}
export default new ContainerModule((bind, _unbind, _isBound, rebind) => {
  // Theia normally mirrors every console message to the backend over RPC,
  // including its own socket-disconnect messages. Keep renderer logs local.
  const levels = new Map<string, number>();
  rebind(ILoggerServer).toConstantValue({
    async log(name, level, message, params) {
      ConsoleLogger.log(name, level, message, params);
    },
    async getLogLevel(name) {
      return levels.get(name) ?? LogLevel.INFO;
    },
    async setLogLevel(name, level) {
      levels.set(name, level);
    },
    async child() {},
    setClient() {},
    dispose() {
      levels.clear();
    },
  } satisfies ILoggerServer);
  rebind(ElectronMainMenuFactory).to(WritingMenuFactory).inSingletonScope();
  // Retain Theia's editor services and IPC without generic IDE shortcuts.
  bind(FilterContribution).toConstantValue({
    registerContributionFilters(registry: ContributionFilterRegistry) {
      registry.addFilters([KeybindingContribution, QuickAccessContribution], [() => false]);
      registry.addFilters(
        [FrontendApplicationContribution],
        [(item) => !(item instanceof ElectronMenuContribution)],
      );
    },
  });
  bind(FrontendApplicationContribution)
    .toDynamicValue(({ container }) => {
      const remote = WebSocketConnectionProvider.createProxy<ThesisService>(container, SERVICE_PATH);
      const service = projectClient(remote, remote.onDidOpenConnection);
      let dirty = false,
        flush = async () => {};
      // The preview service owns the only live Tinymist document.
      return {
        onDidInitializeLayout(app) {
          window.addEventListener(
            'keydown',
            (event) => {
              const key = event.key.toLowerCase();
              if (
                key === 'f1' ||
                key === 'f12' ||
                ((event.metaKey || event.ctrlKey) && ['p', 'k', '`'].includes(key))
              ) {
                event.preventDefault();
                event.stopImmediatePropagation();
              }
            },
            true,
          );
          app.shell.node.style.display = 'none';
          const host = document.createElement('main');
          host.id = 'zufe-studio';
          document.body.append(host);
          createRoot(host).render(
            <Workspace
              service={service}
              dialogs={dialogs}
              setDirty={(value) => {
                dirty = value;
              }}
              setFlush={(value) => {
                flush = value;
              }}
            />,
          );
        },
        onWillStop() {
          if (dirty)
            return {
              reason: '论文尚未保存',
              action: async () => {
                if (!window.confirm('论文还没有保存。保留本机草稿并退出？')) return false;
                try {
                  await flush();
                  return true;
                } catch {
                  window.alert('草稿保存失败，请先手动保存。');
                  return false;
                }
              },
            };
        },
      } satisfies FrontendApplicationContribution;
    })
    .inSingletonScope();
});
