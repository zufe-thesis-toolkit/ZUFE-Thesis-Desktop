import * as React from 'react';
import katex from 'katex';
import { unfinishedMath } from '../common/equations';
import { newKey, upsertBlock } from '../common/document';
import type { Paper, ThesisBlock } from '../common/protocol';
import type { ValidateName } from './ResourceItems';
import { Modal, errorText } from './ui';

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

export function languageLabel(language?: string) {
  return languages.find(([id]) => id === language?.toLowerCase())?.[1] || language || '纯文本';
}

export const Formula = React.memo(function Formula({ tex }: { tex: string }) {
  const ref = React.useRef<HTMLSpanElement>(null);
  React.useLayoutEffect(() => {
    const node = ref.current!;
    try {
      katex.render(tex, node, {
        displayMode: true,
        throwOnError: true,
        trust: false,
        maxSize: 12,
        maxExpand: 500,
        strict: 'ignore',
      });
    } catch {
      node.textContent = tex;
    }
  }, [tex]);
  return <span ref={ref} className="zt-equation-preview" aria-label={tex} />;
});

// Accept complete display formulas pasted from an existing manuscript.
export function formulaSource(input: string) {
  const text = input.trim();
  const display = /^\$\$([\s\S]+?)\$\$(?:\s*\{#[^}]*\})?$/.exec(text) ?? /^\\\[([\s\S]+?)\\\]$/.exec(text);
  return display ? display[1].trim() : text;
}

type Props = {
  paper: Paper;
  change: (paper: Paper) => void;
  validateName: ValidateName;
  close: () => void;
  kind: ThesisBlock['kind'];
  block?: ThesisBlock;
  preview?: boolean;
};

export function BlockEditor({ paper, change, validateName, close, kind, block, preview }: Props) {
  const equation = kind === 'equation';
  const noun = equation ? '公式' : '代码';
  const [viewing, view] = React.useState(!!preview);
  const [key] = React.useState(() => block?.key ?? newKey(kind));
  const [name, rename] = React.useState(block?.name ?? '');
  const [language, select] = React.useState(block ? block.language || 'text' : 'python');
  const [text, edit] = React.useState(block?.source ?? '');
  const [error, report] = React.useState('');
  const source = equation ? formulaSource(text) : text;
  const hint = equation && source ? unfinishedMath(source) : undefined;
  const problem = name.trim() && name.trim() !== block?.name ? validateName(name.trim(), key) : '';
  const disabled = !!problem || !name.trim() || !source.trim() || hint?.severity === 'error';
  function submit(event: React.FormEvent) {
    event.preventDefault();
    if (disabled) return;
    try {
      // Existing unlabelled fences may have no language at all. Merely
      // opening their settings must not rewrite a project on disk.
      const syntax = equation || (language === 'text' && block && !block.language) ? undefined : language;
      const named = name.trim();
      if (!block || named !== block.name || source !== block.source || syntax !== block.language) {
        change(upsertBlock(paper, { kind, key, name: named, source, ...(syntax ? { language: syntax } : {}) }));
      }
      close();
    } catch (err) {
      report(errorText(err));
    }
  }
  if (viewing && block)
    return (
      <Modal icon={kind} title={noun + '预览 · ' + block.name} onClose={close} wide>
        <div className="zt-modal-body zt-resource-preview">
          {equation ? <Formula tex={block.source} /> : <pre>{block.source}</pre>}
        </div>
        <footer>
          <button type="button" onClick={close}>
            关闭
          </button>
          <button type="button" className="zt-primary" onClick={() => view(false)}>
            编辑{noun}
          </button>
        </footer>
      </Modal>
    );
  const nameField = (
    <label className="zt-field">
      {noun}名称
      <input
        data-focus
        data-guide={'name-' + noun}
        required
        aria-invalid={!!problem}
        value={name}
        placeholder={equation ? '例如 样本均值' : '例如 数据清洗步骤'}
        onChange={(event) => {
          rename(event.currentTarget.value);
          report('');
        }}
      />
    </label>
  );
  return (
    <Modal icon={kind} title={block ? noun + '设置' : '新建' + noun} onClose={close} wide>
      <form onSubmit={submit}>
        <div className="zt-modal-body zt-stack zt-code-form">
          {equation ? (
            nameField
          ) : (
            <div className="zt-block-meta">
              {nameField}
              <label className="zt-field">
                语言
                <select
                  aria-label="语言"
                  value={language}
                  onChange={(event) => {
                    select(event.currentTarget.value);
                    report('');
                  }}
                >
                  {!languages.some(([id]) => id === language) && <option value={language}>{language}</option>}
                  {languages.map(([id, label]) => (
                    <option key={id} value={id}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          )}
          <label className={'zt-field' + (equation ? ' zt-formula-source' : '')}>
            {equation ? 'LaTeX 源码' : '代码内容'}
            <textarea
              data-guide={'source-' + noun}
              aria-label={equation ? 'LaTeX 源码' : '代码内容'}
              required
              spellCheck={false}
              autoCapitalize="off"
              autoCorrect="off"
              wrap={equation ? 'soft' : 'off'}
              placeholder={equation ? '例如 E = mc^2，无需输入美元符号' : '在这里粘贴或输入代码'}
              value={text}
              onChange={(e) => {
                edit(e.currentTarget.value);
                report('');
              }}
            />
          </label>
          {equation && (
            <div className="zt-resource-preview zt-block-result">
              {source ? <Formula tex={source} /> : <span className="zt-muted">公式预览</span>}
            </div>
          )}
          {hint && !problem && !error && (
            <p className={hint.severity === 'error' ? 'zt-error' : 'zt-warning'} role="status">
              {hint.message}
            </p>
          )}
          {(problem || error) && (
            <p className="zt-error" role="alert">
              {problem || error}
            </p>
          )}
        </div>
        <footer>
          <button type="button" onClick={close}>
            取消
          </button>
          <button className="zt-primary" type="submit" data-guide={'add-' + noun} disabled={disabled}>
            {block ? '确定' : '添加' + noun}
          </button>
        </footer>
      </form>
    </Modal>
  );
}
