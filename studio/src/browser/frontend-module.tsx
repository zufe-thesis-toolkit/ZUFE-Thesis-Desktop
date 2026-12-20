import { ContainerModule, injectable } from '@theia/core/shared/inversify';
import {
  FilterContribution,
  CommandRegistry,
  type ContributionFilterRegistry,
  Disposable,
} from '@theia/core/lib/common';
import {
  FrontendApplicationContribution,
  KeybindingContribution,
  QuickAccessContribution,
  WebSocketConnectionProvider,
} from '@theia/core/lib/browser';
import { ElectronMenuContribution } from '@theia/core/lib/electron-browser/menu/electron-menu-contribution';
import { ElectronMainMenuFactory } from '@theia/core/lib/electron-browser/menu/electron-main-menu-factory';
import { PluginViewRegistry } from '@theia/plugin-ext/lib/main/browser/view/plugin-view-registry';
import { HostedPluginSupport } from '@theia/plugin-ext/lib/hosted/browser/hosted-plugin';
import { MonacoTextModelService } from '@theia/monaco/lib/browser/monaco-text-model-service';
import { Uri } from '@theia/monaco-editor-core';
import type {} from '@theia/filesystem/lib/electron-common/electron-api';
import type {} from '@theia/core/lib/electron-common/electron-api';
import { createRoot } from 'react-dom/client';
import { SERVICE_PATH, type Dialogs, type ThesisService } from '../common/protocol';
import { Workspace } from './Workspace';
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

// Do not initialize plugin tree views such as Label before a thesis is even open.
@injectable()
class WritingViews extends PluginViewRegistry {
  override registerView(...args: Parameters<PluginViewRegistry['registerView']>) {
    return args[1].id.startsWith('tinymist.') ? Disposable.NULL : super.registerView(...args);
  }
}

// The factory also responds to keybinding and plugin changes independently
// of ElectronMenuContribution. Keep the native menu from desktop/bootstrap.cjs.
@injectable()
class WritingMenuFactory extends ElectronMainMenuFactory {
  override doSetMenuBar(): void {}
}
export default new ContainerModule((bind, _unbind, _isBound, rebind) => {
  rebind(ElectronMainMenuFactory).to(WritingMenuFactory).inSingletonScope();
  rebind(PluginViewRegistry).to(WritingViews).inSingletonScope();
  // Keep Theia language, IPC and plugin services, without generic IDE shortcuts and menus.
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
      const rpc = WebSocketConnectionProvider.createProxy<ThesisService>(container, SERVICE_PATH);
      let dirty = false,
        flush = async () => {};
      let model: Disposable | undefined;
      let generation = 0;
      async function activate(root: string) {
        const request = ++generation;
        model?.dispose();
        model = undefined;
        const plugins = container.get(HostedPluginSupport);
        await plugins.activateByLanguage('typst');
        const ref = await container
          .get(MonacoTextModelService)
          .createModelReference(Uri.file(root + '/index.typ'));
        if (generation !== request) return ref.dispose();
        ref.object.setLanguageId('typst');
        const commands = container.get(CommandRegistry);
        // Language-client commands are registered after the extension host starts.
        let pin: Disposable | undefined;
        const attach = () => {
          if (!commands.getCommand('tinymist.pinMain') || request !== generation) return;
          pin?.dispose();
          void commands
            .executeCommand('tinymist.pinMain', Uri.file(root + '/index.typ').fsPath)
            .catch((e) => console.warn('无法固定论文入口', e));
        };
        pin = commands.onCommandsChanged(attach);
        attach();
        model = Disposable.create(() => {
          pin?.dispose();
          ref.dispose();
        });
      }
      // A read-only observer of the project entry gives Tinymist a real native Typst document.
      // Uncommitted edits are compiled separately and never written by this model.
      const service = new Proxy(rpc, {
        get(target, key) {
          if (key !== 'open' && key !== 'create') return Reflect.get(target, key);
          return async (...args: Parameters<ThesisService['create']>) => {
            const project = await (key === 'create' ? target.create(...args) : target.open(args[0]));
            void activate(project.root).catch((e) => console.warn('Tinymist 暂不可用', e));
            return project;
          };
        },
      });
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
        onStop() {
          model?.dispose();
        },
      } satisfies FrontendApplicationContribution;
    })
    .inSingletonScope();
});
