import { contextBridge, ipcRenderer } from '@theia/core/electron-shared/electron';
import type { Dialogs } from '../common/protocol';

declare global {
  interface Window {
    thesisUpdate: (manual?: boolean) => Promise<{
      status: 'idle' | 'disabled' | 'checking' | 'downloading' | 'ready' | 'current' | 'error';
      version?: string;
    }>;
    thesisPdf: Dialogs['pdf'];
    thesisWorkspace: Dialogs['workspace'];
  }
}

export function preload(): void {
  contextBridge.exposeInMainWorld('thesisUpdate', (manual = false) =>
    ipcRenderer.invoke('zufe:update:status', manual === true),
  );
  contextBridge.exposeInMainWorld('thesisWorkspace', {
    async choose() {
      try {
        return await ipcRenderer.invoke('zufe:workspace:choose');
      } catch {
        throw new Error('无法打开系统选择窗口，请稍后再试。');
      }
    },
    onOpen(callback) {
      const listener = (_event: unknown, path: string) => callback(path);
      ipcRenderer.on('zufe:workspace:open', listener);
      ipcRenderer.send('zufe:workspace:ready');
      return () => {
        ipcRenderer.off('zufe:workspace:open', listener);
      };
    },
  } satisfies Dialogs['workspace']);
  contextBridge.exposeInMainWorld('thesisPdf', {
    async choose(name) {
      try {
        return await ipcRenderer.invoke('zufe:pdf:choose', name);
      } catch {
        throw new Error('无法打开保存窗口。请稍后再试。');
      }
    },
    action: (path, action) => ipcRenderer.invoke('zufe:pdf:action', path, action),
  } satisfies Dialogs['pdf']);
}
