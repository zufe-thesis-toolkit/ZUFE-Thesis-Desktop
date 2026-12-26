import * as React from 'react';
import {
  ArrowRight,
  ArrowUp,
  ChevronRight,
  FileText,
  Folder,
  HardDrive,
  House,
  Monitor,
  Download,
  FolderOpen,
} from 'lucide-react';
import type { Dialogs, ThesisService, WorkspaceDirectory, WorkspacePlace } from '../common/protocol';
import { Modal, errorText } from './ui';
import '../../src/browser/open-project.css';

export function OpenProject({
  dialogs,
  service,
  nearby,
  onClose,
  onOpen,
}: {
  dialogs: Dialogs;
  service: ThesisService;
  nearby?: string;
  onClose: () => void;
  onOpen: (path: string) => void;
}) {
  const [places, setPlaces] = React.useState<WorkspacePlace[]>([]);
  const [directory, setDirectory] = React.useState<WorkspaceDirectory>();
  const [input, type] = React.useState('');
  const [selected, select] = React.useState<string>();
  const [busy, setBusy] = React.useState(true);
  const [error, report] = React.useState('');
  const request = React.useRef(0);
  const list = React.useRef<HTMLDivElement>(null);
  const location = React.useRef<HTMLInputElement>(null);
  React.useLayoutEffect(() => {
    if (location.current) location.current.scrollLeft = location.current.scrollWidth;
  }, [directory]);
  const visit = React.useCallback(
    async (path: string) => {
      const id = ++request.current;
      setBusy(true);
      select(undefined);
      report('');
      try {
        const result = await service.browse(path);
        if (id !== request.current) return;
        type(result.path);
        setDirectory(result);
        select(result.selected);
        list.current?.scrollTo(0, 0);
      } catch (err) {
        if (id === request.current) report(errorText(err));
      } finally {
        if (id === request.current) setBusy(false);
      }
    },
    [service],
  );
  React.useEffect(() => {
    let active = true;
    void dialogs
      .places()
      .then((items) => {
        if (!active) return;
        setPlaces(items);
        const parent = nearby?.slice(0, Math.max(nearby.lastIndexOf('/'), nearby.lastIndexOf('\\')) + 1);
        return visit(parent || items[0].path);
      })
      .catch(() => {
        if (active) {
          report('无法读取常用位置，请输入工作区路径。');
          setBusy(false);
        }
      });
    return () => {
      active = false;
      request.current++;
    };
  }, [dialogs, nearby, visit]);

  return (
    <Modal title="打开论文工作区" icon="open" wide onClose={onClose}>
      <div className="zt-picker">
        <nav aria-label="常用位置" className="zt-scroll">
          {places.map(({ name, path }, i) => {
            const Icon = [FolderOpen, Monitor, Download, House][i] ?? HardDrive;
            return (
              <button
                key={name}
                type="button"
                title={path}
                aria-current={directory?.path === path}
                onClick={() => void visit(path)}
              >
                <Icon size={16} />
                {name}
              </button>
            );
          })}
        </nav>
        <section>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (input.trim()) void visit(input.trim());
            }}
          >
            <button
              type="button"
              title="上一级"
              aria-label="上一级"
              disabled={!directory || directory.path === directory.parent}
              onClick={() => directory && void visit(directory.parent)}
            >
              <ArrowUp size={16} />
            </button>
            <input
              ref={location}
              aria-label="当前位置"
              value={input}
              placeholder="输入或粘贴工作区路径"
              onFocus={(e) => e.target.select()}
              onChange={(e) => {
                type(e.target.value);
                select(undefined);
              }}
            />
            <button title="前往" aria-label="前往" type="submit" disabled={!input.trim()}>
              <ArrowRight size={16} />
            </button>
          </form>
          <div className="zt-scroll zt-picker-items" ref={list} aria-label="工作区和位置" aria-busy={busy}>
            {busy ? (
              <div role="status">正在读取…</div>
            ) : error ? (
              <div role="alert" className="zt-error">
                {error}
              </div>
            ) : !directory?.items.length ? (
              <div>此位置没有论文工作区。</div>
            ) : (
              directory.items.map(({ path, name, kind }) =>
                kind === 'folder' ? (
                  <button
                    key={path}
                    type="button"
                    title={'进入“' + name + '”'}
                    aria-label={'进入 ' + name}
                    onClick={() => void visit(path)}
                  >
                    <Folder size={16} />
                    <span className="zt-truncate">{name}</span>
                    <ChevronRight size={15} />
                  </button>
                ) : (
                  <button
                    key={path}
                    type="button"
                    title={name}
                    disabled={kind !== 'workspace'}
                    aria-pressed={selected === path}
                    onClick={() => select(path)}
                    onDoubleClick={() => kind === 'workspace' && onOpen(path)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        onOpen(path);
                      }
                    }}
                  >
                    <FileText size={16} />
                    <span className="zt-truncate">{name}</span>
                    <small>{kind === 'workspace' ? '论文工作区' : '不可用'}</small>
                  </button>
                ),
              )
            )}
          </div>
        </section>
      </div>
      <footer>
        <span className="zt-muted">仅可打开 .zufe 工作区</span>
        <button type="button" onClick={onClose}>
          取消
        </button>
        <button
          type="button"
          className="zt-primary"
          disabled={!selected || busy}
          onClick={() => selected && onOpen(selected)}
        >
          打开
        </button>
      </footer>
    </Modal>
  );
}
