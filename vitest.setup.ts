import "@testing-library/jest-dom/vitest";
import { afterEach, afterAll, vi } from "vitest";
import { getQueriesForElement, queries, screen } from "@testing-library/dom";
import { provideTestCatalogs } from "@oleafly/i18n-contract/testing";
import preview from "./src/i18n/locales/en/preview.json";
provideTestCatalogs({ preview: preview.package });
const currentBodyScreen = screen as unknown as Record<string, unknown>;
for (const name of Object.keys(queries)) currentBodyScreen[name] = (...args: unknown[]) => (getQueriesForElement(document.body) as unknown as Record<string, (...rest: unknown[]) => unknown>)[name](...args);
let testingLibrary = typeof document === "undefined" ? undefined : await import("@testing-library/react");
afterEach(async () => {
  if (!testingLibrary && typeof document !== "undefined") testingLibrary = await import("@testing-library/react");
  testingLibrary?.cleanup();
});
const realSetTimeout = globalThis.setTimeout;
afterAll(async () => { if (typeof document !== "undefined") await new Promise(resolve => realSetTimeout(resolve, 0)); });
if (typeof localStorage === "undefined") {
  const values = new Map<string, string>();
  vi.stubGlobal("localStorage", { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => values.set(key, value), removeItem: (key: string) => values.delete(key), clear: () => values.clear(), key: (index: number) => [...values.keys()][index] ?? null, get length() { return values.size; } });
}
if (typeof ResizeObserver === "undefined") vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
await import("./src/i18n");
