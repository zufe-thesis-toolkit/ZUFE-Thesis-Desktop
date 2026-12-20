import * as React from 'react';
import { ImagePlus, Settings } from 'lucide-react';
import type { Asset, Target, ThesisService } from '../common/protocol';
import { Empty, errorText, IconButton, Modal } from './ui';
import { startReferenceDrag, Unused } from './ResourceItems';

function checkName(name: string) {
  if (!name || /^[.]|[@$<>:"/\\|?*()\[\]]|^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(name))
    throw new Error('请使用简短的中文、英文或数字命名图片。');
}

const imageExtensions = ['png', 'jpg', 'jpeg', 'webp', 'svg'];

function imageUrl(asset: Asset, data: string) {
  // Native Typst figures are rendered by the backend before they reach the library.
  if (data.startsWith('data:image/png;base64,')) return data;
  const ext = asset.path.split('.').at(-1)?.toLowerCase();
  const mime = ext === 'svg' ? 'svg+xml' : ext === 'jpg' ? 'jpeg' : ext;
  return 'data:image/' + mime + ';base64,' + data;
}

function readFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1]);
    reader.onerror = () => reject(new Error('读取图片失败，请重试。'));
    reader.readAsDataURL(file);
  });
}

function ImportImage({
  files,
  assets,
  close,
  apply,
}: {
  files: File[];
  assets: Asset[];
  close: () => void;
  apply: (items: Asset[]) => void;
}) {
  const [names, update] = React.useState(() => {
    const taken = new Set(assets.map((a) => a.name.toLowerCase()));
    return files.map((f) => {
      const original = f.name.replace(/\.[^.]+$/, '').replace(/[@$<>:"\\|?*()\[\]]/g, '-');
      let name = original;
      for (let i = 2; taken.has(name.toLowerCase()); i++) name = original + '-' + i;
      taken.add(name.toLowerCase());
      return name;
    });
  });
  const [busy, setBusy] = React.useState(false);
  const [error, report] = React.useState('');
  return (
    <Modal title="导入图片" onClose={close} busy={busy}>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (busy) return;
          setBusy(true);
          try {
            const seen = new Set(assets.map((a) => a.name.normalize().toLowerCase()));
            const items: Asset[] = [];
            for (const [i, file] of files.entries()) {
              const name = names[i].trim();
              checkName(name);
              const key = name.normalize().toLowerCase();
              if (seen.has(key)) throw new Error('已有同名图片，请修改名称。');
              seen.add(key);
              const ext = file.name.split('.').at(-1)!.toLowerCase();
              items.push({ name, path: 'assets/' + name + '.' + ext, data: await readFile(file) });
            }
            apply(items);
            close();
          } catch (err) {
            report(errorText(err));
          } finally {
            setBusy(false);
          }
        }}
      >
        <div className="zt-modal-body zt-stack">
          {files.map((file, i) => (
            <label key={i} className="zt-field">
              图片名称 · {file.name}
              <input
                data-focus
                required
                value={names[i]}
                onChange={(e) => update(names.map((v, n) => (n === i ? e.currentTarget.value : v)))}
              />
            </label>
          ))}
          <span className="zt-muted">可用名称搜索图片。插入后，在「正文中的图片」里修改图注。</span>
          {error && (
            <div className="zt-error" role="alert">
              {error}
            </div>
          )}
        </div>
        <footer>
          <button type="button" disabled={busy} onClick={close}>
            取消
          </button>
          <button type="submit" className="zt-primary" disabled={busy}>
            导入
          </button>
        </footer>
      </form>
    </Modal>
  );
}

// A Typst figure can appear in the library and multiple manuscript rows at
// once. Share only in-flight renders, never stale data from a previous save.
const pending = new Map<string, Promise<string>>();

export function Thumbnail({
  asset,
  root,
  service,
}: {
  asset: Asset;
  root: string;
  service: Pick<ThesisService, 'asset'>;
}) {
  const [data, load] = React.useState(asset.data);
  React.useEffect(() => {
    if (asset.data) {
      load(asset.data);
      return;
    }
    let active = true;
    const path = asset.originalPath ?? asset.path;
    const key = root + '\0' + path;
    const request = pending.get(key) ?? service.asset(root, path).finally(() => pending.delete(key));
    pending.set(key, request);
    request
      .then((value) => {
        if (active) load(value);
      })
      .catch(() => {
        if (active) load(undefined);
      });
    return () => {
      active = false;
    };
  }, [asset, root, service]);
  return data ? (
    <img className="zt-thumb" draggable={false} src={imageUrl(asset, data)} alt={asset.name} />
  ) : (
    <ImagePlus size={20} />
  );
}

type Images = {
  root: string;
  assets: Asset[];
  service: Pick<ThesisService, 'asset'>;
  renameImage: (asset: Asset, name: string, reference: string) => void;
  setFigureCaption: (target: Target, caption: string) => void;
};

export function ImageEditor({
  root,
  service,
  assets,
  renameImage,
  setFigureCaption,
  asset,
  target,
  targets = [],
  close,
}: Images & {
  asset?: Asset;
  target?: Target;
  targets?: Target[];
  close: () => void;
}) {
  const [value, edit] = React.useState(target?.title ?? asset?.name ?? '');
  const [reference, setReference] = React.useState(asset?.reference ?? '');
  const [error, report] = React.useState('');
  const referenceError = () => {
    if (target) return '';
    if (!reference) return '请填写引用名。';
    if (!/^[A-Za-z]+$/.test(reference)) return '引用名只能包含英文字母，无需填写 @fig-。';
    const id = reference.toLowerCase();
    if (
      assets.some((a) => a.path !== asset?.path && a.reference?.toLowerCase() === id) ||
      targets.some(
        (t) => t.key.toLowerCase() === 'fig-' + id && !(t.kind === 'figure' && t.assetPath === asset?.path),
      )
    )
      return '引用名 @fig-' + reference + ' 已被使用，请换一个。';
    return '';
  };
  const problem = referenceError();
  return (
    <Modal title={target ? '编辑图注' : '图片设置'} onClose={close}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          try {
            const name = value.trim();
            if (target) {
              if (name !== target.title) setFigureCaption(target, name);
            } else if (asset) {
              if (problem) return;
              if (name !== asset.name) {
                checkName(name);
                if (
                  assets.some(
                    (a) =>
                      a.path !== asset.path && a.name.normalize().toLowerCase() === name.normalize().toLowerCase(),
                  )
                )
                  throw new Error('已有同名图片，请修改名称。');
              }
              if (name !== asset.name || reference !== asset.reference) renameImage(asset, name, reference);
            }
            close();
          } catch (err) {
            report(errorText(err));
          }
        }}
      >
        <div className="zt-modal-body zt-stack">
          {asset && (
            <div className="zt-image-edit">
              <Thumbnail root={root} asset={asset} service={service} />
            </div>
          )}
          <label className="zt-field">
            {target ? '图注' : '图片名称'}
            <input
              data-focus
              required
              value={value}
              onChange={(event) => {
                edit(event.currentTarget.value);
                report('');
              }}
              onFocus={(e) => e.currentTarget.select()}
            />
          </label>
          {!target && (
            <label className="zt-field">
              引用名
              <span className="zt-image-reference">
                <span aria-hidden="true">@fig-</span>
                <input
                  aria-label="引用名"
                  aria-invalid={!!problem}
                  required
                  autoCapitalize="off"
                  autoComplete="off"
                  spellCheck={false}
                  placeholder="workflow"
                  value={reference}
                  onChange={(event) => {
                    setReference(event.currentTarget.value);
                    report('');
                  }}
                  onFocus={(event) => event.currentTarget.select()}
                />
              </span>
            </label>
          )}
          {problem || error ? (
            <p className="zt-error" role="alert">
              {problem || error}
            </p>
          ) : (
            <span className="zt-muted">
              {target ? '只修改正文中这一处的图注。' : '引用名只需填写英文字母。修改后，正文中的引用会同步更新。'}
            </span>
          )}
        </div>
        <footer>
          <button type="button" onClick={close}>
            取消
          </button>
          <button type="submit" className="zt-primary" disabled={!value.trim() || !!problem}>
            确定
          </button>
        </footer>
      </form>
    </Modal>
  );
}

export function ImageLibrary({
  images,
  targets,
  filter,
  add,
  report,
}: {
  images: Images;
  targets: Target[];
  filter: string;
  add: (images: Asset[]) => void;
  report: (message: string, error?: boolean) => void;
}) {
  const { assets, root, service } = images;
  const [preview, view] = React.useState<Asset>();
  const [rename, edit] = React.useState<Asset>();
  const [files, setFiles] = React.useState<File[]>([]);
  const [drag, dragging] = React.useState(false);
  const input = React.useRef<HTMLInputElement>(null);
  const paths = new Set(targets.filter((t) => t.kind === 'figure').map((t) => t.assetPath));
  const query = filter.trim().toLowerCase();
  const pictures = assets.filter((a) =>
    [a.name, a.path, a.reference && '@fig-' + a.reference].join(' ').toLowerCase().includes(query),
  );
  const receive = (list: FileList | null) => {
    const incoming = Array.from(list ?? []);
    if (incoming.some((f) => !f.size || !imageExtensions.includes(f.name.split('.').at(-1)!.toLowerCase()))) {
      report('请选择 PNG、JPEG、SVG 或 WebP 图片。', true);
      return;
    }
    setFiles(incoming);
  };
  return (
    <div
      className="zt-gallery"
      data-drag={drag}
      onDragOver={(event) => {
        if (!event.dataTransfer.types.includes('Files')) return;
        event.preventDefault();
        dragging(true);
      }}
      onDragLeave={(event) => {
        if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget))
          dragging(false);
      }}
      onDrop={(event) => {
        if (!event.dataTransfer.types.includes('Files')) return;
        event.preventDefault();
        dragging(false);
        receive(event.dataTransfer.files);
      }}
    >
      <input
        type="file"
        hidden
        multiple
        ref={input}
        accept={imageExtensions.map((ext) => '.' + ext).join(',')}
        onChange={(event) => {
          receive(event.currentTarget.files);
          event.currentTarget.value = '';
        }}
      />
      <button type="button" className="zt-drop" onClick={() => input.current?.click()}>
        <ImagePlus size={17} />
        点击或拖入图片
      </button>
      {pictures.map((asset) => {
        const key = asset.reference && 'fig-' + asset.reference;
        return (
          <div
            className="zt-resource-row"
            key={asset.path}
            onContextMenu={(event) => {
              event.preventDefault();
              edit(asset);
            }}
          >
            <button
              type="button"
              className="zt-picture"
              draggable={!!key}
              title={'预览「' + asset.name + '」' + (key ? ' · 拖到编辑区或输入 @' + key + ' 插入' : '')}
              aria-label={'预览图片 ' + asset.name}
              onClick={() => view(asset)}
              onDragStart={(event) => {
                if (key) startReferenceDrag(event, { key, image: true });
              }}
            >
              <Thumbnail asset={asset} root={root} service={service} />
              <span className="zt-picture-info">
                <span className="zt-resource-name">{asset.name}</span>
                {key && <small>@{key}</small>}
              </span>
              {!paths.has(asset.path) && <Unused label="正文尚未使用这张图片" />}
            </button>
            <IconButton label={'图片设置 ' + asset.name} onClick={() => edit(asset)}>
              <Settings size={15} />
            </IconButton>
          </div>
        );
      })}
      {!pictures.length && !!filter && <Empty>未找到匹配图片</Empty>}
      {preview && (
        <Modal wide title={'图片预览 · ' + preview.name} onClose={() => view(undefined)}>
          <div className="zt-modal-body zt-image-preview">
            <Thumbnail root={root} service={service} asset={preview} />
          </div>
        </Modal>
      )}
      {rename && <ImageEditor {...images} targets={targets} asset={rename} close={() => edit(undefined)} />}
      {!!files.length && <ImportImage files={files} assets={assets} apply={add} close={() => setFiles([])} />}
    </div>
  );
}
