import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import {
  PDFJS_CMAPS_PATH,
  PDFJS_ICCS_PATH,
  PDFJS_STANDARD_FONTS_PATH,
  PDFJS_WASM_PATH,
} from "./packages/preview/src/pdfDocumentOptions";
import {
  assertNoProductionDevHookTokens,
  assertNoTauriStyleNonceTriggers,
} from "./scripts/production-hook-audit.mjs";
import { tailwindPropertiesFallbackPlugin } from "./src/build/tailwind-properties-fallback";

// Tauri expects a fixed port; if that's not available it will attempt the next one.
const host = process.env.TAURI_DEV_HOST;

// Keep only comments that carry distribution/licensing instructions. Terser
// receives the comment body without `/*`/`//`, so a leading `!` covers `/*!`.
export const LEGAL_COMMENT_PATTERN =
  /^!|@preserve|@license|@cc_on/i;

const LAZY_LOCALE_NAMESPACES = new Set(["cloud", "collab", "notes", "settingsFile"]);

export function localeChunk(id: string): string | undefined {
  const match = /\/src\/i18n\/locales\/([^/]+)\/([^/?]*?)(?:\.json)?(?:\?|$)/.exec(id);
  if (!match || match[1] === "en") return undefined;
  return LAZY_LOCALE_NAMESPACES.has(match[2]) ? `locale-${match[1]}-${match[2]}` : `locale-${match[1]}`;
}

// The runtime polyfills must run before any library code. An entry chunk runs
// the chunks it imports before its own body, so polyfills inlined in the entry
// ran after the pdf.js chunk, which reads the global `Iterator` (Safari 18.4+)
// as it loads; on older WebKit the app then stopped at the splash. In a chunk
// of their own the polyfills are the entry's first import and run first.
export const POLYFILLS_CHUNK = "polyfills";

export function polyfillsChunk(id: string): string | undefined {
  return /\/packages\/preview\/src\/polyfills\.ts$/.test(id) ? POLYFILLS_CHUNK : undefined;
}

type OutputSummary = {
  type: string;
  fileName: string;
  name?: string;
  isEntry?: boolean;
  imports?: readonly string[];
};

export function entriesLoadingBeforePolyfills(outputs: readonly OutputSummary[]): string[] {
  const chunks = outputs.filter((output) => output.type === "chunk");
  const polyfills = chunks.find((chunk) => chunk.name === POLYFILLS_CHUNK);
  return chunks
    .filter((chunk) => chunk.isEntry && (!polyfills || chunk.imports?.[0] !== polyfills.fileName))
    .map((chunk) => chunk.fileName);
}

const requirePolyfillsFirst = (): Plugin => ({
  name: "require-polyfills-first",
  apply: "build",
  generateBundle(_options, bundle) {
    const late = entriesLoadingBeforePolyfills(Object.values(bundle));
    if (late.length > 0) {
      this.error(
        `${late.join(", ")} must import the ${POLYFILLS_CHUNK} chunk before any other chunk, or library code runs before the polyfills on older WebViews`,
      );
    }
  },
});

const preserveWorkerExports = (): Plugin => ({
  name: "preserve-worker-exports",
  options: (options) => ({ ...options, preserveEntrySignatures: "strict" }),
});

export const PDFJS_DIST_DIR = path.dirname(createRequire(import.meta.url).resolve("pdfjs-dist/package.json"));

const PDFJS_ASSET_FOLDERS = [
  { appPath: PDFJS_STANDARD_FONTS_PATH, folder: "standard_fonts" },
  { appPath: PDFJS_WASM_PATH, folder: "wasm" },
  { appPath: PDFJS_CMAPS_PATH, folder: "cmaps" },
  { appPath: PDFJS_ICCS_PATH, folder: "iccs" },
] as const;

const PDFJS_SCRIPTING_ONLY = /^quickjs-eval\./;

const PDFJS_ASSET_TYPES: Record<string, string> = {
  ".js": "text/javascript",
  ".wasm": "application/wasm",
};

export function pdfjsAssetFiles(distDir = PDFJS_DIST_DIR): Map<string, string> {
  const files = new Map<string, string>();
  for (const { appPath, folder } of PDFJS_ASSET_FOLDERS) {
    const dir = path.join(distDir, folder);
    const names = readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.isFile() && !PDFJS_SCRIPTING_ONLY.test(entry.name))
      .map((entry) => entry.name)
      .sort();
    for (const name of names) files.set(`${appPath}${name}`, path.join(dir, name));
  }
  return files;
}

export const pdfjsAssets = (distDir = PDFJS_DIST_DIR): Plugin => ({
  name: "pdfjs-assets",
  configureServer(server) {
    const base = server.config.base;
    const files = pdfjsAssetFiles(distDir);
    server.middlewares.use((request, response, next) => {
      const url = request.url?.split("?")[0] ?? "";
      const source = url.startsWith(base) ? files.get(url.slice(base.length)) : undefined;
      if (!source) return next();
      response.setHeader("Content-Type", PDFJS_ASSET_TYPES[path.extname(source)] ?? "application/octet-stream");
      response.end(readFileSync(source));
    });
  },
  generateBundle() {
    for (const [fileName, source] of pdfjsAssetFiles(distDir)) {
      this.emitFile({ type: "asset", fileName, source: readFileSync(source) });
    }
  },
});

export const rejectProductionDevHooks = (): Plugin => ({
  name: "reject-production-dev-hooks",
  // E2E-only HTML fixtures intentionally use inline styles in the dev server.
  // Tauri's nonce rewrite applies to bundled assets, so audit build output only.
  apply: "build",
  transformIndexHtml: {
    order: "post",
    handler(html) {
      // Vite emits index.html after user generateBundle hooks. Audit the final
      // transformed markup here so an inline style cannot silently re-enable
      // Tauri's style-src nonce and disable CodeMirror's runtime stylesheet.
      assertNoTauriStyleNonceTriggers([["index.html", html]]);
      return html;
    },
  },
  generateBundle(_options, bundle) {
    if (process.env.VITE_E2E_HOOKS === "1") {
      this.warn(
        "VITE_E2E_HOOKS=1: this bundle contains test hooks and must never ship to users",
      );
      return;
    }
    const artifacts: [string, string][] = [];
    for (const [fileName, output] of Object.entries(bundle)) {
      if (output.type === "chunk") {
        artifacts.push([fileName, output.code]);
      } else if (typeof output.source === "string") {
        artifacts.push([fileName, output.source]);
      }
    }
    try {
      assertNoProductionDevHookTokens(artifacts);
    } catch (error) {
      this.error(error instanceof Error ? error.message : String(error));
    }
  },
});

export default defineConfig(async () => ({
  plugins: [
    react(),
    tailwindcss(),
    tailwindPropertiesFallbackPlugin(),
    rejectProductionDevHooks(),
    requirePolyfillsFirst(),
    pdfjsAssets(),
  ],
  optimizeDeps: { include: ["pdfjs-dist/build/pdf.worker.min.mjs", "pdfjs-dist/web/pdf_viewer.mjs"] },
  // pdf.js v6 loads its worker as an ES module; build ours the same way so the
  // polyfill wrapper worker (src/components/pdf/pdf.worker.ts) loads correctly.
  worker: {
    format: "es" as const,
    plugins: () => [preserveWorkerExports()],
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks: (id: string) => {
          // The pdf.js main library is shared by several lazy consumers
          // (preview, import, preflight, AI tools). Without a name, rollup's
          // shared chunk adopts the pdf.worker?worker&url facade's name,
          // which trips the performance budget's strict one-worker gate.
          if (/node_modules\/pdfjs-dist\/build\/pdf\.mjs/.test(id)) {
            return "pdfjs-lib";
          }
          // The ?worker&url facade is a one-line URL export. Left unnamed it
          // becomes a chunk called pdf.worker-<hash>.js, which the budget's
          // one-real-worker gate would count as a second worker.
          if (/pdf\.worker\.ts\?worker/.test(id)) {
            return "pdf-worker-url";
          }
          return polyfillsChunk(id) ?? localeChunk(id);
        },
      },
    },
    minify: "terser" as const,
    terserOptions: {
      ecma: 2020 as const,
      compress: {
        passes: 4,
      },
      format: {
        comments: LEGAL_COMMENT_PATTERN,
      },
    },
  },
  resolve: { alias: { "@": path.resolve(__dirname, "./src") } },
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    // Browser evidence also loads module workers, whose HMR sockets cannot be
    // intercepted by page routes and can trip Playwright's Firefox adapter.
    hmr: process.env.OLEAFLY_E2E_DISABLE_HMR === "1"
      ? false
      : host
      ? {
          protocol: "ws",
          host,
          port: 1421,
        }
      : undefined,
    watch: {
      // Don't watch the Rust source; handled by tauri.
      ignored: [
        "**/src-tauri/**",
        "**/crates/**",
        "**/coverage/**",
        "**/.vitest-reports/**",
        "**/test-results/**",
        "**/docs/**",
        "**/e2e/tests/**",
        "**/*.test.ts",
        "**/*.test.tsx",
      ],
    },
  },
}));
