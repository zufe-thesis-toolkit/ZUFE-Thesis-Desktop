import { ContainerModule } from '@theia/core/shared/inversify';
import {
  ConnectionHandler,
  RpcConnectionHandler,
  type RpcConnectionEventEmitter,
} from '@theia/core/lib/common/messaging';
import { join } from 'node:path';
import { SERVICE_PATH, type ThesisService } from '../common/protocol';
import { Service } from './service';

// Explicit allowlist: don't expose private filesystem helpers over the RPC boundary.
function session(connection: RpcConnectionEventEmitter): ThesisService {
  const runtime = process.env.ZUFE_RUNTIME;
  const dataDir = process.env.ZUFE_DATA;
  if (!runtime || !dataDir) throw new Error('请通过桌面应用打开论文');
  const win = process.platform === 'win32';
  const service = new Service({
    template: join(runtime, 'template'),
    dataDir,
    fonts: process.env.ZUFE_FONT_PATH,
    runtime,
    livePreview: true,
    typst: join(runtime, 'typst', win ? 'typst.exe' : 'typst'),
  });
  connection.onDidCloseConnection(() => service.dispose());
  return {
    open: (root) => service.open(root),
    create: (...args) => service.create(...args),
    save: (...args) => service.save(...args),
    saveInfo: (...args) => service.saveInfo(...args),
    draft: (...args) => service.draft(...args),
    render: (s) => service.render(s),
    exportPdf: (...args) => service.exportPdf(...args),
    fonts: () => service.fonts(),
    importFonts: (d) => service.importFonts(d),
    downloadFont: (name) => service.downloadFont(name),
    selectFont: (name, source) => service.selectFont(name, source),
    templateStatus: () => service.templateStatus(),
    checkTemplate: () => service.checkTemplate(),
    updateTemplate: (version) => service.updateTemplate(version),
    resetTemplate: () => service.resetTemplate(),
    asset: (...args) => service.asset(...args),
  };
}
export default new ContainerModule((bind) => {
  bind(ConnectionHandler).toConstantValue(new RpcConnectionHandler(SERVICE_PATH, session));
});
