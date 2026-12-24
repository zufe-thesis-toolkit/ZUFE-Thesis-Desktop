import * as React from 'react';

export function SidebarSection({
  id,
  title,
  count,
  height,
  closed,
  otherClosed,
  toggle,
  highlight,
  actions,
  children,
}: {
  id: string;
  title: string;
  count?: number;
  height: number;
  closed: boolean;
  otherClosed: boolean;
  toggle: () => void;
  highlight?: boolean;
  actions?: React.ReactNode;
  children: React.ReactNode;
}) {
  const size = closed
    ? 'var(--zt-section-height)'
    : otherClosed
      ? 'calc(100% - var(--zt-section-height))'
      : height === 100
        ? '100%'
        : 'calc(' + height + '% - 0.5px)';
  return (
    <div data-section={id} role="group" aria-label={title} style={{ height: size }}>
      <div className="zt-section-header">
        <button
          type="button"
          className="zt-outline-section"
          aria-expanded={!closed}
          title={(closed ? '展开' : '收起') + '“' + title + '”'}
          data-highlight={highlight && closed}
          onClick={toggle}
        >
          <span className="codicon codicon-chevron-down" aria-hidden="true" />
          {title}
          {!!count && (
            <span className="zt-outline-count" aria-hidden="true">
              {count}
            </span>
          )}
        </button>
        {actions && <div className="zt-outline-bar">{actions}</div>}
      </div>
      <div className="zt-scroll zt-section-scroll" inert={closed} aria-hidden={closed}>
        {children}
      </div>
    </div>
  );
}

export function SectionDivider({
  label,
  height,
  resize,
  initialHeight,
}: {
  label: string;
  height: number;
  resize: (height: number) => void;
  initialHeight: number;
}) {
  const adjust = (value: number) => resize(Math.max(15, Math.min(85, Math.round(value))));
  return (
    <div
      role="separator"
      className="zt-outline-divider"
      aria-label={label}
      aria-orientation="horizontal"
      aria-valuemin={15}
      aria-valuemax={85}
      aria-valuenow={height}
      title="拖动调整分区高度，双击恢复默认比例"
      tabIndex={0}
      onDoubleClick={() => resize(initialHeight)}
      onKeyDown={(event) => {
        switch (event.key) {
          case 'ArrowUp':
            adjust(height - 3);
            break;
          case 'ArrowDown':
            adjust(height + 3);
            break;
          case 'Home':
            adjust(15);
            break;
          case 'End':
            adjust(85);
            break;
          default:
            return;
        }
        event.preventDefault();
      }}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        event.currentTarget.dataset.resizing = 'true';
        event.preventDefault();
      }}
      onLostPointerCapture={(event) => {
        delete event.currentTarget.dataset.resizing;
      }}
      onPointerMove={(event) => {
        const target = event.currentTarget;
        if (!target.hasPointerCapture(event.pointerId)) return;
        const rect = target.parentElement!.getBoundingClientRect();
        adjust(((event.clientY - rect.top) / rect.height) * 100);
      }}
    />
  );
}
