import * as React from 'react';
import katex from 'katex';
import { renameEquation } from '../common/document';
import type { Paper, Target } from '../common/protocol';
import { errorText, Modal } from './ui';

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
      // A partially typed or unsupported expression should remain legible.
      node.textContent = tex;
    }
  }, [tex]);
  return <span ref={ref} className="zt-equation-preview" title={tex} />;
});

export function equationProblem(target: Target, reference: string, targets: Target[]) {
  if (target.key.replace(/^eq-/, '') === reference) return '';
  if (!reference) return '请填写引用名。';
  if (!/^[A-Za-z][A-Za-z0-9_-]*$/.test(reference))
    return '请用英文字母开头，后面可用英文字母、数字、下划线或短横线。';
  if (targets.some((t) => t.key !== target.key && t.key.toLowerCase() === 'eq-' + reference.toLowerCase()))
    return '引用名 @eq-' + reference + ' 已被使用，请换一个。';
  return '';
}

export function EquationSettings({
  paper,
  target,
  targets,
  change,
  close,
}: {
  paper: Paper;
  target: Target;
  targets: Target[];
  change: (paper: Paper) => void;
  close: () => void;
}) {
  const original = target.key.replace(/^eq-/, '');
  const [reference, setReference] = React.useState(original);
  const [error, report] = React.useState('');
  const problem = equationProblem(target, reference, targets);
  return (
    <Modal title="公式设置" onClose={close}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (problem) return;
          try {
            if (reference !== original) change(renameEquation(paper, target, 'eq-' + reference));
            close();
          } catch (err) {
            report(errorText(err));
          }
        }}
      >
        <div className="zt-modal-body zt-stack zt-resource-preview">
          <Formula tex={target.title} />
          <label className="zt-field">
            引用名
            <span className="zt-image-reference">
              <span aria-hidden="true">@eq-</span>
              <input
                data-focus
                aria-label="引用名"
                aria-invalid={!!(problem || error)}
                required
                autoCapitalize="off"
                autoComplete="off"
                spellCheck={false}
                placeholder="model"
                value={reference}
                onChange={(event) => {
                  setReference(event.currentTarget.value);
                  report('');
                }}
                onFocus={(event) => event.currentTarget.select()}
              />
            </span>
          </label>
          {problem || error ? (
            <p className="zt-error" role="alert">
              {problem || error}
            </p>
          ) : (
            <span className="zt-muted">修改后，正文中对这条公式的引用会同步更新。</span>
          )}
        </div>
        <footer>
          <button type="button" onClick={close}>
            取消
          </button>
          <button type="submit" className="zt-primary" disabled={!!problem}>
            确定
          </button>
        </footer>
      </form>
    </Modal>
  );
}
