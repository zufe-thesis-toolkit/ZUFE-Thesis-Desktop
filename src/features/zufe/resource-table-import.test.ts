import { describe, expect, it } from "vitest";
import { importResourceTable, parseDelimited } from "./resource-table-import";

describe("Oleafly table import adapted to the resource library", () => {
  it("preserves quoted commas, newlines, escaped quotes, BOM and CRLF", () => {
    expect(
      parseDelimited('\uFEFF标题,说明\r\n"甲,乙","第一行\r\n第二行"\r\n"引号""测试",3\r\n'),
    ).toEqual([
      ["标题", "说明"],
      ["甲,乙", "第一行\n第二行"],
      ['引号"测试', "3"],
    ]);
  });
  it("detects Excel-style TSV, normalizes ragged rows and preserves cell identity as content", () => {
    const table = importResourceTable("名称\t数量\n样本甲\t0\n样本乙");
    expect(table.content?.[0].content?.map((cell) => cell.type)).toEqual([
      "tableHeader",
      "tableHeader",
    ]);
    expect(table.content?.[1].content?.[1].content?.[0].content?.[0].text).toBe("0");
    expect(table.content?.[2].content?.[1]).toMatchObject({
      type: "tableCell",
      content: [{ type: "paragraph", content: [] }],
    });
  });
  it.each(['"unclosed', '"', '"a""'])("rejects an unclosed quoted field: %s", (text) => {
    expect(() => importResourceTable(text)).toThrow("引号未闭合");
  });
  it("rejects empty and oversized data instead of silently truncating it", () => {
    expect(() => importResourceTable("\n\n")).toThrow("没有可导入");
    expect(() => importResourceTable(Array(1001).fill("row").join("\n"))).toThrow("1000 行");
    expect(() => importResourceTable(Array(51).fill("cell").join("\t"))).toThrow("50 列");
    const boundary = [...Array(1000).fill("name,1"), ",", "would-be-lost,2"].join("\n");
    expect(() => importResourceTable(boundary)).toThrow("1000 行");
  });
});
