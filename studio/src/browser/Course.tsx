import * as React from 'react';
import { createPortal } from 'react-dom';
import { Check, Copy, GraduationCap, X } from 'lucide-react';
import { editor } from '@theia/monaco-editor-core';
import type { Lesson, TourContext, CourseStep } from './tour-types';
import { lessonFocus, type LessonFocus, type ResultState } from './lesson-preview';
import { IconButton } from './ui';
import { guideLock, practiceResult, type Region } from './guide-lock';
import '../../src/browser/course.css';

const resourceDrag = '[data-guide^="place-"][draggable=true],[data-guide^="cite-"][draggable=true]';
const manuscript = '.zt-source[data-focused="true"] .zt-monaco .monaco-editor';

// A lesson appends to the same chapter. Do not let a selection, undo or
// backspace erase earlier exercises while only the current line is lit.
function beginWriting(
  host: HTMLElement,
  recordStart: (offset: number) => void,
  compose: (active: boolean) => void,
) {
  const view = editor.getEditors().find((e) => host.contains(e.getDomNode()));
  const model = view?.getModel();
  if (!view || !model) return;
  const end = model.getFullModelRange().getEndPosition();
  if (model.getValueLength() && model.getLineContent(end.lineNumber).trim()) {
    view.executeEdits('practice', [
      {
        range: {
          startLineNumber: end.lineNumber,
          startColumn: end.column,
          endLineNumber: end.lineNumber,
          endColumn: end.column,
        },
        text: '\n\n',
      },
    ]);
    view.pushUndoStop();
  }
  const start = model.getFullModelRange().getEndPosition();
  recordStart(model.getOffsetAt(start));
  view.setPosition(start);
  view.revealPosition(start);
  // Chromium's native EditContext emits composition events on the
  // EditContext object itself, outside window's event propagation path.
  const beginning = view.onDidCompositionStart(() => compose(true));
  const ending = view.onDidCompositionEnd(() => compose(false));
  compose(view.inComposition);
  const cursor = view.onDidChangeCursorSelection(({ selection, secondarySelections }) => {
    if (secondarySelections.length || selection.getStartPosition().isBefore(start)) {
      const end = model.getFullModelRange().getEndPosition();
      if (!end.isBefore(start)) view.setPosition(end);
    }
  });
  const guard = (e: Event) => {
    if (
      (e instanceof KeyboardEvent && e.key === 'Backspace' && !e.isComposing) ||
      (e instanceof InputEvent && e.inputType === 'deleteContentBackward')
    ) {
      const pos = view.getPosition();
      if (pos && !start.isBefore(pos) && view.getSelection()?.isEmpty()) {
        e.preventDefault();
        e.stopImmediatePropagation();
      }
    }
  };
  host.addEventListener('keydown', guard, true);
  host.addEventListener('beforeinput', guard, true);
  return () => {
    beginning.dispose();
    ending.dispose();
    cursor.dispose();
    host.removeEventListener('keydown', guard, true);
    host.removeEventListener('beforeinput', guard, true);
  };
}

function writingLine(host: HTMLElement, from?: number) {
  const view = editor.getEditors().find((e) => host.contains(e.getDomNode()));
  const pos = view?.getPosition();
  const caret = pos && view?.getScrolledVisiblePosition(pos);
  const rect = host.getBoundingClientRect();
  if (!view || !caret) return rect;
  const left = view.getLayoutInfo().contentLeft;
  const model = view.getModel();
  // One logical line can span several displayed rows. Illuminate the
  // whole current exercise, without exposing previous answers to edits.
  const first =
    from !== undefined && from >= 0 && model ? view.getScrolledVisiblePosition(model.getPositionAt(from)) : null;
  const last = first && model ? view.getScrolledVisiblePosition(model.getFullModelRange().getEndPosition()) : null;
  const top = Math.min(rect.height - caret.height, Math.max(0, first?.top ?? caret.top));
  const bottom = Math.min(rect.height, (last?.top ?? caret.top) + caret.height);
  return new DOMRect(
    rect.left + left,
    rect.top + top,
    Math.max(12, rect.width - left - 12),
    Math.max(caret.height, bottom - top),
  );
}

const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n));

// Keep the pointer on the actual control, even when a panel is moved, scrolled or resized.
function place(
  guide: HTMLElement,
  rect: DOMRect | null,
  target?: HTMLElement | null,
  output?: HTMLElement | null,
) {
  const box = guide.querySelector<HTMLElement>('.zt-guide-card')!;
  const light = guide.querySelector<HTMLElement>('.zt-guide-ring')!;
  const { innerHeight: h } = window;
  const w = output ? Math.max(340, output.getBoundingClientRect().left) : window.innerWidth;
  const gap = 18,
    pad = 10;
  const fromLibrary = target?.matches(resourceDrag) && target.closest('.zt-side');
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

export function Sample({ text }: { text: string }) {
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
        onMouseDown={(e) => e.preventDefault()}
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

type Props = {
  recompile: () => void;
  context: TourContext;
  close: () => void;
  lesson: Lesson;
  pointTo: (focus?: LessonFocus) => void;
};
type Checkpoint = { step: CourseStep; paper: TourContext['paper']; start: number };
export function Course({ context, close, lesson, pointTo, recompile }: Props) {
  const [index, go] = React.useState(0);
  const { steps } = lesson;
  const finished = index >= steps.length;
  const [modal, setModal] = React.useState<HTMLDialogElement | null>(null);
  const [help, hint] = React.useState('');
  const [recover, returnTo] = React.useState(-1);
  const anchor = React.useRef<HTMLDivElement>(null);
  const layer = React.useRef<HTMLDivElement>(null);
  const step = steps[Math.min(index, steps.length - 1)];
  const current = React.useRef(context);
  current.current = context;
  const retry = React.useRef(false);
  const previous = steps[index - 1];
  const needsConfirmation = !!(step.example || step.feedback || step.confirm);
  const [checkpoint, check] = React.useState<Checkpoint>();
  const [result, present] = React.useState<{ checkpoint: Checkpoint; state: ResultState }>();
  const confirmed =
    !finished && checkpoint?.step === step && checkpoint.paper === context.paper ? checkpoint : undefined;
  const rendered = confirmed && result?.checkpoint === confirmed ? result.state : undefined;
  const [slow, markSlow] = React.useState(false);
  const resetLine = React.useRef<() => void>(() => {});
  const commit = React.useRef<() => void>(() => {});
  React.useLayoutEffect(() => {
    markSlow(false);
    if (!confirmed || !step.feedback) return;
    let active = true;
    const focus = lessonFocus(current.current, step, confirmed.start, (state) => {
      if (active) present({ checkpoint: confirmed, state });
    });
    pointTo(focus);
    const timer = setTimeout(() => {
      if (active) markSlow(true);
    }, 8000);
    return () => {
      active = false;
      clearTimeout(timer);
      pointTo(undefined);
    };
  }, [confirmed, step, pointTo]);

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
    const lock = guideLock(guide);
    let writing: HTMLElement | null = null;
    let releaseWriting: (() => void) | undefined;
    let frame = 0,
      timer = 0,
      composing = false,
      start = step.target === 'editor' || step.fromLibrary ? -1 : 0,
      target: HTMLElement | null = null;
    let complete = false;
    let disposed = false;
    const schedule = () => {
      if (!disposed && !frame) frame = requestAnimationFrame(sync);
    };
    const resize = new ResizeObserver(schedule);
    resize.observe(box);
    const advance = () => {
      if (disposed || complete) return;
      complete = true;
      go((i) => i + 1);
    };
    function sync() {
      if (disposed) return;
      frame = 0;
      if (finished) {
        lock.update([]);
        hint('');
        returnTo(-1);
        guide.querySelector<HTMLElement>('.zt-guide-drop')!.hidden = true;
        place(guide, null);
        return;
      }
      const ctx = current.current;
      const editing = step.target === 'editor';
      const selector = editing ? manuscript : step.target;
      const el = root.querySelector<HTMLElement>(selector);
      const dragStep = !!el?.matches(resourceDrag);
      const composingSentence = dragStep && step.feedback?.target === 'text';
      const writingError = editing || dragStep ? ctx.writingError : undefined;
      // Only this exercise may satisfy a writing step. A previous paragraph
      // containing a valid example must not silently complete the next one.
      const attempt = (editing || composingSentence) && start >= 0 ? { ...ctx, text: ctx.text.slice(start) } : ctx;
      const ready = !!(
        start >= 0 &&
        !writingError &&
        step.done?.(attempt, el) &&
        !retry.current &&
        !composing &&
        (!editing || (ctx.active && !ctx.active.detached))
      );
      if (needsConfirmation) {
        const valid = ready && (!step.feedback || !modal);
        check((old) =>
          valid
            ? old?.step === step && old.paper === ctx.paper && old.start === start
              ? old
              : { step, paper: ctx.paper, start }
            : undefined,
        );
        commit.current = () => {
          if (valid && !composing && current.current.paper === ctx.paper) advance();
        };
      } else if (ready) {
        if (!timer) timer = window.setTimeout(advance, 180);
      } else {
        clearTimeout(timer);
        timer = 0;
      }
      const output = step.feedback && !modal ? root.querySelector<HTMLElement>('.zp-pages') : null;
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
      if (modal && !modal.contains(node) && !ready) {
        node = modal.querySelector('[aria-label="关闭"]');
        advice = '请完成当前操作，或关闭此窗口以继续。';
      } else if (node?.closest('[inert]')) {
        node = node.closest('[data-section]')?.querySelector('.zt-outline-section') ?? null;
        advice = '展开此分区以继续。';
      } else if (!node && !ready) {
        back = steps.findIndex((s) => s.title === step.recover);
        advice = back >= 0 ? '此窗口已关闭。请重新打开以继续。' : '请清除搜索条件或展开相应的分区。';
      }
      // A button cannot be used while the preceding input is invalid.
      // Keep the failing field editable instead of spotlighting a disabled action.
      if (
        !ready &&
        node?.matches('button:disabled,button[type=submit]') &&
        previous?.target &&
        previous.target !== 'editor'
      ) {
        const field = scope.querySelector<HTMLElement>(previous.target);
        if (
          field?.matches('input,textarea') &&
          scope.querySelector('[role=alert], [aria-invalid=true],.zt-error')
        ) {
          node = field;
          advice = '请更正高亮显示的内容，然后继续。';
        }
      }
      // After a drop or dialog submission, leave the finished result on
      // screen. A second drop must not create another placement by accident.
      const review = ready && !!step.feedback && !editing && !composingSentence && !step.example && !modal;
      if (review) node = null;
      // A resolved @name can occur in the middle of a sentence. Let the
      // learner finish typing while blocking a second accidental drop.
      if (ready && composingSentence) node = root.querySelector(manuscript);
      hint(writingError || (ready ? '' : advice));
      returnTo(back);
      const moved = target !== node;
      if (moved) {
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
      const drag = target?.matches(resourceDrag) && target.closest('.zt-side');
      const area = target?.matches('.monaco-editor')
        ? target
        : drag
          ? root.querySelector<HTMLElement>(manuscript)
          : null;
      if (writing !== area) {
        releaseWriting?.();
        writing = area;
        resetLine.current = () => {};
        if (editing) start = -1;
        releaseWriting = area
          ? beginWriting(
              area,
              (offset) => {
                start = offset;
                resetLine.current = () => {
                  if (disposed || composing) return;
                  const view = editor.getEditors().find((e) => area.contains(e.getDomNode()));
                  const model = view?.getModel();
                  if (!view || !model || offset > model.getValueLength()) return;
                  const from = model.getPositionAt(offset);
                  const end = model.getFullModelRange().getEndPosition();
                  view.executeEdits('practice-reset', [
                    {
                      range: {
                        startLineNumber: from.lineNumber,
                        startColumn: from.column,
                        endLineNumber: end.lineNumber,
                        endColumn: end.column,
                      },
                      text: '',
                    },
                  ]);
                  view.setPosition(from);
                  view.revealPosition(from);
                  view.focus();
                  schedule();
                };
                schedule();
              },
              (active) => {
                composing = active;
                if (active) {
                  check(undefined);
                  commit.current = () => {};
                }
                schedule();
              },
            )
          : undefined;
      }
      const drop = guide.querySelector<HTMLElement>('.zt-guide-drop')!;
      drop.hidden = !drag || !area;
      const allowed: Region[] = [];
      const add = (node: HTMLElement | null, rect = node?.getBoundingClientRect()) => {
        if (node && rect) allowed.push({ node, rect });
      };
      let rect: DOMRect | null = null;
      if (target) {
        const main = target.closest<HTMLElement>('.zt-tag-editor,.zt-percent') ?? target;
        rect = area === target ? writingLine(target, start) : main.getBoundingClientRect();
        add(main, rect);
        if (main.matches('input[data-at]')) {
          // Enable only the four cells used for manual entry, then the sample numbers for drag selection.
          const cells = main.dataset.at === '0-0' ? ['0-1', '1-0', '1-1'] : ['2-1', '3-1'];
          for (const address of cells) {
            const cell = scope.querySelector<HTMLElement>('input[data-at="' + address + '"]');
            if (!cell) continue;
            const bounds = cell.getBoundingClientRect();
            add(cell, bounds);
            rect = new DOMRect(
              rect.left,
              rect.top,
              Math.max(rect.right, bounds.right) - rect.left,
              Math.max(rect.bottom, bounds.bottom) - rect.top,
            );
          }
        }
        if (area) {
          if (drag) {
            const line = writingLine(area, start);
            add(area, line);
            Object.assign(drop.style, {
              left: line.left + 'px',
              top: line.top + 'px',
              width: line.width + 'px',
              height: line.height + 'px',
            });
          }
          const picker = root.querySelector<HTMLElement>('.zt-refs:not([hidden])');
          if (picker) add(picker);
        }
        if (target.matches('.zt-quick input')) add(scope.querySelector(practiceResult));
      }
      // Keep the inserted source visible alongside its typeset result.
      // The review is read-only until the learner chooses Continue.
      const readOnly = review
        ? root.querySelector<HTMLElement>(step.feedback?.target === 'chapter' ? '.zt-outline-tree' : manuscript)
        : null;
      lock.update(allowed, output, readOnly);
      if (moved && target) {
        if (area)
          editor
            .getEditors()
            .find((e) => area.contains(e.getDomNode()))
            ?.focus();
        else if (target.matches('input,textarea')) target.focus({ preventScroll: true });
      }
      place(guide, rect, target, output);
    }
    function handle(e: Event) {
      if (e.target instanceof Node && guide.contains(e.target)) return;
      if (['input', 'paste', 'change'].includes(e.type)) retry.current = false;
      if (e.type === 'dragstart') guide.dataset.dragging = 'true';
      if (e.type === 'dragend' || e.type === 'drop') delete guide.dataset.dragging;
      if (e.type === 'compositionstart') composing = true;
      if (e.type === 'compositionend') composing = false;
      if (
        step.event === e.type &&
        e.target instanceof Node &&
        target?.contains(e.target) &&
        target.matches(step.target)
      )
        advance();
      if (['input', 'paste', 'compositionstart'].includes(e.type)) {
        if (needsConfirmation) {
          check(undefined);
          commit.current = () => {};
        }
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
      attributeFilter: ['hidden', 'inert', 'aria-pressed', 'aria-expanded', 'aria-selected', 'disabled'],
    });
    const events = new Set([
      'click',
      'dragstart',
      'dragend',
      'drop',
      'input',
      'paste',
      'change',
      'compositionstart',
      'compositionend',
      'scroll',
      'resize',
      'transitionend',
    ]);
    events.forEach((name) => window.addEventListener(name, handle, true));
    refresh.current = schedule;
    sync();
    return () => {
      // Layout effects can request one last refresh as React switches
      // dialogs. A retired step must never steal focus from the next one.
      disposed = true;
      resetLine.current = () => {};
      commit.current = () => {};
      refresh.current = () => {};
      events.forEach((name) => window.removeEventListener(name, handle, true));
      releaseWriting?.();
      lock.dispose();
      observer.disconnect();
      resize.disconnect();
      target?.removeAttribute('data-coach');
      cancelAnimationFrame(frame);
      clearTimeout(timer);
    };
  }, [modal, step, finished, index, previous, steps, needsConfirmation]);

  const canRetry =
    !finished &&
    !!modal &&
    previous?.example &&
    previous.target !== 'editor' &&
    document.querySelector(previous.target)?.matches('input:not([data-at]),textarea');
  const unavailable =
    !!(confirmed && step.feedback && !rendered && (slow || context.previewError)) || rendered === 'unavailable';
  const canContinue = !!confirmed && (!step.feedback || rendered === 'shown');
  const content = (
    <div ref={layer} className="zt-guide" role="region" aria-label="跟练引导">
      <div className="zt-guide-shade" aria-hidden="true" />
      <div className="zt-guide-ring" hidden />
      <div className="zt-guide-drop" hidden />
      <div
        className="zt-guide-card"
        data-step={step.title}
        data-output={step.feedback?.target}
        data-ready={canContinue}
      >
        <div className="zt-guide-content zt-scroll">
          <div className="zt-guide-head">
            <GraduationCap size={17} />
            <span className="zt-truncate">{lesson.title}</span>
            <span className="zt-spacer" />
            <progress aria-label="本节进度" max={steps.length} value={Math.min(steps.length, index + 1)} />
            <IconButton label="结束跟练" onClick={close}>
              <X size={15} />
            </IconButton>
          </div>
          {finished ? (
            <>
              <h3>练习已完成</h3>
              <p>现在可以在沙箱里自由尝试。要学习其他内容，请打开右上角的“使用手册”。</p>
              <button type="button" className="zt-primary" onClick={close}>
                继续探索
              </button>
            </>
          ) : (
            <div key={step.title}>
              <div aria-live="polite">
                <h3>{step.title}</h3>
                <p>
                  {(help || step.body)
                    .split(/(`[^`\n]+`)/g)
                    .map((s, i) => (i % 2 ? <code key={i}>{s.slice(1, -1)}</code> : s))}
                </p>
              </div>
              {(!help || step.target === 'editor') && step.example && <Sample text={step.example} />}
              {recover >= 0 && help && (
                <button type="button" className="zt-link" onClick={() => go(recover)}>
                  返回“{steps[recover].title}”
                </button>
              )}
              {step.feedback && confirmed && (
                <div className="zt-guide-result" role="status" aria-live="polite">
                  {rendered === 'shown' ? (
                    <>
                      <strong>查看右侧 PDF</strong>
                      {step.feedback.description}
                    </>
                  ) : unavailable ? (
                    <>
                      {context.previewError || '暂时无法显示本次排版。请重试，或跳过预览继续练习。'}
                      <button
                        type="button"
                        className="zt-link"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => {
                          check({ ...confirmed });
                          recompile();
                        }}
                      >
                        重试预览
                      </button>
                    </>
                  ) : (
                    '正在更新右侧 PDF…'
                  )}
                </div>
              )}
              <div className="zt-guide-actions">
                {(step.target === 'editor' ||
                  (step.fromLibrary && (!confirmed || step.feedback?.target === 'text'))) && (
                  <button
                    type="button"
                    title="清空本步输入，保留前面的练习"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => resetLine.current()}
                  >
                    重写本步
                  </button>
                )}
                {canRetry && (
                  <button
                    type="button"
                    onClick={() => {
                      retry.current = true;
                      go(index - 1);
                    }}
                  >
                    重新输入
                  </button>
                )}
                <span className="zt-spacer" />
                <button type="button" onClick={close} title="结束跟练，留在沙箱中自由试写">
                  退出跟练
                </button>
                {needsConfirmation && (
                  <button
                    type="button"
                    className="zt-primary"
                    disabled={!canContinue && !unavailable}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={(event) => {
                      if (event.detail < 2 && (canContinue || unavailable)) commit.current();
                    }}
                  >
                    {unavailable ? '跳过预览' : '继续'}
                  </button>
                )}
              </div>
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
