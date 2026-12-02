// The browser check (api-0004 D4): opens every page of build/site in
// Chromium, under the site's own Content-Security-Policy, and fails if the
// policy blocked anything, a page threw, a request failed, a reference
// didn't render, or a link leads nowhere. Then it measures one page of each
// kind, light and dark, and fails if the references don't look like our own
// pages, if code isn't coloured by tokens.css's roles, or if the code font
// didn't load (api-0004 D3): the values in theme/tokens.css are the only ones.
//
//   node site/src/check.ts <dir> <policy> <reference-pages-policy>
//
// The policies are the ones developer.sagamento.com serves (CI reads them
// from the live site), so the check and production can't disagree.

import { existsSync, readdirSync } from "node:fs";
import { join, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Browser, type Page } from "playwright";
import { REFERENCE_PAGES, serve, type Policies } from "./serve.ts";

const PORT = 4387;

export async function check(dir: string, policies: Policies): Promise<string[]> {
  const server = await serve(dir, PORT, policies);
  const browser = await chromium.launch();
  const problems: string[] = [];
  try {
    const context = await browser.newContext();
    const links = new Map<string, string>();
    const pages = readdirSync(dir, { recursive: true, encoding: "utf8" })
      .filter((name) => name.endsWith(".html"))
      .map((name) => "/" + name.split(sep).join("/"))
      .sort();

    for (const path of pages) {
      const page = await context.newPage();
      const found: string[] = [];
      page.on("console", (message) => {
        if (message.type() === "error") found.push(`console: ${message.text()}`);
      });
      page.on("pageerror", (error) => found.push(`error: ${error.message}`));
      page.on("requestfailed", (request) => found.push(`request failed: ${request.url()}`));
      page.on("response", (response) => {
        const expected404 = path === "/404.html";
        if (response.status() >= 400 && !expected404) found.push(`${response.status()}: ${response.url()}`);
      });

      await page
        .goto(`http://127.0.0.1:${PORT}${path}`, { waitUntil: "load", timeout: 15000 })
        .catch((error: Error) => found.push(`didn't load: ${error.message}`));
      // Scripts that start after load (Redoc, TypeDoc's navigation) get a moment.
      await page.waitForTimeout(300);

      if (path.endsWith("/reference/index.html")) {
        // Redoc has taken the page over once its search box works.
        await page
          .waitForFunction(() => document.querySelector("#redoc [data-component-name], #redoc input, #redoc [role='search']") !== null, null, { timeout: 15000 })
          .catch(() => found.push("Redoc didn't start"));
      }
      // Not yet on the REST reference: Redoc's menu links carry addresses
      // like /other/readstation, which only work through its own click
      // handler (it goes to /reference/#/other/readstation). Fixed with the
      // reference's routing; until then its links aren't checked.
      const onPage = REFERENCE_PAGES.test(path) ? [] : await page.$$eval("a[href]", (as) => as.map((a) => (a as HTMLAnchorElement).href));
      for (const href of onPage) {
        const url = new URL(href);
        if (url.origin === `http://127.0.0.1:${PORT}` && !links.has(url.pathname)) links.set(url.pathname, path);
      }
      for (const problem of found) problems.push(`${path}: ${problem}`);
      await page.close();
    }
    problems.push(...(await brokenLinks(dir, links)));
    problems.push(...(await look(browser)));
    console.log(`checked ${pages.length} pages under: ${policies.site}\nreference pages under: ${policies.reference}`);
  } finally {
    await browser.close();
    server.close();
  }
  return problems;
}

/** Every link on the site leads to a page of this build; older releases live only on the site. */
async function brokenLinks(dir: string, links: Map<string, string>): Promise<string[]> {
  const problems: string[] = [];
  for (const [target, from] of links) {
    const release = /^\/releases\/([^/]+)\//.exec(target)?.[1];
    if (release && !existsSync(join(dir, "releases", release))) continue;
    const response = await fetch(`http://127.0.0.1:${PORT}${target}`);
    if (response.status !== 200) problems.push(`${from}: links to ${target}, which is ${response.status}`);
  }
  return problems;
}

// One page of each kind, and where its parts are. Our own pages are the
// standard; a part the page no longer has means the tool changed its markup.
type Part = "text" | "heading" | "subheading" | "code" | "link";
const OURS = "our pages";
// Code tokens on the same pages, by role: each must be its role's colour in
// tokens.css (--sg-code-<role>).
type Role = "text" | "punctuation" | "string" | "keyword" | "number";
// Redoc shows a tag's overview first; an operation's samples, where its
// code tokens are, show on that operation's own view. So its tokens are
// measured on the first operation, in the menu's order (#/<tag>/<operation>),
// whose samples show every role: not every answer has a number.
type Sample = {
  path: string;
  parts: Partial<Record<Part, string>>;
  tokens: Partial<Record<Role, string>>;
  tokensAt?: (page: Page) => Promise<void>;
};
const SAMPLES: Record<string, Sample> = {
  [OURS]: {
    path: "/sdk/typescript/",
    parts: {
      text: "main > p:not(.release-note)",
      heading: "main h1",
      subheading: "main h2",
      code: "main pre",
      link: "main > p:not(.release-note) a",
    },
    tokens: { punctuation: "main pre .hljs-punctuation", string: "main pre .hljs-string", keyword: "main pre .hljs-keyword" },
  },
  "the REST reference (Redoc)": {
    path: "/reference/",
    parts: { text: "[data-component-name='Markdown/Markdown'] p", heading: "#redoc h1" },
    tokens: { text: "#redoc .token.property", string: "#redoc .token.string:not(.property)", number: "#redoc .token.number" },
    tokensAt: async (page) => {
      // The menu links each operation as #/<tag>/<operation> once Redoc has
      // rewritten its links, or as /<tag>/<operation> where it hasn't
      // (headless Chromium): either names the operation's view.
      const operations = await page.$$eval("#redoc a[href]", (as) => [
        ...new Set(as.map((a) => a.getAttribute("href")!.replace(/^#/, "")).filter((href) => /^\/[^/]+\/[^/]+$/.test(href))),
      ]);
      const roles = Object.values(SAMPLES["the REST reference (Redoc)"]!.tokens);
      for (const operation of operations) {
        await page.goto(`http://127.0.0.1:${PORT}/reference/#${operation}`, { waitUntil: "load" });
        await page.reload({ waitUntil: "load" });
        const shown = await page
          .waitForFunction((selectors) => selectors.every((selector) => document.querySelector(selector) !== null), roles, { timeout: 5000 })
          .then(() => true)
          .catch(() => false);
        if (shown) return;
      }
    },
  },
  "the TypeScript reference (TypeDoc)": {
    path: "/sdk/typescript/api/classes/Sagamento.html",
    parts: { text: ".tsd-typography p", heading: ".col-content h1", subheading: ".col-content h2", code: ".tsd-signature", link: ".col-content a" },
    tokens: { text: ".tsd-signature .tsd-kind-parameter", punctuation: ".tsd-signature-symbol", keyword: ".tsd-signature-type" },
  },
  "the Python reference (pdoc)": {
    path: "/sdk/python/api/sagamento.html",
    parts: { text: "main.pdoc .docstring p", heading: "main.pdoc h1", code: "main.pdoc pre", link: "main.pdoc a:not(.pdoc-code *)" },
    tokens: { text: ".pdoc-code .n", punctuation: ".pdoc-code .p", string: ".pdoc-code .s1", keyword: ".pdoc-code .kc", number: ".pdoc-code .mf" },
  },
};
const TEXT = ["fontFamily", "fontSize", "lineHeight", "fontWeight", "color"];
const MEASURED: Record<Part | "page", string[]> = {
  page: ["backgroundColor"],
  text: TEXT,
  heading: TEXT,
  subheading: TEXT,
  code: ["fontFamily", "fontSize", "lineHeight", "color", "backgroundColor", "borderRadius"],
  link: ["color"],
};

async function look(browser: Browser): Promise<string[]> {
  const problems: string[] = [];
  for (const colorScheme of ["light", "dark"] as const) {
    const context = await browser.newContext({ colorScheme });
    const measured: Record<string, Record<string, Record<string, string> | null>> = {};
    for (const [kind, sample] of Object.entries(SAMPLES)) {
      const page = await context.newPage();
      await page.goto(`http://127.0.0.1:${PORT}${sample.path}`, { waitUntil: "load", timeout: 15000 });
      const selectors = { page: "body", ...sample.parts };
      if (sample.path === "/reference/") await page.waitForSelector(selectors.text!, { timeout: 15000 }).catch(() => undefined);
      measured[kind] = await page.evaluate(
        ({ selectors, props }) =>
          Object.fromEntries(
            Object.entries(selectors).map(([part, selector]) => {
              const element = document.querySelector(selector);
              if (!element) return [part, null];
              const style = getComputedStyle(element) as unknown as Record<string, string>;
              return [part, Object.fromEntries(props[part].map((prop) => [prop, style[prop]]))];
            }),
          ),
        { selectors, props: MEASURED as Record<string, string[]> },
      );
      await sample.tokensAt?.(page);
      const code = await page.evaluate(async (tokens) => {
        await document.fonts.ready;
        // A role's colour as the browser resolves it, through tokens.css. The
        // object model sets the probe's colour: the policy allows that.
        const probe = document.body.appendChild(document.createElement("span"));
        const results = Object.entries(tokens).map(([role, selector]) => {
          probe.style.color = `var(--sg-code-${role})`;
          const element = document.querySelector(selector);
          return { role, selector, expected: getComputedStyle(probe).color, actual: element ? getComputedStyle(element).color : null };
        });
        probe.remove();
        return { results, font: document.fonts.check('1em "Source Code Pro"') && [...document.fonts].some((f) => f.family.replace(/"/g, "") === "Source Code Pro" && f.status === "loaded") };
      }, sample.tokens);
      for (const { role, selector, expected, actual } of code.results) {
        if (actual === null) problems.push(`${colorScheme}: ${kind} has no ${role} token at ${selector} (${sample.path}): the tool changed its markup`);
        else if (actual !== expected) problems.push(`${colorScheme}: ${kind}'s ${role} in code is ${actual}, tokens.css's is ${expected} (${sample.path} ${selector})`);
      }
      if (!code.font) problems.push(`${colorScheme}: ${kind} didn't load Source Code Pro (${sample.path})`);
      await page.close();
    }
    await context.close();

    const ours = measured[OURS];
    for (const [kind, parts] of Object.entries(measured)) {
      for (const [part, values] of Object.entries(parts)) {
        const selector = part === "page" ? "body" : SAMPLES[kind].parts[part as Part];
        if (!values) {
          problems.push(`${kind} has no ${part} at ${selector} (${SAMPLES[kind].path}): the tool changed its markup`);
          continue;
        }
        for (const [prop, value] of Object.entries(values)) {
          const standard = ours[part]?.[prop];
          if (standard !== undefined && value !== standard) {
            problems.push(`${colorScheme}: ${kind}'s ${part} ${prop} is ${value}, ${OURS}' is ${standard} (${SAMPLES[kind].path} ${selector})`);
          }
        }
      }
    }
  }
  return problems;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [dir, site, reference] = process.argv.slice(2);
  if (!dir || !site || !reference) throw new Error("usage: check.ts <dir> <policy> <reference-pages-policy>");
  const problems = await check(dir, { site, reference });
  if (problems.length > 0) {
    console.error(problems.join("\n"));
    process.exit(1);
  }
}
