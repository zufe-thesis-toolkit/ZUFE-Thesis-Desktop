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
assert.ok(read("watch/full.vtt").startsWith("WEBVTT\n"));
assert.equal((read("watch/full.vtt").match(/ --> /g) || []).length, 91);

const pdf = readFileSync(new URL("preview/ZUFE-Thesis-Desktop.pdf", root));
const digest = "sha256:" + createHash("sha256").update(pdf).digest("hex");
let payload;
const mock = {
  AbortController, setTimeout, clearTimeout, crypto, fetch: async url => {
    if (url.endsWith("/releases")) return Response.json(payload);
    return new Response(url.startsWith("./") ? pdf : "wrong content");
  }
};
const { latest, initial, latestSample, fetchSample } = runInNewContext(
  read("js/media.js") + "\n" + read("preview/sample.js") +
  "\n({ ...desktopMedia, latestSample, fetchSample })", mock
);
assert.equal(initial.paper.digest, digest);
assert.ok(read("watch/index.html").includes(initial.movie.url));
assert.ok(read("watch/index.html").includes(initial.page));
const fake = (tag, name = "Desktop") => ({
  tag_name: tag, draft: false, prerelease: false,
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
payload = [other, malicious, partial, { ...fake("draft"), draft: true },
  { ...fake("test"), prerelease: true }, fake("desktop-next"), fake("desktop-older")];
const release = await latest();
assert.ok(release.page.endsWith("/desktop-next"));
assert.equal(release.captions.id, 51);
assert.equal(release.paper.id, 52);
assert.ok((await latestSample()).url.endsWith("/desktop-next/ZUFE-Thesis-Desktop.pdf"));
payload = [other];
assert.equal(await latest(), initial);
mock.fetch = async url => url.startsWith("./") ? new Response(pdf) : new Response("limit", { status: 403 });
assert.equal(await latest(), initial);
assert.deepEqual(Buffer.from(await fetchSample(await latestSample())), pdf);
mock.fetch = async () => new Response("wrong content");
await assert.rejects(fetchSample(initial.paper), /verified PDF/);
console.log("Desktop demo links, matching releases, API fallback and PDF integrity OK");
