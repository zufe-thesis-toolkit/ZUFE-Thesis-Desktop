import * as React from 'react';
import { ImagePlus } from 'lucide-react';
import { isSandbox, type Asset, type ThesisService } from '../common/protocol';
import { entrance, practiceImage } from '../common/practice';
import { errorText, Modal } from './ui';
import { LibraryEntry, ResourceEmpty, type libraryPictures, type ValidateName } from './ResourceItems';

function checkName(name: string) {
  if (!name || /^[.]|[@$<>:"/\\|?*()\[\]]|^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(name))
    throw new Error('请使用简短的中文、英文或数字命名图片。');
}

const imageExtensions = ['png', 'jpg', 'jpeg', 'webp', 'svg'];

function imageType(path: string) {
  const ext = path.split('.').at(-1)?.toLowerCase();
  if (ext === 'typ') return 'Typst';
  if (ext === 'webp') return 'WebP';
  return ext?.toUpperCase() || '图片';
}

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
  validateName,
}: {
  files: File[];
  assets: Asset[];
  close: () => void;
  apply: (items: Asset[]) => void;
  validateName: ValidateName;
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
    <Modal icon="figure" title="导入图片" onClose={close} busy={busy}>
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
              const problem = validateName(name, '');
              if (problem) throw new Error(problem);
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

export type ImageSource = {
  root: string;
  assets: Asset[];
  service: Pick<ThesisService, 'asset'>;
};

type Images = ImageSource & {
  renameImage: (asset: Asset, name: string) => void;
  validateName: ValidateName;
};

function ImageEditor({
  root,
  service,
  assets,
  renameImage,
  validateName,
  asset,
  close,
}: Images & {
  asset: Asset;
  close: () => void;
}) {
  const [value, edit] = React.useState(asset.name);
  const [error, report] = React.useState('');
  const name = value.trim();
  const problem =
    name && name !== asset.name ? validateName(name, asset.reference ? 'fig-' + asset.reference : '') : '';
  return (
    <Modal icon="figure" title="图片设置" onClose={close}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (!name || problem) return;
          try {
            if (name !== asset.name) {
              checkName(name);
              if (
                assets.some(
                  (a) =>
                    a.path !== asset.path && a.name.normalize().toLowerCase() === name.normalize().toLowerCase(),
                )
              )
                throw new Error('已有同名图片，请修改名称。');
              renameImage(asset, name);
            }
            close();
          } catch (err) {
            report(errorText(err));
          }
        }}
      >
        <div className="zt-modal-body zt-stack">
          <div className="zt-image-edit">
            <Thumbnail root={root} asset={asset} service={service} />
          </div>
          <label className="zt-field">
            图片名称
            <input
              data-focus
              required
              aria-invalid={!!(problem || error)}
              value={value}
              onChange={(event) => {
                edit(event.currentTarget.value);
                report('');
              }}
              onFocus={(event) => event.currentTarget.select()}
            />
          </label>
          {problem || error ? (
            <p className="zt-error" role="alert">
              {problem || error}
            </p>
          ) : (
            <span className="zt-muted">修改名称会同步重命名图片文件，正文中的图注保持不变。</span>
          )}
        </div>
        <footer>
          <button type="button" onClick={close}>
            取消
          </button>
          <button type="submit" className="zt-primary" disabled={!name || !!problem}>
            确定
          </button>
        </footer>
      </form>
    </Modal>
  );
}

export function ImageLibrary({
  images,
  entries,
  filter,
  add,
  report,
  input,
}: {
  images: Images;
  input: React.RefObject<HTMLInputElement | null>;
  entries: ReturnType<typeof libraryPictures>;
  filter: string;
  add: (images: Asset[]) => void;
  report: (message: string, error?: boolean) => void;
}) {
  const { assets, root, service } = images;
  const [preview, view] = React.useState<Asset>();
  const [rename, edit] = React.useState<Asset>();
  const [files, setFiles] = React.useState<File[]>([]);
  const [drag, dragging] = React.useState(false);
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
      {isSandbox(root) && !assets.length && !filter.trim() && (
        <button
          type="button"
          className="zt-link"
          data-guide="sample-image"
          onClick={() => setFiles([new File([entrance], practiceImage + '.svg', { type: 'image/svg+xml' })])}
        >
          <ImagePlus size={15} aria-hidden="true" />
          导入示例图片
        </button>
      )}
      {!assets.length && !filter.trim() ? (
        <button type="button" className="zt-drop" onClick={() => input.current?.click()}>
          <ImagePlus size={16} aria-hidden="true" />
          点击或拖入图片
        </button>
      ) : (
        !entries.length && <ResourceEmpty page="图片" filter={filter} />
      )}
      {entries.map(({ asset, used }) => (
        <LibraryEntry
          key={asset.path}
          kind="图片"
          name={asset.name}
          detail={imageType(asset.path)}
          reference={asset.reference && 'fig-' + asset.reference}
          used={used}
          preview={() => view(asset)}
          settings={() => edit(asset)}
        >
          <Thumbnail asset={asset} root={root} service={service} />
        </LibraryEntry>
      ))}
      {preview && (
        <Modal icon="figure" wide title={'图片预览 · ' + preview.name} onClose={() => view(undefined)}>
          <div className="zt-modal-body zt-image-preview">
            <Thumbnail root={root} service={service} asset={preview} />
          </div>
        </Modal>
      )}
      {rename && <ImageEditor {...images} asset={rename} close={() => edit(undefined)} />}
      {!!files.length && (
        <ImportImage
          validateName={images.validateName}
          files={files}
          assets={assets}
          apply={add}
          close={() => setFiles([])}
        />
      )}
    </div>
  );
}
