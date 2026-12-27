// Run locally with Node.js, Git and ffprobe. Add --decode for a full FFmpeg pass.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";

process.chdir(fileURLToPath(new URL("../", import.meta.url)));
const read = path => readFileSync(path, "utf8");
const collect = (text, expression) => [...text.matchAll(expression)].map(match => match[1]);
const pages = new Map(["index.html", "guide.html", "docs.html"].map(file => [file, read(file)]));
const home = pages.get("index.html");
const guide = pages.get("guide.html");
const manual = pages.get("docs.html");
const main = read("js/main.js");
const demos = runInNewContext(read("js/demos.js") + "\ndemos");
const ids = collect(home, /data-id="([^"]+)"/g);
assert.equal(ids.length, 8);
assert.deepEqual(ids, Object.keys(demos), "Match the tabs to the demos");
assert.deepEqual(ids, collect(manual, /data-clip="([^"]+)"/g), "Keep manual topics in the same order");
assert.equal(home.match(/<section\b/g).length, 2, "Keep the homepage to the showcase and cards");
const topics = collect(home, /<a class="feature [^"]+" href="\.\/docs\.html#([^"]+)"/g);
assert.deepEqual(topics.sort(), [...ids].sort(), "Every feature links to its tutorial");
const titles = collect(home, /class="tab" .+?<\/svg>([^<]+)<\/a>/g);
assert.deepEqual(collect(manual, /<h2>[一二三四五六七八]、([^<]+)<\/h2>/g), titles, "Keep tutorial and tab names aligned");
for (const id of ids) assert.ok(manual.includes('id="' + id + '"'), "Missing manual topic " + id);
const revision = main.match(/const revision = "([a-f0-9]{40})"/)?.[1];
assert.ok(revision, "Pin a full media commit in js/main.js");
// Retired artwork may remain in the pinned commit. Files still used on the
// site must be identical to their counterparts served through the proxies.
const assets = execFileSync("git", ["ls-files", "assets"], { encoding: "utf8" }).trim().split("\n");
execFileSync("git", ["diff", "--exit-code", revision, "--", ...assets], { stdio: "inherit" });
const published = new Set(execFileSync("git", ["ls-tree", "-r", "--name-only", revision, "assets"],
  { encoding: "utf8" }).trim().split("\n"));

const downloads = html => collect(html, /<a [^>]*data-download[^>]*href="([^"]+)"/g);
const [download] = downloads(home);
const brewCommand = "brew install --cask zufe-thesis-toolkit/tap/zufe-thesis-desktop";
for (const source of [guide, main]) {
  assert.ok(source.includes('data-copy="Homebrew 安装命令"><code>' + brewCommand + "</code>"), "Homebrew command");
}
assert.ok(main.includes('href="./guide.html#mac-open"') && guide.includes('href="#mac-open"'),
  "Link Mac opening help from the download dialog and guide sidebar");
assert.ok(download && downloads(home).length === 2 && home.includes("阅读文档"));
const footer = html => html.match(/<footer\b[\s\S]*?<\/footer>/)?.[0];
const homeFooter = footer(home);
assert.ok(homeFooter?.includes("ZUFE Thesis") && homeFooter.includes("AGPL-3.0"));
assert.doesNotMatch(homeFooter, /<nav\b/, "Keep navigation out of the footer");
assert.equal(collect(homeFooter, /data-file="([^"]+\.svg)"/g).length, 4, "Keep all four footer illustrations");
const nav = html => collect(html.match(/<nav [\s\S]*?<\/nav>/)[0], /<a [^>]*href="([^"]+)"/g)
  .map(link => link.replace(/^\.\/index\.html#/, "#"));
const scripts = new Set();
const styles = new Set();
for (const [name, html] of pages) {
  const anchors = collect(html, /\sid="([^"]+)"/g);
  assert.equal(anchors.length, new Set(anchors).size, name + " duplicate element IDs");
  assert.deepEqual(nav(html), nav(home), name + " navigation");
  assert.equal(footer(html), homeFooter, name + " footer");
  assert.ok(downloads(html).length && html.includes('aria-label="GitHub 仓库"'), name + " header links");
  for (const link of downloads(html)) assert.equal(link, download);
  for (const path of collect(html, /data-file="(.+?)"/g)) {
    assert.ok(existsSync("assets/" + path) && published.has("assets/" + path), name + " pinned image " + path);
  }
  for (const link of collect(html, /(?:href|src)="([^"]+)"/g)) {
    if (link.startsWith("https://")) continue;
    const [path, hash] = link.replace(/^\.\//, "").split("#");
    if (path) assert.ok(existsSync(path), name + " missing " + path);
    if (path.startsWith("assets/")) assert.ok(published.has(path), name + " unpinned asset " + path);
    if (path.endsWith(".js")) scripts.add(path);
    if (path.endsWith(".css")) styles.add(path);
    if (!hash) continue;
    const target = hash.startsWith("i-") ? main : pages.get(path || name);
    assert.ok(target?.includes('id="' + hash + '"'), name + " broken fragment " + link);
  }
  console.log(name, "local links, anchors, icons and navigation OK");
}
for (const path of scripts) execFileSync(process.execPath, ["--check", path]);
for (const path of styles) {
  for (const src of collect(read(path), /url\(["']?(\.\.?\/[^"')]+)["']?\)/g)) {
    assert.ok(existsSync(join(dirname(path), src)), path + " missing " + src);
  }
}

const sizes = { mp4: [1920, 1120], lite: [1152, 672], gif: [1200, 700], poster: [1920, 1120] };
let total = 0;
for (const id of ids) {
  const { duration, description } = demos[id];
  assert.ok(description.trim() && duration > 0, id + " needs an accessible description and duration");
  const tab = home.split('id="tab-' + id + '"')[1]?.split("</a>")[0];
  assert.ok(tab?.includes('href="#i-' + id + '"') && main.includes('<symbol id="i-' + id + '"'),
    id + " needs a matching icon");
  for (const html of [home, manual]) {
    assert.ok(html.includes('href="./assets/gif/' + id + '.gif"'), id + " needs a direct GIF link");
  }
  for (const [kind, size] of Object.entries(sizes)) {
    const ext = { gif: "gif", poster: "webp" }[kind] || "mp4";
    const path = "assets/" + kind + "/" + id + "." + ext;
    assert.ok(published.has(path), "Missing pinned media " + path);
    const { streams, format } = JSON.parse(execFileSync("ffprobe", [
      "-v", "error", "-show_streams", "-show_format", "-of", "json", path,
    ]));
    assert.equal(streams.length, 1, path);
    assert.equal(streams[0].codec_name, ext === "mp4" ? "h264" : ext, path);
    assert.deepEqual([streams[0].width, streams[0].height], size, path);
    if (kind === "poster") continue;
    assert.ok(Math.abs(Number(format.duration) - duration) < 0.06, path + " timeline drift");
    const bytes = readFileSync(path);
    if (kind === "gif") {
      assert.ok(bytes.includes("NETSCAPE2.0"), path + " must loop");
      assert.equal(bytes.at(-1), 0x3b, path + " missing trailer");
    } else {
      assert.ok(bytes.indexOf("moov") >= 0 && bytes.indexOf("moov") < bytes.indexOf("mdat"), path + " needs faststart");
    }
    if (process.argv.includes("--decode")) {
      execFileSync("ffmpeg", ["-nostdin", "-v", "error", "-xerror", "-i", path, "-f", "null", "-"]);
    }
  }
  total += duration;
  console.log(id, duration + "s");
}

const version = home.match(/\/releases\/tag\/v([\w.-]+)/)[1];
for (const html of [...pages.values(), main]) {
  const versions = collect(html, /\/releases\/(?:tag|download)\/v([\w.-]+)/g);
  assert.ok(versions.length > 0 && versions.every(value => value === version), "Mixed release versions");
}
for (const [name, html] of pages) {
  const badge = html.match(/<a class="version" href="([^"]+)"[^>]*>([^<]+)<\/a>/);
  assert.equal(badge?.[1], download, name + " version link");
  assert.equal(badge?.[2], "v" + version, name + " version badge");
}
for (const target of ["win-x64.exe", "mac-arm64.dmg", "mac-x64.dmg"]) {
  const file = "ZUFE-Thesis-Desktop-" + version + "-" + target;
  assert.ok(main.includes("/releases/download/v" + version + "/" + file + '"'), file);
  const path = "release/v" + version + "/" + file;
  if (existsSync(path)) {
    const size = (statSync(path).size / 1e6).toFixed(1) + " MB";
    assert.ok(main.split(file)[1].split("</a>")[0].includes(size), "Check installer size for " + file);
  }
}
console.log("Release v" + version + ", " + total.toFixed(2) + "s of demos, media " + revision.slice(0, 7));

await import("./check-media.mjs");
