import * as React from 'react';
import { Plus } from 'lucide-react';
import { newKey } from '../common/document';
import { Modal } from './ui';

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

export function languageLabel(language: string) {
  return languages.find(([id]) => id === language.toLowerCase())?.[1] || language || '纯文本';
}

export function NewCode({ readOnly, insert }: { readOnly: boolean; insert: (text: string) => void }) {
  const [open, show] = React.useState(false);
  return (
    <>
      <button type="button" className="zt-add" disabled={readOnly} onClick={() => show(true)}>
        <Plus size={14} />
        插入代码块
      </button>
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
