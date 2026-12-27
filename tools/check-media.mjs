// Offline checks for the independent video and paper releases.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

const root = new URL("../", import.meta.url);
const read = path => readFileSync(new URL(path, root), "utf8");
const home = read("index.html");
for (const page of ["watch", "preview"]) {
  assert.match(home, new RegExp('<a href="\\./' + page + '/" target="_blank" rel="noopener noreferrer"'));
  assert.ok(read(page + "/index.html").includes("../js/media.js"));
}
assert.doesNotMatch(home, /js\/media\.js|ZUFE-Thesis-Desktop\.(mp4|pdf)|watch\/cover/);
for (const file of ["js/media.js", "watch/player.js", "watch/worker.js", "preview/worker.js", "preview/sample.js"]) {
  execFileSync(process.execPath, ["--check", file], { cwd: root });
}
const pdf = readFileSync(new URL("preview/ZUFE-Thesis-Desktop.pdf", root));
const digest = "sha256:" + createHash("sha256").update(pdf).digest("hex");
let payload;
const mock = {
  AbortController, setTimeout, clearTimeout, crypto, TextDecoder, fetch: async url => {
    if (url.endsWith("/releases")) return Response.json(payload);
    return new Response(url.startsWith("./") ? pdf : "wrong content");
  }
};
const { latest, initial, captionFile, latestSample, fetchSample } = runInNewContext(
  read("js/media.js") + "\n" + read("preview/sample.js") +
  "\n({ ...desktopMedia, latestSample, fetchSample })", mock
);
const subtitles = readFileSync(new URL("watch/full.vtt", root));
assert.equal(subtitles.length, initial.captions.size);
assert.equal("sha256:" + createHash("sha256").update(subtitles).digest("hex"), initial.captions.digest);
assert.match(initial.movie.digest, /^sha256:[a-f0-9]{64}$/);
assert.ok(Number.isFinite(Date.parse(initial.publishedAt)));
const vtt = new TextDecoder("utf-8", { fatal: true }).decode(subtitles).replaceAll("\r\n", "\n").trimEnd();
const [signature, ...cues] = vtt.split(/\n{2,}/);
assert.match(signature, /^WEBVTT(?:[ \t].*)?$/);
assert.ok(cues.length > 0);
function milliseconds(timestamp) {
  const parts = timestamp.split(/[:.]/).map(Number);
  if (parts.length === 3) parts.unshift(0);
  const [h, m, s, ms] = parts;
  return ((h * 60 + m) * 60 + s) * 1000 + ms;
}
let previous = -1;
for (const block of cues) {
  const lines = block.split("\n");
  const row = lines[0].includes("-->") ? 0 : 1;
  const timing = /^((?:\d{2,}:)?[0-5]\d:[0-5]\d\.\d{3}) --> ((?:\d{2,}:)?[0-5]\d:[0-5]\d\.\d{3})(?:[ \t].*)?$/.exec(lines[row]);
  assert.ok(timing && lines.slice(row + 1).join("").trim(), block);
  const start = milliseconds(timing[1]);
  assert.ok(start >= previous && milliseconds(timing[2]) > start, block);
  previous = start;
}
const originalFetch = mock.fetch;
mock.fetch = async url => {
  assert.equal(url, "./full.vtt?asset=" + initial.captions.id);
  return new Response(subtitles);
};
assert.deepEqual(Buffer.from(await captionFile(initial)), subtitles);
const wrong = Buffer.from(subtitles);
wrong[wrong.length - 1] ^= 1;
mock.fetch = async () => new Response(wrong);
assert.equal(await captionFile(initial), undefined);
assert.equal(await captionFile({ ...initial, movie: {} }), undefined);
assert.equal(await captionFile({ ...initial, captions: {} }), undefined);
mock.fetch = originalFetch;
assert.equal(initial.paper.digest, digest);
assert.ok(read("watch/index.html").includes(initial.movie.url));
assert.ok(read("watch/index.html").includes(initial.page));
const fake = (tag, name = "Desktop") => ({
  tag_name: tag, published_at: "2099-01-01T00:00:00Z", draft: false, prerelease: false,
  assets: ["mp4", "vtt", "pdf"].map((ext, index) => {
    const file = "ZUFE-Thesis-" + name + "." + ext;
    return { id: index + 50, name: file, size: 60, state: "uploaded", digest,
      browser_download_url: "https://github.com/zufe-thesis-toolkit/.github/releases/download/" + tag + "/" + file };
  })
});
const other = fake("quarto-demo", "Quarto");
const malicious = fake("invalid");
malicious.assets[0].browser_download_url = "https://example.net/trick.mp4";
const partial = fake("partial");
partial.assets.pop();
const invalidFilm = fake("no-hash");
delete invalidFilm.assets[0].digest;
const invalidTrack = fake("bad-track");
invalidTrack.assets[1].digest = "unknown";
const missingTrack = fake("no-track");
missingTrack.assets.splice(1, 1);
const stale = { ...fake("desktop-older"), published_at: "2001-01-01T00:00:00Z" };
payload = [other, stale, malicious, partial, invalidFilm, invalidTrack, missingTrack,
  { ...fake("draft"), draft: true }, { ...fake("test"), prerelease: true }];
assert.equal(await latest(), initial);
payload.push(fake("desktop-next"));
const release = await latest();
assert.ok(release.page.endsWith("/desktop-next"));
assert.equal(release.captions.id, 51);
assert.equal(release.paper.id, 52);
assert.ok((await latestSample()).url.endsWith("/desktop-next/ZUFE-Thesis-Desktop.pdf"));
mock.fetch = async url => {
  assert.ok(url.endsWith("/releases/assets/51"));
  return new Response(subtitles);
};
assert.equal(await captionFile(release), undefined);
mock.fetch = originalFetch;
payload = [other];
assert.equal(await latest(), initial);
mock.fetch = async url => url.startsWith("./") ? new Response(pdf) : new Response("limit", { status: 403 });
assert.equal(await latest(), initial);
assert.deepEqual(Buffer.from(await fetchSample(await latestSample())), pdf);
mock.fetch = async () => new Response("wrong content");
await assert.rejects(fetchSample(initial.paper), /verified PDF/);
console.log("Desktop demo links, matching releases, API fallback and PDF integrity OK");
