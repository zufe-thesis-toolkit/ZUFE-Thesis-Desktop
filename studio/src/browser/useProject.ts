import * as React from 'react';
import {
  assignReferences,
  foldBlocks,
  mapNativeIssue,
  migrateDraft,
  readPaper,
  withAssets,
  visibleChapters,
  writePaper,
} from '../common/document';
import { manuscriptNames } from '../common/names';
import { keywordProblem } from '../common/keywords';
import type { Draft, Issue, Project, Render, Snapshot, ThesisService } from '../common/protocol';
import type { WorkspaceProps } from './props';
import { errorText } from './ui';

type Session = { project: Project; draft: Draft; dirty: boolean; bodyDirty?: boolean; infoDirty?: boolean };
type Notify = (message: string, error?: boolean) => void;

function opened(project: Project): Session {
  const { draft, ...saved } = project;
  const paper = draft ? migrateDraft(draft.paper, saved.files) : readPaper(saved.files, saved.assets);
  const assets = assignReferences(draft?.assets ?? saved.assets, paper.imageReferences);
  return {
    project: saved,
    draft: { paper: draft ? withAssets(paper, assets) : paper, assets },
    bodyDirty: !!draft,
    dirty: !!draft,
  };
}

function prepare({ project, draft, bodyDirty }: Session) {
  try {
    // Build catalogs on the first manuscript edit, never just for opening or
    // previewing a native project. Keep diagnostics in the visible vocabulary.
    const { files, issues, references } = writePaper(draft.paper, bodyDirty);
    if (issues.some((i) => i.message.includes('@') || i.message.includes('引用键'))) {
      const names = manuscriptNames(draft.paper, references);
      for (const issue of issues) {
        issue.message = names.display(issue.message.replace(/引用键 (\S+) 重复/, '引用 @$1 重复'));
      }
    }
    const snapshot: Snapshot = { files, root: project.root, assets: draft.assets, revision: project.revision };
    return { snapshot, issues, references };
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
    const values = paper.info[key];
    for (const value of Array.isArray(values) ? values : []) {
      const message = keywordProblem(key, value);
      if (message) list.push({ message, severity: 'warning', path: 'index.typ' });
    }
    if (!String(paper.info[key] ?? '').replace(/[,，;；\s]/g, '')) {
      list.push({ severity: 'warning', message: name + '尚未填写', path: 'index.typ' });
    }
  }
  return list;
}

function usePreview(service: ThesisService, root?: string, snapshot?: Snapshot) {
  const [result, publish] = React.useState<Render & { pending?: boolean; root?: string }>({ issues: [] });
  const [generation, refresh] = React.useReducer((n) => n + 1, 0);
  // One active compile per workspace. Coalesce rapid typing to the newest
  // snapshot, and retain the last good canvas when compilation fails.
  const running = React.useRef(false);
  const queued = React.useRef<(() => void) | undefined>(undefined);
  React.useEffect(() => {
    if (!snapshot || root !== snapshot.root) {
      publish((last) => ({ root, pdf: root === last.root ? last.pdf : undefined, issues: [] }));
      return;
    }
    let stale = false;
    publish((last) => ({
      root,
      pdf: root === last.root ? last.pdf : undefined,
      pending: true,
      issues: last.root === root ? last.issues : [],
    }));
    const run = async () => {
      if (stale) return;
      if (running.current) {
        queued.current = run;
        return;
      }
      running.current = true;
      try {
        const rendered = await service.render(snapshot);
        if (!stale) publish((last) => ({ ...rendered, root, pdf: rendered.pdf ?? last.pdf }));
        else if (rendered.pdf && queued.current) {
          // During a continuous burst, allow an intermediate frame. Never
          // apply stale diagnostics, or show another project's document.
          publish((last) => (last.root === root && last.pending ? { ...last, pdf: rendered.pdf } : last));
        }
      } catch (e) {
        if (!stale)
          publish((last) => ({ root, pdf: last.pdf, issues: [{ severity: 'error', message: errorText(e) }] }));
      } finally {
        running.current = false;
        const pending = queued.current;
        queued.current = undefined;
        pending?.();
      }
    };
    const timer = setTimeout(run, 4);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [service, root, snapshot, generation]);
  return { result: result.root === root ? result : { issues: [], pdf: undefined, pending: true }, refresh };
}

export function useProject(
  { service, dialogs, setDirty, setFlush }: WorkspaceProps,
  report: Notify,
  preview: boolean,
) {
  const [session, setSession] = React.useState<Session>();
  const [busy, setBusy] = React.useState(false);
  const [draftWarning, warn] = React.useState('');
  const current = React.useRef(session);
  const protection = React.useRef<Promise<void>>(Promise.resolve());
  const autoSaving = React.useRef<Promise<void> | undefined>(undefined);
  const deferred = React.useDeferredValue(session);
  const compiled = React.useMemo(() => deferred && prepare(deferred), [deferred]);
  const valid = !compiled?.issues.some((i) => i.severity === 'error');
  const { result, refresh } = usePreview(
    service,
    session?.project.root,
    preview && valid ? compiled?.snapshot : undefined,
  );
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
    (patch: Partial<Draft>, metadata = false) => {
      const latest = current.current;
      if (latest)
        update({
          ...latest,
          infoDirty: metadata || latest.infoDirty,
          bodyDirty: !metadata || latest.bodyDirty,
          dirty: true,
          draft: { ...latest.draft, ...patch },
        });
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

  const saveInfo = React.useCallback(async () => {
    if (autoSaving.current) await autoSaving.current;
    const last = current.current;
    if (!last?.infoDirty || !String(last.draft.paper.info.title ?? '').trim()) return;
    const task = (async () => {
      try {
        await protection.current.catch(() => {});
        if (
          last.project !== current.current?.project ||
          last.draft.paper.info !== current.current?.draft.paper.info
        )
          return;
        const { root, revision } = last.project;
        const { draft, ...project } = await service.saveInfo(
          root,
          revision,
          last.draft.paper.info,
          last.bodyDirty ? last.draft : null,
        );
        const latest = current.current;
        if (!latest || latest.project !== last.project) return;
        const infoDirty = latest.draft.paper.info !== last.draft.paper.info;
        update({ ...latest, project, infoDirty, dirty: infoDirty || !!latest.bodyDirty });
        warn('');
      } catch (e) {
        warn('属性保存失败 · ' + errorText(e));
      }
    })();
    autoSaving.current = task;
    try {
      await task;
    } finally {
      if (autoSaving.current === task) autoSaving.current = undefined;
    }
  }, [service, update]);
  React.useEffect(() => {
    if (!session?.infoDirty || busy) return;
    const timer = setTimeout(() => void saveInfo(), 450);
    return () => clearTimeout(timer);
  }, [session?.draft.paper.info, session?.infoDirty, session?.project, busy, saveInfo]);
  React.useEffect(() => {
    setFlush(async () => {
      await saveInfo();
      const latest = current.current;
      if (latest?.dirty) await persist(latest, latest.draft);
    });
  }, [persist, setFlush, saveInfo]);

  React.useLayoutEffect(() => {
    setDirty(!!session?.dirty);
    if (!session?.dirty) {
      warn('');
      return;
    }
    const timer = setTimeout(() => {
      void persist(session, session.draft)
        .then(() => {
          if (session === current.current && !session.infoDirty) warn('');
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
    if (autoSaving.current) await autoSaving.current;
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
    if (autoSaving.current) await autoSaving.current;
    const last = current.current;
    if (!last || busy) return false;
    if (!last.dirty) return true;
    // A save shortcut can arrive before the editor's block-folding timer.
    // Compile that same transformation now, without losing edits made in flight.
    const paper = last.draft.paper.chapters.reduce((p, c) => foldBlocks(p, c.id), last.draft.paper);
    const next =
      paper !== last.draft.paper
        ? prepare({ ...last, draft: { ...last.draft, paper } })
        : last === deferred
          ? compiled!
          : prepare(last);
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

  const restore = async (next: Snapshot, base: Snapshot) => {
    if (autoSaving.current) await autoSaving.current;
    const last = current.current;
    const snapshot = last && prepare(last).snapshot;
    if (!last || !snapshot || JSON.stringify(snapshot) !== JSON.stringify(base))
      throw new Error('修改已发生变化，请重新查看。');
    const restored = readPaper(next.files, next.assets);
    const changes = new Set(Object.keys(next.files).filter((path) => base.files[path] !== next.files[path]));
    if (!last.dirty) {
      const project = await service.save(next);
      if (current.current !== last) throw new Error('文件已更新，请重新打开论文。');
      update(opened(project));
      return restored;
    }
    const saved = last.project;
    const clean =
      Object.keys(next.files).length === Object.keys(saved.files).length &&
      Object.keys(saved.files).every((path) => next.files[path] === saved.files[path]) &&
      next.assets.length === saved.assets.length &&
      next.assets.every(
        (item) =>
          !item.data &&
          !item.originalPath &&
          !item.referenceEdited &&
          saved.assets.some((a) => a.path === item.path),
      );
    if (clean) {
      await persist(last, null);
      if (current.current !== last) throw new Error('请重新查看当前改动。');
      update(opened(saved));
      return restored;
    }
    restored.chapters = restored.chapters.map((c) =>
      changes.has(c.path)
        ? c
        : (last.draft.paper.chapters.find((prev) => prev.id === c.id && !!prev.detached === !!c.detached) ?? c),
    );
    update({
      ...last,
      draft: { paper: restored, assets: assignReferences(next.assets, restored.imageReferences) },
      dirty: true,
      bodyDirty: true,
      infoDirty: false,
    });
    return restored;
  };

  const exportPdf = async () => {
    if (autoSaving.current) await autoSaving.current;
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
      return !error;
    } catch (e) {
      report(errorText(e), true);
    } finally {
      setBusy(false);
    }
  };

  return {
    session,
    snapshot: valid ? compiled?.snapshot : undefined,
    restore,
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
