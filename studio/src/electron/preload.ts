import { contextBridge, ipcRenderer } from '@theia/core/electron-shared/electron';
import type { Dialogs } from '../common/protocol';

declare global {
  interface Window {
    thesisPdf: Dialogs['pdf'];
    thesisPlaces: Dialogs['places'];
  }
}

export function preload(): void {
  contextBridge.exposeInMainWorld('thesisPlaces', () => ipcRenderer.invoke('zufe:workspace:places'));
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
