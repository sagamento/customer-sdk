// Redocly's static build (`redocly build-docs`) renders the reference into
// the page, then has Redoc take it over in the browser. As built, the page
// loads Redoc from Redocly's CDN, embeds the spec in an inline script, and
// turns Redoc's telemetry on. This rewrites that one script (api-0004 D4):
//
//   * Redoc comes from the pinned npm package `redoc`, served from the site.
//     Its version must be the one the CLI built the page for, or this stops.
//   * The spec is a file of its own, fetched by the page.
//   * Telemetry is off: the site sends nothing anywhere.
//
// Everything else inline (a small theme script, the styles) is left to
// externalize(), like every other generated page. If Redocly changes the
// script's shape, this stops rather than guess.
//
// patchRedoc() changes the vendored bundle itself, so Redoc tries nothing
// the policy blocks (the project owner chose this on 2026-12-01): it shows
// no Redocly logo from Redocly's CDN, its search doesn't test for a worker
// with Function() (it then runs without one, as it does when the test
// fails), and its icon font is a file on the site, not a data: URL. Each
// change must match exactly once, or the build stops: a Redoc upgrade is
// checked again by hand.

import { createRequire } from "node:module";
import { fontsToFiles } from "./externalize.ts";
import { readFileSync } from "node:fs";

const require = createRequire(import.meta.url);

/** The vendored Redoc: its version and its browser bundle (an ES module). */
export function vendoredRedoc(): { version: string; bundle: string } {
  const packageJson = require.resolve("redoc/package.json");
  const { version } = JSON.parse(readFileSync(packageJson, "utf8")) as { version: string };
  const bundle = readFileSync(require.resolve("redoc/bundles/redoc.standalone.js"), "utf8");
  return { version, bundle };
}

export interface RedocUrls {
  /** Where the vendored bundle is served. */
  redoc: string;
  /** Where the spec is served, as JSON. */
  spec: string;
}

const ALLOWED_OPTIONS = new Set(["skipBundle", "disableTelemetry"]);

export function rewriteRedocly(html: string, redocVersion: string, urls: RedocUrls): string {
  const cdn = `https://cdn.redocly.com/redoc/v${redocVersion}/bundles/redoc.standalone.js`;

  const preload = /<link rel="modulepreload" href="([^"]+)"[^>]*>\s*/g;
  const preloads = [...html.matchAll(preload)];
  if (preloads.length !== 1 || preloads[0][1] !== cdn) {
    const found = preloads.map((m) => m[1]).join(", ") || "none";
    throw new Error(`Redocly's page preloads ${found}, not Redoc ${redocVersion} (${cdn}): pin the npm package redoc to the version the CLI uses`);
  }
  html = html.replace(preload, "");

  const script = /<script type="module">\s*import \{ hydrate \} from "([^"]+)";\s*const __redoc_definition = [\s\S]*?;\s*const __redoc_options = (\{[^\n]*\});\s*hydrate\(__redoc_definition, __redoc_options, document\.getElementById\('redoc'\)\);\s*<\/script>/;
  const match = html.match(script);
  if (!match) throw new Error("Redocly's page doesn't start Redoc the way this rewrite expects: look at what build-docs writes now");
  if (match[1] !== cdn) throw new Error(`Redocly's page imports ${match[1]}, not ${cdn}`);

  const options = JSON.parse(match[2]) as Record<string, unknown>;
  const unknown = Object.keys(options).filter((key) => !ALLOWED_OPTIONS.has(key));
  if (unknown.length > 0) throw new Error(`Redocly's page sets options this rewrite doesn't know: ${unknown.join(", ")}`);
  options.disableTelemetry = true;

  const start = [
    `import { hydrate } from ${JSON.stringify(urls.redoc)};`,
    `const response = await fetch(${JSON.stringify(urls.spec)});`,
    `if (!response.ok) throw new Error(\`The API spec didn't load: \${response.status}\`);`,
    `hydrate(await response.json(), ${JSON.stringify(options)}, document.getElementById("redoc"));`,
    "",
  ].join("\n");
  return html.replace(script, () => `<script type="module">${start}</script>`);
}

interface Patch {
  what: string;
  find: RegExp;
  replace: string;
}

const PATCHES: Patch[] = [
  {
    what: "the Redocly logo, from cdn.redoc.ly",
    find: /function ([\w$]+)\(\{full:e=!1\}\)\{[^]*?`https:\/\/cdn\.redoc\.ly\/redoc\/logo-mini\.svg`\}\):null\}/g,
    replace: "function $1(){return null}",
  },
  {
    what: "the search's worker test, with Function()",
    find: /return ([\w$]+)\._factory\?\?=Function\([\w$]+\),!0/g,
    replace: "return!1",
  },
];

/** The vendored bundle, changed so it tries nothing the policy blocks. */
export function patchRedoc(bundle: string, fontFile: (body: Buffer, extension: "woff" | "woff2") => string): string {
  for (const patch of PATCHES) {
    const found = bundle.match(patch.find)?.length ?? 0;
    if (found !== 1) throw new Error(`Redoc's bundle has ${patch.what} ${found} times, not once: look at the new Redoc`);
    bundle = bundle.replace(patch.find, patch.replace);
  }
  let fonts = 0;
  bundle = fontsToFiles(bundle, (body, extension) => {
    fonts++;
    return fontFile(body, extension);
  });
  if (fonts !== 1) throw new Error(`Redoc's bundle embeds ${fonts} fonts, not one: look at the new Redoc`);
  if (/https?:\/\/cdn\.redoc\.ly/.test(bundle)) throw new Error("Redoc's bundle still loads something from cdn.redoc.ly");
  return bundle;
}
