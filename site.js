(() => {
  "use strict";

  const $ = selector => document.querySelector(selector);
  const $$ = selector => [...document.querySelectorAll(selector)];
  const routes = { primary: "https://gh-proxy.org/", backup: "https://ghfast.top/", direct: "" };
  // Pinned to the commit containing the media so a mirror cannot mix revisions.
  const revision = "4952ba0fe68578e6582ea5f7a7920d451c1b4892";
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
  downloads.addEventListener("change", setRoute);
  $("#closeDownloads").addEventListener("click", () => downloads.close());
  downloads.addEventListener("click", event => {
    if (event.target === downloads) downloads.close();
  });
  $$("[data-download]").forEach(link => {
    link.setAttribute("aria-haspopup", "dialog");
    link.addEventListener("click", event => {
      if (!downloads.showModal || event.metaKey || event.ctrlKey || event.shiftKey) return;
      event.preventDefault();
      setRoute();
      downloads.showModal();
      syncPlayback();
    });
  });
  downloads.addEventListener("close", () => syncPlayback());

  const player = $("#demo");
  const tabs = $$(".tab");
  const toggle = $(".toggle");
  const surface = $("#surface");
  const seek = $("#seek");
  const steps = $("#steps");
  const expand = $("#expand");
  const poster = $("#poster");
  const loading = $("#loading");
  const errorPanel = $("#unavailable");
  let index, demo, video, activeStep, cancelPoster;
  let inView = true;
  let playing = false;
  let dragging = false;
  let pendingTime = 0;
  let loadingTimer, stallTimer, frame;

  // Move the same two controls next to the scrubber on phones. This leaves
  // room for the icon and the full Chinese name of every feature.
  const compact = matchMedia("(max-width: 510px) and (orientation: portrait)");
  function placeControls() {
    const bar = compact.matches ? $(".timeline") : $(".player-bar");
    bar.prepend(toggle);
    bar.append(expand);
  }
  compact.addEventListener("change", placeControls);
  placeControls();

  function setBusy(busy) {
    clearTimeout(loadingTimer);
    loading.hidden = true;
    player.toggleAttribute("data-busy", busy);
    if (busy) loadingTimer = setTimeout(() => { loading.hidden = false; }, 650);
  }
  function showError(failed) {
    errorPanel.hidden = !failed;
    surface.hidden = failed;
    toggle.disabled = seek.disabled = failed;
  }
  function updateTime(current) {
    const t = Math.min(demo.duration, current);
    seek.value = t;
    const progress = t / demo.duration;
    seek.style.setProperty("--position", progress * 100 + "%");
    toggle.style.setProperty("--played", progress);
    let next = demo.steps.length - 1;
    while (next > 0 && demo.steps[next][0] > t + 0.001) next--;
    if (next === activeStep) return;
    activeStep = next;
    $("#caption").textContent = demo.steps[next][2];
    seek.setAttribute("aria-valuetext", "第 " + (next + 1) + " 步，" + demo.steps[next][1]);
    steps.querySelector("[aria-current]")?.removeAttribute("aria-current");
    const item = steps.children[next];
    item.setAttribute("aria-current", "step");
    if (steps.scrollHeight > steps.clientHeight) {
      const { top, bottom } = item.getBoundingClientRect();
      const list = steps.getBoundingClientRect();
      if (bottom > list.bottom) steps.scrollTop += bottom - list.bottom;
      if (top < list.top) steps.scrollTop -= list.top - top;
    }
  }
  function followFrame() {
    if (!video || video.paused || dragging) return;
    updateTime(video.currentTime);
    frame = requestAnimationFrame(followFrame);
  }
  function wantsPlayback() {
    return playing && inView && !document.hidden && !downloads.open && !dragging;
  }
  function syncPlayback() {
    const run = wantsPlayback();
    player.toggleAttribute("data-playing", playing);
    toggle.title = playing ? "暂停" : "播放";
    toggle.setAttribute("aria-label", toggle.title + "演示");
    surface.setAttribute("aria-label", toggle.title + "当前演示");
    if (run && !video) {
      startClip();
      return;
    }
    if (!video) return;
    if (!run) {
      video.pause();
      clearTimeout(stallTimer);
      setBusy(false);
      return;
    }
    const current = video;
    current.play().catch(error => {
      if (current !== video || error.name === "AbortError" || current.error) return;
      playing = false;
      syncPlayback();
    });
  }
  function releaseClip() {
    cancelAnimationFrame(frame);
    clearTimeout(stallTimer);
    setBusy(false);
    if (!video) return;
    const old = video;
    video = null;
    old.pause();
    old.removeAttribute("src");
    old.load();
    old.remove();
  }

  function startClip(remaining = mediaOrder()) {
    releaseClip();
    showError(false);
    const source = remaining.shift();
    const el = document.createElement("video");
    video = el;
    el.muted = true;
    el.playsInline = true;
    el.preload = "auto";
    el.disablePictureInPicture = true;
    $("#film").append(el);
    // Ignore queued events from a cancelled load after switching tabs or routes.
    const on = (name, callback) => el.addEventListener(name, () => {
      if (video === el) callback();
    });
    function fallback() {
      if (el !== video) return;
      if (el.currentTime > 0) pendingTime = el.currentTime;
      if (remaining.length) {
        startClip(remaining);
      } else {
        releaseClip();
        playing = false;
        syncPlayback();
        showError(true);
        poster.hidden = false;
        preferredSource = sources[0];
      }
    }
    function waitForData() {
      if (!wantsPlayback()) return;
      setBusy(true);
      clearTimeout(stallTimer);
      // Switch a stalled stream even when the server never sends a network error.
      stallTimer = setTimeout(fallback, remaining.length ? 3500 : 12000);
    }
    function ready() {
      clearTimeout(stallTimer);
      setBusy(false);
      poster.hidden = true;
      preferredSource = source;
    }
    on("error", fallback);
    on("waiting", waitForData);
    on("loadedmetadata", () => {
      if (pendingTime > 0) el.currentTime = pendingTime;
    });
    on("canplay", ready);
    on("playing", () => {
      ready();
      player.toggleAttribute("data-started", true);
      cancelAnimationFrame(frame);
      followFrame();
    });
    on("seeked", () => {
      if (!dragging) updateTime(el.currentTime);
    });
    on("ended", () => choose((index + 1) % tabs.length, true));
    el.src = source + (saveData || narrow.matches ? "lite/" : "mp4/") + tabs[index].dataset.id + ".mp4";
    waitForData();
    syncPlayback();
  }

  function goTo(time, play = playing) {
    pendingTime = Math.max(0, Math.min(time, demo.duration));
    updateTime(pendingTime);
    if (video?.readyState >= 1) video.currentTime = pendingTime;
    playing = play;
    syncPlayback();
  }
  function choose(next, autoplay) {
    releaseClip();
    cancelPoster?.();
    const hadFocus = tabs.includes(document.activeElement);
    index = next;
    demo = demos[tabs[index].dataset.id];
    activeStep = -1;
    playing = !!autoplay;
    pendingTime = 0;
    dragging = false;
    player.removeAttribute("data-started");
    showError(false);
    tabs.forEach((tab, i) => {
      tab.tabIndex = i === index ? 0 : -1;
      tab.setAttribute("aria-selected", String(i === index));
    });
    const tab = tabs[index];
    $("#viewer").setAttribute("aria-labelledby", tab.id);
    if (hadFocus) tab.focus({ preventScroll: true });
    const strip = $(".tabs");
    if (strip.scrollWidth > strip.clientWidth) {
      strip.scrollLeft = tab.offsetLeft - strip.offsetLeft - (strip.clientWidth - tab.offsetWidth) / 2;
    }
    player.dataset.topic = tab.dataset.id;
    $$(".gif").forEach(link => { link.href = tab.href; });
    seek.max = demo.duration;
    steps.replaceChildren(...demo.steps.map(([, label, text], i) => {
      const item = document.createElement("li");
      const number = document.createElement("span");
      number.setAttribute("aria-hidden", "true");
      number.textContent = String(i + 1).padStart(2, "0");
      const description = document.createElement("small");
      description.textContent = text;
      item.append(number, label, description);
      return item;
    }));
    updateTime(pendingTime);
    poster.hidden = false;
    cancelPoster = loadImage(poster, "poster/" + tab.dataset.id + ".webp");
    syncPlayback();
  }

  function togglePlay(event) {
    event.currentTarget.focus({ preventScroll: true });
    playing = !playing;
    syncPlayback();
  }
  tabs.forEach((tab, i) => {
    tab.addEventListener("click", event => {
      if (event.metaKey || event.ctrlKey || event.shiftKey) return;
      event.preventDefault();
      tab.focus({ preventScroll: true });
      choose(i, true);
      if (!player.classList.contains("theater") && $(".screen").getBoundingClientRect().top >= innerHeight) {
        player.scrollIntoView({ block: "start" });
      }
    });
    tab.addEventListener("keydown", event => {
      const to = { ArrowLeft: i - 1, ArrowRight: i + 1, Home: 0, End: tabs.length - 1 }[event.key];
      if (typeof to !== "number") return;
      event.preventDefault();
      choose((to + tabs.length) % tabs.length, true);
    });
  });
  toggle.addEventListener("click", togglePlay);
  surface.addEventListener("click", togglePlay);
  function skipTime(event) {
    if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      event.preventDefault();
      const position = video?.readyState ? video.currentTime : pendingTime;
      if (!video) startClip();
      goTo(position + (event.key === "ArrowLeft" ? -5 : 5));
    }
  }
  surface.addEventListener("keydown", skipTime);
  seek.addEventListener("keydown", skipTime);
  $("#retry").addEventListener("click", () => {
    goTo(pendingTime, true);
    toggle.focus({ preventScroll: true });
  });
  // Let the native slider own pointer capture, including WebKit's shadow thumb.
  seek.addEventListener("pointerdown", () => {
    dragging = true;
    syncPlayback();
  });
  seek.addEventListener("input", () => {
    if (!video) startClip();
    goTo(seek.valueAsNumber);
  });
  function finishDrag() {
    if (!dragging) return;
    dragging = false;
    syncPlayback();
  }
  window.addEventListener("pointerup", finishDrag);
  window.addEventListener("pointercancel", finishDrag);
  window.addEventListener("blur", finishDrag);
  document.addEventListener("visibilitychange", syncPlayback);
  motion.addEventListener("change", () => {
    if (motion.matches) {
      playing = false;
      syncPlayback();
    }
  });
  new IntersectionObserver(([entry]) => {
    inView = entry.isIntersecting;
    syncPlayback();
  }).observe($(".screen"));

  // Keep all controls usable even on browsers without element fullscreen.
  function theater(open) {
    player.classList.toggle("theater", open);
    expand.setAttribute("aria-pressed", String(open));
    expand.title = open ? "退出全屏" : "全屏";
    expand.setAttribute("aria-label", open ? "退出全屏" : "全屏演示");
    expand.querySelector("use").setAttribute("href", open ? "#i-shrink" : "#i-expand");
    for (const area of $$(".header, .skip, .intro, footer")) area.inert = open;
    expand.focus({ preventScroll: true });
  }
  function toggleTheater() {
    if (player.classList.contains("theater")) {
      if (document.fullscreenElement === player) document.exitFullscreen().catch(() => theater(false));
      else theater(false);
    } else {
      theater(true);
      if (document.fullscreenEnabled) player.requestFullscreen().catch(() => {});
    }
  }
  expand.addEventListener("click", toggleTheater);
  document.addEventListener("fullscreenchange", () => {
    if (!document.fullscreenElement) theater(false);
  });
  document.addEventListener("keydown", event => {
    if (event.key !== "Escape" || downloads.open) return;
    if (player.classList.contains("theater")) {
      toggleTheater();
    } else if (nav.classList.contains("open")) {
      setMenu(false);
      menu.focus();
    }
  });
  document.addEventListener("click", event => {
    if (nav.classList.contains("open") && !menu.contains(event.target)) setMenu(false);
  });

  document.documentElement.classList.add("ready");
  // Each feature can be linked directly, always starting at the beginning.
  const params = new URLSearchParams(location.search);
  const match = tabs.findIndex(tab => tab.dataset.id === params.get("demo"));
  choose(Math.max(0, match), !motion.matches && !saveData);
  for (const image of $$(".campus img")) loadImage(image, image.dataset.file);

  // A disabled, lost or slow WebGL context should never leave a blank header.
  const sky = $(".sky");
  function still() {
    if (sky.classList.contains("live") || sky.querySelector("img")) return;
    const image = document.createElement("img");
    image.alt = "";
    sky.append(image);
    loadImage(image, "ink-book.webp");
  }
  if (saveData || motion.matches) still();
  else setTimeout(still, 1250);
  sky.addEventListener("fallback", still);
})();
