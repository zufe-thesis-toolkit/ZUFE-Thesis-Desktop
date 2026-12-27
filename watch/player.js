(async function () {
  "use strict";

  const video = document.querySelector("video");
  const { latest, initial, proxy, read } = desktopMedia;

  async function addCaptions({ movie, captions }) {
    let src;
    if (movie.digest === initial.movie.digest) {
      src = "./full.vtt";
    } else if (captions && captions.size <= 512 * 1024) {
      const text = await read(proxy + "/assets/" + captions.id, "text", 6000, true).catch(() => "");
      if (/^WEBVTT(?:\s|$)/.test(text)) {
        src = URL.createObjectURL(new Blob([text], { type: "text/vtt" }));
      }
    }
    if (!src) return;
    const track = document.createElement("track");
    track.kind = "subtitles";
    track.srclang = "zh";
    track.label = "简体中文";
    track.src = src;
    video.appendChild(track);
  }

  // Resolve once per visit. Seeks and route changes must use the same cut.
  const demo = await latest();
  const url = demo.movie.url;
  document.querySelector("[role=status] a:last-child").href = demo.page;
  addCaptions(demo);
  const sources = {
    "gh-proxy": "./full.mp4?asset=" + demo.movie.id,
    ghfast: "https://ghfast.top/" + url,
    github: url
  };
  // Pin a single route for independent playback checks. Normal visits fail over.
  const requested = new URLSearchParams(location.search).get("route");
  const routes = Object.hasOwn(sources, requested) ? [requested] : Object.keys(sources);
  let timer;
  let position = 0;
  let switching = false;

  async function enableProxy() {
    const worker = navigator.serviceWorker;
    if (!worker) return false;
    const script = new URL("./worker.js", location.href).href;
    await worker.register(script);
    if (worker.controller?.scriptURL === script) return true;
    await new Promise(resolve => worker.addEventListener("controllerchange", resolve, { once: true }));
    return worker.controller?.scriptURL === script;
  }

  function stopTimer() {
    clearTimeout(timer);
  }

  function watchPlayback() {
    stopTimer();
    if (video.paused || video.ended || switching) return;
    // Allow a slow seek to finish on the last working route. A timeout is
    // useful only if switching could actually improve the connection.
    if (!routes.length) return;
    const time = video.currentTime;
    timer = setTimeout(() => {
      if (!video.paused && !video.ended && video.currentTime === time) nextRoute();
    }, video.readyState === HTMLMediaElement.HAVE_NOTHING ? 6000 : 15000);
  }

  async function start() {
    try {
      await video.play();
    } catch (error) {
      // Native media errors select the next source. Autoplay policy only
      // changes how we start playback, never which source we use.
      if (error.name !== "NotAllowedError" || video.muted) return;
      video.muted = true;
      try {
        await video.play();
      } catch { /* The native play button stays available. */ }
    }
  }

  async function nextRoute() {
    if (switching) return;
    switching = true;
    stopTimer();
    if (video.currentTime > 0) position = video.currentTime;
    video.pause();

    while (routes.length) {
      const route = routes.shift();
      if (!sources[route]) continue;
      if (route === "gh-proxy") {
        const timeout = new Promise(resolve => setTimeout(resolve, 4000, false));
        if (!await Promise.race([enableProxy().catch(() => false), timeout])) continue;
      }
      video.src = sources[route];
      if (position) video.currentTime = position;
      switching = false;
      start();
      return;
    }

    video.hidden = true;
    document.querySelector("[role=status]").hidden = false;
  }

  video.addEventListener("timeupdate", () => {
    if (video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) position = video.currentTime;
  });
  video.addEventListener("error", nextRoute);
  for (const name of ["play", "waiting", "seeking"]) video.addEventListener(name, watchPlayback);
  for (const name of ["playing", "pause", "ended"]) video.addEventListener(name, stopTimer);
  video.addEventListener("seeked", function () {
    if (video.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA) stopTimer();
  });
  nextRoute();
})();
