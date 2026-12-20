import * as React from 'react';
import { setBlockCaption, setFigureCaption } from '../common/document';
import { manuscriptNames } from '../common/names';
import type { Paper, Target } from '../common/protocol';
import { BlockEditor } from './BlockEditor';
import { Thumbnail, type ImageSource } from './ImageLibrary';
import type { ValidateName } from './ResourceItems';
import { TableEditor } from './TableEditor';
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
  if (target.kind === 'table')
    return (
      <TableEditor
        mode="caption"
        paper={paper}
        change={change}
        validateName={validateName}
        target={target}
        table={target.table}
        close={close}
      />
    );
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
  if (target.kind === 'figure' || target.kind === 'code') return <CaptionEditor {...props} />;
  return null;
}

function CaptionEditor({ paper, target, change, close, images }: Props) {
  const isCode = target.kind === 'code';
  const names = React.useMemo(() => manuscriptNames(paper), [paper]);
  const original = names.display(isCode ? (target.caption ?? '') : target.title);
  const [value, edit] = React.useState(original);
  const [error, report] = React.useState('');
  const asset = images?.assets.find((a) => a.path === target.assetPath);
  return (
    <Modal title={isCode ? '编辑代码题注' : '编辑图注'} onClose={close}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          try {
            if (value.trim() !== original) {
              const caption = names.encode(value.trim());
              change(isCode ? setBlockCaption(paper, target, caption) : setFigureCaption(paper, target, caption));
            }
            close();
          } catch (err) {
            report(errorText(err));
          }
        }}
      >
        <div className="zt-modal-body zt-stack zt-resource-preview">
          {asset && images && (
            <div className="zt-image-edit">
              <Thumbnail asset={asset} root={images.root} service={images.service} />
            </div>
          )}
          {isCode && target.block && <pre>{target.block.source}</pre>}
          <label className="zt-field">
            {isCode ? '代码题注' : '图注'}
            <input
              data-focus
              data-guide={isCode ? 'caption-input-代码' : 'caption-input-图片'}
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
            <span className="zt-muted">只修改正文中这一处的{isCode ? '题注' : '图注'}。</span>
          )}
        </div>
        <footer>
          <button type="button" onClick={close}>
            取消
          </button>
          <button
            type="submit"
            className="zt-primary"
            data-guide={isCode ? 'caption-save-代码' : 'caption-save-图片'}
            disabled={!value.trim()}
          >
            确定
          </button>
        </footer>
      </form>
    </Modal>
  );
}
