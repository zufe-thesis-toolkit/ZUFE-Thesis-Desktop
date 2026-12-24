import * as React from 'react';
import { setBlockCaption, setFigureCaption, setTableCaption } from '../common/document';
import { ChevronDown, ChevronUp } from 'lucide-react';
import { imageWidth } from '../common/images';
import { manuscriptNames } from '../common/names';
import type { Paper, Target } from '../common/protocol';
import { BlockEditor } from './BlockEditor';
import { Thumbnail, type ImageSource } from './ImageLibrary';
import type { ValidateName } from './ResourceItems';
import { TablePreview } from './TablePreview';
import { Modal, errorText } from './ui';

type Props = {
  paper: Paper;
  target: Target;
  change: (paper: Paper) => void;
  validateName: ValidateName;
  close: () => void;
  images?: ImageSource;
};

export function ResourceSettings(props: Props) {
  const { paper, change, target, close, validateName } = props;
  if (target.kind === 'equation' && target.block)
    return (
      <BlockEditor
        kind="equation"
        paper={paper}
        change={change}
        validateName={validateName}
        block={target.block}
        close={close}
      />
    );
  if (target.kind === 'figure' || target.kind === 'code' || target.kind === 'table')
    return <CaptionEditor {...props} />;
  return null;
}

function PictureWidth({ percent, resize }: { percent: number; resize: (value: number) => void }) {
  // Allow a momentarily empty field during replacement, but keep the most
  // recent valid size in the preview and in the form's submission state.
  const [empty, clear] = React.useState(false);
  const [invalid, warn] = React.useState(false);
  const change = (value: string | number) => {
    const next = imageWidth(value);
    clear(value === '');
    warn(!next && value !== '');
    if (next) resize(next);
  };
  const step = (amount: number) => change(Math.max(1, Math.min(100, percent + amount)));
  return (
    <>
      <div className="zt-field zt-figure-width">
        <label htmlFor="zt-figure-width">图片宽度</label>
        <div className="zt-percent">
          <input
            id="zt-figure-width"
            role="spinbutton"
            inputMode="numeric"
            aria-valuemin={1}
            aria-valuemax={100}
            aria-valuenow={percent}
            aria-valuetext={percent + '%'}
            value={empty ? '' : String(percent)}
            placeholder={String(percent)}
            title="按图片原始宽度等比例缩放，100% 恢复原样"
            aria-describedby={invalid ? 'zt-figure-size-hint' : undefined}
            onChange={(e) => change(e.currentTarget.value)}
            onFocus={(e) => e.currentTarget.select()}
            onBlur={() => {
              clear(false);
              warn(false);
            }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
                e.preventDefault();
                step(e.key === 'ArrowUp' ? 1 : -1);
              }
            }}
          />
          <span aria-hidden="true">%</span>
          <button
            type="button"
            aria-label="增大图片宽度"
            title="增大 1%"
            disabled={percent === 100}
            onClick={() => step(1)}
          >
            <ChevronUp size={13} aria-hidden="true" />
          </button>
          <button
            type="button"
            aria-label="减小图片宽度"
            title="减小 1%"
            disabled={percent === 1}
            onClick={() => step(-1)}
          >
            <ChevronDown size={13} aria-hidden="true" />
          </button>
        </div>
      </div>
      {invalid && (
        <span id="zt-figure-size-hint" className="zt-warning" role="status">
          请输入 1 到 100 之间的整数。已保留 {percent}%。
        </span>
      )}
    </>
  );
}

function CaptionEditor({ paper, target, change, close, images }: Props) {
  const isCode = target.kind === 'code';
  const isTable = target.kind === 'table';
  const isImage = target.kind === 'figure';
  const label = isTable ? '表注' : isCode ? '题注' : '图注';
  const resource = isTable ? '表格' : isCode ? '代码' : '图片';
  const [percent, resize] = React.useState(target.width ?? 100);
  const names = React.useMemo(() => manuscriptNames(paper), [paper]);
  const original = names.display(isCode ? (target.caption ?? '') : target.title);
  const [value, edit] = React.useState(original);
  const [error, report] = React.useState('');
  const asset = images?.assets.find((a) => a.path === target.assetPath);
  const name = target.displayName || asset?.name || target.table?.name || target.block?.name;
  const location = target.sectionLabel || target.chapterLabel;
  return (
    <Modal icon={isCode ? 'code' : isTable ? 'table' : 'figure'} title={'编辑' + label} onClose={close}>
      <form
        className="zt-caption-form"
        onSubmit={(event) => {
          event.preventDefault();
          try {
            if (value.trim() !== original || percent !== (target.width ?? 100)) {
              const caption = names.encode(value.trim());
              change(
                isImage
                  ? setFigureCaption(paper, target, caption, percent)
                  : isTable
                    ? setTableCaption(paper, target, caption)
                    : setBlockCaption(paper, target, caption),
              );
            }
            close();
          } catch (err) {
            report(errorText(err));
          }
        }}
      >
        <div className="zt-modal-body zt-stack zt-resource-preview">
          {(name || location) && (
            <div className="zt-caption-context">
              {name && (
                <span className="zt-truncate" title={'@' + name}>
                  @{name}
                </span>
              )}
              {location && (
                <span className="zt-truncate" title={location}>
                  {location}
                </span>
              )}
            </div>
          )}
          {isTable && target.table && <TablePreview table={target.table} display={names.display} />}
          {asset && images && (
            <div className="zt-image-edit" style={{ '--picture-scale': percent / 100 } as React.CSSProperties}>
              <Thumbnail asset={asset} root={images.root} service={images.service} />
            </div>
          )}
          {isCode && target.block && <pre>{target.block.source}</pre>}
          <div className={isImage ? 'zt-figure-fields' : undefined}>
            <label className="zt-field">
              {label}
              <input
                data-focus
                data-guide={'caption-input-' + resource}
                placeholder={'输入' + label + '，编号自动生成'}
                aria-invalid={!!error}
                required
                value={value}
                onFocus={(event) => event.currentTarget.select()}
                onChange={(event) => {
                  edit(event.currentTarget.value);
                  report('');
                }}
              />
            </label>
            {isImage && <PictureWidth percent={percent} resize={resize} />}
          </div>
          {error ? (
            <span className="zt-error" role="alert">
              {error}
            </span>
          ) : (
            !isImage && <span className="zt-muted">仅修改此处的{label}。编号自动生成。</span>
          )}
        </div>
        <footer>
          <button type="button" onClick={close}>
            取消
          </button>
          <button
            type="submit"
            className="zt-primary"
            data-guide={'caption-save-' + resource}
            disabled={!value.trim()}
          >
            确定
          </button>
        </footer>
      </form>
    </Modal>
  );
}
