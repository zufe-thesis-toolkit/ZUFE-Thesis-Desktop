import * as React from 'react';
import { Plus } from 'lucide-react';
import { codeBlocks, newKey, visibleChapters } from '../common/document';
import type { Paper, Target } from '../common/protocol';
import { Empty, Modal } from './ui';

const languages = [
  ['python', 'Python'],
  ['r', 'R'],
  ['sql', 'SQL'],
  ['matlab', 'MATLAB'],
  ['java', 'Java'],
  ['c', 'C'],
  ['cpp', 'C++'],
  ['cs', 'C#'],
  ['javascript', 'JavaScript'],
  ['typescript', 'TypeScript'],
  ['go', 'Go'],
  ['rust', 'Rust'],
  ['bash', 'Shell'],
  ['json', 'JSON'],
  ['html', 'HTML'],
  ['css', 'CSS'],
  ['latex', 'LaTeX'],
  ['typst', 'Typst'],
  ['text', '纯文本'],
];

function CodeForm({ apply, close }: { apply: (value: string) => void; close: () => void }) {
  const [language, setLanguage] = React.useState('python');
  const [caption, setCaption] = React.useState('');
  const [text, setText] = React.useState('');
  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    if (!text.trim()) return;
    // A longer fence lets users paste Markdown examples containing backticks.
    let fence = '```';
    for (const run of text.matchAll(/`{3,}/g)) {
      if (run[0].length >= fence.length) fence = run[0] + '`';
    }
    const title = caption.trim();
    const suffix = title ? '\n: ' + title + ' {#' + newKey('code') + '}' : '';
    apply('\n\n' + fence + language + '\n' + text.replace(/\n$/, '') + '\n' + fence + suffix + '\n\n');
  };
  return (
    <Modal title="插入代码块" onClose={close} wide>
      <form onSubmit={submit}>
        <div className="zt-modal-body zt-stack zt-code-form">
          <div className="zt-code-meta">
            <label className="zt-field">
              语言
              <select value={language} onChange={(e) => setLanguage(e.currentTarget.value)}>
                {languages.map(([id, name]) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
            <label className="zt-field">
              题注（可选）
              <input
                placeholder="例如 数据清洗步骤"
                value={caption}
                onChange={(e) => setCaption(e.currentTarget.value)}
              />
            </label>
          </div>
          <label className="zt-field">
            代码内容
            <textarea
              data-focus
              required
              spellCheck={false}
              autoCapitalize="off"
              autoCorrect="off"
              wrap="off"
              value={text}
              placeholder="在这里粘贴或输入代码"
              onChange={(e) => setText(e.currentTarget.value)}
            />
          </label>
        </div>
        <footer>
          <button type="button" onClick={close}>
            取消
          </button>
          <button type="submit" className="zt-primary" disabled={!text.trim()}>
            插入
          </button>
        </footer>
      </form>
    </Modal>
  );
}

export function CodeLibrary({
  paper,
  targets,
  filter,
  readOnly,
  insert,
  go,
}: {
  paper: Paper;
  targets: Target[];
  filter: string;
  readOnly: boolean;
  insert: (text: string) => void;
  go: (id: string, line: number) => void;
}) {
  const [open, show] = React.useState(false);
  const chapters = React.useMemo(() => {
    const query = filter.trim().toLowerCase();
    const ordered = [...visibleChapters(paper), ...paper.chapters.filter((c) => c.detached)];
    const keyed = new Map(
      targets.filter((t) => t.kind === 'code').map((t) => [t.chapterId + ':' + t.line, t.key]),
    );
    return ordered
      .map((chapter) => {
        const blocks = codeBlocks(chapter)
          .map((block) => ({
            ...block,
            key: block.key ?? keyed.get(chapter.id + ':' + block.line),
            language:
              languages.find(([id]) => id === block.language.toLowerCase())?.[1] || block.language || '纯文本',
          }))
          .filter(
            (block) =>
              !query ||
              [chapter.title, block.language, block.title, block.key, block.text]
                .join(' ')
                .toLowerCase()
                .includes(query),
          );
        return { chapter, blocks };
      })
      .filter((group) => group.blocks.length);
  }, [paper, targets, filter]);
  return (
    <>
      <button type="button" className="zt-add" disabled={readOnly} onClick={() => show(true)}>
        <Plus size={14} />
        插入代码块
      </button>
      {chapters.map(({ chapter, blocks }) => (
        <section key={chapter.id} className="zt-code-section">
          <h4>
            {chapter.title}
            {chapter.detached && ' · 未进入文章'}
          </h4>
          {blocks.map((block) => {
            const title = block.title || block.text.trim().split('\n', 1)[0] || '空代码块';
            return (
              <button
                key={block.line}
                type="button"
                className="zt-item"
                onClick={() => go(chapter.id, block.line)}
                title={'转到' + chapter.title + '第 ' + block.line + ' 行'}
              >
                <span>{title}</span>
                <small className="zt-truncate">
                  {block.language} · 第 {block.line} 行{block.key && ' · @' + block.key}
                </small>
              </button>
            );
          })}
        </section>
      ))}
      {!chapters.length && <Empty>{filter ? '未找到匹配结果' : '暂无代码块'}</Empty>}
      {open && (
        <CodeForm
          apply={(block) => {
            show(false);
            insert(block);
          }}
          close={() => show(false)}
        />
      )}
    </>
  );
}
