// The browser check (api-0004 D4): opens every page of build/site in
// Chromium, under the site's own Content-Security-Policy, and fails if the
// policy blocked anything, a page threw, a request failed, or a reference
// didn't render.
//
//   node site/src/check.ts <dir> <policy> <reference-pages-policy>
//
// The policies are the ones developer.sagamento.com serves (CI reads them
// from the live site), so the check and production can't disagree.

import { readdirSync } from "node:fs";
import { sep } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { serve, type Policies } from "./serve.ts";

const PORT = 4387;

export async function check(dir: string, policies: Policies): Promise<string[]> {
  const server = await serve(dir, PORT, policies);
  const browser = await chromium.launch();
  const problems: string[] = [];
  try {
    const context = await browser.newContext();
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
      for (const problem of found) problems.push(`${path}: ${problem}`);
      await page.close();
    }
    console.log(`checked ${pages.length} pages under: ${policies.site}\nreference pages under: ${policies.reference}`);
  } finally {
    await browser.close();
    server.close();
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
