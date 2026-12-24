import * as React from 'react';
import { Search } from 'lucide-react';
import { bibEntries } from '../common/bibliography';
import {
  availableFields,
  availableTypes,
  defaultFields,
  fieldCode,
  fieldLabel,
  typeLabel,
  type BibRules,
} from '../common/bib-checks';
import { Modal } from './ui';
import '../../src/browser/bib-checks.css';

export function BibSettings({
  bib,
  rules,
  sandbox,
  apply,
  close,
}: {
  bib: string;
  rules: BibRules;
  sandbox: boolean;
  apply: (value: BibRules) => void;
  close: () => void;
}) {
  const [draft, edit] = React.useState(rules);
  const [query, search] = React.useState('');
  const entries = React.useMemo(() => bibEntries(bib), [bib]);
  const types = React.useMemo(() => availableTypes(entries, rules), [entries, rules]);
  const [active, select] = React.useState(types[0].type);
  const list = types.filter(({ type }) =>
    (typeLabel(type) + ' ' + type).includes(query.trim().toLowerCase().replace(/^@/, '')),
  );
  const current = list.some((t) => t.type === active) ? active : list[0]?.type;
  const checked = !!draft[current]?.enabled;
  const required = draft[current]?.required ?? defaultFields(current);
  const fields = React.useMemo(
    () => (current ? availableFields(current, entries, rules[current]?.required ?? []) : []),
    [current, entries, rules],
  );
  const count = Object.values(draft).filter((rule) => rule.enabled).length;
  const emptyType = Object.keys(draft).find((type) => draft[type].enabled && !draft[type].required.length);
  const toggle = (type: string, enabled: boolean) => {
    select(type);
    edit({
      ...draft,
      [type]: { enabled, required: draft[type]?.required.length ? draft[type].required : defaultFields(type) },
    });
  };
  const setRequired = (field: string, on: boolean) => {
    const next = on ? [...required, field] : required.filter((k) => k !== field);
    edit({
      ...draft,
      [current]: { enabled: true, required: next },
    });
  };
  return (
    <Modal icon="bib" wide title="文献自动检查" onClose={close}>
      <div className="zt-bib-checks">
        <nav aria-label="文献类型">
          <label className="zt-filter">
            <Search size={14} aria-hidden="true" />
            <input
              type="search"
              placeholder="搜索文献类型"
              aria-label="搜索文献类型"
              value={query}
              onChange={(e) => search(e.currentTarget.value)}
            />
          </label>
          <div className="zt-scroll">
            {list.map(({ type, count }) => (
              <div key={type} className="zt-bib-type" data-active={current === type}>
                <input
                  type="checkbox"
                  aria-label={'检查 ' + type}
                  checked={!!draft[type]?.enabled}
                  onChange={(e) => toggle(type, e.currentTarget.checked)}
                />
                <button
                  type="button"
                  aria-current={type === current}
                  onClick={() => select(type)}
                  title={'选择 ' + typeLabel(type) + ' 的必填字段'}
                >
                  <span className="zt-truncate">
                    {typeLabel(type)}
                    <small className="zt-truncate">{type}</small>
                  </span>
                  {count > 0 && <small title={'当前论文有 ' + count + ' 条'}>{count}</small>}
                </button>
              </div>
            ))}
            {!list.length && <p className="zt-muted">未找到匹配的类型。</p>}
          </div>
        </nav>
        {current ? (
          <section aria-label="必填字段">
            <div className="zt-bib-heading">
              <h3 className="zt-truncate">
                {typeLabel(current)} <small>@{current}</small>
              </h3>
              <button
                type="button"
                className="zt-link"
                disabled={!checked}
                onClick={() => edit({ ...draft, [current]: { enabled: true, required: defaultFields(current) } })}
              >
                恢复推荐
              </button>
            </div>
            <p className="zt-muted">
              {checked
                ? '勾选必填字段。缺少任一项时，导出前需补齐。'
                : '勾选左侧的文献类型，即可启用检查并调整必填字段。'}
            </p>
            <div className="zt-scroll zt-bib-fields" key={current}>
              {fields.map((field) => (
                <label key={field} title={fieldLabel(field) + ' · ' + fieldCode(field)}>
                  <input
                    type="checkbox"
                    aria-label={'必填 ' + field}
                    disabled={!checked}
                    checked={required.includes(field)}
                    onChange={(e) => setRequired(field, e.currentTarget.checked)}
                  />
                  <span>
                    {fieldLabel(field)}
                    <small>{fieldCode(field)}</small>
                  </span>
                </label>
              ))}
            </div>
          </section>
        ) : (
          <section className="zt-muted">请尝试输入「专著」或「book」。</section>
        )}
      </div>
      <footer className="zt-bib-footer">
        {emptyType ? (
          <span role="alert" className="zt-error">
            请为
            <button
              type="button"
              className="zt-link"
              onClick={() => {
                search('');
                select(emptyType);
              }}
            >
              {typeLabel(emptyType)}
            </button>
            选择至少一个必填字段。
          </span>
        ) : (
          <span className="zt-muted">
            {count ? '已选择 ' + count + ' 种类型' : '未启用检查'} ·{' '}
            {sandbox ? '仅用于本次练习' : '设置保存在本机'}
          </span>
        )}
        <button type="button" onClick={close}>
          取消
        </button>
        <button
          type="button"
          className="zt-primary"
          disabled={!!emptyType}
          onClick={() => {
            apply(draft);
            close();
          }}
        >
          确定
        </button>
      </footer>
    </Modal>
  );
}
