import * as React from 'react';
import { mapNativeIssue, readPaper, targets, visibleChapters, writePaper } from '../common/document';
import type { Draft, Issue, Project, Render, Snapshot, ThesisService } from '../common/protocol';
import type { WorkspaceProps } from './props';
import { errorText } from './ui';

type Session = { project: Project; draft: Draft; dirty: boolean };
type Notify = (message: string, error?: boolean) => void;

function opened(project: Project): Session {
  const { draft, ...saved } = project;
  return {
    project: saved,
    draft: draft ?? { paper: readPaper(saved.files), assets: saved.assets },
    dirty: !!draft,
  };
}

function prepare({ project, draft }: Session) {
  try {
    const { files, issues } = writePaper(draft.paper);
    const snapshot: Snapshot = { files, root: project.root, assets: draft.assets, revision: project.revision };
    return { snapshot, issues, references: targets(draft.paper) };
  } catch (e) {
    return { issues: [{ message: errorText(e), severity: 'error' } as Issue], references: [] };
  }
}

function reminders({ paper }: Draft): Issue[] {
  const list: Issue[] = [];
  for (const chapter of visibleChapters(paper)) {
    if (!chapter.text.trim() && chapter.kind !== 'appendix' && !chapter.readonly) {
      list.push({ severity: 'warning', message: chapter.title + '尚未填写', chapterId: chapter.id });
    }
  }
  for (const [key, name] of [
    ['keywords-cn', '中文关键词'],
    ['keywords-en', '英文关键词'],
  ]) {
    if (!String(paper.info[key] ?? '').replace(/[,，;；\s]/g, '')) {
      list.push({ severity: 'warning', message: name + '尚未填写', path: 'index.typ' });
    }
  }
  return list;
}

function usePreview(service: ThesisService, root?: string, snapshot?: Snapshot) {
  const [result, publish] = React.useState<Render & { pending?: boolean; root?: string }>({ issues: [] });
  const [generation, refresh] = React.useReducer((n) => n + 1, 0);
  React.useEffect(() => {
    if (!snapshot || root !== snapshot.root) {
      publish((last) => ({ root, pdf: root === last.root ? last.pdf : undefined, issues: [] }));
      return;
    }
    let stale = false;
    publish((last) => ({ root, pdf: root === last.root ? last.pdf : undefined, pending: true, issues: [] }));
    const timer = setTimeout(async () => {
      try {
        const rendered = await service.render(snapshot);
        if (!stale) publish((last) => ({ ...rendered, root, pdf: rendered.pdf ?? last.pdf }));
      } catch (e) {
        if (!stale)
          publish((last) => ({ root, pdf: last.pdf, issues: [{ severity: 'error', message: errorText(e) }] }));
      }
    }, 220);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [service, root, snapshot, generation]);
  return { result: result.root === root ? result : { issues: [], pdf: undefined, pending: true }, refresh };
}

export function useProject({ service, dialogs, setDirty, setFlush }: WorkspaceProps, report: Notify) {
  const [session, setSession] = React.useState<Session>();
  const [busy, setBusy] = React.useState(false);
  const [draftWarning, warn] = React.useState('');
  const current = React.useRef(session);
  const protection = React.useRef<Promise<void>>(Promise.resolve());
  const deferred = React.useDeferredValue(session);
  const compiled = React.useMemo(() => deferred && prepare(deferred), [deferred]);
  const valid = !compiled?.issues.some((i) => i.severity === 'error');
  const { result, refresh } = usePreview(service, session?.project.root, valid ? compiled?.snapshot : undefined);
  const issues = React.useMemo<Issue[]>(() => {
    if (!deferred || !compiled) return [];
    const native = result.issues.map((i) => mapNativeIssue(deferred.draft.paper, i, compiled.snapshot?.files));
    return [...compiled.issues, ...native, ...reminders(deferred.draft)].sort(
      (a, b) => Number(a.severity === 'warning') - Number(b.severity === 'warning'),
    );
  }, [deferred, compiled, result.issues]);

  const update = React.useCallback((next: Session) => {
    current.current = next;
    setSession(next);
  }, []);

  const modify = React.useCallback(
    (patch: Partial<Draft>) => {
      const latest = current.current;
      if (latest) update({ ...latest, dirty: true, draft: { ...latest.draft, ...patch } });
    },
    [update],
  );

  const persist = React.useCallback(
    (item: Session, data: Draft | null) => {
      const { root, revision } = item.project;
      // Serialize backup writes with each other, including the final close request.
      const task = protection.current.catch(() => {}).then(() => service.draft(root, revision, data));
      protection.current = task;
      return task;
    },
    [service],
  );

  React.useEffect(() => {
    setFlush(async () => {
      const latest = current.current;
      if (latest?.dirty) await persist(latest, latest.draft);
    });
  }, [persist, setFlush]);

  React.useLayoutEffect(() => {
    setDirty(!!session?.dirty);
    if (!session?.dirty) {
      warn('');
      return;
    }
    const timer = setTimeout(() => {
      void persist(session, session.draft)
        .then(() => {
          if (session === current.current) warn('');
        })
        .catch((e) => {
          if (session === current.current) warn('草稿保护失败 · ' + errorText(e));
        });
    }, 320);
    return () => clearTimeout(timer);
  }, [session, setDirty, persist]);

  const load = (project: Project) => {
    const next = opened(project);
    update(next);
    if (project.draft) report('已恢复上次未保存的草稿。按保存后写入论文。');
    return next.draft.paper;
  };

  const discard = async () => {
    const last = current.current;
    if (!last) return false;
    setBusy(true);
    try {
      await persist(last, null);
      if (last !== current.current) return false;
      update(opened(last.project));
      return true;
    } catch (e) {
      report(errorText(e), true);
      return false;
    } finally {
      setBusy(false);
    }
  };

  const save = async () => {
    const last = current.current;
    if (!last || busy) return false;
    if (!last.dirty) return true;
    const next = last === deferred ? compiled! : prepare(last);
    const problem = next.issues.find((i) => i.severity === 'error');
    if (!next.snapshot || problem) {
      report((problem?.message ?? '请检查论文内容。') + ' 修正后可保存。', true);
      return false;
    }
    setBusy(true);
    try {
      await protection.current.catch(() => {});
      const project = await service.save(next.snapshot);
      const latest = current.current;
      if (!latest || latest.project !== last.project) return false;
      // An edit while saving must stay dirty, even if the same project remains open.
      const done = latest.draft === last.draft;
      update(done ? opened(project) : { ...latest, project });

      return done;
    } catch (e) {
      report(errorText(e), true);
      return false;
    } finally {
      setBusy(false);
    }
  };

  const exportPdf = async () => {
    const last = current.current;
    if (!last || busy) return;
    const next = last === deferred ? compiled! : prepare(last);
    const problem = next.issues.find((i) => i.severity === 'error');
    if (!next.snapshot || problem) {
      report(problem?.message || '请先修正错误。', true);
      return;
    }
    setBusy(true);
    try {
      const destination = await dialogs.save('导出 PDF', safeName(last.draft.paper.info.title) + '.pdf');
      if (!destination) return;
      const output = await service.exportPdf(next.snapshot, destination);
      const error = output.issues.find((i) => i.severity === 'error');
      if (error) report(error.message, true);
      else if (output.reviewPath)
        report('已导出论文。含真实信息的评阅表已另存为 ' + output.reviewPath + '，请勿用于盲审。');
      else report('已导出至 ' + destination);
    } catch (e) {
      report(errorText(e), true);
    } finally {
      setBusy(false);
    }
  };

  return {
    session,
    modify,
    load,
    save,
    exportPdf,
    discard,
    busy,
    issues,
    draftWarning,
    refresh,
    references: compiled?.references ?? [],
    rendering: result.pending || deferred !== session,
    pdf: result.pdf,
    enableGit: () => {
      const last = current.current;
      if (last) update({ ...last, project: { ...last.project, git: true } });
    },
  };
}

export function safeName(value: unknown) {
  return (
    String(value ?? '')
      .replace(/[<>:"/\\|?*\x00-\x1F]/g, '')
      .trim()
      .slice(0, 70)
      .replace(/[. ]+$/, '') || '未命名论文'
  );
}
