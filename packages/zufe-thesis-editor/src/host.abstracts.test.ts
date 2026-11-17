// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mountThesisEditor } from './host';
import { createProject, validateProject, type NodeJSON } from './thesis';
import type { ThesisEditorHandle } from './host-types';
let handle: ThesisEditorHandle | undefined;
afterEach(() => { handle?.destroy(); handle = undefined; document.body.replaceChildren(); vi.useRealTimers(); });

describe('abstract window document commands and dates', () => {
  it('uses the local creation day and fills an empty date in a current-format project', () => {
    vi.useFakeTimers(); vi.setSystemTime(new Date(2026, 10, 18, 0, 5));
    const project = createProject();
    expect(project.info).toMatchObject({ date: '2026-11-18', dateCn: '2026年11月', dateEn: 'November 2026' });
    project.info.date = ''; project.info.dateCn = ''; project.info.dateEn = '';
    expect(validateProject(project).info.date).toBe('2026-11-18');
    project.info.date = '2026-09-01'; expect(validateProject(project).info.date).toBe('2026-09-01');
  });
  it('updates both fixed abstracts and keywords in one undoable transaction, preserving all section identities', () => {
    const project = createProject();
    const container = document.createElement('div'); document.body.append(container);
    const changes = vi.fn(); handle = mountThesisEditor(container, { project, onChange: changes, renderMath: async () => '<svg></svg>' });
    const untouchedBody = handle.editor.state.doc.child(2);
    const cnId = project.sections[0].content.content![0].attrs!.id;
    const cn: NodeJSON = { type: 'doc', content: [{ type: 'paragraph', attrs: { id: cnId }, content: [{ type: 'text', text: '中文摘要正文' }] }, { type: 'paragraph', content: [{ type: 'text', text: '第二段' }] }] };
    const en: NodeJSON = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'English abstract.' }] }] };
    expect(handle.dispatch({ type: 'setAbstracts', abstractCn: cn, abstractEn: en, keywordsCn: ['研究', '结果'], keywordsEn: ['research', 'results'] })).toBe(true);
    const changed = handle.getProject();
    expect(changes).toHaveBeenCalledTimes(1); expect(changed.revision).toBe(project.revision + 1);
    expect(changed.sections.map(section => section.id)).toEqual(project.sections.map(section => section.id));
    expect(changed.sections[0].content.content![0].attrs!.id).toBe(cnId);
    expect(changed.sections[0].content.content![1].attrs!.id).toEqual(expect.any(String));
    expect(changed.sections.slice(2)).toMatchObject(project.sections.slice(2)); expect(handle.editor.state.doc.child(2)).toBe(untouchedBody);
    expect(changed.info.keywordsCn).toEqual(['研究', '结果']); expect(changed.info.keywordsEn).toEqual(['research', 'results']);
    expect(handle.dispatch({ type: 'undo' })).toBe(true);
    expect(handle.getProject().sections).toMatchObject(project.sections); expect(handle.getProject().info).toEqual(project.info);
  });
});
