import * as React from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronLeft, ChevronDown, Copy, GraduationCap, X } from 'lucide-react';
import { editor } from '@theia/monaco-editor-core';
import { course, setup } from './course-content';
import type { CourseStep, TourContext } from './tour-types';
import { IconButton, useStored } from './ui';
import '../../src/browser/course.css';

const pages = course.flatMap((lesson, unit) => lesson.steps.map((step, part) => ({ step, unit, part, lesson })));
const initial = { root: '', index: 0, done: [] as number[] };
const valid = (n: number) => Number.isInteger(n) && n >= 0 && n < pages.length;
export function useCourse() {
  const [stored, save] = useStored('zufe.walkthrough.v1', initial);
  const index = valid(stored.index) ? stored.index : 0;
  const done = new Set(Array.isArray(stored.done) ? stored.done.filter(valid) : []);
  const root = typeof stored.root === 'string' ? stored.root : '';
  const go = (n: number) => {
    if (valid(n)) save({ root, index: n, done: [...done] });
  };
  const finish = (skip = false) => {
    const next = index + 1;
    if (!skip) done.add(index);
    save({ root, index: valid(next) ? next : index, done: [...done] });
  };
  return {
    ...pages[index],
    root,
    index,
    done,
    finish,
    go,
    begin: (root: string) => save({ ...initial, root }),
    total: pages.length,
  };
}
type Study = ReturnType<typeof useCourse>;

function writingLine(host: HTMLElement) {
  const view = editor.getEditors().find((e) => host.contains(e.getDomNode()));
  const pos = view?.getPosition();
  const caret = pos && view?.getScrolledVisiblePosition(pos);
  const rect = host.getBoundingClientRect();
  if (!view || !caret) return rect;
  const left = view.getLayoutInfo().contentLeft;
  return new DOMRect(
    rect.left + left,
    rect.top + Math.min(rect.height - caret.height, Math.max(0, caret.top)),
    Math.max(12, rect.width - left - 12),
    caret.height,
  );
}

const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n));

// Keep the pointer on the actual control, even when a panel is moved, scrolled or resized.
function place(guide: HTMLElement, rect: DOMRect | null, target?: HTMLElement | null) {
  const box = guide.querySelector<HTMLElement>('.zt-guide-card')!;
  const light = guide.querySelector<HTMLElement>('.zt-guide-ring')!;
  const { innerWidth: w, innerHeight: h } = window;
  const gap = 18,
    pad = 10;
  const fromLibrary = target?.draggable && target.closest('.zt-side');
  const writing = target?.classList.contains('monaco-editor');
  const grid = target?.matches('input[data-at]');
  const sideSpace = rect ? Math.max(w - rect.right, rect.left) - gap - pad - 5 : 0;
  const narrow = fromLibrary ? fromLibrary.getBoundingClientRect().right - 18 : sideSpace;
  box.style.width = narrow >= 235 && narrow < 310 ? narrow + 'px' : '';
  const { width, height } = box.getBoundingClientRect();
  let x = w - width - 20,
    y = h - height - 38,
    side = '';
  light.hidden = !rect;
  if (rect) {
    const left = clamp(rect.left - 3, 2, w - 2),
      right = clamp(rect.right + 3, left, w - 2);
    const top = clamp(rect.top - 3, 2, h - 2),
      bottom = clamp(rect.bottom + 3, top, h - 2);
    Object.assign(light.style, {
      left: left + 'px',
      top: top + 'px',
      width: right - left + 'px',
      height: bottom - top + 'px',
    });
    const cx = (left + right) / 2,
      cy = (top + bottom) / 2;
    x = clamp(cx - width / 2, pad, w - width - pad);
    y = clamp(cy - height / 2, pad, h - height - pad);
    const aboveOrBelow = fromLibrary && Math.max(h - bottom, top) > 185;
    if (!aboveOrBelow && (writing || grid) && left - gap - width >= pad) {
      side = 'right';
      x = left - gap - width;
    } else if (!aboveOrBelow && right + gap + width + pad <= w) {
      side = 'left';
      x = right + gap;
    } else if (!aboveOrBelow && left - gap - width >= pad) {
      side = 'right';
      x = left - gap - width;
    } else if (h - bottom >= top) {
      side = 'top';
      y = bottom + gap;
    } else {
      side = 'bottom';
      y = top - height - gap;
    }
    const horizontal = side === 'top' || side === 'bottom';
    const available = horizontal ? (side === 'top' ? h - bottom : top) - gap - pad : h - pad * 2;
    box.style.maxHeight = Math.max(142, available) + 'px';
    box.style.setProperty(
      '--arrow',
      clamp(horizontal ? cx - x : cy - y, 14, (horizontal ? width : height) - 14) + 'px',
    );
  } else box.style.maxHeight = h - pad * 2 + 'px';
  box.dataset.side = side;
  box.style.left = clamp(x, pad, w - width - pad) + 'px';
  box.style.top = clamp(y, pad, h - height - pad) + 'px';
  box.style.visibility = 'visible';
}

function Sample({ text }: { text: string }) {
  const [copied, set] = React.useState('');
  React.useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => set(''), 2000);
    return () => clearTimeout(t);
  }, [copied]);
  return (
    <div className="zt-guide-example">
      <pre className="zt-scroll">{text}</pre>
      <button
        type="button"
        className="zt-link"
        aria-label="复制示例"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(text);
            set('已复制');
          } catch {
            set('请选中后复制');
          }
        }}
      >
        {copied ? <Check size={13} /> : <Copy size={13} />}
        {copied || '复制示例'}
      </button>
    </div>
  );
}

export type Intro = Pick<CourseStep, 'title' | 'body' | 'target'> & {
  number: number;
  action?: string;
  secondary?: boolean;
};
type Props = { study: Study; context?: TourContext; close: () => void; intro?: Intro; practice?: () => void };
export function Course({ study, context, close, intro, practice }: Props) {
  const [creating, setCreating] = React.useState(0);
  const [finished, end] = React.useState(study.done.size === study.total && !!context);
  const [menu, expand] = React.useState(false);
  const [previous, setPrevious] = React.useState<number>();
  const [modal, setModal] = React.useState<HTMLDialogElement | null>(null);
  const [help, hint] = React.useState('');
  const [recover, returnTo] = React.useState(-1);
  const anchor = React.useRef<HTMLDivElement>(null);
  const layer = React.useRef<HTMLDivElement>(null);
  const step: CourseStep =
    previous !== undefined ? pages[previous].step : (intro ?? (context ? study.step : setup[creating]));
  const next = (skip = false) => {
    if (!context) {
      setCreating(1);
      return;
    }
    if (study.index === pages.length - 1) end(true);
    study.finish(skip);
  };
  const current = React.useRef({ context, next });
  current.current = { context, next };

  // An open native <dialog> makes its siblings inert. Mount within the top dialog
  // and keep the form, pointer targets and keyboard focus owned by the real UI.
  React.useLayoutEffect(() => {
    const root = anchor.current!.closest('.zt-workspace')!;
    const sync = () => setModal([...root.querySelectorAll<HTMLDialogElement>('dialog[open]')].at(-1) ?? null);
    const observer = new MutationObserver(sync);
    observer.observe(root, { childList: true, attributes: true, subtree: true, attributeFilter: ['open'] });
    sync();
    return () => observer.disconnect();
  }, []);
  const refresh = React.useRef<() => void>(() => {});
  React.useLayoutEffect(() => refresh.current());
  React.useLayoutEffect(() => {
    const guide = layer.current!;
    const root = anchor.current!.closest<HTMLElement>('.zt-workspace')!;
    const scope = modal ?? root;
    const box = guide.querySelector<HTMLElement>('.zt-guide-card')!;
    let frame = 0,
      timer = 0,
      composing = false,
      target: HTMLElement | null = null;
    let complete = false;
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(sync);
    };
    const resize = new ResizeObserver(schedule);
    resize.observe(box);
    const advance = () => {
      if (complete) return;
      complete = true;
      current.current.next();
    };
    function sync() {
      frame = 0;
      if (finished || previous !== undefined) {
        hint('');
        returnTo(-1);
        guide.querySelector<HTMLElement>('.zt-guide-drop')!.hidden = true;
        place(guide, null);
        return;
      }
      const ctx = current.current.context;
      const editing = step.target === 'editor';
      const selector = editing ? '.zt-source[data-focused="true"] .zt-monaco .monaco-editor' : step.target;
      const el = root.querySelector<HTMLElement>(selector);
      const ready = ctx
        ? step.done?.(ctx, el)
        : !intro && creating === 0 && !!(el as HTMLInputElement)?.value.trim();
      const drag = el?.draggable && el.closest('.zt-side');
      const writingArea =
        drag && root.querySelector<HTMLElement>('.zt-source[data-focused="true"] .zt-monaco .monaco-editor');
      const drop = guide.querySelector<HTMLElement>('.zt-guide-drop')!;
      drop.hidden = !writingArea;
      if (writingArea) {
        const line = writingLine(writingArea);
        Object.assign(drop.style, {
          left: line.left + 'px',
          top: line.top + 'px',
          width: line.width + 'px',
          height: line.height + 'px',
        });
      }
      if (
        previous === undefined &&
        ready &&
        !menu &&
        !composing &&
        (!editing || (ctx?.active && !ctx.active.detached))
      ) {
        if (!timer) timer = window.setTimeout(advance, editing || el?.matches('input,textarea') ? 650 : 240);
      } else {
        clearTimeout(timer);
        timer = 0;
      }
      let node = el;
      let advice = '',
        back = -1;
      if (editing && (!ctx?.active || ctx.active.detached)) {
        node = root.querySelector('.zt-rail [aria-label="大纲"]');
        advice = '在“大纲”中选择已加入正文的章节，然后继续写作。';
      } else if (!node && step.panel && ctx) {
        const rail = root.querySelector<HTMLElement>('.zt-rail [aria-label="' + step.panel + '"]');
        if (rail?.getAttribute('aria-current') !== 'true') {
          node = rail;
          advice = '选择左侧的“' + step.panel + '”以继续。';
        }
      }
      if (
        modal?.querySelector('.zt-versions') &&
        step.recover === '打开历史版本' &&
        !node &&
        modal.querySelector('[data-guide=enable-git]')
      ) {
        node = modal.querySelector('[data-guide=enable-git]');
        advice = '选择“开启本地版本记录”，然后输入版本说明。';
      } else if (modal && !modal.contains(node)) {
        node = modal.querySelector('[aria-label="关闭"]') ?? modal;
        advice = '请完成当前操作，或关闭此窗口以继续。';
      } else if (node?.closest('[inert]')) {
        node = node.closest('[data-section]')?.querySelector('.zt-outline-section') ?? null;
        advice = '展开此分区以继续。';
      } else if (!node && !ready) {
        back = pages.findIndex((p) => p.step.title === step.recover);
        advice = back >= 0 ? '此窗口已关闭。请重新打开以继续。' : '请清除搜索条件或展开相应的分区。';
      }
      hint(ready ? '' : advice);
      returnTo(back);
      if (target !== node) {
        if (target) {
          resize.unobserve(target);
          target.removeAttribute('data-coach');
        }
        target = node;
        if (target) {
          target.setAttribute('data-coach', 'true');
          resize.observe(target);
          if (!editing) target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        }
      }
      place(
        guide,
        target ? (editing && !advice ? writingLine(target) : target.getBoundingClientRect()) : null,
        target,
      );
    }
    function handle(e: Event) {
      if (e.target instanceof Node && guide.contains(e.target)) return;
      if (e.type === 'dragstart') guide.dataset.dragging = 'true';
      if (e.type === 'dragend' || e.type === 'drop') delete guide.dataset.dragging;
      if (e.type === 'compositionstart') composing = true;
      if (e.type === 'compositionend') composing = false;
      if (
        previous === undefined &&
        !menu &&
        step.event === e.type &&
        target?.contains(e.target as Node) &&
        target.matches(step.target)
      )
        advance();
      if (e.type === 'input' || e.type === 'compositionstart') {
        clearTimeout(timer);
        timer = 0;
      }
      schedule();
    }
    const observer = new MutationObserver((records) => {
      if (records.some((r) => !guide.contains(r.target))) schedule();
    });
    observer.observe(scope, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['inert', 'aria-pressed', 'aria-expanded', 'aria-selected', 'disabled'],
    });
    const events = new Set([
      'click',
      'dragstart',
      'dragend',
      'drop',
      'input',
      'change',
      'compositionstart',
      'compositionend',
      'scroll',
      'resize',
      'transitionend',
      ...(step.event ? [step.event] : []),
    ]);
    events.forEach((name) => window.addEventListener(name, handle, true));
    refresh.current = schedule;
    schedule();
    return () => {
      events.forEach((name) => window.removeEventListener(name, handle, true));
      observer.disconnect();
      resize.disconnect();
      target?.removeAttribute('data-coach');
      cancelAnimationFrame(frame);
      clearTimeout(timer);
    };
  }, [modal, step, finished, menu, creating, previous]);

  const number = intro?.number ?? (context ? study.part + 1 : creating + 1);
  const count = intro ? 3 : context ? study.lesson.steps.length : setup.length;
  const label =
    previous !== undefined ? '回顾上一步' : intro ? '开始之前' : context ? study.lesson.title : '新建练习论文';
  const content = (
    <div ref={layer} className="zt-guide" role="region" aria-label="跟练引导">
      <div className="zt-guide-ring" hidden />
      <div className="zt-guide-drop" hidden />
      <div className="zt-guide-card" data-step={step.title}>
        <div className="zt-guide-content zt-scroll">
          <div className="zt-guide-head">
            <GraduationCap size={17} />
            {context ? (
              <button type="button" aria-label="课程目录" aria-expanded={menu} onClick={() => expand(!menu)}>
                <span className="zt-truncate">{label}</span>
                <ChevronDown size={13} />
              </button>
            ) : (
              label
            )}
            <span className="zt-spacer" />
            {!finished && previous === undefined && (
              <small>
                {number} / {count}
              </small>
            )}
            <IconButton label={context ? '暂停引导' : '退出引导'} onClick={close}>
              <X size={15} />
            </IconButton>
          </div>
          {menu ? (
            <nav aria-label="跳到课程">
              {course.map((l, i) => (
                <button
                  key={l.id}
                  type="button"
                  aria-current={study.unit === i}
                  onClick={() => {
                    const first = pages.findIndex((p) => p.lesson === l);
                    const missing = pages.findIndex((p, n) => p.lesson === l && !study.done.has(n));
                    study.go(missing < 0 ? first : missing);
                    setPrevious(undefined);
                    end(false);
                    expand(false);
                  }}
                >
                  {i + 1}　{l.title}
                  <span className="zt-spacer" />
                  {pages.every((p, n) => p.lesson !== l || study.done.has(n)) && <Check size={14} />}
                </button>
              ))}
            </nav>
          ) : finished ? (
            <>
              <h3>练习已结束</h3>
              <p>
                已完成 {study.done.size} / {study.total}{' '}
                步。选择课程名称可查看其他操作。若要重新开始，请转到“设置”中的“新手教程”。
              </p>
              <button type="button" className="zt-primary" onClick={close}>
                结束引导
              </button>
            </>
          ) : (
            <div key={step.title}>
              <div aria-live="polite">
                <h3>{step.title}</h3>
                <p>
                  {(previous !== undefined ? step.body : help || step.body)
                    .split(/(`[^`\n]+`)/g)
                    .map((s, i) => (i % 2 ? <code key={i}>{s.slice(1, -1)}</code> : s))}
                </p>
              </div>
              {!help && step.example && <Sample text={step.example} />}
              {intro?.action && (
                <button
                  type="button"
                  className={intro.secondary ? 'zt-link zt-later' : 'zt-primary'}
                  onClick={practice}
                >
                  {intro.action}
                </button>
              )}
              {recover >= 0 && help && (
                <button type="button" className="zt-link" onClick={() => study.go(recover)}>
                  返回“{pages[recover].step.title}”
                </button>
              )}
              {previous !== undefined ? (
                <button className="zt-link" type="button" onClick={() => setPrevious(undefined)}>
                  返回当前操作
                </button>
              ) : (
                context && (
                  <div className="zt-guide-actions">
                    <button type="button" disabled={!study.index} onClick={() => setPrevious(study.index - 1)}>
                      <ChevronLeft size={13} />
                      回顾上一步
                    </button>
                    <span className="zt-spacer" />
                    <button type="button" onClick={() => next(true)}>
                      跳过这步
                    </button>
                  </div>
                )
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
  return (
    <>
      <div hidden ref={anchor} />
      {modal ? createPortal(content, modal) : content}
    </>
  );
}
