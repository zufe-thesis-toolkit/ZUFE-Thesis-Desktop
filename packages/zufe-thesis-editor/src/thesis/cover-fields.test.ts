import { describe, expect, it } from 'vitest';
import { createProject } from './model';
import { COVER_FIELDS, coverDateInfo, coverFieldFromAnchor, coverFieldPatch, coverFieldValue, isCoverDate } from './cover-fields';

describe('cover fields', () => {
  it('maps template field identities to editable model fields without interpreting unrelated blocks', () => {
    const student = coverFieldFromAnchor('field:student-id');
    const info = createProject().info;
    info.studentId = '2026001234';
    expect(student?.key).toBe('studentId');
    expect(coverFieldValue(info, student!)).toBe('2026001234');
    expect(coverFieldPatch(student!, '2026005678')).toEqual({ studentId: '2026005678' });
    expect(coverFieldFromAnchor('student-id')).toBeNull();
    expect(coverFieldFromAnchor('field:school-code')).toBeNull();
    expect(COVER_FIELDS.map(field => coverFieldFromAnchor(`field:${field.id}`))).toEqual(COVER_FIELDS);
  });

  it('derives both cover date formats from one selected civil date', () => {
    expect(coverDateInfo('2026-11-16')).toEqual({ date: '2026-11-16', dateCn: '2026年11月', dateEn: 'November 2026' });
    expect(coverDateInfo('2027-01-01')).toEqual({ date: '2027-01-01', dateCn: '2027年1月', dateEn: 'January 2027' });
    expect(coverFieldPatch(coverFieldFromAnchor('field:date')!, '2024-02-29')).toEqual({ date: '2024-02-29', dateCn: '2024年2月', dateEn: 'February 2024' });
  });

  it('clears the three date values together', () => {
    expect(coverDateInfo('')).toEqual({ date: '', dateCn: '', dateEn: '' });
  });

  it('keeps keyword separators editable and preserves spaces inside multiword terms', () => {
    const info = createProject().info;
    const chinese = coverFieldFromAnchor('field:keywords-cn')!;
    const english = coverFieldFromAnchor('field:keywords-en')!;
    expect(coverFieldPatch(chinese, '经济学; 金融科技；')).toEqual({ keywordsCn: ['经济学', '金融科技', ''] });
    expect(coverFieldPatch(english, 'digital economy；block editing; ')).toEqual({ keywordsEn: ['digital economy', 'block editing', ''] });
    expect(coverFieldValue({ ...info, keywordsEn: ['digital economy', 'block editing', ''] }, english)).toBe('digital economy; block editing; ');
    expect(coverFieldPatch(english, '')).toEqual({ keywordsEn: [] });
  });

  it('accepts actual leap dates and rejects rollovers, loose formats and invalid civil dates', () => {
    for (const valid of ['2024-02-29', '2000-02-29', '1900-02-28', '0001-01-01', '9999-12-31']) expect(isCoverDate(valid)).toBe(true);
    for (const invalid of ['2026-02-29', '1900-02-29', '2026-04-31', '2026-13-01', '2026-00-01', '2026-01-00', '0000-01-01', '2026-1-1', '2026年11月16日', '2026-11-16T00:00:00Z']) {
      expect(isCoverDate(invalid)).toBe(false);
      expect(() => coverDateInfo(invalid)).toThrow('请选择有效的年月日。');
    }
  });
});
