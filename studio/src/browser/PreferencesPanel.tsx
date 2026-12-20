import * as React from 'react';
import {
  BookOpen,
  ChevronRight,
  CircleAlert,
  CircleCheck,
  CodeXml,
  Download,
  FileText,
  FolderOpen,
  HardDrive,
  Info,
  Monitor,
  Moon,
  PackageCheck,
  Palette,
  RefreshCw,
  RotateCcw,
  Sun,
  Type,
  type LucideIcon,
} from 'lucide-react';
import type { Dialogs, Font, FontSource, TemplateStatus, ThesisService } from '../common/protocol';
import type { Intro } from './Course';
import { defaults, errorText, Mark, Modal, Toggle, type Preferences } from './ui';
import '../../src/browser/preferences.css';

type IntroRenderer = (intro: Intro) => React.ReactNode;
type Controls = { service: ThesisService; dialogs: Dialogs };
type AppearanceProps = { prefs: Preferences; setPrefs: (pref: Preferences) => void };

function Heading({ icon: Icon, children }: { icon: LucideIcon; children: React.ReactNode }) {
  return (
    <h3 className="zt-pref-heading">
      <Icon size={16} aria-hidden="true" />
      {children}
    </h3>
  );
}

function Appearance({ prefs, setPrefs }: AppearanceProps) {
  const patch = (p: Partial<Preferences>) => setPrefs({ ...prefs, ...p });
  const ThemeIcon = { system: Monitor, light: Sun, dark: Moon }[prefs.theme] ?? Monitor;
  return (
    <>
      <Heading icon={Palette}>外观</Heading>
      <label className="zt-row">
        主题
        <span className="zt-pref-theme">
          <ThemeIcon size={15} aria-hidden="true" />
          <select
            value={prefs.theme}
            onChange={(e) => patch({ theme: e.currentTarget.value as Preferences['theme'] })}
          >
            <option value="system">跟随系统</option>
            <option value="light">浅色</option>
            <option value="dark">深色</option>
          </select>
        </span>
      </label>
      <label className="zt-row">
        <span>
          界面字号<small>调整菜单和按钮的文字大小。</small>
        </span>
        <select
          aria-label="界面字号"
          value={prefs.large ? 'large' : 'normal'}
          onChange={(e) => patch({ large: e.currentTarget.value === 'large' })}
        >
          <option value="normal">标准</option>
          <option value="large">大</option>
        </select>
      </label>

      <Heading icon={CodeXml}>编辑器</Heading>
      <label className="zt-row">
        <span>
          源码字号<small>只改变编辑区的显示，不影响论文排版。</small>
        </span>
        <select
          aria-label="源码字号"
          value={prefs.fontSize}
          onChange={(e) => patch({ fontSize: Number(e.currentTarget.value) })}
        >
          {[12, 13, 14, 15, 16, 17, 18, 20, 22, 24, 28, 32].map((s) => (
            <option key={s} value={s}>
              {s} px
            </option>
          ))}
        </select>
      </label>
      <Toggle label="自动换行" checked={prefs.wrap} onChange={(wrap) => patch({ wrap })} />
      <Toggle label="显示行号" checked={prefs.lineNumbers} onChange={(lineNumbers) => patch({ lineNumbers })} />
      <div
        className="zt-pref-example zt-scroll"
        role="group"
        aria-label="源码显示示例"
        style={{ fontSize: prefs.fontSize, whiteSpace: prefs.wrap ? 'normal' : 'nowrap' }}
      >
        <div>
          {prefs.lineNumbers && <span aria-hidden="true">1</span>}
          <strong>## 研究背景</strong>
        </div>
        <div>
          {prefs.lineNumbers && <span aria-hidden="true">2</span>}
          <span>本文选取浙江省各地市的统计数据，分析数字经济发展对城乡居民消费结构的影响，并比较区域差异。</span>
        </div>
      </div>

      <Heading icon={FileText}>PDF 预览</Heading>
      <label className="zt-row">
        默认缩放
        <select value={prefs.zoom} onChange={(e) => patch({ zoom: e.currentTarget.value as Preferences['zoom'] })}>
          <option value="width">适应宽度</option>
          <option value="page">适应页面</option>
          <option value="100">100%</option>
        </select>
      </label>
      <button type="button" className="zt-link zt-pref-reset" onClick={() => setPrefs(defaults)}>
        <RotateCcw size={14} />
        恢复默认设置
      </button>
    </>
  );
}

const chineseNames = new Map([
  ['SimSun', '宋体'],
  ['SimHei', '黑体'],
  ['KaiTi', '楷体'],
  ['FangSong', '仿宋'],
  ['LiSu', '隶书'],
]);

const sourceLabels: Record<FontSource, string> = {
  bundled: '已内置',
  project: '论文文件夹',
  imported: '已导入',
  system: '本机',
  downloaded: '下载版',
};

function provider(name: string) {
  if (name === 'LiSu') return ['GitHub · 第三方', '第三方镜像 · GitHub wuhongyi/fonts'];
  return ['Microsoft', 'Microsoft 字体服务'];
}

type FontAction = 'initial' | 'scan' | 'import' | 'select';
type Progress = { kind: 'single' | 'missing' | 'all'; name: string; current: number; total: number };

function Fonts({ service, dialogs, changed, intro }: Controls & { changed: () => void; intro?: IntroRenderer }) {
  const [fonts, setFonts] = React.useState<Font[]>([]);
  const [action, setAction] = React.useState<FontAction | null>('initial');
  const [progress, setProgress] = React.useState<Progress>();
  const [error, setError] = React.useState('');
  const [result, setResult] = React.useState('');
  const load = React.useCallback(
    async (next: Exclude<FontAction, 'select'>) => {
      setAction(next);
      setError('');
      setResult('');
      try {
        if (next === 'import') {
          const folder = await dialogs.folder('选择已获授权的论文字体文件夹');
          if (!folder) return;
          setFonts(await service.importFonts(folder));
          setResult('已导入字体。');
        } else setFonts(await service.fonts());
        if (next !== 'initial') changed();
      } catch (err) {
        setError(errorText(err));
      } finally {
        setAction(null);
      }
    },
    [changed, service, dialogs],
  );
  React.useEffect(() => {
    void load('initial');
  }, [load]);

  async function selectFont(name: string, source: FontSource | 'auto') {
    setAction('select');
    setResult('');
    setError('');
    try {
      setFonts(await service.selectFont(name, source));
      changed();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setAction(null);
    }
  }

  async function download(targets: Font[], kind: Progress['kind']) {
    setResult('');
    setError('');
    const failures: string[] = [];
    for (const [i, { name }] of targets.entries()) {
      setProgress({ kind, name, current: i + 1, total: targets.length });
      try {
        const latest = await service.downloadFont(name);
        setFonts(latest);
        if (!latest.some((font) => font.name === name && font.sources.includes('downloaded'))) {
          failures.push((chineseNames.get(name) ?? name) + '未检测到下载版，请重新检测。');
        }
      } catch (err) {
        failures.push((chineseNames.get(name) ?? name) + '下载失败。' + errorText(err));
      }
    }
    setProgress(undefined);
    if (failures.length) setError(failures.join(' '));
    else setResult('已启用下载版，可在「使用来源」中切换。');
    if (failures.length < targets.length) changed();
  }

  const busy = action !== null || !!progress;
  const scanning = action === 'initial' || action === 'scan';
  const required = fonts.filter((font) => !font.optional);
  const missing = required.filter((font) => !font.available);
  const editable = fonts.filter((font) => !font.bundled);
  const remaining = editable.filter((font) => !font.sources.includes('downloaded'));
  const needed = missing.filter((font) => !font.bundled);
  const showMissing = needed.length > 0 || progress?.kind === 'missing';

  function fontGuide(): Intro {
    const target = '.zt-pref-font-head h3';
    const number = 3;
    if (busy)
      return {
        number,
        target,
        title: progress ? '正在准备中文字体' : '正在检查字体',
        body: progress
          ? '正在下载第 ' +
            progress.current +
            ' 种字体，共 ' +
            progress.total +
            ' 种。下载完成后将自动启用。请保持网络连接。'
          : '正在检查内置字体和这台电脑上的字体。你无需指定字体文件夹。',
      };
    if (!required.length || error)
      return {
        number,
        target: '[data-guide="scan-fonts"]',
        title: '未能完成字体检查',
        body: '请查看下方的提示，检查网络连接后重试。也可以选择“导入字体”，添加你有权使用的字体。',
        action: '稍后处理',
      };
    if (missing.some((f) => f.bundled))
      return {
        number,
        target,
        title: '内置字体不完整',
        body: '请重新安装应用以恢复内置字体。你仍可练习写作，排版可能有所不同。',
        action: '继续练习',
      };
    if (remaining.length)
      return {
        number,
        target: '[data-guide="download-fonts"]',
        title: missing.length ? '还需准备 ' + missing.length + ' 种字体' : '所需字体均已可用',
        body:
          (missing.length ? '我们已自动检测这台电脑上的字体。' : '已检测到这台电脑上的字体。') +
          '建议选择“下载全部”。使用相同版本的中文字体，有助于在不同电脑上保持分页一致。请仅下载你有权使用的字体。' +
          (missing.length ? '缺少字体可能会影响排版。' : ''),
        secondary: true,
        action: missing.length ? '稍后下载，先练习' : '使用现有字体练习',
      };
    const active = editable.every((f) => f.selected === 'downloaded');
    return {
      number,
      target: '.zt-pref-font-head .zt-success',
      title: '所需字体均已可用',
      body: active
        ? '已启用下载版中文字体。内置字体由应用统一管理。现在可以离线写作和预览 PDF。'
        : '中文字体已下载。要使用下载的版本，请在“使用来源”中选择“下载版”。内置字体由应用统一管理。',
      action: '新建练习论文',
    };
  }
  function group(title: string, items: Font[]) {
    if (!items.length) return null;
    return (
      <div className="zt-fonts">
        <div className="zt-pref-columns">
          <h4>{title}</h4>
          <small>使用来源</small>
          <small>下载来源</small>
        </div>
        {items.map((font) => {
          const { name, available, selected, sources, preference, optional } = font;
          const chinese = chineseNames.get(name);
          const [site, description] = provider(name);
          const active = selected ? sourceLabels[selected] : available ? '可用' : optional ? '未安装' : '缺少';
          const automatic = sources.length ? sourceLabels[sources[0]] : active;
          const unavailable = preference && !sources.includes(preference) ? preference : undefined;
          const downloaded = sources.includes('downloaded');
          return (
            <div className="zt-row" key={name} data-font={name} data-optional={!!optional}>
              <div className="zt-pref-font-name">
                {!available ? (
                  <CircleAlert size={14} className={optional ? 'zt-muted' : 'zt-warning'} aria-label={active} />
                ) : (
                  <CircleCheck size={14} className="zt-success" aria-label="可用" />
                )}
                <div>
                  {chinese ?? name}
                  {chinese && <small>{name}</small>}
                  {optional && <small title="仅供模板示例图使用，不影响导出">可选</small>}
                  {unavailable && (
                    <small className="zt-pref-fallback">
                      {sourceLabels[unavailable]}暂不可用，当前{active}
                    </small>
                  )}
                </div>
              </div>
              <select
                aria-label={name + ' 字体来源'}
                disabled={busy || (!sources.length && !preference)}
                value={preference ?? 'auto'}
                title={'当前使用来源（' + active + '）'}
                onChange={(event) => void selectFont(name, event.currentTarget.value as FontSource | 'auto')}
              >
                <option value="auto">自动（{automatic}）</option>
                {unavailable && (
                  <option disabled value={unavailable}>
                    {sourceLabels[unavailable]}（失效）
                  </option>
                )}
                {sources.map((source) => (
                  <option key={source} value={source}>
                    {sourceLabels[source]}
                  </option>
                ))}
              </select>
              <small className="zt-pref-source" title={description}>
                {site}
              </small>
              <button
                type="button"
                className="zt-pref-download"
                disabled={busy}
                title={(downloaded ? '校验并修复下载版 ' : '下载 ') + (chinese ?? name) + ' · ' + description}
                onClick={() => void download([font], 'single')}
              >
                <Download size={13} />
                {progress?.name === name ? '下载中…' : downloaded ? '重新下载' : '下载'}
              </button>
            </div>
          );
        })}
      </div>
    );
  }

  return (
    <>
      {intro?.(fontGuide())}
      <div className="zt-pref-font-head">
        <h3>论文字体</h3>
        {required.length > 0 && (
          <span className={missing.length ? 'zt-warning' : 'zt-success'}>
            必需 {required.length - missing.length}/{required.length} 可用
          </span>
        )}
        <div className="zt-actions">
          {showMissing && (
            <button
              type="button"
              className={intro ? undefined : 'zt-primary'}
              disabled={busy}
              onClick={() => void download(needed, 'missing')}
            >
              <Download size={15} />
              {progress?.kind === 'missing' ? `下载中 ${progress.current}/${progress.total}` : '下载缺失字体'}
            </button>
          )}
          {(remaining.length > 0 || progress?.kind === 'all') && (
            <button
              type="button"
              disabled={busy}
              className={intro ? 'zt-primary' : undefined}
              data-guide="download-fonts"
              title="下载并启用尚未下载的中文字体"
              onClick={() => void download(remaining, 'all')}
            >
              {progress?.kind === 'all' ? `下载中 ${progress.current}/${progress.total}` : '下载全部'}
            </button>
          )}
          <button type="button" onClick={() => void load('import')} disabled={busy}>
            <FolderOpen size={15} />
            {action === 'import' ? '正在导入…' : '导入字体'}
          </button>
          <button type="button" data-guide="scan-fonts" onClick={() => void load('scan')} disabled={busy}>
            <RefreshCw className={scanning ? 'zt-spin' : ''} size={14} />
            {scanning ? '正在检测…' : '重新检测'}
          </button>
        </div>
      </div>
      <p className="zt-pref-note">自动识别本机字体。请仅下载有权使用的字体，下载后自动启用，不写入论文。</p>
      {result && (
        <p className="zt-success" role="status">
          {result}
        </p>
      )}
      {error && (
        <p className="zt-error" role="alert">
          {error}
        </p>
      )}
      {group('中文字体', editable)}
      {fonts.some((font) => font.bundled) && (
        <div className="zt-fonts zt-pref-builtins">
          <div className="zt-pref-columns">
            <h4>内置字体</h4>
            <small>随应用提供，排版版本固定</small>
          </div>
          {fonts
            .filter((font) => font.bundled)
            .map((font) => (
              <div className="zt-row" key={font.name} data-font={font.name} data-optional={!!font.optional}>
                <div className="zt-pref-font-name">
                  <PackageCheck size={15} className="zt-pref-bundled" aria-label="已内置" />
                  <div>
                    {font.name}
                    {font.optional && <small>示例图用，可选</small>}
                  </div>
                </div>
                {font.available ? (
                  <small>已内置</small>
                ) : (
                  <small className="zt-warning">文件不完整，请重新安装应用</small>
                )}
              </div>
            ))}
          <FontLicense />
        </div>
      )}
    </>
  );
}

function FontLicense() {
  const [text, setText] = React.useState('');
  const [failed, setFailed] = React.useState(false);

  async function read() {
    setFailed(false);
    try {
      const response = await fetch('./corefonts.txt');
      if (!response.ok) throw new Error();
      const content = await response.text();
      if (!content.startsWith('END-USER LICENSE AGREEMENT')) throw new Error();
      setText(content);
    } catch {
      setFailed(true);
    }
  }

  return (
    <details
      className="zt-pref-license"
      onToggle={(e) => {
        if (e.currentTarget.open && !text) void read();
      }}
    >
      <summary>
        <ChevronRight size={15} />
        Times New Roman 许可协议（EULA）
      </summary>
      {failed ? (
        <p role="alert">
          无法读取本机许可文件。
          <button type="button" className="zt-link" onClick={() => void read()}>
            重试
          </button>
        </p>
      ) : text ? (
        <p lang="en">{text}</p>
      ) : (
        <p>正在读取许可文件…</p>
      )}
    </details>
  );
}

function TemplateSettings({ service }: Pick<Controls, 'service'>) {
  const [status, setStatus] = React.useState<TemplateStatus>();
  const [busy, setBusy] = React.useState('');
  const [message, setMessage] = React.useState('');
  const [error, setError] = React.useState('');

  const run = React.useCallback(
    async (action: 'load' | 'check' | 'update' | 'reset', version?: string) => {
      setBusy(action);
      setMessage('');
      setError('');
      try {
        let next: TemplateStatus;
        if (action === 'check') {
          next = await service.checkTemplate();
          if (!next.latest) setMessage('已是最新正式版。');
        } else if (action === 'update' && version) {
          next = await service.updateTemplate(version);
          setMessage('新建论文将使用 ' + next.current + '。');
        } else if (action === 'reset') {
          next = await service.resetTemplate();
          setMessage('已恢复内置模板。');
        } else next = await service.templateStatus();
        setStatus(next);
      } catch (err) {
        setError(errorText(err));
      } finally {
        setBusy('');
      }
    },
    [service],
  );

  React.useEffect(() => {
    void run('load');
  }, [run]);

  return (
    <div className="zt-pref-template">
      <Heading icon={FileText}>论文模板</Heading>
      <div className="zt-row">
        <span>ZUFE-Thesis-Typst {status?.current}</span>
        <div className="zt-actions">
          {status && (status.current !== status.bundled || status.fallback) && (
            <button type="button" className="zt-link" disabled={!!busy} onClick={() => void run('reset')}>
              恢复内置模板
            </button>
          )}
          {status?.latest && (
            <button
              type="button"
              className="zt-primary"
              disabled={!!busy}
              onClick={() => void run('update', status.latest)}
            >
              <Download size={14} />
              {busy === 'update' ? '下载并校验中…' : '更新至 ' + status.latest}
            </button>
          )}
          <button type="button" disabled={!!busy} onClick={() => void run('check')}>
            <RefreshCw size={14} className={busy === 'check' ? 'zt-spin' : ''} />
            {busy === 'check' ? '正在检查…' : '检查更新'}
          </button>
        </div>
      </div>
      <small>仅对新建论文生效。检查 GitHub 正式版，下载优先使用国内加速，失败后自动直连。</small>
      {status?.fallback && <p className="zt-warning">本机更新文件不完整，已使用内置模板。</p>}
      {message && (
        <p role="status" className="zt-success">
          {message}
        </p>
      )}
      {error && (
        <p role="alert" className="zt-error">
          {error}
        </p>
      )}
    </div>
  );
}

function About({ service }: Pick<Controls, 'service'>) {
  return (
    <>
      <div className="zt-pref-brand">
        <Mark size={56} />
        <div>
          <h2>ZUFE Thesis Desktop</h2>
          <p className="zt-muted">浙江财经大学论文写作工具</p>
          <small lang="en">Copyright © 2026 Xinlei Zhou</small>
        </div>
      </div>
      <TemplateSettings service={service} />
      <Heading icon={Info}>应用信息</Heading>
      <dl>
        <dt>应用版本</dt>
        <dd>0.5.0</dd>
        <dt>软件许可</dt>
        <dd>AGPL-3.0-or-later</dd>
      </dl>
      <Heading icon={PackageCheck}>内置组件</Heading>
      <dl>
        <dt>Typst</dt>
        <dd>0.15.1</dd>
        <dt>Tinymist</dt>
        <dd>0.15.14</dd>
        <dt>Eclipse Theia</dt>
        <dd>1.78.0</dd>
        <dt>Electron</dt>
        <dd>45.4.1</dd>
      </dl>
    </>
  );
}

const panes = [
  ['外观与编辑', Monitor],
  ['论文字体', Type],
  ['新手教程', BookOpen],
  ['关于', Info],
] as const;

export function PreferencesPanel({
  prefs,
  setPrefs,
  initialFonts,
  intro,
  learn,
  completed,
  current,
  total,
  close,
  ...controls
}: Controls &
  AppearanceProps & {
    initialFonts: boolean;
    intro?: IntroRenderer;
    learn: (restart?: boolean) => void;
    completed: number;
    current: string;
    total: number;
    close: () => void;
    changed: () => void;
  }) {
  const [page, switchPage] = React.useState(initialFonts ? 1 : 0);
  return (
    <Modal title="设置" onClose={close} wide>
      {page !== 1 &&
        intro?.({
          number: 2,
          title: '检查论文字体',
          body: '选择“论文字体”。应用已内置 Times New Roman 和数学字体，还会自动查找这台电脑上的中文字体。',
          target: '[data-guide="fonts"]',
        })}
      <div className="zt-split-dialog zt-settings">
        <nav aria-label="设置分类">
          {panes.map(([label, Icon], i) => (
            <button
              type="button"
              aria-current={page === i}
              data-guide={i === 1 ? 'fonts' : undefined}
              key={label}
              onClick={() => switchPage(i)}
            >
              <Icon size={16} />
              {label}
            </button>
          ))}
          <small>
            <HardDrive size={14} />
            设置保存在本机
          </small>
        </nav>
        <section key={page} aria-label={panes[page][0]} className="zt-scroll">
          {page === 0 && <Appearance prefs={prefs} setPrefs={setPrefs} />}
          {page === 1 && <Fonts {...controls} intro={intro} />}
          {page === 2 && (
            <>
              <Heading icon={BookOpen}>新手教程</Heading>
              <p>
                跟随箭头，在独立的练习稿中操作。完成每项操作后，引导将自动继续。选择提示框顶部的课程名称可切换课程。
              </p>
              <div className="zt-lesson-task">
                <strong>
                  已完成 {completed} / {total} 步
                </strong>
                <p>{completed === total ? '已学完全部课程。' : current}</p>
                <progress max={total} value={completed} aria-label="教程进度" />
              </div>
              <div className="zt-actions">
                <button type="button" className="zt-primary" onClick={() => learn()}>
                  {completed ? '继续学习' : '开始跟练'}
                </button>
                <button type="button" onClick={() => learn(true)}>
                  <RotateCcw size={14} />
                  从头学习
                </button>
              </div>
              <small>学习进度保存在这台电脑上。选择“从头学习”将创建新练习稿，并保留现有文件。</small>
            </>
          )}
          {page === 3 && <About service={controls.service} />}
        </section>
      </div>
    </Modal>
  );
}
