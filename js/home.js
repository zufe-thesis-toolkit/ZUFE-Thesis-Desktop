(() => {
  "use strict";

  const demo = document.querySelector("#demo");
  createPlayer(demo);

  // Leave the full recording visible on short laptop displays.
  const header = document.querySelector(".header");
  const intro = document.querySelector(".intro");
  const visible = new Set();
  const monitor = new IntersectionObserver(entries => {
    for (const entry of entries) {
      if (entry.isIntersecting) visible.add(entry.target);
      else visible.delete(entry.target);
    }
    header.classList.toggle("viewing-demo", visible.has(demo) && !visible.has(intro));
  }, { rootMargin: "-78px 0px 0px" });
  monitor.observe(intro);
  monitor.observe(demo);

  const examples = {
    images: ["研发趋势", "变化趋势见", "图"],
    tables: ["投入明细", "各年度数据见", "表"],
    equations: ["研发强度", "计算方法见", "式"],
    code: ["强度计算", "计算过程见", "代码"],
  };
  const choices = [...document.querySelectorAll("[data-example]")];
  for (const button of choices) {
    button.addEventListener("click", () => {
      const id = button.dataset.example;
      const [name, sentence, kind] = examples[id];
      for (const choice of choices) {
        choice.setAttribute("aria-pressed", String(choice === button));
        document.getElementById("sample-" + choice.dataset.example).hidden = choice !== button;
      }
      document.querySelector("#insertText").textContent = "{@" + name + "}";
      document.querySelector("#sentence").textContent = sentence;
      document.querySelector("#citeText").textContent = "@" + name;
      document.querySelector(".paper-result span").textContent = sentence;
      document.querySelector(".paper-result mark").textContent = kind + " 1.1";
      document.querySelector("#learn").href = "./docs.html#" + id;
      document.querySelector("#learn span").textContent = "查看" + button.textContent + "库用法";
    });
  }
})();
