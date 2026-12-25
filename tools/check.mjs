// Local publishing check. Requires Git, Node.js and ffprobe, no web requests.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";

process.chdir(fileURLToPath(new URL("../", import.meta.url)));
const read = path => readFileSync(path, "utf8");
const html = read("index.html");
const demos = runInNewContext(read("demos.js") + "\ndemos");
const ids = [...html.matchAll(/data-id="([^"]+)"/g)].map(match => match[1]);
assert.deepEqual(ids, Object.keys(demos), "Match the tabs to the timelines in demos.js");

const revision = read("site.js").match(/const revision = "([a-f0-9]{40})"/)?.[1];
assert.ok(revision, "Pin a full media commit in site.js");
execFileSync("git", ["diff", "--exit-code", revision, "--", "assets"], { stdio: "inherit" });
const published = new Set(execFileSync("git", ["ls-tree", "-r", "--name-only", revision, "assets"],
  { encoding: "utf8" }).trim().split("\n"));
for (const file of ["app-icon.png", "github.svg", "xiasha-west.webp", "xiasha-east.webp", "ink-book.webp"]) {
  assert.ok(published.has("assets/" + file), "Missing pinned illustration " + file);
}
const sizes = { mp4: [1920, 1120], lite: [1152, 672], gif: [1200, 768], poster: [1920, 1120] };
let total = 0;
for (const id of ids) {
  const { duration, steps } = demos[id];
  assert.equal(steps[0][0], 0);
  const tab = html.split('id="tab-' + id + '"')[1]?.split("</a>")[0];
  assert.ok(tab?.includes('href="#i-' + id + '"') && html.includes('<symbol id="i-' + id + '"'),
    id + " needs a matching icon");
  assert.ok(html.includes('href="./assets/gif/' + id + '.gif"'), id + " needs a direct GIF link");
  let previous = -1;
  for (const [time, label, text] of steps) {
    assert.ok(time > previous && time < duration && label.trim() && text.trim(), id + " has an invalid step");
    previous = time;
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
    } else {
      assert.ok(bytes.indexOf("moov") >= 0 && bytes.indexOf("moov") < bytes.indexOf("mdat"), path + " needs faststart");
    }
  }
  total += duration;
  console.log(id, steps.length + " steps", duration + "s");
}
const version = html.match(/\/releases\/tag\/v([\w.-]+)/)[1];
for (const target of ["win-x64.exe", "mac-arm64.dmg", "mac-x64.dmg", "SHA256SUMS"]) {
  const file = target === "SHA256SUMS" ? target : "ZUFE-Thesis-Desktop-" + version + "-" + target;
  assert.ok(html.includes("/releases/download/v" + version + "/" + file + '"'), file);
}
console.log("Release v" + version + ", " + total.toFixed(2) + "s of demos, media " + revision.slice(0, 7));
