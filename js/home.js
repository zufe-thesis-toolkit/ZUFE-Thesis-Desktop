(() => {
  "use strict";

  const demo = document.querySelector("#demo");
  createPlayer(demo);

  // Make room for the player on short screens. Restore navigation as soon
  // as its controls leave the top of the viewport.
  const header = document.querySelector(".header");
  const intro = document.querySelector(".intro");
  const bar = demo.querySelector(".player-bar");
  const visible = new Set();
  function updateHeader(entries) {
    for (const entry of entries) {
      if (entry.isIntersecting) visible.add(entry.target);
      else visible.delete(entry.target);
    }
    header.classList.toggle("viewing-demo", visible.has(bar) && !visible.has(intro));
  }
  new IntersectionObserver(updateHeader, { rootMargin: "-78px 0px 0px" }).observe(intro);
  new IntersectionObserver(updateHeader).observe(bar);

  const examples = {
    images: ["研发趋势", "变化趋势见", "图"],
    tables: ["投入明细", "各年度数据见", "表"],
    equations: ["研发强度", "计算方法见", "式"],
    code: ["强度计算", "计算过程见", "代码"],
  };
  const panel = document.querySelector("#insert");
  const choices = [...panel.querySelectorAll("[data-example]")];
  const rotate = panel.querySelector(".rotate");
  let selected = 0;
  let autoplay = !site.motion.matches && !site.saveData;
  let onScreen = false;
  let reading = false;

  function select(index) {
    if (index === selected) return;
    selected = index;
    const button = choices[index];
    const id = button.dataset.example;
    const [name, sentence, kind] = examples[id];
    panel.toggleAttribute("data-transition", true);
    for (const choice of choices) {
      choice.setAttribute("aria-pressed", String(choice === button));
      document.getElementById("sample-" + choice.dataset.example).hidden = choice !== button;
    }
    panel.querySelector("#insertText").textContent = "{@" + name + "}";
    panel.querySelector("#sentence").textContent = sentence;
    panel.querySelector("#citeText").textContent = "@" + name;
    panel.querySelector(".paper-result span").textContent = sentence;
    panel.querySelector(".paper-result mark").textContent = kind + " 1.1";
    panel.querySelector("#learn").href = "./docs.html#" + id;
    panel.querySelector("#learn span").textContent = "查看" + button.textContent + "库用法";
  }

  function updateRotation() {
    const focus = panel.querySelector(":focus-visible:not(.rotate)");
    const run = autoplay && onScreen && !reading && !focus &&
      !document.hidden && !site.downloads.open && !demo.classList.contains("theater");
    panel.toggleAttribute("data-cycling", run);
  }
  function setAutoplay(enabled) {
    autoplay = enabled;
    rotate.setAttribute("aria-label", enabled ? "暂停示例轮播" : "播放示例轮播");
    rotate.title = enabled ? "暂停轮播" : "播放轮播";
    rotate.querySelector("use").setAttribute("href", enabled ? "#i-pause" : "#i-play");
    updateRotation();
  }
  // The animated underline is the clock, so pausing never loses the time left.
  panel.addEventListener("animationend", event => {
    if (event.animationName === "advance" && event.target === choices[selected]) {
      select((selected + 1) % choices.length);
    }
    if (event.animationName === "reveal-example") panel.removeAttribute("data-transition");
  });
  choices.forEach((button, index) => button.addEventListener("click", () => select(index)));
  rotate.addEventListener("click", () => setAutoplay(!autoplay));
  for (const area of panel.querySelectorAll(".paper-stage, .example-input, [data-example], #learn")) {
    area.addEventListener("pointerenter", event => {
      if (event.pointerType !== "mouse") return;
      reading = true;
      updateRotation();
    });
    area.addEventListener("pointerleave", () => {
      reading = false;
      updateRotation();
    });
  }
  panel.addEventListener("focusin", updateRotation);
  panel.addEventListener("focusout", updateRotation);
  document.addEventListener("visibilitychange", updateRotation);
  document.addEventListener("theaterchange", updateRotation);
  new MutationObserver(updateRotation).observe(site.downloads, { attributes: true, attributeFilter: ["open"] });
  new IntersectionObserver(([entry]) => {
    onScreen = entry.intersectionRatio >= .35;
    updateRotation();
  }, { threshold: .35 }).observe(panel);
  site.motion.addEventListener("change", () => setAutoplay(!site.motion.matches && !site.saveData));
  setAutoplay(autoplay);
})();
