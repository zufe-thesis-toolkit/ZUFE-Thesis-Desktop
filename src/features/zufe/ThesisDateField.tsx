import { coverDateInfo, isCoverDate, type ThesisInfo } from "@zufe/thesis-editor/model";
import { DatePicker } from "@/components/ui/date-picker";

/** Reuse Oleafly's calendar in every desktop webview. */
export function ThesisDateField({ value, onChange }: Readonly<{
  value: ThesisInfo;
  onChange: (patch: Partial<ThesisInfo>) => void;
}>) {
  const date = isCoverDate(value.date) ? value.date : "";
  const display = coverDateInfo(date);
  return <div className="col-span-2 grid gap-2 text-sm">
    <span>提交日期</span>
    <DatePicker aria-label="提交日期" value={date} clearable onChange={next => onChange(coverDateInfo(next ?? ""))} />
    <span className="text-xs text-muted-foreground">
      {date ? `封面按学校格式显示为 ${display.dateCn} / ${display.dateEn}` : "选择年月日后，自动生成中文与英文封面日期。"}
    </span>
  </div>;
}
