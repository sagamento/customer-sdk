// Assembles developer.sagamento.com for one release (platform ADR 0089 D5;
// api-0004; api-0006), from the release's own files: its merged spec and
// its samples, so the pages show exactly what was released. Every page is
// our own, drawn by Eleventy from pages/ (api-0006 D2): the reference from
// src/reference.ts, the guides, the front page and /releases/. Laid out as
// the bucket is (api-0004 D1, D2):
//
//   releases/<version>/…           the release's permanent tree
//   releases/<version>/assets/     every page's scripts, styles and font,
//                                  named by their hash: the latest pages use
//                                  them too
//   …                              the latest addresses: the same tree, plus
//                                  /releases/ and /404.html
//
// No page has an inline script or style (api-0004 D4): the browser check
// (check.ts) opens each under the site's policy.
//
//   node site/src/build.ts --spec <openapi.json> --samples <samples.json> --version <v> --releases <releases.json> --out <dir>

import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { createRequire } from "node:module";
import { parseArgs } from "node:util";
import { fileURLToPath } from "node:url";
import Eleventy from "@11ty/eleventy";
import { stringify } from "yaml";
import type { Document } from "../../pipeline/src/merge.ts";
import { LANGUAGE_NAMES, LANGUAGES, reference, type Sample } from "./reference.ts";

const SITE = dirname(dirname(fileURLToPath(import.meta.url)));
/** The repository's address on GitHub, from the root package.json's repository field. */
const SOURCE = (JSON.parse(readFileSync(join(SITE, "..", "package.json"), "utf8")) as { repository: { url: string } }).repository.url.replace(/\.git$/, "");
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

/** A file's name under assets/: its content's hash, so it never changes once served. */
export function hash(body: string | Buffer): string {
  return createHash("sha256").update(body).digest("hex").slice(0, 16);
}

export async function build(o: { spec: string; samples: string; version: string; releases: Release[]; out: string }): Promise<void> {
  if (!VERSION.test(o.version)) throw new Error(`not a version: ${o.version}`);
  if (!o.releases.some((r) => r.version === o.version)) throw new Error(`${o.version} isn't among the releases`);

  rmSync(o.out, { recursive: true, force: true });
  const releaseBase = `/releases/${o.version}/`;
  const assetsUrl = `${releaseBase}assets/`;
  const assetsDir = join(o.out, "releases", o.version, "assets");
  mkdirSync(assetsDir, { recursive: true });
  const fileAsset = (body: string | Buffer, extension: string): string => {
    const name = `${hash(body)}.${extension}`;
    writeFileSync(join(assetsDir, name), body);
    return assetsUrl + name;
  };

  const theme = (file: string): string => readFileSync(join(SITE, "theme", file), "utf8");
  // Every page loads tokens.css (the site's one set of design values), then
  // type.css (its type) and site.css (its layout), and the language switch.
  const urls = {
    tokens: fileAsset(withFont(theme("tokens.css"), fileAsset), "css"),
    type: fileAsset(theme("type.css"), "css"),
    css: fileAsset(theme("site.css"), "css"),
    language: fileAsset(theme("language.js"), "js"),
    favicon: fileAsset(theme("favicon.svg"), "svg"),
  };

  const spec = JSON.parse(readFileSync(o.spec, "utf8")) as Document;
  const samples = JSON.parse(readFileSync(o.samples, "utf8")) as Sample[];
  const content = reference(spec, samples);
  const languages = LANGUAGES.map((id) => ({ id, name: LANGUAGE_NAMES[id] }));
  const releases = [...o.releases].sort((a, b) => compareVersions(b.version, a.version));

  for (const tree of [{ base: releaseBase, latest: false }, { base: "/", latest: true }] satisfies Tree[]) {
    const root = join(o.out, tree.base);
    const pages = mkdtempSync(join(tmpdir(), "site-pages-"));
    const eleventy = new Eleventy(join(SITE, "pages"), pages, {
      configPath: join(SITE, "eleventy.config.js"),
      quietMode: true,
      config(config) {
        config.addGlobalData("site", {
          ...urls,
          source: SOURCE,
          version: o.version,
          base: tree.base,
          latest: tree.latest,
          releases,
          languages,
          languageNames: LANGUAGE_NAMES,
        });
        config.addGlobalData("reference", content);
        if (!tree.latest) {
          config.ignores.add(relative(process.cwd(), join(SITE, "pages/releases/**")));
          config.ignores.add(relative(process.cwd(), join(SITE, "pages/404.njk")));
        }
      },
    });
    await eleventy.write();
    mkdirSync(root, { recursive: true });
    cpSync(pages, root, { recursive: true });
    rmSync(pages, { recursive: true });
    writeFileSync(join(root, "openapi.yaml"), stringify(spec, { lineWidth: 0 }));
  }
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

export function compareVersions(a: string, b: string): number {
  const parts = (v: string): number[] => v.split("-")[0].split(".").map(Number);
  const [pa, pb] = [parts(a), parts(b)];
  for (let i = 0; i < 3; i++) if (pa[i] !== pb[i]) return pa[i] - pb[i];
  return a.localeCompare(b);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({
    options: {
      spec: { type: "string" },
      samples: { type: "string" },
      version: { type: "string" },
      releases: { type: "string" },
      out: { type: "string" },
    },
  });
  const missing = ["spec", "samples", "version", "releases", "out"].filter((k) => !values[k as keyof typeof values]);
  if (missing.length > 0) throw new Error(`missing --${missing.join(", --")}`);
  await build({
    spec: values.spec!,
    samples: values.samples!,
    version: values.version!,
    releases: JSON.parse(readFileSync(values.releases!, "utf8")) as Release[],
    out: values.out!,
  });
}
