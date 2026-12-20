import * as React from 'react';
import { Check, X } from 'lucide-react';
import { keywordProblem } from '../common/keywords';
import type { Info } from '../common/protocol';

export interface Preferences {
  theme: 'system' | 'light' | 'dark';
  large: boolean;
  fontSize: number;
  wrap: boolean;
  lineNumbers: boolean;
  zoom: 'width' | 'page' | '100';
}

export const defaults: Preferences = {
  theme: 'dark',
  large: false,
  fontSize: 16,
  wrap: true,
  lineNumbers: true,
  zoom: 'width',
};

export function useStored<T>(key: string, fallback: T): [T, React.Dispatch<React.SetStateAction<T>>] {
  const [value, change] = React.useState<T>(() => {
    try {
      const item = localStorage.getItem(key);
      return item ? (JSON.parse(item) ?? fallback) : fallback;
    } catch {
      return fallback;
    }
  });
  React.useEffect(() => {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {
      /* Device preferences are optional. */
    }
  }, [key, value]);
  return [value, change];
}

export function useDark(theme: Preferences['theme']) {
  const [system, setSystem] = React.useState(() => matchMedia('(prefers-color-scheme: dark)').matches);
  React.useEffect(() => {
    const media = matchMedia('(prefers-color-scheme: dark)');
    const change = () => setSystem(media.matches);
    media.addEventListener('change', change);
    return () => media.removeEventListener('change', change);
  }, []);
  return theme === 'dark' || (theme === 'system' && system);
}

export const degrees = [
  ['bachelor', 0, '本科毕业论文'],
  ['bachelor', 1, '本科专业实践一'],
  ['bachelor', 2, '本科专业实践二'],
  ['master', 0, '硕士学位论文'],
  ['doctor', 0, '博士学位论文'],
] as const;

export function degreeIndex(info: Info) {
  return Math.max(
    0,
    degrees.findIndex(([degree, style]) => info.degree === degree && Number(info['report-style'] ?? 0) === style),
  );
}

export function Degree({ info, onChange }: { info: Info; onChange: (patch: Info) => void }) {
  return (
    <label className="zt-field">
      论文类型
      <select
        value={degreeIndex(info)}
        onChange={(e) => {
          const [degree, style] = degrees[Number(e.currentTarget.value)];
          onChange({ degree, 'report-style': style });
        }}
      >
        {degrees.map((d, i) => (
          <option value={i} key={d[2]}>
            {d[2]}
          </option>
        ))}
      </select>
    </label>
  );
}

export function errorText(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  return message.replace(/^(Error: )+/, '') || '操作未完成，请重试。';
}

export function IconButton({
  label,
  children,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return (
    <button className="zt-icon" type="button" title={label} aria-label={label} {...props}>
      {children}
    </button>
  );
}

export function Toggle({
  label,
  checked,
  onChange,
  disabled,
}: {
  label: string;
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <label className="zt-row zt-toggle">
      {label}
      <input
        type="checkbox"
        role="switch"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.currentTarget.checked)}
      />
    </label>
  );
}

export function Modal({
  title,
  onClose,
  children,
  wide,
  busy = false,
}: {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
  wide?: boolean;
  busy?: boolean;
}) {
  const ref = React.useRef<HTMLDialogElement>(null);
  const titleId = React.useId();
  React.useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    dialog.querySelector<HTMLElement>('[data-focus]')?.focus();
    return () => dialog.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className={'zt-modal' + (wide ? ' zt-wide' : '')}
      aria-labelledby={titleId}
      data-title={title}
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) onClose();
      }}
    >
      <div className="zt-dialog-title">
        <h2 id={titleId}>{title}</h2>
        <IconButton label="关闭" onClick={onClose} disabled={busy}>
          <X size={17} />
        </IconButton>
      </div>
      {children}
    </dialog>
  );
}

export function Confirm({
  title,
  message,
  action,
  onAction,
  onClose,
  discard,
  danger,
}: {
  title: string;
  message: string;
  action: string;
  onAction: () => void;
  onClose: () => void;
  discard?: { action: string; run: () => void };
  danger?: boolean;
}) {
  return (
    <Modal title={title} onClose={onClose}>
      <div className="zt-modal-body zt-copy">{message}</div>
      <footer>
        {discard && (
          <button type="button" className="zt-discard" onClick={discard.run}>
            {discard.action}
          </button>
        )}
        <button type="button" data-focus onClick={onClose}>
          取消
        </button>
        <button type="button" className={danger ? 'zt-delete' : 'zt-primary'} onClick={onAction}>
          {action}
        </button>
      </footer>
    </Modal>
  );
}

export function NewProject({
  practice = false,
  onCreate,
  onClose,
}: {
  practice?: boolean;
  onCreate: (info: Info, git: boolean) => Promise<void>;
  onClose: () => void;
}) {
  const [info, update] = React.useState<Info>({
    title: '',
    degree: 'bachelor',
    'report-style': 0,
  });
  const [git, enable] = React.useState(true);
  const [busy, setBusy] = React.useState(false);
  const [error, report] = React.useState('');
  const title = String(info.title).trim();
  return (
    <Modal title={practice ? '新建练习论文' : '新建论文'} onClose={onClose} busy={busy}>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (busy || !title) return;
          setBusy(true);
          report('');
          try {
            await onCreate({ ...info, title }, git);
          } catch (err) {
            report(errorText(err));
          } finally {
            setBusy(false);
          }
        }}
      >
        <div className="zt-modal-body zt-stack">
          <label className="zt-field">
            论文题目
            <input
              data-focus
              required
              placeholder="输入题目，之后可以修改"
              value={String(info.title)}
              onChange={(e) => update({ ...info, title: e.currentTarget.value })}
            />
          </label>
          {practice && <small>请选择一个新文件夹。练习稿包含一张供你练习使用的入口示意图。</small>}
          <Degree info={info} onChange={(patch) => update({ ...info, ...patch })} />
          <label className="zt-check">
            <input type="checkbox" checked={git} onChange={(e) => enable(e.currentTarget.checked)} />
            启用本地版本记录（推荐）
          </label>
          {error && (
            <div role="alert" className="zt-error">
              {error}
            </div>
          )}
        </div>
        <footer>
          <button type="button" onClick={onClose} disabled={busy}>
            取消
          </button>
          <button type="submit" className="zt-primary" disabled={!title || busy}>
            {busy ? '正在创建…' : '选择保存位置'}
          </button>
        </footer>
      </form>
    </Modal>
  );
}

export function Empty({ children }: { children: React.ReactNode }) {
  return <div className="zt-empty">{children}</div>;
}

/** Keep the unfinished word in the paper too, so a keyboard save or a switch
 * to another panel never loses what is currently in the input. */
export function TagField({
  label,
  field,
  values,
  update,
}: {
  label: string;
  field: string;
  values: string[];
  update: (next: string[]) => void;
}) {
  const id = React.useId();
  const input = React.useRef<HTMLInputElement>(null);
  const [pending, setPending] = React.useState({ text: '', added: false });
  const tags = pending.added && values.at(-1) === pending.text.trim() ? values.slice(0, -1) : values;
  const history = React.useRef<{ past: string[][]; future: string[][] }>({ past: [], future: [] });
  const remember = (previous: string[], next: string[]) => {
    if (JSON.stringify(previous) === JSON.stringify(next)) return;
    history.current.past.push(previous);
    if (history.current.past.length > 100) history.current.past.shift();
    history.current.future = [];
  };
  const pendingProblem = keywordProblem(field, pending.text);
  const change = (raw: string, commit = false, composing = false) => {
    const parts = composing ? [raw] : raw.split(/[;；,，、\r\n]/);
    const text = commit ? '' : (parts.pop() ?? '');
    const next = [...new Set([...tags, ...parts.map((s) => s.trim()).filter(Boolean)])];
    if (commit || parts.length) remember(tags, [...next]);
    const word = text.trim();
    const added = !!word && !next.includes(word);
    if (added) next.push(word);
    setPending({ text, added });
    if (next.length !== values.length || next.some((value, i) => values[i] !== value)) update(next);
  };
  const remove = (index: number) => {
    const next = values.filter((_, i) => i !== index);
    remember(values, next);
    update(next);
    input.current?.focus();
  };
  const finish = () => {
    if (pending.text) change(pending.text, true);
  };
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (document.activeElement !== input.current || e.isComposing || !(e.metaKey || e.ctrlKey) || e.altKey)
        return;
      const key = e.key.toLowerCase();
      if (key !== 'z' && key !== 'y') return;
      const redo = e.shiftKey || key === 'y';
      const { past, future } = history.current;
      const from = redo ? future : past;
      if (pending.text && !redo) {
        e.preventDefault();
        e.stopImmediatePropagation();
        future.push(values);
        setPending({ text: '', added: false });
        update(tags);
        return;
      }
      const previous = from.pop();
      if (!previous) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      (redo ? past : future).push(values);
      setPending({ text: '', added: false });
      update(previous);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  });
  return (
    <div className="zt-field">
      <label htmlFor={id}>{label}</label>
      <div
        className="zt-tag-editor"
        onClick={(event) => {
          if (event.target === event.currentTarget) input.current?.focus();
        }}
      >
        {tags.map((tag, i) => (
          <span className="zt-tag" aria-invalid={!!keywordProblem(field, tag)} key={tag + '/' + i}>
            <span title={keywordProblem(field, tag) ?? tag} className="zt-truncate">
              {tag}
            </span>
            <IconButton label={'移除 ' + tag} onMouseDown={(e) => e.preventDefault()} onClick={() => remove(i)}>
              <X size={12} />
            </IconButton>
          </span>
        ))}
        <input
          id={id}
          ref={input}
          aria-label={label}
          value={pending.text}
          aria-invalid={!!pendingProblem}
          title={pendingProblem}
          placeholder="输入后按回车添加"
          onBlur={finish}
          onChange={(event) =>
            change(event.currentTarget.value, false, (event.nativeEvent as InputEvent).isComposing)
          }
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
            if (event.key === 'Enter') {
              event.preventDefault();
              finish();
            }
            if (event.key === 'Backspace' && !pending.text && tags.length && !event.repeat) {
              event.preventDefault();
              remove(tags.length - 1);
            }
          }}
          onPaste={(event) => {
            const text = event.clipboardData.getData('text/plain');
            if (!/[\n\r;；,，、]/.test(text)) return;
            event.preventDefault();
            const node = event.currentTarget;
            const start = node.selectionStart ?? node.value.length;
            const end = node.selectionEnd ?? start;
            change(node.value.slice(0, start) + text + node.value.slice(end), true);
          }}
        />
      </div>
    </div>
  );
}

export function Mark({ size = 24 }: { size?: number }) {
  return (
    <img
      className="zt-mark"
      src="./app-icon.png"
      width={size}
      height={size}
      alt="ZUFE Thesis Toolkit"
      draggable={false}
    />
  );
}

export function Tabs<T extends string>({
  labels,
  active,
  select,
}: {
  labels: readonly T[];
  active: T;
  select: (label: T) => void;
}) {
  return (
    <div className="zt-tabs">
      {labels.map((label) => (
        <button type="button" key={label} aria-pressed={label === active} onClick={() => select(label)}>
          {label}
        </button>
      ))}
    </div>
  );
}

export function StatusIcon({ ok }: { ok: boolean }) {
  return ok ? (
    <Check size={14} className="zt-success" aria-label="可用" />
  ) : (
    <span className="zt-warning">缺少</span>
  );
}
