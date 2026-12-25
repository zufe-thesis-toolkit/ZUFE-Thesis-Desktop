(() => {
  "use strict";

  const $ = selector => document.querySelector(selector);
  const all = selector => [...document.querySelectorAll(selector)];
  const sidebar = $("#docs-sidebar");
  const menu = $(".sidebar-nav");
  const drawer = $("#docs-drawer-toggle");
  const find = $("#docs-search");
  const status = $(".search-status");
  const compact = matchMedia("(max-width: 860px)");
  const links = all(".sidebar-nav a").map(link => {
    const section = document.getElementById(link.hash.slice(1));
    const source = section.querySelector(".instructions") || section;
    return {
      link, section,
      title: link.textContent,
      text: source.textContent.trim().replace(/\s+/g, " "),
    };
  });
  let previousFocus;

  function setDrawer(open, focusSearch = false) {
    if (open) previousFocus = document.activeElement;
    sidebar.classList.toggle("open", open);
    drawer.setAttribute("aria-expanded", String(open));
    $(".scrim").hidden = !open;
    for (const node of all(".header, .docs-mobile-bar, .skip, main, footer")) node.inert = open;
    if (open) {
      sidebar.setAttribute("role", "dialog");
      sidebar.setAttribute("aria-modal", "true");
      (focusSearch ? find : $("#docs-close")).focus({ preventScroll: true });
    } else {
      sidebar.setAttribute("role", "complementary");
      sidebar.removeAttribute("aria-modal");
      previousFocus?.focus({ preventScroll: true });
    }
    schedule();
  }
  drawer.addEventListener("click", () => setDrawer(true));
  $("#docs-close").addEventListener("click", () => setDrawer(false));
  $("#docs-find").addEventListener("click", () => setDrawer(true, true));
  $(".scrim").addEventListener("click", () => setDrawer(false));
  compact.addEventListener("change", () => {
    if (sidebar.classList.contains("open")) setDrawer(false);
  });

  function filter() {
    const query = find.value.toLowerCase().trim();
    menu.classList.toggle("filtered", Boolean(query));
    let count = 0;
    for (const { link, text, title } of links) {
      const pos = text.toLowerCase().indexOf(query);
      link.hidden = pos < 0;
      link.querySelector("small")?.remove();
      if (pos < 0) continue;
      count++;
      if (!query || title.toLowerCase().includes(query)) continue;
      const excerpt = document.createElement("small");
      const mark = document.createElement("mark");
      mark.textContent = text.slice(pos, pos + query.length);
      const left = Math.max(0, pos - 6);
      const end = pos + query.length;
      excerpt.append((left > 0 ? "…" : "") + text.slice(left, pos), mark,
        text.slice(end, end + 12) + (text.length > end + 12 ? "…" : ""));
      link.querySelector("span").append(excerpt);
    }
    status.classList.toggle("sr-only", count > 0);
    status.textContent = !query ? "" : count ? "找到 " + count + " 个主题" : "没有匹配的主题，试试更短的关键词。";
  }
  function clearSearch() {
    find.value = "";
    filter();
  }
  find.addEventListener("input", filter);
  find.addEventListener("keydown", event => {
    if (event.key === "Enter" && !event.isComposing) {
      event.preventDefault();
      menu.querySelector("a:not([hidden])")?.click();
    }
  });
  menu.addEventListener("click", event => {
    const link = event.target.closest("a");
    if (!link || event.metaKey || event.ctrlKey || event.shiftKey) return;
    if (sidebar.classList.contains("open")) setDrawer(false);
    clearSearch();
    const article = document.getElementById(link.hash.slice(1));
    article.tabIndex = -1;
    article.focus({ preventScroll: true });
  });
  document.addEventListener("keydown", event => {
    if (event.isComposing || event.ctrlKey || event.altKey || event.metaKey ||
        site.downloads.open || $(".theater") || $("#navLinks.open")) return;
    if (event.key === "/" && event.target !== find) {
      event.preventDefault();
      if (compact.matches && !sidebar.classList.contains("open")) setDrawer(true, true);
      find.focus();
      find.select();
    }
    if (event.key !== "Escape") return;
    if (document.activeElement === find && find.value) {
      event.preventDefault();
      clearSearch();
    } else if (sidebar.classList.contains("open")) {
      setDrawer(false);
    } else if (document.activeElement === find) find.blur();
  });

  for (const sample of all("[data-copy]")) {
    const code = sample.querySelector("code");
    const copy = document.createElement("button");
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
        success = document.execCommand("copy");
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

  // Scrolling through the manual should never start all eight recordings.
  // Keep an explicit click or keyboard selection until its player leaves view.
  let chosen, active, raf;
  const players = all("[data-clip]").map(el => {
    const player = { el, visible: createPlayer(el) };
    const select = event => {
      chosen = player;
      selectPlayer(player, Boolean(event.target.closest(".toggle, .surface")));
    };
    el.addEventListener("pointerdown", select, true);
    el.addEventListener("focusin", select);
    return player;
  });
  function selectPlayer(next, viaPlayButton) {
    if (active === next) return;
    active?.visible(false);
    active = next;
    active?.visible(true, viaPlayButton);
  }
  function update() {
    raf = 0;
    const top = $(compact.matches ? ".docs-mobile-bar" : ".header").getBoundingClientRect().bottom;
    const focusLine = top + Math.min(156, (innerHeight - top) * .3);
    let current = links[0];
    for (const item of links) {
      if (item.section.getBoundingClientRect().top <= focusLine) current = item;
    }
    if (scrollY + innerHeight >= document.documentElement.scrollHeight - 2) current = links.at(-1);
    if (!current.link.hasAttribute("aria-current")) {
      for (const { link } of links) link.removeAttribute("aria-current");
      current.link.setAttribute("aria-current", "location");
      $(".docs-mobile-bar span").textContent = current.title;
      if (players.length) {
        const syntax = current.section.id === "syntax";
        const manualLink = $('#navLinks [href="./docs.html"]');
        const syntaxLink = $('#navLinks [href="./docs.html#syntax"]');
        (syntax ? manualLink : syntaxLink).removeAttribute("aria-current");
        (syntax ? syntaxLink : manualLink).setAttribute("aria-current", syntax ? "location" : "page");
      }
    }
    if (!players.length) return;
    if (sidebar.classList.contains("open")) return selectPlayer(null);
    const expanded = players.find(player => player.el.classList.contains("theater"));
    if (expanded) return selectPlayer(expanded);
    let best, area = 0;
    for (const player of players) {
      const rect = player.el.getBoundingClientRect();
      const height = Math.min(rect.bottom, innerHeight) - Math.max(rect.top, top);
      if (player === chosen) {
        if (height > 32) return selectPlayer(player);
        chosen = null;
      }
      if (height < Math.min(110, rect.height * .35) || height <= area) continue;
      best = player;
      area = height;
    }
    selectPlayer(best);
  }
  function schedule() {
    if (!raf) raf = requestAnimationFrame(update);
  }
  document.addEventListener("theaterchange", schedule);
  window.addEventListener("scroll", schedule, { passive: true });
  window.addEventListener("resize", schedule);
  window.addEventListener("hashchange", schedule);
  window.addEventListener("pageshow", schedule);
  schedule();
})();
