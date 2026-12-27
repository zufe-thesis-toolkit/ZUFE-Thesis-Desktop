"use strict";

// The organization also publishes Quarto demos. Match one complete Desktop
// release, never combine a movie, subtitles and a paper from different tags.
const desktopMedia = (() => {
  const name = "ZUFE-Thesis-Desktop";
  const repo = "zufe-thesis-toolkit/.github";
  const releases = "https://github.com/" + repo + "/releases/";
  const api = "https://api.github.com/repos/" + repo + "/releases";
  const proxy = "https://gh-proxy.org/https://api.github.com/repositories/1456110949/releases";
  const initial = {
    "page": "https://github.com/zufe-thesis-toolkit/.github/releases/tag/desktop-demo-2026-12-27-v2",
    "publishedAt": "2026-12-27T15:09:43Z",
    "movie": {
      "id": 952846908,
      "url": "https://github.com/zufe-thesis-toolkit/.github/releases/download/desktop-demo-2026-12-27-v2/ZUFE-Thesis-Desktop.mp4",
      "digest": "sha256:5795734bb39503aa49da3a32f0147bbf5709959501d89355642c2f211e324375",
      "size": 221976233
    },
    "captions": {
      "id": 952846924,
      "url": "https://github.com/zufe-thesis-toolkit/.github/releases/download/desktop-demo-2026-12-27-v2/ZUFE-Thesis-Desktop.vtt",
      "digest": "sha256:8b7333d3fd0096df3e8ab0229a1c0fc3f52656e4fcf8b729d55678ae43a5bc5e",
      "size": 10945
    },
    "paper": {
      "id": 952846898,
      "url": "https://github.com/zufe-thesis-toolkit/.github/releases/download/desktop-demo-2026-12-27-v2/ZUFE-Thesis-Desktop.pdf",
      "digest": "sha256:44bd0ac0e67424d5b83e4befc1b907ddff12365c65e3ca3e06e5794fb456a67b",
      "size": 752142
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
    const captions = asset("vtt");
    const paper = asset("pdf");
    if (![movie, captions, paper].every(a => a && /^sha256:[a-f0-9]{64}$/.test(a.digest))) return;
    if (captions.size > 512 * 1024) return;
    return { page: releases + "tag/" + tag, publishedAt: release.published_at, movie, captions, paper };
  }

  // Other projects share this repository. Never make the org's Latest tag the
  // source of a Desktop clip, or regress to a stale cut when the API is cached.
  async function latest() {
    let best = initial;
    try {
      const list = await read(api, "json", 2600);
      for (const release of list) {
        const match = select(release);
        if (match && Date.parse(match.publishedAt) > Date.parse(best.publishedAt)) best = match;
      }
    } catch { /* Offline or rate limited. Keep the pinned release. */ }
    return best;
  }

  async function captionFile({ movie, captions }) {
    if (!movie || !captions || !/^sha256:[a-f0-9]{64}$/.test(movie.digest) ||
        !/^sha256:[a-f0-9]{64}$/.test(captions.digest) || captions.size > 512 * 1024) return;
    const local = movie.digest === initial.movie.digest && captions.digest === initial.captions.digest;
    const url = local ? "./full.vtt?asset=" + captions.id : proxy + "/assets/" + captions.id;
    const bytes = await read(url, "arrayBuffer", 6000, !local);
    if (bytes.byteLength !== captions.size) return;
    const hash = await crypto.subtle.digest("SHA-256", bytes);
    const hex = Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, "0")).join("");
    if ("sha256:" + hex !== captions.digest) return;
    if (/^WEBVTT(?:\s|$)/.test(new TextDecoder().decode(bytes))) return bytes;
  }

  return { latest, initial, proxy, read, captionFile };
})();
