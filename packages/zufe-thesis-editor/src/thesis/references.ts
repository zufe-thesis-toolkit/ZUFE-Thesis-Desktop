import { resolveResourceBlock, plainText, walkDocument, type Project, type NodeJSON } from './model';

export type TargetKind = 'heading' | 'image' | 'table' | 'mathBlock' | 'codeListing' | 'bibliography';
export interface Target {
  id: string;
  kind: TargetKind;
  title: string;
  /** Stable compiler label, never a guessed display number. */
  label: string;
  sectionId?: string;
  available: boolean;
}
export interface BrokenReference { id: string; sectionId: string; target: string; reason: 'missing' | 'disabled'; }
const prefixes: Partial<Record<string, string>> = { heading: 'sec', image: 'fig', table: 'tbl', mathBlock: 'eq', codeListing: 'code' };
export function objectLabel(node: NodeJSON): string | undefined {
  if (node.type === 'codeListing' && !node.attrs?.caption) return undefined;
  const prefix = prefixes[node.type];
  return prefix && typeof node.attrs?.id === 'string' ? `${prefix}:${node.attrs.id}` : undefined;
}
export function sectionAvailable(project: Project, kind: string, enabled: boolean, anonymous = false): boolean {
  if (!enabled) return false;
  if (kind === 'acknowledgements') return !anonymous && (project.info.degree !== 'bachelor' || project.info.reportStyle === 0);
  return true;
}
export function buildRegistry(project: Project, anonymous = false): Target[] {
  const targets: Target[] = [];
  for (const section of project.sections) {
    walkDocument(section.content, source => {
      const node = source.type === 'resourceBlock' ? resolveResourceBlock(project, source) : source;
      if (!node) return;
      const label = objectLabel(node);
      if (!label) return;
      targets.push({ id: String(node.attrs!.id), kind: node.type as TargetKind,
        title: String(node.attrs?.caption || node.attrs?.resourceName || node.attrs?.alt || (node.type === 'mathBlock' ? node.attrs?.src : '') || plainText(node) || '未命名内容'),
        label, sectionId: section.id, available: sectionAvailable(project, section.kind, section.enabled, anonymous) });
    });
  }
  project.bibliography.forEach(entry => targets.push({ id: entry.id, kind: 'bibliography', label: entry.key, title: entry.fields.title || entry.key, available: true }));
  return targets;
}
export function findBrokenReferences(project: Project, anonymous = false, targets: readonly Target[] = buildRegistry(project, anonymous)): BrokenReference[] {
  const index = new Map<string, Target>();
  targets.forEach(target => { index.set(target.id, target); index.set(target.label, target); });
  const broken: BrokenReference[] = [];
  for (const section of project.sections) {
    if (!sectionAvailable(project, section.kind, section.enabled, anonymous)) continue;
    walkDocument(section.content, node => {
      if (node.type !== 'reference') return;
      const target = String(node.attrs?.target || '');
      const match = index.get(target);
      if (!match?.available) broken.push({ id: String(node.attrs?.id || ''), sectionId: section.id, target, reason: match ? 'disabled' : 'missing' });
    });
  }
  return broken;
}
