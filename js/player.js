// The home player advances through the tabs. Manual players stay on their topic.
function createPlayer(player) {
  "use strict";

  const { motion, saveData, narrow, downloads, loadImage, mediaOrder } = site;
  const $ = selector => player.querySelector(selector);
  const tabs = [...player.querySelectorAll(".tab")];
  const tabList = $(".tabs");
  const bar = $(".player-bar");
  const descriptionId = player.id + "-description";
  if (!tabs.length) bar.insertAdjacentHTML("afterbegin", `
    <button class="circle toggle" type="button" title="播放" aria-label="播放演示">
      <svg class="icon" aria-hidden="true"><use href="#i-play"/></svg>
      <svg class="icon" aria-hidden="true"><use href="#i-pause"/></svg>
    </button>`);
  bar.insertAdjacentHTML("beforeend", `
    <button class="expand circle" type="button" title="全屏" aria-label="全屏演示" aria-pressed="false">
      <svg class="icon" aria-hidden="true"><use href="#i-expand"/></svg>
    </button>`);
  player.insertAdjacentHTML("beforeend", `
    <div class="viewer">
      <div class="screen">
        <div class="film" aria-hidden="true"></div>
        <img class="poster" alt="" width="1920" height="1120">
        <button class="surface" aria-label="播放当前演示" aria-describedby="${descriptionId}">
          <span class="big-play"><svg class="icon" aria-hidden="true"><use href="#i-play"/></svg></span>
        </button>
        <span id="${descriptionId}" class="scene sr-only"></span>
        <div class="loading" role="status" hidden>正在载入演示…</div>
        <div class="unavailable" role="status" hidden>
          <strong>暂时无法播放</strong>
          <button class="button primary retry">重新加载</button>
          <a class="gif" target="_blank" rel="noopener noreferrer">打开 GIF <svg class="icon" aria-hidden="true"><use href="#i-arrow"/></svg></a>
        </div>
      </div>
    </div>`);
  if (tabs.length) {
    $(".viewer").id = "viewer";
    $(".viewer").setAttribute("role", "tabpanel");
  } else {
    $(".viewer").insertAdjacentHTML("beforeend",
      '<input class="seek" aria-label="播放进度" type="range" min="0" max="100" step="0.01" value="0">');
  }
  const toggle = $(".toggle");
  const surface = $(".surface");
  const seek = $(".seek");
  const expand = $(".expand");
  const poster = $(".poster");
  const loading = $(".loading");
  const errorPanel = $(".unavailable");
  let index, id, demo, video, cancelPoster;
  let inView = false;
  let playing = false;
  let resumeOnView = !motion.matches && !saveData;
  let dragging = false;
  let pendingTime = 0;
  let loadingTimer, stallTimer, frame;

  function setBusy(busy) {
    clearTimeout(loadingTimer);
    loading.hidden = true;
    player.toggleAttribute("data-busy", busy);
    if (busy) loadingTimer = setTimeout(() => { loading.hidden = false; }, 650);
  }
  function showError(failed) {
    errorPanel.hidden = !failed;
    surface.hidden = failed;
    if (toggle) toggle.disabled = seek.disabled = failed;
  }
  function updateTime(current) {
    if (!seek) return;
    const t = Math.min(demo.duration, current);
    seek.value = t;
    const progress = t / demo.duration;
    seek.style.setProperty("--position", progress * 100 + "%");
    seek.setAttribute("aria-valuetext", Math.round(100 * progress) + "%");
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
    if (!id) return;
    const run = wantsPlayback();
    player.toggleAttribute("data-playing", playing);
    const action = playing ? "暂停" : "播放";
    if (toggle) {
      toggle.title = action;
      toggle.setAttribute("aria-label", action + "演示");
    }
    surface.setAttribute("aria-label", action + "当前演示");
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
    $(".film").append(el);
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
        site.remember();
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
      site.remember(source);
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
      if (seek) followFrame();
    });
    on("seeked", () => {
      if (!dragging) updateTime(el.currentTime);
    });
    on("ended", () => {
      if (tabs.length) return choose((index + 1) % tabs.length, true);
      updateTime(demo.duration);
      playing = false;
      player.removeAttribute("data-started");
      syncPlayback();
    });
    el.src = source + (saveData || narrow.matches ? "lite/" : "mp4/") + id + ".mp4";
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

  function reset() {
    releaseClip();
    cancelPoster?.();
    id = null;
    dragging = playing = false;
    player.removeAttribute("data-started");
    player.removeAttribute("data-playing");
  }
  function load(name, autoplay = !motion.matches && !saveData) {
    reset();
    id = name;
    demo = demos[id];
    playing = autoplay;
    pendingTime = 0;
    showError(false);
    $(".scene").textContent = demo.description;
    $(".gif").href = "./assets/gif/" + id + ".gif";
    if (seek) seek.max = demo.duration;
    updateTime(0);
    poster.hidden = false;
    if (tabs.length) cancelPoster = loadImage(poster, "poster/" + id + ".webp");
    syncPlayback();
  }

  // Keep the active tab in view without scrolling the page during autoplay.
  function centerTab(behavior = "auto") {
    if (tabList.scrollWidth <= tabList.clientWidth) return;
    const tab = tabs[index];
    tabList.scrollTo({
      left: tab.offsetLeft + (tab.offsetWidth - tabList.clientWidth) / 2,
      behavior: motion.matches ? "auto" : behavior,
    });
  }

  function choose(next, autoplay) {
    const initial = index === undefined;
    const hadFocus = tabs.includes(document.activeElement);
    index = next;
    tabs.forEach((tab, i) => {
      tab.tabIndex = i === index ? 0 : -1;
      tab.setAttribute("aria-selected", String(i === index));
    });
    const tab = tabs[index];
    $(".viewer").setAttribute("aria-labelledby", tab.id);
    if (hadFocus) tab.focus({ preventScroll: true });
    centerTab(initial ? "auto" : "smooth");
    load(tab.dataset.id, autoplay);
  }

  function togglePlay(event) {
    event.currentTarget.focus({ preventScroll: true });
    if (!playing && (video?.ended || pendingTime >= demo.duration)) {
      goTo(0, true);
      return;
    }
    playing = !playing;
    syncPlayback();
  }
  tabs.forEach((tab, i) => {
    tab.addEventListener("click", event => {
      if (event.metaKey || event.ctrlKey || event.shiftKey) return;
      event.preventDefault();
      tab.focus({ preventScroll: true });
      choose(i, true);
      const rect = player.getBoundingClientRect();
      if (!player.classList.contains("theater") && rect.top > 0 && rect.bottom > innerHeight + 4) {
        player.scrollIntoView({ block: "start", behavior: motion.matches ? "auto" : "smooth" });
      }
    });
    tab.addEventListener("keydown", event => {
      const to = { ArrowLeft: i - 1, ArrowRight: i + 1, Home: 0, End: tabs.length - 1 }[event.key];
      if (typeof to !== "number") return;
      event.preventDefault();
      choose((to + tabs.length) % tabs.length, true);
    });
  });
  toggle?.addEventListener("click", togglePlay);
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
  $(".retry").addEventListener("click", () => {
    goTo(pendingTime, true);
    (toggle || surface).focus({ preventScroll: true });
  });
  document.addEventListener("visibilitychange", syncPlayback);
  new MutationObserver(syncPlayback).observe(downloads, { attributes: true, attributeFilter: ["open"] });
  motion.addEventListener("change", () => {
    if (motion.matches) {
      resumeOnView = false;
      playing = false;
      syncPlayback();
    }
  });

  // Keep all controls usable even on browsers without element fullscreen.
  function theater(open) {
    player.classList.toggle("theater", open);
    expand.setAttribute("aria-pressed", String(open));
    expand.title = open ? "退出全屏" : "全屏";
    expand.setAttribute("aria-label", open ? "退出全屏" : "全屏演示");
    expand.querySelector("use").setAttribute("href", open ? "#i-shrink" : "#i-expand");
    let block = player;
    while (block && block !== document.body) {
      for (const sibling of block.parentElement.children) {
        if (sibling !== block && sibling instanceof HTMLElement && !sibling.hidden) sibling.inert = open;
      }
      block = block.parentElement;
    }
    expand.focus({ preventScroll: true });
    document.dispatchEvent(new Event("theaterchange"));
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
    if (!document.fullscreenElement && player.classList.contains("theater")) theater(false);
  });
  document.addEventListener("keydown", event => {
    if (event.key !== "Escape" || downloads.open) return;
    if (player.classList.contains("theater")) {
      toggleTheater();
    }
  });

  if (tabs.length) {
    new IntersectionObserver(([entry]) => {
      inView = entry.intersectionRatio >= .15;
      syncPlayback();
    }, { threshold: .15 }).observe($(".screen"));
    const name = new URLSearchParams(location.search).get("demo");
    choose(Math.max(0, tabs.findIndex(tab => tab.dataset.id === name)));
    function updateEdges() {
      const { scrollLeft, scrollWidth, clientWidth } = tabList;
      tabList.toggleAttribute("data-more-left", scrollLeft > 1);
      tabList.toggleAttribute("data-more-right", scrollWidth - clientWidth - scrollLeft > 1);
    }
    tabList.addEventListener("scroll", updateEdges, { passive: true });
    new ResizeObserver(() => {
      centerTab();
      updateEdges();
    }).observe(tabList);
    return;
  }

  // Only tutorials have a separate pause control and a scrubbable timeline.
  seek.addEventListener("keydown", skipTime);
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

  // In the manual, each example keeps its own playhead. Only the selected
  // example gets a video source. Nearby examples only need their posters.
  load(player.dataset.clip, false);
  const prepare = new IntersectionObserver(([entry]) => {
    if (entry.isIntersecting) {
      prepare.disconnect();
      if (!video) loadImage(poster, "poster/" + id + ".webp");
    }
  }, { rootMargin: "360px" });
  prepare.observe(player);
  return function setVisible(visible, viaPlayButton = false) {
    if (inView === visible) return;
    inView = visible;
    if (visible) {
      playing = resumeOnView && !viaPlayButton;
      // Restore a manually paused frame without restarting playback.
      if (!playing && pendingTime > 0 && pendingTime < demo.duration && errorPanel.hidden) {
        startClip();
        return;
      }
    } else {
      resumeOnView = playing;
      playing = false;
      player.removeAttribute("data-started");
      if (video) {
        pendingTime = video.ended ? demo.duration : video.currentTime || pendingTime;
        releaseClip();
        poster.hidden = false;
        if (!poster.hasAttribute("src")) loadImage(poster, "poster/" + id + ".webp");
      }
    }
    syncPlayback();
  };
}

// The manual initializes its players separately as articles enter view.
const homeDemo = document.getElementById("demo");
if (homeDemo) createPlayer(homeDemo);
