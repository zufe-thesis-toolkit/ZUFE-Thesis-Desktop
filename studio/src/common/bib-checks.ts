import { bibEntries, type BibEntry } from './bibliography';
import type { Issue } from './protocol';

export type BibRule = { enabled: boolean; required: string[] };
export type BibRules = Record<string, BibRule>;
export type BibProblem = Issue & { key: string; missing: string[]; line: number };

// Starting selections, not a claim that every journal requires these fields.
// Keep the actual source type distinct even for BibTeX/BibLaTeX synonyms.
const types = [
  ['article', '期刊论文', 'author title journal year'],
  ['book', '专著', 'author title publisher year'],
  ['online', '网络资源', 'title url urldate'],
  ['inproceedings', '会议论文', 'author title booktitle year'],
  ['thesis', '学位论文', 'author title institution year'],
  ['mastersthesis', '硕士论文', 'author title institution year'],
  ['phdthesis', '博士论文', 'author title institution year'],
  ['report', '研究报告', 'author title institution year'],
  ['techreport', '技术报告', 'author title institution year'],
  ['inbook', '书中章节', 'author title booktitle year'],
  ['incollection', '文集单篇', 'author title booktitle year'],
  ['proceedings', '会议论文集', 'title year'],
  ['conference', '会议论文', 'author title booktitle year'],
  ['collection', '文集', 'editor title year'],
  ['patent', '专利', 'author title number year'],
  ['standard', '标准', 'title number year'],
  ['dataset', '数据集', 'title year'],
  ['software', '软件', 'title year'],
  ['manual', '手册', 'title'],
  ['periodical', '期刊', 'title year'],
  ['booklet', '小册子', 'title'],
  ['reference', '工具书', 'title publisher year'],
  ['inreference', '工具书条目', 'title booktitle year'],
  ['unpublished', '未出版文稿', 'author title'],
  ['misc', '其他文献', 'title'],
];
export const bibTypes = new Map(types.map(([id, label, fields]) => [id, { label, fields: fields.split(' ') }]));
export const fieldNames = new Map(
  Object.entries({
    author: '作者',
    title: '题名',
    year: '年份',
    journal: '期刊名',
    volume: '卷',
    number: '期号或编号',
    pages: '页码',
    doi: 'DOI',
    publisher: '出版者',
    location: '出版地',
    editor: '编者',
    booktitle: '收录书名',
    institution: '学校或机构',
    url: '网址',
    urldate: '访问日期',
    edition: '版次',
    isbn: 'ISBN',
    issn: 'ISSN',
    type: '文献子类型',
    organization: '组织',
    language: '语言',
    translator: '译者',
    series: '丛书',
    chapter: '章节',
    note: '备注',
    howpublished: '发布方式',
    version: '版本',
    eventtitle: '会议名称',
    venue: '会议地点',
    month: '月份',
    abstract: '摘要',
    keywords: '关键词',
  }),
);
const aliases = new Map([
  ['year', 'date'],
  ['journal', 'journaltitle'],
  ['location', 'address'],
  ['institution', 'school'],
]);
const canonical = new Map([...aliases].map(([field, alias]) => [alias, field]));
export const fieldKey = (field: string) => canonical.get(field) ?? field;
export const fieldLabel = (field: string) => fieldNames.get(field) ?? field;
export const fieldCode = (field: string) => (aliases.has(field) ? field + ' / ' + aliases.get(field) : field);
export const typeLabel = (name: string) => bibTypes.get(name)?.label ?? name;
export const defaultFields = (type: string) => bibTypes.get(type)?.fields ?? ['title'];

function identifier(value: unknown): value is string {
  return (
    typeof value === 'string' && /^[a-z][a-z0-9_.:-]*$/.test(value) && !Object.hasOwn(Object.prototype, value)
  );
}
export function readBibRules(input: unknown): BibRules {
  const result: BibRules = Object.create(null);
  if (!input || typeof input !== 'object' || Array.isArray(input)) return result;
  for (const [type, value] of Object.entries(input)) {
    if (!identifier(type) || !value || !Array.isArray(value.required)) continue;
    const required = [...new Set((value.required as unknown[]).filter(identifier).map(fieldKey))];
    if (required.length) result[type] = { enabled: value.enabled === true, required };
  }
  return result;
}

export function availableTypes(entries: BibEntry[], rules: BibRules) {
  // Put types used in this paper first. Include custom types found in the
  // library, even when Desktop has no predefined field list for them.
  const counts = new Map<string, number>();
  for (const entry of entries)
    if (identifier(entry.type)) counts.set(entry.type, (counts.get(entry.type) ?? 0) + 1);
  return [...new Set([...counts.keys(), ...Object.keys(rules), ...bibTypes.keys()])].map((type) => ({
    type,
    count: counts.get(type) ?? 0,
  }));
}

export function availableFields(type: string, entries: BibEntry[], required: string[]) {
  const fields = new Set([...defaultFields(type), ...required, ...fieldNames.keys()]);
  for (const e of entries)
    if (e.type === type) for (const key of Object.keys(e.fields)) if (identifier(key)) fields.add(fieldKey(key));
  return [...fields];
}

function present(value: string | undefined) {
  return !!value?.replace(/[\s\u200b-\u200d\ufeff~]/gu, '');
}

export function checkBibFields(bib: string, rules: BibRules): BibProblem[] {
  if (!Object.values(rules).some((r) => r.enabled)) return [];
  const results: BibProblem[] = [];
  for (const entry of bibEntries(bib)) {
    const rule = Object.hasOwn(rules, entry.type) && rules[entry.type];
    if (!rule || !rule.enabled) continue;
    const missing = rule.required.filter((key) => {
      const alias = aliases.get(key);
      return !present(entry.fields[key]) && !(alias && present(entry.fields[alias]));
    });
    if (!missing.length) continue;
    const names = missing.map((field) =>
      fieldNames.has(field) ? fieldLabel(field) + '（' + fieldCode(field) + '）' : field,
    );
    results.push({
      key: entry.key,
      missing,
      path: 'references.bib',
      line: entry.line,
      severity: 'error',
      message: '文献 @' + entry.key + ' 缺少' + names.join('、') + '。',
    });
  }
  return results;
}
