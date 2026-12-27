// Run from either the project root or tools/. Keep build outputs and .git private.
import { createServer } from "node:http";
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { pipeline } from "node:stream/promises";

const types = {
  html: "text/html; charset=utf-8",
  pdf: "application/pdf",
  vtt: "text/vtt; charset=utf-8",
  css: "text/css; charset=utf-8",
  js: "text/javascript; charset=utf-8",
  svg: "image/svg+xml",
  png: "image/png",
  webp: "image/webp",
  gif: "image/gif",
  mp4: "video/mp4",
  csv: "text/csv; charset=utf-8",
  bib: "text/plain; charset=utf-8",
};
const port = Number(process.env.PORT || 4173);
const root = new URL("../", import.meta.url);

createServer(async (req, res) => {
  const fail = status => res.writeHead(status).end();
  if (!["HEAD", "GET"].includes(req.method)) return fail(405);
  const pathname = req.url.split("?")[0];
  const name = pathname.replace(/^\/(?:ZUFE-Thesis-Desktop\/)?/, "").replace(/^(watch|preview)\/$/, "$1/index.html") || "index.html";
  const page = /^(?:index|guide|docs)\.html$/;
  const style = /^css\/(?:base|tokens|player|home|features|docs)\.css$/;
  const script = /^js\/(?:main|demos|player|features|docs|media)\.js$/;
  const asset = /^assets\/(?:(?:mp4|lite|gif|poster|download)\/)?[\w-]+\.(?:mp4|webp|gif|svg|png|bib|csv)$/;
  const media = /^(?:watch\/(?:index\.html|cover\.webp|full\.vtt|(?:worker|player)\.js)|preview\/(?:ZUFE-Thesis-Desktop\.pdf|index\.html|(?:worker|sample)\.js))$/;
  if (![page, style, script, asset, media].some(pattern => pattern.test(name))) return fail(404);
  const file = new URL(name, root);
  const info = await stat(file).catch(() => null);
  if (!info?.isFile()) return fail(404);
  const { size } = info;
  const range = req.headers.range?.match(/^bytes=(\d+)-(\d*)$/);
  const start = range ? Number(range[1]) : 0;
  const end = Math.min(Number(range?.[2] || size - 1), size - 1);
  res.setHeader("Accept-Ranges", "bytes");
  if (start > end) {
    res.setHeader("Content-Range", "bytes */" + size);
    return fail(416);
  }
  if (range) res.setHeader("Content-Range", "bytes " + start + "-" + end + "/" + size);
  res.writeHead(range ? 206 : 200, {
    "Content-Type": types[name.split(".").pop()],
    "Content-Length": end - start + 1,
    "Cache-Control": "no-cache",
  });
  if (req.method === "HEAD") return res.end();
  try {
    await pipeline(createReadStream(file, { start, end }), res);
  } catch (error) {
    if (!req.destroyed) res.destroy(error);
  }
}).listen(port, "127.0.0.1", () => {
  console.log("ZUFE Thesis Desktop · http://127.0.0.1:" + port + "/");
});
