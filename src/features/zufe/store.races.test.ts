import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createProject, generateMappedProject, generateProject, normalizeDocument, type Project } from '@zufe/thesis-editor/model';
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
  it('sends image bytes only when assets change, not on article typing', async () => {
    const initial = createProject(); initial.assets['assets/photo.png'] = 'YWJj';
    adopt('resources', initial);
    native.invoke.mockImplementation((_command, args) => Promise.resolve(result(args.revision)));
    await compileThesisProject('resources');
    const project = useThesisStore.getState().session!.project;
    updateThesisProject('resources', { ...project, revision: 1, info: { ...project.info, title: 'Typing' } });
    await compileThesisProject('resources');
    expect(native.invoke.mock.calls[0][1]).toMatchObject({ assets: initial.assets, reuseAssets: false });
    expect(native.invoke.mock.calls[1][1]).toMatchObject({ reuseAssets: true });
    expect(native.invoke.mock.calls[1][1]).not.toHaveProperty('assets');
    updateThesisProject('resources', { ...project, revision: 2, assets: { 'assets/photo.png': 'ZGVm' } });
    await compileThesisProject('resources');
    expect(native.invoke.mock.calls[2][1]).toMatchObject({ reuseAssets: false, assets: { 'assets/photo.png': 'ZGVm' } });
  });

  it('resends the same version once when a restarted compiler needs its assets', async () => {
    adopt('restart');
    native.invoke.mockResolvedValueOnce(result(0));
    await compileThesisProject('restart');
    const project = useThesisStore.getState().session!.project;
    updateThesisProject('restart', { ...project, revision: 1 });
    native.invoke.mockRejectedValueOnce('ZUFE_ASSETS_REQUIRED: restarted').mockResolvedValueOnce(result(1));
    await compileThesisProject('restart');
    expect(native.invoke.mock.calls[1][1]).toMatchObject({ revision: 1, reuseAssets: true });
    expect(native.invoke.mock.calls[2][1]).toMatchObject({ revision: 1, reuseAssets: false, assets: {} });
    expect(native.invoke.mock.calls[1][1].files).toEqual(native.invoke.mock.calls[2][1].files);
  });

  it.each(['compile failure', 'invalid response'])('reuploads restored image bytes after %s', async (failure) => {
    const initial = createProject(); initial.assets['assets/photo.png'] = 'YWJj';
    adopt('undo-assets', initial);
    native.invoke.mockResolvedValueOnce(result(0));
    await compileThesisProject('undo-assets');
    const original = useThesisStore.getState().session!.project;
    updateThesisProject('undo-assets', { ...original, revision: 1, assets: { 'assets/photo.png': 'ZGVm' } });
    if (failure === 'compile failure') native.invoke.mockRejectedValueOnce(new Error('invalid formula'));
    else native.invoke.mockResolvedValueOnce({ ...result(1), baseRevision: 99, pages: [null] });
    await expect(compileThesisProject('undo-assets')).rejects.toThrow();
    updateThesisProject('undo-assets', { ...original, revision: 2 });
    native.invoke.mockResolvedValueOnce(result(2));
    await compileThesisProject('undo-assets');
    expect(native.invoke.mock.calls[2][1]).toMatchObject({ reuseAssets: false, assets: { 'assets/photo.png': 'YWJj' } });
  });
  it('publishes a completed mapped layout while keeping newer edits dirty and independent from autosave', async () => {
    const project = adopt('project'); project.assets['assets/a.png'] = 'AA==';
    updateThesisProject('project', { ...project, revision: 1, info: { ...project.info, title: '请求时题目' } });
    const pending = deferred<Compilation>();
    native.invoke.mockImplementation((command: string) => command === 'zufe_compile_project' ? pending.promise : Promise.resolve());
    const compiling = compileThesisProject('project');
    await vi.waitFor(() => expect(native.invoke).toHaveBeenCalledWith('zufe_compile_project', expect.any(Object)));
    const request = native.invoke.mock.calls.find(([command]) => command === 'zufe_compile_project')![1];
    expect(request).toMatchObject({ projectId: 'project', revision: 1, anonymous: false, assets: { 'assets/a.png': 'AA==' } });
    expect(request.files['main.typ']).toContain('请求时题目');
    expect(native.invoke.mock.calls.some(([command]) => command === 'zufe_project_save')).toBe(false);
    updateThesisProject('project', { ...project, revision: 2, info: { ...project.info, title: '排版期间的新题目' } });
    pending.resolve(result(1)); await compiling;
    expect(useThesisStore.getState()).toMatchObject({ dirty: true, compilation: { revision: 1 } });
    expect(useThesisStore.getState().compilation?.sourceMap).toEqual(expect.any(Array));
    expect(native.invoke.mock.calls.some(([command]) => command === 'zufe_read_compiled_pdf')).toBe(false);
    expect(useThesisStore.getState().session!.project.info.title).toBe('排版期间的新题目');
    expect(request.files['main.typ']).not.toContain('排版期间的新题目');
  });

  it('attaches the source map belonging to the exact serialized revision', async () => {
    const project = adopt('mapped');
    const content = normalizeDocument({ type: 'doc', content: [{ type: 'paragraph', attrs: { id: 'mapped-block' }, content: [{ type: 'text', text: '中文 # 与 emoji🙂' }] }] });
    const snapshot = { ...project, revision: 1, sections: project.sections.map((section, index) => index === 2 ? { ...section, content } : section) };
    updateThesisProject('mapped', snapshot);
    const expected = generateMappedProject(snapshot, { preview: true });
    native.invoke.mockResolvedValue(result(1));
    const compiled = await compileThesisProject('mapped');
    expect(native.invoke.mock.calls[0][1].files).toEqual(expected.files);
    expect(compiled.sourceMap).toEqual(expected.sourceMap);
    expect(compiled.sourceMap).toEqual(expect.arrayContaining([expect.objectContaining({ blockId: 'mapped-block', file: expect.stringMatching(/^chapters\//) })]));
  });

  it('joins only explicitly acknowledged unchanged pages and drops trailing pages', async () => {
    const project = adopt('delta');
    native.invoke.mockResolvedValueOnce({ ...result(0), baseRevision: null, pages: ['cover', 'body', 'trailing'] });
    await compileThesisProject('delta');
    updateThesisProject('delta', { ...project, revision: 1 });
    native.invoke.mockResolvedValueOnce({ ...result(1), baseRevision: 0, pages: [null, 'edited'] });
    const compiled = await compileThesisProject('delta');
    expect(native.invoke.mock.calls[1][1].baseRevision).toBe(0);
    expect(compiled.pages).toEqual(['cover', 'edited']);
  });

  it('rejects missing or wrong delta bases instead of displaying another revision', async () => {
    const project = adopt('delta');
    native.invoke.mockResolvedValueOnce({ ...result(0), baseRevision: null, pages: [null] });
    await expect(compileThesisProject('delta')).rejects.toThrow('缺少基础页面');
    native.invoke.mockResolvedValueOnce({ ...result(0), baseRevision: null });
    await compileThesisProject('delta');
    updateThesisProject('delta', { ...project, revision: 1 });
    native.invoke.mockResolvedValueOnce({ ...result(1), baseRevision: 99, pages: [null] });
    await expect(compileThesisProject('delta')).rejects.toThrow('基础版本不一致');
    expect(useThesisStore.getState().compilation?.revision).toBe(0);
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

  it('keeps compilation independent of a pending disk save and isolates both when the session changes', async () => {
    const original = adopt('workspace'); updateThesisProject('workspace', { ...original, revision: 1 });
    const pendingSave = deferred<void>(); const pendingCompile = deferred<Compilation>();
    native.invoke.mockImplementation((command: string) => command === 'zufe_project_save' ? pendingSave.promise : pendingCompile.promise);
    const saving = saveThesisProject('workspace');
    await vi.waitFor(() => expect(native.invoke).toHaveBeenCalledOnce());
    const compiling = compileThesisProject('workspace');
    expect(native.invoke.mock.calls.map(([command]) => command)).toEqual(['zufe_project_save', 'zufe_compile_project']);
    adopt('workspace');
    const rejected = expect(compiling).rejects.toThrow('会话已切换');
    pendingCompile.resolve(result(1)); await rejected;
    pendingSave.resolve(); await saving;
    expect(useThesisStore.getState()).toMatchObject({ compilation: null, dirty: false });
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
  it('publishes mapped pages immediately and generates the matching PDF only after 350 ms of idle', async () => {
    adopt('paper'); const pdf = new Uint8Array([37, 80, 68, 70]).buffer;
    const receive = vi.fn();
    useThesisStore.setState({ handle: { flush: vi.fn(), setCompilation: receive } as unknown as ThesisEditorHandle });
    native.invoke.mockImplementation((command: string) => Promise.resolve(command === 'zufe_compile_project' ? result(0) : pdf));
    const compiled = await compileThesisProject('paper');
    expect(useThesisStore.getState()).toMatchObject({ compiling: false, compileError: null, pdfBytes: null, pdfLoading: true });
    expect(useThesisStore.getState().compilation?.revision).toBe(0);
    expect(receive).toHaveBeenCalledWith(compiled);
    expect(native.invoke.mock.calls.map(([command]) => command)).toEqual(['zufe_compile_project']);
    await vi.advanceTimersByTimeAsync(349);
    expect(useThesisStore.getState().pdfBytes).toBeNull();
    await vi.advanceTimersByTimeAsync(1);
    expect(useThesisStore.getState().pdfBytes).toBe(pdf);
    expect(useThesisStore.getState()).toMatchObject({ pdfRevision: 0, pdfLoading: false });
    expect(native.invoke).toHaveBeenCalledWith('zufe_read_compiled_pdf', { projectId: 'paper', revision: 0 });
  });

  it('does not publish a PDF that finishes after another paper opens', async () => {
    adopt('paper'); const pdf = deferred<ArrayBuffer>();
    native.invoke.mockImplementation((command: string) => command === 'zufe_compile_project' ? Promise.resolve(result(0)) : pdf.promise);
    await compileThesisProject('paper');
    await vi.advanceTimersByTimeAsync(350);
    expect(native.invoke).toHaveBeenCalledWith('zufe_read_compiled_pdf', expect.any(Object));
    adopt('second'); pdf.resolve(new ArrayBuffer(4)); await Promise.resolve();
    expect(useThesisStore.getState()).toMatchObject({ projectId: 'second', compilation: null, pdfBytes: null, compiling: false, pdfLoading: false });
  });

  it('rejects a slow PDF from an older revision after a newer PDF has arrived', async () => {
    const project = adopt('paper'); const oldPdf = deferred<ArrayBuffer>(); const newPdf = new ArrayBuffer(8);
    native.invoke.mockImplementation((command: string, args: { revision?: number }) => command === 'zufe_compile_project'
      ? Promise.resolve(result(args.revision!))
      : command === 'zufe_read_compiled_pdf' ? args.revision === 0 ? oldPdf.promise : Promise.resolve(newPdf) : Promise.resolve());
    await compileThesisProject('paper'); await vi.advanceTimersByTimeAsync(350);
    updateThesisProject('paper', { ...project, revision: 1 });
    await compileThesisProject('paper'); await vi.advanceTimersByTimeAsync(350);
    expect(useThesisStore.getState().pdfBytes).toBe(newPdf);
    oldPdf.resolve(new ArrayBuffer(4)); await Promise.resolve();
    expect(useThesisStore.getState().pdfBytes).toBe(newPdf);
    expect(useThesisStore.getState().pdfRevision).toBe(1);
  });

  it('cancels pending PDF generation during typing and retains the last good pages on PDF failure', async () => {
    const project = adopt('paper');
    native.invoke.mockImplementation((command: string, args: { revision?: number }) => command === 'zufe_compile_project'
      ? Promise.resolve(result(args.revision!)) : command === 'zufe_read_compiled_pdf' ? Promise.reject(new Error('PDF unavailable')) : Promise.resolve());
    await compileThesisProject('paper'); await vi.advanceTimersByTimeAsync(300);
    updateThesisProject('paper', { ...project, revision: 1 });
    await vi.advanceTimersByTimeAsync(100);
    expect(native.invoke.mock.calls.some(([command]) => command === 'zufe_read_compiled_pdf')).toBe(false);
    await compileThesisProject('paper'); await vi.advanceTimersByTimeAsync(350);
    expect(useThesisStore.getState()).toMatchObject({ compilation: { revision: 1 }, pdfBytes: null, pdfLoading: false, compileError: 'PDF 预览生成失败：Error: PDF unavailable' });
  });

  it('preserves the last good PDF when the next compile fails', async () => {
    const project = adopt('paper'); const pdf = new ArrayBuffer(4);
    native.invoke.mockImplementation((command: string) => Promise.resolve(command === 'zufe_compile_project' ? result(0) : pdf));
    await compileThesisProject('paper'); await vi.advanceTimersByTimeAsync(350); updateThesisProject('paper', { ...project, revision: 1 });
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

  it('coalesces identical failed requests instead of retrying once per waiting keystroke', async () => {
    adopt('paper');
    let reject!: (error: Error) => void;
    native.invoke.mockReturnValue(new Promise((_resolve, fail) => { reject = fail; }));
    const attempts = [compileThesisProject('paper'), compileThesisProject('paper'), compileThesisProject('paper')];
    const settled = Promise.allSettled(attempts);
    reject(new Error('invalid formula'));
    expect((await settled).every((result) => result.status === 'rejected')).toBe(true);
    expect(native.invoke).toHaveBeenCalledOnce();
    expect(useThesisStore.getState()).toMatchObject({ compiling: false, compileError: 'Error: invalid formula' });
  });

  it('never replaces a newer published layout with a lower revision', async () => {
    adopt('paper'); const pending = deferred<Compilation>();
    native.invoke.mockReturnValue(pending.promise);
    const compiling = compileThesisProject('paper');
    const receive = vi.fn();
    useThesisStore.setState({ compilation: result(1), handle: { flush: vi.fn(), setCompilation: receive } as unknown as ThesisEditorHandle });
    pending.resolve(result(0)); await compiling;
    expect(useThesisStore.getState().compilation?.revision).toBe(1);
    expect(receive).not.toHaveBeenCalled();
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
