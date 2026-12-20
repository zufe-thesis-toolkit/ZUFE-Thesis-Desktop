import { cpSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
const source = fileURLToPath(new URL('../node_modules/pdfjs-dist/', import.meta.url));
const destination = fileURLToPath(new URL('../desktop/lib/frontend/', import.meta.url));
for (const name of ['wasm', 'standard_fonts'])
  cpSync(join(source, name), join(destination, name), { recursive: true });
cpSync(join(source, 'build', 'pdf.worker.min.mjs'), join(destination, 'pdf.worker.min.mjs'));

// Only the bundled renderer, local workers and the loopback Theia backend are needed.
const html = join(destination, 'index.html');
cpSync(fileURLToPath(new URL('../public/brand/app-icon.png', import.meta.url)), join(destination, 'app-icon.png'));
cpSync(
  fileURLToPath(new URL('../licenses/current/corefonts.txt', import.meta.url)),
  join(destination, 'corefonts.txt'),
);
const policy = [
  "default-src 'self'",
  // Theia generates runtime validators with Ajv.
  "script-src 'self' 'unsafe-eval'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "worker-src 'self' blob:",
  "connect-src 'self' data: ws://localhost:* ws://127.0.0.1:* http://localhost:* http://127.0.0.1:*",
  "object-src 'none'",
  "base-uri 'none'",
].join('; ');
const markup = readFileSync(html, 'utf8').replace('lang="en"', 'lang="zh-CN"');
if (!markup.includes('Content-Security-Policy'))
  writeFileSync(
    html,
    markup.replace('<head>', '<head>\n  <meta http-equiv="Content-Security-Policy" content="' + policy + '">'),
  );
