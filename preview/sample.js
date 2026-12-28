"use strict";

const filename = "ZUFE-Thesis-Desktop.pdf";

async function latestSample() {
  const { paper } = await desktopMedia.latest();
  return { ...paper, filename };
}

async function fetchSample(sample) {
  // The same-origin original avoids relying on the health of either mirror.
  const original = sample.digest === desktopMedia.initial.paper.digest;
  const urls = [
    [desktopMedia.proxy + "/assets/" + sample.id, true],
    ["https://ghfast.top/" + sample.url, false]
  ];
  if (original) urls.unshift(["./" + filename + "?asset=" + sample.id, false]);
  for (const [url, binary] of urls) {
    try {
      const bytes = await desktopMedia.read(url, "arrayBuffer", 8000, binary);
      const hash = await crypto.subtle.digest("SHA-256", bytes);
      const hex = Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, "0")).join("");
      if ("sha256:" + hex === sample.digest) return bytes;
    } catch { /* Try the next source with the same GitHub digest. */ }
  }
  throw new Error("No verified PDF available");
}
