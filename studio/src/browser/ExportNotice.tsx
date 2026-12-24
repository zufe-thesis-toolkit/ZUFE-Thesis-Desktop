import * as React from 'react';
import { CircleCheck, X } from 'lucide-react';
import type { Dialogs } from '../common/protocol';
import { IconButton } from './ui';

export interface ExportedPdf {
  path: string;
  reviewPath?: string;
}

interface Props extends ExportedPdf {
  pdf: Dialogs['pdf'];
  dismiss: () => void;
}

const filename = (path: string) => path.split(/[/\\]/).pop();

export function ExportNotice({ path, reviewPath, pdf, dismiss }: Props) {
  const [hovered, hover] = React.useState(false);
  const [focused, focus] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string>();

  React.useEffect(() => {
    if (hovered || focused || busy) return;
    const timer = setTimeout(dismiss, 15000);
    return () => clearTimeout(timer);
  }, [hovered, focused, busy, dismiss]);

  const run = async (action: 'open' | 'reveal') => {
    if (busy) return;
    setBusy(true);
    try {
      setError(await pdf.action(path, action));
    } catch {
      setError('无法访问导出的 PDF。请稍后再试。');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="zt-toast zt-export-toast"
      role="status"
      onMouseEnter={() => hover(true)}
      onMouseLeave={() => hover(false)}
      onFocus={() => focus(true)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) focus(false);
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape') dismiss();
      }}
    >
      <CircleCheck size={17} className="zt-success" aria-hidden="true" />
      <strong>已导出 PDF</strong>
      <IconButton label="关闭提示" onClick={dismiss}>
        <X size={15} />
      </IconButton>
      <span className="zt-export-file zt-truncate" title={path}>
        {filename(path)}
      </span>
      {reviewPath && (
        <p className="zt-warning" title={reviewPath}>
          评阅表「{filename(reviewPath)}」含真实信息，请勿用于盲审。
        </p>
      )}
      {error && (
        <p className="zt-error" role="alert">
          {error}
        </p>
      )}
      <div className="zt-export-buttons">
        <button type="button" className="zt-primary" disabled={busy} onClick={() => void run('open')}>
          打开 PDF
        </button>
        <button type="button" disabled={busy} onClick={() => void run('reveal')}>
          打开所在文件夹
        </button>
      </div>
    </div>
  );
}
