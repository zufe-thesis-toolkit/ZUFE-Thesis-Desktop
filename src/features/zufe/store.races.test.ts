import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createProject, generateProject, normalizeDocument, type Project } from '@zufe/thesis-editor/model';
import type { Compilation, ThesisEditorHandle } from '@zufe/thesis-editor';
import { adoptThesisSession, compileThesisProject, loadThesisProject, saveThesisProject, updateThesisProject, useThesisStore } from './store';

const native = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock('@tauri-apps/api/core', () => ({ invoke: native.invoke }));
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}
function adopt(projectId: string, project = createProject()) {
  adoptThesisSession({ projectId, documentPath: '.thesis/document.json', project }); return project;
}
function result(revision: number): Compilation {
  return { revision, pages: ['<svg/>'], mappings: [], diagnostics: [], references: [], citations: [], compilerVersion: 'test', compatibility: true };
}
beforeEach(() => {
  vi.useFakeTimers(); native.invoke.mockReset();
  useThesisStore.setState({ projectId: null, session: null, status: 'idle', dirty: false, saving: false, error: null, compilation: null, handle: null });
});
afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); });

describe('thesis immutable snapshots and native IPC races', () => {
  it('compiles a named immutable snapshot and leaves newer edits dirty without publishing old metadata', async () => {
    const project = adopt('project'); project.assets['assets/a.png'] = 'AA==';
    updateThesisProject('project', { ...project, revision: 1, info: { ...project.info, title: '请求时题目' } });
    const pending = deferred<Compilation>();
    native.invoke.mockImplementation((command: string) => command === 'zufe_compile_project' ? pending.promise : Promise.resolve());
    const compiling = compileThesisProject('project');
    await vi.waitFor(() => expect(native.invoke).toHaveBeenCalledWith('zufe_compile_project', expect.any(Object)));
    const request = native.invoke.mock.calls.find(([command]) => command === 'zufe_compile_project')![1];
    expect(request).toMatchObject({ projectId: 'project', revision: 1, anonymous: false, assets: { 'assets/a.png': 'AA==' } });
    expect(request.files['main.typ']).toContain('请求时题目');
    const saved = native.invoke.mock.calls.find(([command]) => command === 'zufe_project_save')![1];
    expect(saved.project.id).toBe(project.id); expect(saved.project.assets).toEqual(request.assets);
    updateThesisProject('project', { ...project, revision: 2, info: { ...project.info, title: '排版期间的新题目' } });
    pending.resolve(result(1)); await compiling;
    expect(useThesisStore.getState()).toMatchObject({ dirty: true, compilation: null });
    expect(useThesisStore.getState().session!.project.info.title).toBe('排版期间的新题目');
    expect(request.files['main.typ']).not.toContain('排版期间的新题目');
  });

  it('does not publish a compile response into another project even when revisions match', async () => {
    adopt('first'); const pending = deferred<Compilation>(); native.invoke.mockReturnValue(pending.promise);
    const compiling = compileThesisProject('first');
    await vi.waitFor(() => expect(native.invoke).toHaveBeenCalledOnce());
    adopt('second');
    const receive = vi.fn(); useThesisStore.setState({ handle: { setCompilation: receive } as unknown as ThesisEditorHandle });
    const rejected = expect(compiling).rejects.toThrow('会话已切换');
    pending.resolve(result(0)); await rejected;
    expect(useThesisStore.getState().projectId).toBe('second'); expect(receive).not.toHaveBeenCalled();
    expect(useThesisStore.getState().compilation).toBeNull();
  });

  it('rejects an old document response after the same workspace adopts another document at the same revision', async () => {
    const original = adopt('workspace'); const pending = deferred<Compilation>(); native.invoke.mockReturnValue(pending.promise);
    const compiling = compileThesisProject('workspace');
    await vi.waitFor(() => expect(native.invoke).toHaveBeenCalledOnce());
    const replacement = adopt('workspace'); expect(replacement.id).not.toBe(original.id);
    const rejected = expect(compiling).rejects.toThrow('会话已切换');
    pending.resolve(result(0)); await rejected;
    expect(useThesisStore.getState().session!.project.id).toBe(replacement.id);
    expect(useThesisStore.getState().compilation).toBeNull();
  });

  it('rejects a native response whose revision does not match the requested snapshot', async () => {
    adopt('workspace'); native.invoke.mockResolvedValue(result(99));
    await expect(compileThesisProject('workspace')).rejects.toThrow('请求版本不一致');
    expect(useThesisStore.getState().compilation).toBeNull();
  });

  it('does not let an outstanding open replace a newly adopted session', async () => {
    const pending = deferred<{ projectId: string; documentPath: '.thesis/document.json'; project: Project }>(); native.invoke.mockReturnValue(pending.promise);
    const opening = loadThesisProject('old');
    const created = adopt('created');
    pending.resolve({ projectId: 'old', documentPath: '.thesis/document.json', project: createProject() });
    expect(await opening).toBeNull();
    expect(useThesisStore.getState().session!.project.id).toBe(created.id);
  });

  it('serializes concurrent save callers and flushes pending widget text before taking the native snapshot', async () => {
    const project = adopt('project');
    const flush = vi.fn(() => {
      if (!useThesisStore.getState().dirty) updateThesisProject('project', { ...project, revision: 1, info: { ...project.info, title: '已提交公式输入' } });
      return useThesisStore.getState().session!.project;
    });
    useThesisStore.setState({ handle: { flush } as unknown as ThesisEditorHandle });
    const pending = deferred<void>(); native.invoke.mockReturnValue(pending.promise);
    const first = saveThesisProject('project'); const second = saveThesisProject('project');
    await vi.waitFor(() => expect(native.invoke).toHaveBeenCalledOnce());
    expect(native.invoke.mock.calls[0][0]).toBe('zufe_project_save');
    expect(native.invoke.mock.calls[0][1].project.info.title).toBe('已提交公式输入');
    pending.resolve(); await Promise.all([first, second]);
    expect(native.invoke).toHaveBeenCalledOnce(); expect(useThesisStore.getState().dirty).toBe(false);
  });

  it('does not clear a new document dirty flag when an old same-revision write completes in the same workspace', async () => {
    const old = adopt('workspace');
    updateThesisProject('workspace', { ...old, revision: 1 });
    const pending = deferred<void>(); native.invoke.mockReturnValueOnce(pending.promise).mockResolvedValue(undefined);
    const oldSave = saveThesisProject('workspace');
    await vi.waitFor(() => expect(native.invoke).toHaveBeenCalledOnce());
    const replacement = adopt('workspace');
    updateThesisProject('workspace', { ...replacement, revision: 1, info: { ...replacement.info, title: '新文档中的未保存修改' } });
    pending.resolve(); await oldSave;
    expect(useThesisStore.getState().dirty).toBe(true);
    expect(useThesisStore.getState().session!.project.id).toBe(replacement.id);
    await saveThesisProject('workspace');
    expect(native.invoke.mock.calls[1][1].project.id).toBe(replacement.id);
    expect(native.invoke.mock.calls[1][1].project.info.title).toBe('新文档中的未保存修改');
    expect(useThesisStore.getState().dirty).toBe(false);
  });

  it('cancels a compile waiting at the save barrier when that document session is replaced', async () => {
    const original = adopt('workspace'); updateThesisProject('workspace', { ...original, revision: 1 });
    const pending = deferred<void>(); native.invoke.mockReturnValue(pending.promise);
    const compiling = compileThesisProject('workspace');
    await vi.waitFor(() => expect(native.invoke).toHaveBeenCalledOnce());
    adopt('workspace');
    const rejected = expect(compiling).rejects.toThrow('会话已切换');
    pending.resolve(); await rejected;
    expect(native.invoke.mock.calls.map(([command]) => command)).toEqual(['zufe_project_save']);
  });

  it('saves the complete editable JSON for a merged table needing repair while refusing strict export', async () => {
    const project = adopt('table-project'); project.info.title = '表格草稿';
    project.sections[2].content = normalizeDocument({ type: 'doc', content: [{ type: 'table', attrs: { headerRows: 1, caption: '测试表格' }, content: [
      { type: 'tableRow', content: [{ type: 'tableHeader', attrs: { rowspan: 2 }, content: [{ type: 'paragraph', content: [{ type: 'text', text: '跨越表头的原始内容' }] }] }] },
      { type: 'tableRow', content: [] },
    ] }] });
    const snapshot = { ...project, revision: 1 };
    expect(() => updateThesisProject('table-project', snapshot)).not.toThrow();
    native.invoke.mockResolvedValue(undefined); await saveThesisProject('table-project');
    const request = native.invoke.mock.calls[0][1];
    expect(request.project.sections[2].content).toEqual(snapshot.sections[2].content);
    expect(Object.values(request.files).join('\n')).toContain('表格待修复');
    expect(useThesisStore.getState().dirty).toBe(false);
    expect(() => generateProject(snapshot, { preview: false })).toThrow('表头与正文');
  });
});

describe('minimal desktop preview and switching barriers', () => {
  it('publishes the PDF and numbering from the same revision', async () => {
    adopt('paper'); const pdf = new Uint8Array([37, 80, 68, 70]).buffer;
    native.invoke.mockImplementation((command: string) => Promise.resolve(command === 'zufe_compile_project' ? result(0) : pdf));
    await compileThesisProject('paper');
    expect(useThesisStore.getState()).toMatchObject({ compiling: false, compileError: null });
    expect(useThesisStore.getState().pdfBytes).toBe(pdf);
    expect(useThesisStore.getState().compilation?.revision).toBe(0);
    expect(native.invoke).toHaveBeenCalledWith('zufe_read_compiled_pdf', { projectId: 'paper', revision: 0 });
  });

  it('does not publish a PDF that finishes after another paper opens', async () => {
    adopt('paper'); const pdf = deferred<ArrayBuffer>();
    native.invoke.mockImplementation((command: string) => command === 'zufe_compile_project' ? Promise.resolve(result(0)) : pdf.promise);
    const compiling = compileThesisProject('paper');
    await vi.waitFor(() => expect(native.invoke).toHaveBeenCalledWith('zufe_read_compiled_pdf', expect.any(Object)));
    adopt('second'); const rejected = expect(compiling).rejects.toThrow('会话已切换');
    pdf.resolve(new ArrayBuffer(4)); await rejected;
    expect(useThesisStore.getState()).toMatchObject({ projectId: 'second', compilation: null, pdfBytes: null, compiling: false });
  });

  it('preserves the last good PDF when the next compile fails', async () => {
    const project = adopt('paper'); const pdf = new ArrayBuffer(4);
    native.invoke.mockImplementation((command: string) => Promise.resolve(command === 'zufe_compile_project' ? result(0) : pdf));
    await compileThesisProject('paper'); updateThesisProject('paper', { ...project, revision: 1 });
    native.invoke.mockImplementation((command: string) => command === 'zufe_compile_project' ? Promise.reject(new Error('invalid formula')) : Promise.resolve());
    await expect(compileThesisProject('paper')).rejects.toThrow('invalid formula');
    expect(useThesisStore.getState()).toMatchObject({ compilation: { revision: 0 }, pdfBytes: pdf, compiling: false, compileError: 'Error: invalid formula' });
  });

  it('compiles the newest edits after a queued preview finishes', async () => {
    const project = adopt('paper'); const pending = deferred<Compilation>();
    native.invoke.mockImplementation((command: string, args: { revision?: number }) => command === 'zufe_compile_project'
      ? args.revision === 0 ? pending.promise : Promise.resolve(result(args.revision!))
      : Promise.resolve(new ArrayBuffer(4)));
    const first = compileThesisProject('paper');
    await vi.waitFor(() => expect(native.invoke).toHaveBeenCalledWith('zufe_compile_project', expect.any(Object)));
    updateThesisProject('paper', { ...project, revision: 1 });
    const second = compileThesisProject('paper'); const third = compileThesisProject('paper');
    pending.resolve(result(0)); await Promise.all([first, second, third]);
    expect(native.invoke.mock.calls.filter(([command]) => command === 'zufe_compile_project')).toHaveLength(2);
    expect(useThesisStore.getState().compilation?.revision).toBe(1);
  });

  it('does not leave the old paper when saving its pending input fails', async () => {
    const project = adopt('paper');
    useThesisStore.setState({ handle: { flush: () => updateThesisProject('paper', { ...project, revision: 1 }) } as unknown as ThesisEditorHandle });
    native.invoke.mockRejectedValue(new Error('disk full'));
    await expect(loadThesisProject('second')).rejects.toThrow('disk full');
    expect(native.invoke.mock.calls.map(([command]) => command)).toEqual(['zufe_project_save']);
    expect(useThesisStore.getState()).toMatchObject({ projectId: 'paper', dirty: true, status: 'ready' });
  });
});
