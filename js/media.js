"use strict";

// The organization also publishes Quarto demos. Match one complete Desktop
// release, never combine a movie, subtitles and a paper from different tags.
const desktopMedia = (() => {
  const name = "ZUFE-Thesis-Desktop";
  const repo = "zufe-thesis-toolkit/.github";
  const releases = "https://github.com/" + repo + "/releases/";
  const api = "https://api.github.com/repos/" + repo + "/releases";
  const proxy = "https://gh-proxy.org/https://api.github.com/repositories/1456110949/releases";
  const initialTag = "desktop-demo-2026-12-27";
  const initial = {
    page: releases + "tag/" + initialTag,
    movie: {
      id: 952722659,
      url: releases + "download/" + initialTag + "/" + name + ".mp4",
      digest: "sha256:861be59f43e69093a54c8a11bc1a6aa30b7ba30e3a32475242860aa57c6b1cd9"
    },
    paper: {
      id: 952722682,
      url: releases + "download/" + initialTag + "/" + name + ".pdf",
      digest: "sha256:44bd0ac0e67424d5b83e4befc1b907ddff12365c65e3ca3e06e5794fb456a67b"
    }
  };

  async function read(url, format, timeout, binary = false) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeout);
    try {
      const response = await fetch(url, {
        signal: controller.signal, credentials: "omit", referrerPolicy: "no-referrer",
        headers: binary ? { Accept: "application/octet-stream" } : {}
      });
      if (!response.ok) throw new Error("HTTP " + response.status);
      return await response[format]();
    } finally {
      clearTimeout(timer);
    }
  }

  function select(release) {
    if (!release || release.draft || release.prerelease || !Array.isArray(release.assets)) return;
    const tag = release.tag_name;
    if (typeof tag !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(tag)) return;
    function asset(extension) {
      const filename = name + "." + extension;
      const url = releases + "download/" + tag + "/" + filename;
      const item = release.assets.find(a => a?.name === filename && a.state === "uploaded" &&
        a.browser_download_url === url && Number.isSafeInteger(a.id) && a.id > 0 && a.size > 0);
      if (item) return { url, id: item.id, digest: item.digest, size: item.size };
    }
    const movie = asset("mp4");
    const paper = asset("pdf");
    if (movie && paper && /^sha256:[0-9a-f]{64}$/.test(paper.digest)) {
      return { page: releases + "tag/" + tag, movie, paper, captions: asset("vtt") };
    }
  }

  // Only trust GitHub itself for the PDF digest. On an API outage the
  // original film and its local paper still work, even if Latest is Quarto.
  async function latest() {
    try {
      const list = await read(api, "json", 2600);
      for (const release of list) {
        const match = select(release);
        if (match) return match;
      }
    } catch { /* Use the known original below. */ }
    return initial;
  }
  return { latest, initial, proxy, read };
})();
