// Run only the small illustrations that are in view. Pausing preserves each scene.
(() => {
  const panel = document.getElementById("features");
  const cards = panel.querySelectorAll(".feature");
  const visible = new Set();
  function update() {
    const play = !document.hidden && !site.downloads.open && !document.querySelector(".theater");
    for (const card of cards) card.classList.toggle("animating", play && visible.has(card));
  }
  const observer = new IntersectionObserver(entries => {
    for (const entry of entries) {
      const card = entry.target.closest(".feature");
      if (entry.isIntersecting) visible.add(card);
      else visible.delete(card);
    }
    update();
  });
  for (const card of cards) observer.observe(card.querySelector(".illustration"));
  document.addEventListener("visibilitychange", update);
  document.addEventListener("theaterchange", update);
  new MutationObserver(update).observe(site.downloads, { attributes: true, attributeFilter: ["open"] });
})();
