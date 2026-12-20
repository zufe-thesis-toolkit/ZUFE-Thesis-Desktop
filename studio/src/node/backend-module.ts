import { FilterContribution, type ContributionFilterRegistry } from '@theia/core/lib/common';
import { PluginDeployerParticipant } from '@theia/plugin-ext/lib/common/plugin-protocol';
import { ContainerModule } from '@theia/core/shared/inversify';
import { ConnectionHandler, RpcConnectionHandler } from '@theia/core/lib/common/messaging';
import { join } from 'node:path';
import { SERVICE_PATH, type ThesisService } from '../common/protocol';
import { Service } from './service';

// Explicit allowlist: don't expose private filesystem helpers over the RPC boundary.
function session(): ThesisService {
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
    git: join(runtime, 'git', win ? 'cmd' : 'bin', win ? 'git.exe' : 'git'),
  });
  return {
    open: (root) => service.open(root),
    create: (...args) => service.create(...args),
    save: (s) => service.save(s),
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
    changes: (root) => service.changes(root),
    reviewChanges: (snapshot) => service.reviewChanges(snapshot),
    undoChange: (...args) => service.undoChange(...args),
    enableGit: (root) => service.enableGit(root),
    history: (root) => service.history(root),
    diff: (...args) => service.diff(...args),
    commit: (...args) => service.commit(...args),
    restore: (...args) => service.restore(...args),
    asset: (...args) => service.asset(...args),
  };
}
export default new ContainerModule((bind) => {
  // All supported extensions come from the pinned installation. Ignore user plugin folders.
  bind(FilterContribution).toConstantValue({
    registerContributionFilters(registry: ContributionFilterRegistry) {
      registry.addFilters([PluginDeployerParticipant], [() => false]);
    },
  });
  bind(ConnectionHandler).toConstantValue(new RpcConnectionHandler(SERVICE_PATH, session));
});
