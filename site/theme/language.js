// The site's one language choice (platform-api api-0006 D3), loaded in each
// page's head so the page is drawn in the reader's language: from
// ?language=, else the choice remembered on this device, else TypeScript.
// The page shows only what is marked for that language (data-for, in
// site.css). Then the switch, and the menu following the reader down the
// reference (D4). Served from the site: the policy allows no inline script.

const LANGUAGES = ["typescript", "javascript", "python", "curl"];
const KEY = "sagamento-language";

function remembered() {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null; // storage blocked: the choice lasts for this page
  }
}

function choose(language, remember) {
  if (!LANGUAGES.includes(language)) return;
  document.documentElement.dataset.language = language;
  for (const button of document.querySelectorAll("[data-choose]")) {
    button.setAttribute("aria-pressed", String(button.dataset.choose === language));
  }
  if (remember) {
    try {
      localStorage.setItem(KEY, language);
    } catch {
      // storage blocked: nothing to keep it in
    }
  }
}

const asked = new URLSearchParams(location.search).get("language");
if (LANGUAGES.includes(asked)) {
  choose(asked, true);
} else {
  choose(remembered() ?? "typescript", false);
}

document.addEventListener("DOMContentLoaded", () => {
  choose(document.documentElement.dataset.language, false);
  for (const button of document.querySelectorAll("[data-choose]")) {
    button.addEventListener("click", () => choose(button.dataset.choose, true));
  }

  // The menu marks the object or method being read, and keeps it in view.
  const links = new Map();
  for (const link of document.querySelectorAll(".menu a[href*='#']")) {
    const id = link.hash.slice(1);
    if (link.pathname === location.pathname && id) links.set(id, link);
  }
  if (links.size === 0) return;
  let current = null;
  const mark = (id) => {
    const link = links.get(id);
    if (!link || link === current) return;
    current?.removeAttribute("aria-current");
    link.setAttribute("aria-current", "location");
    current = link;
    const menu = link.closest(".menu");
    const box = link.getBoundingClientRect();
    const view = menu.getBoundingClientRect();
    if (box.top < view.top || box.bottom > view.bottom) link.scrollIntoView({ block: "nearest" });
  };
  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) if (entry.isIntersecting) mark(entry.target.id);
    },
    { rootMargin: "-20% 0px -70% 0px" },
  );
  for (const id of links.keys()) {
    const target = document.getElementById(id);
    if (target) observer.observe(target);
  }
});
