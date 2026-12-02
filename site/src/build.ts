// Assembles developer.sagamento.com for one release (platform ADR 0089 D5;
// api-0004), from what scripts/site.sh generated:
//
//   <raw>/reference.html   Redocly's static build of the release's spec
//   <raw>/typescript/      TypeDoc over the released npm package
//   <raw>/python/          pdoc over the released wheel
//
// into <out>, laid out as the bucket is (api-0004 D1, D2):
//
//   releases/<version>/…           the release's permanent tree
//   releases/<version>/assets/     every page's scripts and styles, named by
//                                  their hash: the latest pages use them too
//   …                              the latest addresses: the same tree, plus
//                                  /releases/ and /404.html
//
// Every page goes through externalize(), so nothing in the site needs an
// inline script or style (api-0004 D4).
//
//   node site/src/build.ts --raw <dir> --spec <openapi.json> --version <v> --releases <releases.json> --out <dir>

import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { createRequire } from "node:module";
import { parseArgs } from "node:util";
import { fileURLToPath } from "node:url";
import Eleventy from "@11ty/eleventy";
import { stringify } from "yaml";
import { externalize, hash, type Asset } from "./externalize.ts";
import { patchRedoc, rewriteRedocly, vendoredRedoc } from "./redoc.ts";

const SITE = dirname(dirname(fileURLToPath(import.meta.url)));
const VERSION = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;

export interface Release {
  version: string;
  /** The day it was published, YYYY-MM-DD. */
  published: string;
}

interface Tree {
  /** Where the tree is served from: "/releases/<version>/" or "/". */
  base: string;
  latest: boolean;
}

export async function build(o: { raw: string; spec: string; version: string; releases: Release[]; out: string }): Promise<void> {
  if (!VERSION.test(o.version)) throw new Error(`not a version: ${o.version}`);
  if (!o.releases.some((r) => r.version === o.version)) throw new Error(`${o.version} isn't among the releases`);

  rmSync(o.out, { recursive: true, force: true });
  const releaseBase = `/releases/${o.version}/`;
  const assetsUrl = `${releaseBase}assets/`;
  const assetsDir = join(o.out, "releases", o.version, "assets");
  mkdirSync(assetsDir, { recursive: true });

  const writeAsset = (a: Asset): void => writeFileSync(join(assetsDir, a.name), a.body);
  const fileAsset = (body: string | Buffer, extension: string): string => {
    const name = `${hash(body)}.${extension}`;
    writeAsset({ name, body });
    return assetsUrl + name;
  };

  const theme = (file: string): string => readFileSync(join(SITE, "theme", file), "utf8");
  // Every page loads tokens.css (the site's one set of design values) and
  // type.css (its type) first, then its own layout or tool file.
  const urls = {
    tokens: fileAsset(withFont(theme("tokens.css"), fileAsset), "css"),
    type: fileAsset(theme("type.css"), "css"),
    css: fileAsset(theme("site.css"), "css"),
    bar: fileAsset(theme("bar.css"), "css"),
    typedoc: fileAsset(theme("typedoc.css"), "css"),
    pdoc: fileAsset(theme("pdoc.css"), "css"),
    redoc: fileAsset(theme("redoc.css"), "css"),
    favicon: fileAsset(theme("favicon.svg"), "svg"),
  };
  const links = (...hrefs: string[]): string => hrefs.map((href) => `<link rel="stylesheet" href="${href}">`).join("");

  const specText = readFileSync(o.spec, "utf8");
  const spec = JSON.parse(specText) as unknown;
  const specJson = fileAsset(specText, "json");
  const specYaml = stringify(spec, { lineWidth: 0 });
  const redoc = vendoredRedoc();
  const redocBundle = fileAsset(
    patchRedoc(redoc.bundle, (body, extension) => fileAsset(body, extension)),
    "js",
  );

  const releases = [...o.releases].sort((a, b) => compareVersions(b.version, a.version));

  for (const tree of [{ base: releaseBase, latest: false }, { base: "/", latest: true }] satisfies Tree[]) {
    const root = join(o.out, tree.base);

    // Our own pages.
    const pages = mkdtempSync(join(tmpdir(), "site-pages-"));
    const eleventy = new Eleventy(join(SITE, "pages"), pages, {
      configPath: join(SITE, "eleventy.config.js"),
      quietMode: true,
      config(config) {
        config.addGlobalData("site", { ...urls, version: o.version, base: tree.base, latest: tree.latest, releases });
        if (!tree.latest) {
          config.ignores.add(relative(process.cwd(), join(SITE, "pages/releases/**")));
          config.ignores.add(relative(process.cwd(), join(SITE, "pages/404.njk")));
        }
      },
    });
    await eleventy.write();
    copyPages(pages, root, { assets: assetsUrl, writeAsset });
    rmSync(pages, { recursive: true });

    const bar = barHtml(o.version, tree);
    const generated = { assets: assetsUrl, writeAsset, bodyStart: bar };
    const head = (tool: string): string => links(urls.tokens, urls.type, urls.bar, tool);

    // The REST reference: one page.
    const reference = rewriteRedocly(readFileSync(join(o.raw, "reference.html"), "utf8"), redoc.version, {
      redoc: redocBundle,
      spec: specJson,
    });
    writePage(join(root, "reference/index.html"), reference, "reference/index.html", {
      ...generated,
      inlineStyles: true,
      head: `${head(urls.redoc)}<link rel="icon" href="${urls.favicon}" type="image/svg+xml">`,
    });

    // The SDK references.
    copyPages(join(o.raw, "typescript"), join(root, "sdk/typescript/api"), { ...generated, head: head(urls.typedoc), patch: (where, body) => typedocHighlight(where, typedocFilters(where, body)) });
    copyPages(join(o.raw, "python"), join(root, "sdk/python/api"), { ...generated, head: head(urls.pdoc) });

    writeFileSync(join(root, "openapi.yaml"), specYaml);
  }
}

interface PageOptions {
  assets: string;
  writeAsset: (a: Asset) => void;
  head?: string;
  bodyStart?: string;
  inlineStyles?: boolean;
  /** Changes a file that isn't a page before it is copied, by its path in the folder. */
  patch?: (where: string, body: Buffer) => Buffer;
}

/** Copies a folder of pages, running each HTML file through externalize(). */
function copyPages(from: string, to: string, o: PageOptions): void {
  for (const file of files(from)) {
    const where = relative(from, file);
    const target = join(to, where);
    if (file.endsWith(".html")) {
      writePage(target, readFileSync(file, "utf8"), where, o);
    } else {
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, o.patch ? o.patch(where, readFileSync(file)) : readFileSync(file));
    }
  }
}

function writePage(target: string, html: string, where: string, o: PageOptions): void {
  const result = externalize(html, { assets: o.assets, where, head: o.head, bodyStart: o.bodyStart, inlineStyles: o.inlineStyles });
  for (const a of result.assets) o.writeAsset(a);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, result.html);
}

// TypeDoc's member filters write their rules into a <style> element it adds
// at run time, which the policy blocks. The same rules go into a constructed
// stylesheet instead: the CSS object model, which the policy allows. If
// TypeDoc changes how it does this, the build stops here.
const TYPEDOC_FILTER_SHEET = 'document.head.appendChild(document.createElement("style"))';
const CONSTRUCTED_SHEET =
  '(()=>{const s=new CSSStyleSheet;document.adoptedStyleSheets=[...document.adoptedStyleSheets,s];let t="";' +
  "return{dataset:{},get innerHTML(){return t},set innerHTML(v){t=v;s.replaceSync(v)}}})()";

export function typedocFilters(where: string, body: Buffer): Buffer {
  if (where !== join("assets", "main.js")) return body;
  const code = body.toString("utf8");
  const found = code.split(TYPEDOC_FILTER_SHEET).length - 1;
  if (found !== 1) throw new Error(`TypeDoc's main.js adds its filter styles ${found} times, not once: look at how it does it now`);
  return Buffer.from(code.replace(TYPEDOC_FILTER_SHEET, CONSTRUCTED_SHEET));
}

// TypeDoc colours a code block in a comment (an @example) with its own
// theme's colours, numbered hl-0, hl-1, … in highlight.css. The SDK has none
// yet; the day it has, the build stops so they get the site's code roles.
export function typedocHighlight(where: string, body: Buffer): Buffer {
  if (where === join("assets", "highlight.css") && /--(?:light|dark)-hl-\d/.test(body.toString("utf8"))) {
    throw new Error("TypeDoc now colours code blocks in its own theme (assets/highlight.css): give them tokens.css's code roles");
  }
  return body;
}

const FONT = dirname(createRequire(import.meta.url).resolve("@fontsource-variable/source-code-pro/package.json"));

/** tokens.css with the addresses of the code font and its licence, served from the site. */
export function withFont(css: string, fileAsset: (body: Buffer, extension: string) => string): string {
  const files = [
    ["source-code-pro-latin-wght-normal.woff2", join(FONT, "files/source-code-pro-latin-wght-normal.woff2"), "woff2"],
    ["source-code-pro-OFL.txt", join(FONT, "LICENSE"), "txt"],
  ];
  for (const [name, path, extension] of files) {
    const reference = `url("${name}")`;
    if (css.split(reference).length !== 2) throw new Error(`tokens.css names ${reference} other than once`);
    css = css.replace(reference, `url("${fileAsset(readFileSync(path), extension)}")`);
  }
  return css;
}

function barHtml(version: string, tree: Tree): string {
  const other = tree.latest
    ? `<a href="/releases/${version}/">This release's permanent address</a>`
    : `<a href="/">The latest release</a>`;
  return (
    `<nav class="sg-bar" aria-label="Developer site">` +
    `<a class="sg-home" href="${tree.base}">Sagamento developers</a>` +
    `<span>sagamento ${version}${tree.latest ? " (latest)" : ""}</span>` +
    other +
    `<a href="/releases/">All releases</a>` +
    `</nav>`
  );
}

function files(dir: string): string[] {
  return readdirSync(dir, { recursive: true, encoding: "utf8" })
    .map((name) => join(dir, name))
    .filter((path) => statSync(path).isFile())
    .sort();
}

export function compareVersions(a: string, b: string): number {
  const parts = (v: string): number[] => v.split("-")[0].split(".").map(Number);
  const [pa, pb] = [parts(a), parts(b)];
  for (let i = 0; i < 3; i++) if (pa[i] !== pb[i]) return pa[i] - pb[i];
  return a.localeCompare(b);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({
    options: {
      raw: { type: "string" },
      spec: { type: "string" },
      version: { type: "string" },
      releases: { type: "string" },
      out: { type: "string" },
    },
  });
  const missing = ["raw", "spec", "version", "releases", "out"].filter((k) => !values[k as keyof typeof values]);
  if (missing.length > 0) throw new Error(`missing --${missing.join(", --")}`);
  await build({
    raw: values.raw!,
    spec: values.spec!,
    version: values.version!,
    releases: JSON.parse(readFileSync(values.releases!, "utf8")) as Release[],
    out: values.out!,
  });
}
