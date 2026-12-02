// The browser check (api-0004 D4): opens every page of build/site in
// Chromium, under the site's own Content-Security-Policy, and fails if the
// policy blocked anything, a page threw, a request failed, a link leads
// nowhere or to an anchor the page lacks, or the language switch doesn't
// show the chosen language (api-0006 D3). Then it measures the reference
// against a guide, light and dark, and fails if they differ, if code isn't
// coloured by tokens.css's roles, or if the code font didn't load (api-0004
// D3): the values in theme/tokens.css are the only ones.
//
//   node site/src/check.ts <dir> <policy>
//
// The policy is the one developer.sagamento.com serves (CI reads it from
// the live site), so the check and production can't disagree.

import { existsSync, readdirSync } from "node:fs";
import { join, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Browser } from "playwright";
import { serve } from "./serve.ts";

const PORT = 4387;

export async function check(dir: string, policy: string): Promise<string[]> {
  const server = await serve(dir, PORT, policy);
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
      const { hrefs, missing } = await page.evaluate(() => {
        const hrefs = [...document.querySelectorAll("a[href]")].map((a) => (a as HTMLAnchorElement).href);
        // An anchor on this page that names no element.
        const here = location.pathname;
        const missing = hrefs
          .map((href) => new URL(href))
          .filter((url) => url.pathname === here && url.hash.length > 1 && !document.getElementById(decodeURIComponent(url.hash.slice(1))))
          .map((url) => url.hash);
        return { hrefs, missing: [...new Set(missing)] };
      });
      for (const hash of missing) found.push(`links to ${hash}, which isn't on the page`);
      for (const href of hrefs) {
        const url = new URL(href);
        if (url.origin === `http://127.0.0.1:${PORT}` && !links.has(url.pathname + url.hash)) links.set(url.pathname + url.hash, path);
      }
      for (const problem of found) problems.push(`${path}: ${problem}`);
      await page.close();
    }
    problems.push(...(await brokenLinks(dir, links)));
    problems.push(...(await languages(browser)));
    problems.push(...(await look(browser)));
    console.log(`checked ${pages.length} pages under: ${policy}`);
  } finally {
    await browser.close();
    server.close();
  }
  return problems;
}

/** Every link on the site leads to a page of this build, and its anchor to an element there; older releases live only on the site. */
async function brokenLinks(dir: string, links: Map<string, string>): Promise<string[]> {
  const problems: string[] = [];
  const anchors = new Map<string, Set<string>>();
  for (const [target, from] of links) {
    const [path, hash] = target.split("#") as [string, string | undefined];
    const release = /^\/releases\/([^/]+)\//.exec(path)?.[1];
    if (release && !existsSync(join(dir, "releases", release))) continue;
    const response = await fetch(`http://127.0.0.1:${PORT}${path}`);
    if (response.status !== 200) {
      problems.push(`${from}: links to ${path}, which is ${response.status}`);
      continue;
    }
    if (!hash) continue;
    if (!anchors.has(path)) anchors.set(path, new Set([...(await response.text()).matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]!)));
    if (!anchors.get(path)!.has(decodeURIComponent(hash))) problems.push(`${from}: links to ${target}, which isn't on that page`);
  }
  return problems;
}

/** The switch shows the chosen language only, from ?language= and then from memory, and TypeScript before any choice. */
async function languages(browser: Browser): Promise<string[]> {
  const problems: string[] = [];
  const context = await browser.newContext();
  const page = await context.newPage();
  const shown = () =>
    page.$$eval(".method-code pre[data-for]", (pres) => [...new Set(pres.filter((p) => (p as HTMLElement).offsetParent !== null).map((p) => p.getAttribute("data-for")))]);
  const at = `http://127.0.0.1:${PORT}/reference/`;
  for (const [address, expected] of [
    [at, "typescript"],
    [`${at}?language=python`, "python"],
    [at, "python"],
    [`${at}?language=curl`, "curl"],
  ] as const) {
    await page.goto(address, { waitUntil: "load" });
    const visible = await shown();
    if (visible.length !== 1 || visible[0] !== expected) problems.push(`the reference at ${address.replace(`http://127.0.0.1:${PORT}`, "")} shows ${visible.join(", ") || "no sample"}, not only ${expected}`);
  }
  await page.click('[data-choose="javascript"]');
  const visible = await shown();
  if (visible.join() !== "javascript") problems.push(`choosing JavaScript shows ${visible.join(", ") || "no sample"}`);
  await context.close();
  return problems;
}

// The reference is measured against a guide: both are ours, so they must
// look alike, and each part must be where the template puts it.
type Part = "text" | "heading" | "subheading" | "code" | "link";
const OURS = "a guide";
// Code tokens by role: each must be its role's colour in tokens.css
// (--sg-code-<role>).
type Role = "text" | "punctuation" | "string" | "keyword" | "number";
type Sample = {
  path: string;
  parts: Partial<Record<Part, string>>;
  tokens: Partial<Record<Role, string>>;
};
const SAMPLES: Record<string, Sample> = {
  [OURS]: {
    path: "/guides/sign-in/",
    parts: {
      text: ".guide article > p",
      heading: ".guide article h1",
      subheading: ".guide article h2",
      code: ".guide article pre:not([data-for]), .guide article pre[data-for~='typescript']",
      link: ".guide article > p a",
    },
    tokens: { punctuation: ".guide pre .hljs-punctuation", string: ".guide pre .hljs-string", keyword: ".guide pre .hljs-keyword" },
  },
  "the reference": {
    path: "/reference/",
    parts: { text: ".method-lede", heading: ".resource > h1", subheading: ".method h2", code: ".method-code pre", link: ".errors-note a" },
    tokens: { punctuation: ".method-code pre .hljs-punctuation", string: ".method-code pre .hljs-string", number: ".method-code pre .hljs-number" },
  },
};
const TEXT = ["fontFamily", "fontSize", "lineHeight", "fontWeight", "color"];
const MEASURED: Record<Part | "page", string[]> = {
  page: ["backgroundColor"],
  text: TEXT,
  heading: TEXT,
  subheading: TEXT,
  code: ["fontFamily", "fontSize", "lineHeight", "color", "backgroundColor"],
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
        if (actual === null) problems.push(`${colorScheme}: ${kind} has no ${role} token at ${selector} (${sample.path})`);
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
          problems.push(`${kind} has no ${part} at ${selector} (${SAMPLES[kind].path})`);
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
  const [dir, policy] = process.argv.slice(2);
  if (!dir || !policy) throw new Error("usage: check.ts <dir> <policy>");
  const problems = await check(dir, policy);
  if (problems.length > 0) {
    console.error(problems.join("\n"));
    process.exit(1);
  }
}
