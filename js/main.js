// Shared symbols keep local file previews independent of cross-file SVG support.
const site = (() => {
  "use strict";
  document.body.insertAdjacentHTML("beforeend", `
  <svg aria-hidden="true" class="symbols" width="0" height="0" xmlns="http://www.w3.org/2000/svg">
    <symbol id="i-arrow" viewBox="0 0 24 24"><path d="M7 17 17 7M7 7h10v10"/></symbol>
    <symbol id="i-download" viewBox="0 0 24 24"><path d="M12 3v12m-5-5 5 5 5-5M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4"/></symbol>
    <symbol id="i-book" viewBox="0 0 24 24"><path d="M12 6C9 4 5 4 2 5v14c3-1 7-1 10 1 3-2 7-2 10-1V5c-3-1-7-1-10 1Zm0 0v14"/></symbol>
    <symbol id="i-properties" viewBox="0 0 24 24"><path d="M6 3h8l5 5v12a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1ZM14 3v5h5M9 12h6m-6 4h4"/></symbol>
    <symbol id="i-chapters" viewBox="0 0 24 24"><rect x="3" y="3.5" width="5.5" height="5.5" rx="1.2"/><path d="M12 6.25h9M5.75 12v6q0 1 1 1h3M6 13h4m3 0h8m-8 6h8"/></symbol>
    <symbol id="i-markdown" viewBox="0 0 24 24"><path d="M3 7V4h13v3M9.5 4v16m-3.5 0h7M14 12v-1.5h7V12m-3.5-1.5V20M15 20h5"/></symbol>
    <symbol id="i-images" viewBox="0 0 24 24"><rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="8.5" cy="8.5" r="1.6"/><path d="m4 19 5-5 3 3 5-6 4 4"/></symbol>
    <symbol id="i-tables" viewBox="0 0 24 24"><rect x="2.5" y="4" width="19" height="16.5" rx="2"/><path d="M3 9h18M3 15h18M9 9v11"/></symbol>
    <symbol id="i-equations" viewBox="0 0 24 24"><path d="M19 7V4H5l8 8-8 8h14v-3"/></symbol>
    <symbol id="i-code" viewBox="0 0 24 24"><path d="m7 7-5 5 5 5m10-10 5 5-5 5M14 4l-4 16"/></symbol>
    <symbol id="i-references" viewBox="0 0 24 24"><path d="M3 5c3-1 6-.8 9 1 3-1.8 6-2 9-1v14c-4-1-6-.6-9 1-3-1.6-5-2-9-1ZM12 6v14M16 5v7l1.8-1.6 1.7 1.3V5"/></symbol>
    <symbol id="i-play" viewBox="0 0 24 24"><path fill="currentColor" stroke="none" d="M6.3 4.7c0-1.25 1.3-1.95 2.4-1.32l12 7.3a1.55 1.55 0 0 1 0 2.65l-12 7.3c-1.1.64-2.4-.06-2.4-1.33Z"/></symbol>
    <symbol id="i-pause" viewBox="0 0 24 24"><rect x="5" y="4" width="5" height="16" rx="1.4" fill="currentColor" stroke="none"/><rect x="14" y="4" width="5" height="16" rx="1.4" fill="currentColor" stroke="none"/></symbol>
    <symbol id="i-expand" viewBox="0 0 24 24"><path d="M3 9V5q0-2 2-2h4m6 0h4q2 0 2 2v4m0 6v4q0 2-2 2h-4m-6 0H5q-2 0-2-2v-4"/></symbol>
    <symbol id="i-shrink" viewBox="0 0 24 24"><path d="M9 3v4q0 2-2 2H3m12-6v4q0 2 2 2h4m0 6h-4q-2 0-2 2v4M3 15h4q2 0 2 2v4"/></symbol>
    <symbol id="i-close" viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></symbol>
    <symbol id="i-menu" viewBox="0 0 24 24"><path d="M4 6.5h16M4 12h16M4 17.5h16"/></symbol>
    <symbol id="i-bolt" viewBox="0 0 24 24"><path d="M14 2 4 14h7l-1 8 10-12h-7Z"/></symbol>
    <symbol id="i-windows" viewBox="0 0 24 24"><g fill="currentColor" stroke="none"><path d="M2 4.8 10.4 3.7V11H2Zm9.8-1.3 10.2-1.4V11H11.8ZM2 12.5h8.4v7.3L2 18.7Zm9.8 0H22V22l-10.2-1.7Z"/></g></symbol>
    <symbol id="i-mac" viewBox="0 0 24 24"><path stroke="none" fill="currentColor" d="M16.9 1.6c.2 2.3-1.7 4.9-4.4 5 .1-2.5 1.9-4.6 4.4-5Zm-4.6 6.6c2.1 0 4.8-2.9 8 1.1-3.6 2.3-2.9 7 .5 8.2-1.2 2.7-2.6 5-4.6 5-1.4 0-2.1-.9-3.8-.9s-2.5.9-3.8.9C6 22.5 3 17 3 13c0-3.5 2.5-6 5.4-6 1.6 0 2.8 1.2 3.9 1.2Z"/></symbol>
    <symbol id="i-right" viewBox="0 0 24 24"><path d="M3 12h17m-7-7 7 7-7 7"/></symbol>
    <symbol id="i-search" viewBox="0 0 24 24"><circle cx="10" cy="10" r="6.7"/><path d="m15 15 6 6"/></symbol>
    <symbol id="i-copy" viewBox="0 0 24 24"><rect x="8" y="8" width="13" height="13" rx="2"/><path d="M15 5c0-1-.5-2-2-2H5a2 2 0 0 0-2 2v8c0 1.5 1 2 2 2"/></symbol>
    <symbol id="i-check" viewBox="0 0 24 24"><path d="m4 12 5 5 11-11"/></symbol>
    <symbol id="i-pdf" viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M10 4v16M14 9h4m-4 4h3"/></symbol>
    <symbol id="i-index" viewBox="0 0 24 24"><path d="M8 5h13M8 12h13M8 19h13M3 5h.3M3 12h.3M3 19h.3"/></symbol>
  </svg>
  <dialog id="downloads" aria-labelledby="downloadTitle">
    <div class="sheet">
      <button class="plain" id="closeDownloads" aria-label="关闭下载窗口"><svg class="icon" aria-hidden="true"><use href="#i-close"/></svg></button>
      <h2 id="downloadTitle">下载客户端</h2>
      <a class="release" href="https://github.com/zufe-thesis-toolkit/ZUFE-Thesis-Desktop/releases/tag/v1.0.0-beta.2" target="_blank" rel="noopener noreferrer">v1.0.0-beta.2 · 查看版本说明 <svg class="icon" aria-hidden="true"><use href="#i-arrow"/></svg></a>
      <p class="hint mac-help" hidden>在苹果菜单的「关于本机」里查看芯片型号，再选择对应版本。</p>
      <fieldset>
        <legend>下载线路 <small>加速服务由第三方提供</small></legend>
        <div class="routes">
          <label><input type="radio" name="route" value="primary" checked><span><strong><svg class="icon" aria-hidden="true"><use href="#i-bolt"/></svg>国内加速</strong><small>GH-Proxy</small></span></label>
          <label><input type="radio" name="route" value="backup"><span><strong>备用加速</strong><small>GHFast</small></span></label>
          <label><input type="radio" name="route" value="direct"><span><strong>官方直连</strong><small>GitHub</small></span></label>
        </div>
      </fieldset>
      <div class="installers">
        <a class="installer" data-target="win-x64" href="https://github.com/zufe-thesis-toolkit/ZUFE-Thesis-Desktop/releases/download/v1.0.0-beta.2/ZUFE-Thesis-Desktop-1.0.0-beta.2-win-x64.exe" target="_blank" rel="noopener noreferrer">
          <svg class="icon" aria-hidden="true"><use href="#i-windows"/></svg>
          <span class="platform">Windows <small>x64</small></span>
          <span class="size">183.0 MB</span>
          <span class="get"><svg class="icon" aria-hidden="true"><use href="#i-download"/></svg>EXE</span>
        </a>
        <a class="installer" data-target="mac-arm64" href="https://github.com/zufe-thesis-toolkit/ZUFE-Thesis-Desktop/releases/download/v1.0.0-beta.2/ZUFE-Thesis-Desktop-1.0.0-beta.2-mac-arm64.dmg" target="_blank" rel="noopener noreferrer">
          <svg class="icon" aria-hidden="true"><use href="#i-mac"/></svg>
          <span class="platform">macOS <small>Apple 芯片</small></span>
          <span class="size">163.4 MB</span>
          <span class="get"><svg class="icon" aria-hidden="true"><use href="#i-download"/></svg>DMG</span>
        </a>
        <a class="installer" data-target="mac-x64" href="https://github.com/zufe-thesis-toolkit/ZUFE-Thesis-Desktop/releases/download/v1.0.0-beta.2/ZUFE-Thesis-Desktop-1.0.0-beta.2-mac-x64.dmg" target="_blank" rel="noopener noreferrer">
          <svg class="icon" aria-hidden="true"><use href="#i-mac"/></svg>
          <span class="platform">macOS <small>Intel 芯片</small></span>
          <span class="size">177.6 MB</span>
          <span class="get"><svg class="icon" aria-hidden="true"><use href="#i-download"/></svg>DMG</span>
        </a>
      </div>
      <div class="brew-install">
        <h3>使用 Homebrew 安装 <small>macOS</small></h3>
        <pre class="brew-command" data-copy="Homebrew 安装命令"><code>brew install --cask zufe-thesis-toolkit/tap/zufe-thesis-desktop</code></pre>
      </div>
      <div class="hint install-help">
        <a class="text-link" href="./guide.html#mac-open">Mac 无法打开？查看解决方法<svg class="icon" aria-hidden="true"><use href="#i-right"/></svg></a>
        <p>首次排版前，请在「设置 → 论文字体」中检查字体。</p>
      </div>
    </div>
  </dialog>
  `);

  const $ = selector => document.querySelector(selector);
  const $$ = selector => [...document.querySelectorAll(selector)];
  const routes = { primary: "https://gh-proxy.org/", backup: "https://ghfast.top/", direct: "" };
  // Pinned to the commit containing the media so a mirror cannot mix revisions.
  const revision = "be5b8002299034a41f60d690882e6b0ac5b228b1";
  const raw = "https://raw.githubusercontent.com/zufe-thesis-toolkit/ZUFE-Thesis-Desktop/" + revision + "/assets/";
  const hosted = location.protocol === "https:" && !["localhost", "127.0.0.1", "[::1]"].includes(location.hostname);
  const local = "./assets/";
  const sources = hosted ? [routes.primary + raw, routes.backup + raw, local] : [local];
  let preferredSource = sources[0];
  const motion = matchMedia("(prefers-reduced-motion: reduce)");
  const saveData = navigator.connection?.saveData || /(^|-)2g$/.test(navigator.connection?.effectiveType);
  const narrow = matchMedia("(max-width: 720px)");

  // Reuse the working route, but allow every new file to try every route once.
  function mediaOrder() {
    return [preferredSource, ...sources.filter(source => source !== preferredSource)];
  }
  function loadImage(image, file) {
    const remaining = mediaOrder();
    let timer;
    function load() {
      clearTimeout(timer);
      if (!remaining.length) {
        image.hidden = true;
        return;
      }
      image.src = remaining.shift() + file;
      if (remaining.length) timer = setTimeout(load, 2000);
    }
    image.onload = () => clearTimeout(timer);
    image.onerror = load;
    load();
    return () => {
      clearTimeout(timer);
      image.onload = image.onerror = null;
      image.removeAttribute("src");
    };
  }

  const nav = $("#navLinks");
  const menu = $("#menuToggle");
  const downloads = $("#downloads");
  const installers = $$(".installer").map(link => ({ link, direct: link.href }));

  // Keep every build available. Safari reports "Intel" even on Apple silicon.
  async function adaptDownload() {
    const hints = navigator.userAgentData;
    const ua = navigator.userAgent;
    const platform = hints?.platform || (/Windows|Macintosh|Linux|CrOS/i.test(ua) ? ua : navigator.platform);
    const mac = /mac/i.test(platform);
    const windows = /^Win|Windows/i.test(platform);
    if (hints?.mobile || /Android|iPhone|iPad|iPod|Mobile/i.test(ua) ||
        (mac && navigator.maxTouchPoints > 1) || (!mac && !windows)) return;

    const os = mac ? "Mac" : "Windows";
    for (const button of $$("main [data-download]")) {
      button.querySelector("use").setAttribute("href", mac ? "#i-mac" : "#i-windows");
      button.querySelector("span").textContent = "下载适用于 " + os + " 的桌面客户端";
    }
    if (mac) {
      $(".installers").append($('[data-target="win-x64"]'));
      $(".mac-help").hidden = false;
    }
    let target = "";
    if (hints?.getHighEntropyValues) {
      try {
        const { architecture, bitness } = await hints.getHighEntropyValues(["architecture", "bitness"]);
        if (bitness === "64" && architecture === "x86") target = mac ? "mac-x64" : "win-x64";
        if (mac && architecture === "arm" && bitness === "64") target = "mac-arm64";
      } catch { /* The browser can withhold CPU details. */ }
    } else if (windows && /Win64; x64|WOW64/i.test(ua)) {
      target = "win-x64";
    }
    if (!target) return;
    const recommend = () => {
      const build = $('.installer[data-target="' + target + '"]');
      build.classList.add("suggested");
      build.querySelector(".platform").insertAdjacentHTML("afterend", '<span class="pick">推荐</span>');
      $(".installers").prepend(build);
      $(".mac-help").hidden = true;
    };
    // Never move a target while the user is choosing a file.
    if (downloads.open) downloads.addEventListener("close", recommend, { once: true });
    else recommend();
  }
  adaptDownload();
  function setMenu(open) {
    nav.classList.toggle("open", open);
    menu.setAttribute("aria-expanded", String(open));
    menu.setAttribute("aria-label", open ? "关闭导航" : "打开导航");
    menu.querySelector("use").setAttribute("href", open ? "#i-close" : "#i-menu");
  }
  menu.addEventListener("click", () => setMenu(!nav.classList.contains("open")));
  function setRoute() {
    const prefix = routes[downloads.querySelector("input:checked").value];
    for (const { link, direct } of installers) link.href = prefix + direct;
  }
  // Keep the bundled beta when GitHub has no complete stable release. Only
  // accept version numbers and file sizes, never installer URLs from a cache.
  async function checkRelease() {
    const repo = "zufe-thesis-toolkit/ZUFE-Thesis-Desktop";
    const key = "zufe-thesis-desktop.release";
    const fallback = $(".release").href.split("/").pop();
    const releasePath = "https://github.com/" + repo + "/releases/";
    const targets = installers.map(item => item.direct.split(fallback.slice(1) + "-").pop());
    const filename = (tag, target) => "ZUFE-Thesis-Desktop-" + tag.slice(1) + "-" + target;
    function valid(item) {
      return typeof item?.tag === "string" && /^v[1-9]\d*\.\d+\.\d+$/.test(item.tag) &&
        targets.every(target => Number.isSafeInteger(item.sizes?.[target]) && item.sizes[target] > 0);
    }
    function apply({ tag, sizes }) {
      if (downloads.open) {
        downloads.addEventListener("close", () => apply({ tag, sizes }), { once: true });
        return;
      }
      const url = releasePath + "download/" + tag + "/";
      for (const link of $$(".version, .release, [data-download]")) link.href = releasePath + "tag/" + tag;
      $(".version").textContent = tag;
      $(".release").firstChild.textContent = tag + " · 查看版本说明 ";
      installers.forEach((item, index) => {
        const target = targets[index];
        item.direct = url + filename(tag, target);
        item.link.querySelector(".size").textContent = (sizes[target] / 1e6).toFixed(1) + " MB";
      });
      setRoute();
    }
    try {
      const cached = JSON.parse(localStorage.getItem(key));
      if (valid(cached) && cached.time <= Date.now() && Date.now() - cached.time < 3600000) {
        apply(cached);
        return;
      }
    } catch { /* Storage may be disabled. */ }
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 3500);
    try {
      const response = await fetch("https://api.github.com/repos/" + repo + "/releases/latest", {
        signal: controller.signal, priority: "low", credentials: "omit",
      });
      if (!response.ok) return;
      const { tag_name: tag, draft, prerelease, assets } = await response.json();
      if (draft || prerelease || typeof tag !== "string" || !Array.isArray(assets)) return;
      const files = new Map(assets.filter(file => file.state === "uploaded").map(file => [file.name, file.size]));
      if (!files.get("SHA256SUMS")) return;
      const sizes = Object.fromEntries(targets.map(target => [target, files.get(filename(tag, target))]));
      const item = { tag, sizes, time: Date.now() };
      if (!valid(item)) return;
      apply(item);
      localStorage.setItem(key, JSON.stringify(item));
    } catch { /* The built-in download links also work without the API. */ }
    finally { clearTimeout(timeout); }
  }
  downloads.addEventListener("change", setRoute);
  $("#closeDownloads").addEventListener("click", () => downloads.close());
  downloads.addEventListener("click", event => {
    if (event.target === downloads || event.target.closest(".install-help a")) downloads.close();
  });
  $$("[data-download]").forEach(link => {
    link.setAttribute("aria-haspopup", "dialog");
    link.addEventListener("click", event => {
      if (!downloads.showModal || event.metaKey || event.ctrlKey || event.shiftKey) return;
      event.preventDefault();
      setRoute();
      downloads.showModal();
    });
  });

  document.addEventListener("keydown", event => {
    if (event.key === "Escape" && nav.classList.contains("open")) {
      setMenu(false);
      menu.focus();
    }
  });
  document.addEventListener("click", event => {
    if (nav.classList.contains("open") && !menu.contains(event.target)) setMenu(false);
  });

  for (const sample of $$("[data-copy]")) {
    const code = sample.querySelector("code");
    const copy = document.createElement("button");
    copy.type = "button";
    copy.className = "copy";
    copy.title = "复制" + sample.dataset.copy;
    copy.setAttribute("aria-label", copy.title);
    copy.innerHTML = '<svg class="icon" aria-hidden="true"><use href="#i-copy"/></svg>';
    const note = document.createElement("span");
    note.setAttribute("role", "status");
    note.className = "copy-note";
    note.hidden = true;
    sample.append(copy, note);
    let reset;
    copy.addEventListener("click", async () => {
      let success = true;
      try {
        await navigator.clipboard.writeText(code.textContent);
      } catch {
        const selection = getSelection();
        selection.selectAllChildren(code);
        success = document.execCommand?.("copy") || false;
        if (success) selection.removeAllRanges();
      }
      if (success) copy.querySelector("use").setAttribute("href", "#i-check");
      note.hidden = false;
      note.textContent = success ? "已复制" : "已选中，请手动复制";
      clearTimeout(reset);
      reset = setTimeout(() => {
        note.hidden = true;
        copy.querySelector("use").setAttribute("href", "#i-copy");
      }, 1700);
    });
  }

  document.documentElement.classList.add("ready");
  for (const image of $$("img[data-file]")) {
    if (image.hasAttribute("data-lazy") && "IntersectionObserver" in window) {
      const lazy = new IntersectionObserver(([entry]) => {
        if (!entry.isIntersecting) return;
        lazy.disconnect();
        loadImage(image, image.dataset.file);
      }, { rootMargin: "500px" });
      lazy.observe(image);
    } else loadImage(image, image.dataset.file);
  }
  if (hosted) checkRelease();
  return {
    motion, saveData, narrow, downloads, loadImage, mediaOrder,
    remember: source => { preferredSource = source || sources[0]; },
  };
})();
