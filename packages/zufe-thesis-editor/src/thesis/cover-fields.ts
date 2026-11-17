import type { ThesisInfo } from './model';

/** The field IDs emitted by the school template. Positions belong to the
 * compiler mapping, not to a second set of browser layout coordinates. */
export const COVER_FIELDS = [
  { id: 'title', key: 'title', label: '论文题目', input: 'text' },
  { id: 'subtitle', key: 'subtitle', label: '副标题', input: 'text' },
  { id: 'author', key: 'author', label: '学生姓名', input: 'text' },
  { id: 'student-id', key: 'studentId', label: '学号', input: 'text' },
  { id: 'supervisor', key: 'supervisor', label: '指导教师', input: 'text' },
  { id: 'department', key: 'department', label: '所在学院', input: 'text' },
  { id: 'major', key: 'major', label: '专业名称', input: 'text' },
  { id: 'class', key: 'class', label: '班级', input: 'text' },
  { id: 'date', key: 'date', label: '提交日期', input: 'date' },
  { id: 'keywords-cn', key: 'keywordsCn', label: '中文关键词', input: 'text' },
  { id: 'keywords-en', key: 'keywordsEn', label: '英文关键词', input: 'text' },
] as const;

export type CoverField = typeof COVER_FIELDS[number];
export type CoverFieldId = CoverField['id'];
export type CoverDateInfo = Pick<ThesisInfo, 'date' | 'dateCn' | 'dateEn'>;

export function coverFieldFromAnchor(anchorId: string): CoverField | null {
  if (!anchorId.startsWith('field:')) return null;
  return COVER_FIELDS.find(field => field.id === anchorId.slice(6)) ?? null;
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** Validate civil dates without Date parsing, timezone shifts or leap-day
 * rollover. The native date input and Typst both receive this exact ISO value. */
export function isCoverDate(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const [, yearText, monthText, dayText] = match;
  const year = Number(yearText), month = Number(monthText), day = Number(dayText);
  if (year < 1 || month < 1 || month > 12 || day < 1) return false;
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return day <= days[month - 1];
}

/** Match config.typ: cover dates display year/month, even though the selected
 * date stores its day as well. Keep the Chinese and English pages synchronized. */
export function coverDateInfo(value: string): CoverDateInfo {
  if (value === '') return { date: '', dateCn: '', dateEn: '' };
  if (!isCoverDate(value)) throw new Error('请选择有效的年月日。');
  const [year, month] = value.split('-').map(Number);
  return { date: value, dateCn: `${year}年${month}月`, dateEn: `${MONTHS[month - 1]} ${year}` };
}

export function coverFieldValue(info: ThesisInfo, field: CoverField): string {
  const value = info[field.key];
  return Array.isArray(value) ? value.join(field.id === 'keywords-cn' ? '；' : '; ') : value;
}

export function coverFieldPatch(field: CoverField, value: string): Partial<ThesisInfo> {
  if (isKeywordField(field)) return { [field.key]: value === '' ? [] : value.split(/\s*[;；]\s*|\n+/) };
  return field.input === 'date' ? coverDateInfo(value) : { [field.key]: value };
}

export function isKeywordField(field: CoverField): boolean {
  return field.id === 'keywords-cn' || field.id === 'keywords-en';
}
