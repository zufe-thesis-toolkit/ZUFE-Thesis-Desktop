import * as React from 'react';
import { draftPaper, foldBlocks, mapNativeIssue, visibleChapters, writePaper } from '../common/document';
import { writingIssues } from '../common/writing-checks';
import { keywordProblem } from '../common/keywords';
import {
  isSandbox,
  type Draft,
  type Issue,
  type Project,
  type Render,
  type Snapshot,
  type ThesisService,
} from '../common/protocol';
import type { WorkspaceProps } from './props';
import { errorText } from './ui';
import { opened, reconcile, type Session } from './project-session';

type Notify = (message: string, error?: boolean) => void;

function backup(draft: Draft): Draft {
  return { paper: draftPaper(draft.paper), assets: draft.assets };
}

function prepare({ project, draft, bodyDirty }: Session) {
  try {
    // Build catalogs on the first manuscript edit, never just for opening or
    // previewing a native project. Keep diagnostics in the visible vocabulary.
    const { files, issues, references } = writePaper(draft.paper, bodyDirty);
    const snapshot: Snapshot = { files, root: project.root, assets: draft.assets, revision: project.revision };
    return { snapshot, issues: writingIssues(draft.paper, references, issues), references };
  } catch (e) {
    return { issues: [{ message: errorText(e), severity: 'error' } as Issue], references: [] };
  }
}

function reminders({ paper }: Draft, guided: boolean): Issue[] {
  // A practice sheet starts blank. Still flag actual mistakes in the learner's input.
  const list: Issue[] = [];
  for (const chapter of guided ? [] : visibleChapters(paper)) {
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
    if (!guided && !String(paper.info[key] ?? '').replace(/[,，;；\s]/g, '')) {
      list.push({ severity: 'warning', message: name + '尚未填写', path: 'index.typ' });
    }
  }
  return list;
}

function usePreview(service: ThesisService, root?: string, snapshot?: Snapshot) {
  const [result, publish] = React.useState<Render & { pending?: boolean; root?: string; source?: Snapshot }>({
    issues: [],
  });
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
      // A preview queued before a save can fail its old revision check just
      // after the save succeeds. Do not carry that failure into the new request.
      issues: last.root === root && last.source?.revision === snapshot.revision ? last.issues : [],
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
        if (!stale)
          publish((last) => ({
            ...rendered,
            root,
            source: rendered.pdf ? snapshot : undefined,
            pdf: rendered.pdf ?? last.pdf,
          }));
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
  guided: boolean,
) {
  const [session, setSession] = React.useState<Session>();
  const [busy, setBusy] = React.useState(false);
  const [draftWarning, warn] = React.useState('');
  const current = React.useRef(session);
  const protection = React.useRef<Promise<void>>(Promise.resolve());
  const autoSaving = React.useRef<Promise<void> | undefined>(undefined);
  const parsed = React.useDeferredValue(session);
  // Deferring is useful while typing. Switching papers must replace all
  // references and checks immediately, including when leaving a sandbox.
  const deferred = parsed?.project.root === session?.project.root ? parsed : session;
  const compiled = React.useMemo(() => deferred && prepare(deferred), [deferred]);
  const valid = !compiled?.issues.some((i) => i.severity === 'error');
  // Deferred parsing can still refer to the previous disk revision for a
  // frame after save. Keep the PDF, but never start or report a stale request.
  const currentProject = deferred?.project === session?.project;
  const { result, refresh } = usePreview(
    service,
    session?.project.root,
    preview && valid && currentProject ? compiled?.snapshot : undefined,
  );
  const issues = React.useMemo<Issue[]>(() => {
    if (!deferred || !compiled) return [];
    const native = currentProject
      ? result.issues.map((i) => mapNativeIssue(deferred.draft.paper, i, compiled.snapshot?.files))
      : [];
    return [...compiled.issues, ...native, ...reminders(deferred.draft, guided)].sort(
      (a, b) => Number(a.severity === 'warning') - Number(b.severity === 'warning'),
    );
  }, [deferred, compiled, result.issues, currentProject, guided]);

  const root = session?.project.root;
  const sandbox = isSandbox(root);
  React.useEffect(
    () => () => {
      if (root && isSandbox(root))
        void service.releaseSandbox(root).catch(() => {
          // A lost connection disposes its own preview.
        });
    },
    [root, service],
  );

  const update = React.useCallback((next?: Session) => {
    current.current = next;
    setSession(next);
  }, []);

  const modify = React.useCallback(
    (patch: Partial<Draft>) => {
      const latest = current.current;
      // An async import may finish after leaving its workspace.
      if (latest && latest.project.root === root) update(reconcile(latest, { ...latest.draft, ...patch }));
    },
    [update, root],
  );

  const persist = React.useCallback(
    (item: Session, data: Draft | null) => {
      const { root, revision } = item.project;
      if (isSandbox(root)) return Promise.resolve();
      // Serialize backup writes with each other, including the final close request.
      const task = protection.current
        .catch(() => {})
        .then(() => service.draft(root, revision, data && backup(data)));
      protection.current = task;
      return task;
    },
    [service],
  );

  const saveInfo = React.useCallback(async () => {
    if (autoSaving.current) await autoSaving.current;
    const last = current.current;
    if (!last?.infoDirty || isSandbox(last.project.root) || !String(last.draft.paper.info.title ?? '').trim())
      return;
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
          last.bodyDirty ? backup(last.draft) : null,
        );
        const latest = current.current;
        if (!latest || latest.project !== last.project) return;
        const baseline = {
          ...latest.baseline,
          paper: { ...latest.baseline.paper, info: last.draft.paper.info },
        };
        const next = reconcile({ ...latest, project, baseline }, latest.draft);
        update(next);
        if (last.bodyDirty && !next.dirty) await persist(next, null);
        warn(project.recoveryWarning ?? '');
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
  }, [service, update, persist]);
  React.useEffect(() => {
    if (!session?.infoDirty || busy || sandbox) return;
    const timer = setTimeout(() => void saveInfo(), 450);
    return () => clearTimeout(timer);
  }, [session?.draft.paper.info, session?.infoDirty, session?.project, busy, sandbox, saveInfo]);
  const flush = React.useCallback(async () => {
    await saveInfo();
    const latest = current.current;
    if (latest?.dirty && !isSandbox(latest.project.root)) await persist(latest, latest.draft);
  }, [persist, saveInfo]);
  React.useEffect(() => setFlush(flush), [setFlush, flush]);

  const previous = React.useRef<Session | undefined>(undefined);
  React.useLayoutEffect(() => {
    const before = previous.current;
    previous.current = session;
    setDirty(!sandbox && !!session?.dirty);
    if (sandbox) {
      warn('');
      return;
    }
    if (!session?.dirty) {
      warn('');
      // Undo back to the saved state must also retire the older recovery
      // draft or reopening the same file would bring the deleted text back.
      if (session && before?.dirty && session.project === before.project) {
        void persist(session, null).catch((e) => {
          if (current.current === session) warn('清除旧草稿失败。' + errorText(e));
        });
      }
      return;
    }
    // An explicit flush or discard takes precedence as soon as it is queued.
    // The reply can arrive after this timer and leave the old session mounted.
    const queued = protection.current;
    const timer = setTimeout(() => {
      if (current.current !== session || protection.current !== queued) return;
      void persist(session, session.draft)
        .then(() => {
          if (session === current.current && !session.infoDirty) warn('');
        })
        .catch((e) => {
          if (session === current.current) warn('草稿保护失败 · ' + errorText(e));
        });
    }, 320);
    return () => clearTimeout(timer);
  }, [session, setDirty, persist, sandbox]);

  const load = (project: Project) => {
    const next = opened(project);
    update(next);
    if (project.recoveryWarning) report(project.recoveryWarning, true);
    else if (project.draft && next.dirty) report('已恢复上次未保存的草稿。按保存后写入论文。');
    return next.draft.paper;
  };

  const discard = async () => {
    if (autoSaving.current) await autoSaving.current;
    const last = current.current;
    if (!last || isSandbox(last.project.root)) return false;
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
    if (!last || isSandbox(last.project.root) || busy) return false;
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
      const saved = opened(project);
      update(done ? saved : reconcile(saved, latest.draft));
      if (project.recoveryWarning) report(project.recoveryWarning, true);

      return done;
    } catch (e) {
      report(errorText(e), true);
      return false;
    } finally {
      setBusy(false);
    }
  };

  const exportPdf = async () => {
    if (autoSaving.current) await autoSaving.current;
    const last = current.current;
    if (!last || isSandbox(last.project.root) || busy) return;
    const next = last === deferred ? compiled! : prepare(last);
    const problem = next.issues.find((i) => i.severity === 'error');
    if (!next.snapshot || problem) {
      report(problem?.message || '请先修正错误。', true);
      return;
    }
    setBusy(true);
    try {
      const destination = await dialogs.pdf.choose(safeName(last.draft.paper.info.title) + '.pdf');
      if (!destination) return;
      const output = await service.exportPdf(next.snapshot, destination);
      const error = output.issues.find((i) => i.severity === 'error');
      if (error || !output.pdf) {
        report(error?.message || '未能导出 PDF。请检查论文后重试。', true);
        return;
      }
      return { path: destination, reviewPath: output.reviewPath };
    } catch (e) {
      report(errorText(e), true);
    } finally {
      setBusy(false);
    }
  };

  return {
    session,
    sandbox,
    flush,
    leaveSandbox: () => {
      if (isSandbox(current.current?.project.root)) update();
    },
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
    synchronized: deferred === session && !!compiled?.snapshot && result.source === compiled.snapshot,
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
