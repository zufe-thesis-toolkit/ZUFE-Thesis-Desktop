import { assignReferences, restorePaper, readPaper, withAssets } from '../common/document';
import type { Draft, Project } from '../common/protocol';

export type Session = {
  project: Project;
  baseline: Draft;
  draft: Draft;
  dirty: boolean;
  bodyDirty: boolean;
  infoDirty: boolean;
};

// Compare editable values only. The raw Typst parse state is not a change.
// Unaffected chapters and resources keep their identity on a keystroke.
const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);
function sameItems<T>(a: T[], b: T[]) {
  return a === b || (a.length === b.length && a.every((item, i) => same(item, b[i])));
}

export function reconcile(session: Session, draft: Draft): Session {
  const { paper: saved, assets } = session.baseline;
  const { paper } = draft;
  const bodyDirty =
    saved.bib !== paper.bib ||
    saved.chapters.length !== paper.chapters.length ||
    saved.chapters.some((c, i) => c.text !== paper.chapters[i].text || !same(c, paper.chapters[i])) ||
    !sameItems(saved.tables ?? [], paper.tables ?? []) ||
    !sameItems(saved.blocks ?? [], paper.blocks ?? []) ||
    !sameItems(assets, draft.assets) ||
    !same(saved.imageReferences, paper.imageReferences) ||
    !same(saved.imagePaths, paper.imagePaths);
  const infoDirty = !same(saved.info, paper.info);
  return { ...session, draft, bodyDirty, infoDirty, dirty: bodyDirty || infoDirty };
}

export function opened(project: Project): Session {
  const { draft, ...saved } = project;
  const paper = readPaper(saved.files, saved.assets);
  const baseline = { paper, assets: assignReferences(saved.assets, paper.imageReferences) };
  const session = { project: saved, baseline, draft: baseline, bodyDirty: false, infoDirty: false, dirty: false };
  if (!draft) return session;
  const recovered = restorePaper(draft.paper, paper);
  const assets = assignReferences(draft.assets, recovered.imageReferences);
  return reconcile(session, { paper: withAssets(recovered, assets), assets });
}
