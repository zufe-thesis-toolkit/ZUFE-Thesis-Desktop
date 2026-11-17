import { describe, expect, it } from "vitest";
import { i18n } from "./index";
describe("retained Oleafly component translations", () => {
  it("resolves strict namespace selectors instead of displaying raw keys", () => {
    expect(i18n.t(($) => $.common.actions.close)).toBe("关闭");
    expect(i18n.t(($) => $.library.projects.open, { name: "论文" })).not.toContain(
      "library.projects",
    );
  });
});
