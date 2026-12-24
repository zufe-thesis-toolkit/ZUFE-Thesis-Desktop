import * as React from 'react';
import { setBlockCaption, setFigureCaption, setTableCaption } from '../common/document';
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

function CaptionEditor({ paper, target, change, close, images }: Props) {
  const isCode = target.kind === 'code';
  const isTable = target.kind === 'table';
  const label = isTable ? '表注' : isCode ? '代码题注' : '图注';
  const resource = isTable ? '表格' : isCode ? '代码' : '图片';
  const saveCaption = isTable ? setTableCaption : isCode ? setBlockCaption : setFigureCaption;
  const names = React.useMemo(() => manuscriptNames(paper), [paper]);
  const original = names.display(isCode ? (target.caption ?? '') : target.title);
  const [value, edit] = React.useState(original);
  const [error, report] = React.useState('');
  const asset = images?.assets.find((a) => a.path === target.assetPath);
  const name = target.displayName || asset?.name || target.table?.name || target.block?.name;
  const location = target.sectionLabel || target.chapterLabel;
  return (
    <Modal title={'编辑' + label} onClose={close}>
      <form
        className="zt-caption-form"
        onSubmit={(event) => {
          event.preventDefault();
          try {
            if (value.trim() !== original) {
              const caption = names.encode(value.trim());
              change(saveCaption(paper, target, caption));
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
            <div className="zt-image-edit">
              <Thumbnail asset={asset} root={images.root} service={images.service} />
            </div>
          )}
          {isCode && target.block && <pre>{target.block.source}</pre>}
          <label className="zt-field">
            {label}
            <input
              data-focus
              data-guide={'caption-input-' + resource}
              placeholder={'输入' + label + '，编号由模板自动生成'}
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
          {error ? (
            <span className="zt-error" role="alert">
              {error}
            </span>
          ) : (
            <span className="zt-muted">仅修改此处的{label}。编号由模板自动生成。</span>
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
