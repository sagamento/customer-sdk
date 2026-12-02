import { mkdtempSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { compareVersions, typedocFilters, typedocHighlight, withFont } from "../src/build.ts";
import { highlight } from "../src/highlight.ts";
import { externalize, hash } from "../src/externalize.ts";
import { patchRedoc, rewriteRedocly } from "../src/redoc.ts";
import { plan } from "../src/upload.ts";

const page = (head: string, body: string): string => `<!DOCTYPE html><html><head>${head}</head><body>${body}</body></html>`;
const options = { assets: "/releases/1.2.3/assets/", where: "test.html" };

describe("externalize", () => {
  it("moves an inline script to a file, loaded from the same place", () => {
    const code = "document.body.dataset.ready = 'yes';";
    const result = externalize(page("", `<p>a</p><script>${code}</script><p>b</p>`), options);
    expect(result.assets).toEqual([{ name: `${hash(code)}.js`, body: code }]);
    expect(result.html).toContain(`<p>a</p><script src="/releases/1.2.3/assets/${hash(code)}.js"></script><p>b</p>`);
  });

  it("keeps a module script a module", () => {
    const result = externalize(page("", `<script type="module">import "./x.js";</script>`), options);
    expect(result.html).toMatch(/<script type="module" src="\/releases\/1\.2\.3\/assets\/[0-9a-f]{16}\.js"><\/script>/);
  });

  it("moves a <style> to a linked file", () => {
    const css = "body { margin: 0 }";
    const result = externalize(page(`<style>${css}</style>`, ""), options);
    expect(result.assets).toEqual([{ name: `${hash(css)}.css`, body: css }]);
    expect(result.html).toContain(`<link rel="stylesheet" href="/releases/1.2.3/assets/${hash(css)}.css">`);
    expect(result.html).not.toContain("<style");
  });

  it("turns style attributes into classes, with one rule each", () => {
    const result = externalize(page("", `<div class="a" style="color: red"></div><span style="color: red"></span>`), options);
    const className = `sa-${hash("color: red")}`;
    expect(result.html).toContain(`<div class="a ${className}"></div><span class="${className}"></span>`);
    expect(result.assets.map((a) => a.body)).toContain(`.${className}{color: red}\n`);
  });

  it("leaves a page with nothing inline as it was, apart from what it adds", () => {
    const result = externalize(page(`<link rel="stylesheet" href="/a.css">`, `<script src="/a.js"></script>`), {
      ...options,
      head: `<link rel="stylesheet" href="/bar.css">`,
      bodyStart: `<nav class="sg-bar"></nav>`,
    });
    expect(result.assets).toEqual([]);
    expect(result.html).toBe(
      page(`<link rel="stylesheet" href="/a.css"><link rel="stylesheet" href="/bar.css">`, `<nav class="sg-bar"></nav><script src="/a.js"></script>`),
    );
  });

  it.each([
    [`<button onclick="go()">x</button>`, "event handler"],
    [`<a href="javascript:go()">x</a>`, "javascript:"],
    [`<script src="https://cdn.example.com/x.js"></script>`, "another site"],
    [`<link rel="stylesheet" href="//cdn.example.com/x.css">`, "another site"],
    [`<img src="https://example.com/x.png">`, "another site"],
    [`<iframe src="/x.html"></iframe>`, "no frames"],
  ])("stops at what the policy would block: %s", (body, reason) => {
    expect(() => externalize(page("", body), options)).toThrow(reason);
  });

  it("allows links to other sites, and images from the page's own", () => {
    expect(() => externalize(page("", `<a href="https://github.com/">x</a><img src="/x.png"><img src="data:image/png;base64,AA==">`), options)).not.toThrow();
  });
});

describe("rewriteRedocly", () => {
  const cdn = "https://cdn.redocly.com/redoc/v3.2.0/bundles/redoc.standalone.js";
  const built = (version = "3.2.0", options = `{"skipBundle":true,"disableTelemetry":false}`): string =>
    page(
      `<link rel="modulepreload" href="https://cdn.redocly.com/redoc/v${version}/bundles/redoc.standalone.js" integrity="sha384-x" crossorigin="anonymous">`,
      `<div id="redoc"></div>
      <script type="module">
        import { hydrate } from "https://cdn.redocly.com/redoc/v${version}/bundles/redoc.standalone.js";
        const __redoc_definition = {"openapi":"3.1.1","paths":{"/a":{"get":{"description":"a; b"}}}};
        const __redoc_options = ${options};
        hydrate(__redoc_definition, __redoc_options, document.getElementById('redoc'));
      </script>`,
    );
  const urls = { redoc: "/assets/redoc.js", spec: "/assets/spec.json" };

  it("loads Redoc and the spec from the site, with telemetry off", () => {
    const html = rewriteRedocly(built(), "3.2.0", urls);
    expect(html).not.toContain(cdn);
    expect(html).not.toContain("modulepreload");
    expect(html).not.toContain("__redoc_definition");
    expect(html).toContain(`import { hydrate } from "/assets/redoc.js";`);
    expect(html).toContain(`fetch("/assets/spec.json")`);
    expect(html).toContain(`{"skipBundle":true,"disableTelemetry":true}`);
  });

  it("stops when the CLI built the page for another Redoc", () => {
    expect(() => rewriteRedocly(built("3.3.0"), "3.2.0", urls)).toThrow("pin the npm package redoc");
  });

  it("stops at options it doesn't know", () => {
    expect(() => rewriteRedocly(built("3.2.0", `{"skipBundle":true,"trackingId":"x"}`), "3.2.0", urls)).toThrow("trackingId");
  });

  it("stops when the script has another shape", () => {
    expect(() => rewriteRedocly(built().replace("hydrate(__redoc_definition", "init(__redoc_definition"), "3.2.0", urls)).toThrow("doesn't start Redoc");
  });
});

describe("plan", () => {
  const site = (): string => {
    const dir = mkdtempSync(join(tmpdir(), "site-"));
    for (const file of [
      "index.html",
      "404.html",
      "openapi.yaml",
      "releases/index.html",
      "reference/index.html",
      "releases/1.2.3/index.html",
      "releases/1.2.3/reference/index.html",
      "releases/1.2.3/assets/aaaa.js",
    ]) {
      mkdirSync(join(dir, file, ".."), { recursive: true });
      writeFileSync(join(dir, file), file);
    }
    return dir;
  };

  it("uploads assets, then the release's pages, then its home page, then the latest addresses", () => {
    const batches = plan(site(), "1.2.3", false).map((batch) => batch.map((u) => `${u.key}${u.createOnly ? " (create)" : ""}`));
    expect(batches).toEqual([
      ["releases/1.2.3/assets/aaaa.js (create)"],
      ["releases/1.2.3/reference/index.html (create)"],
      ["releases/1.2.3/index.html (create)"],
      ["404.html", "index.html", "openapi.yaml", "reference/index.html", "releases/index.html"],
    ]);
  });

  it("leaves a complete release's pages alone, but still adds its assets", () => {
    const batches = plan(site(), "1.2.3", true).map((batch) => batch.map((u) => u.key));
    expect(batches).toEqual([["releases/1.2.3/assets/aaaa.js"], ["404.html", "index.html", "openapi.yaml", "reference/index.html", "releases/index.html"]]);
  });

  it("caches a release for a year and the latest addresses briefly", () => {
    const [assets, , , latest] = plan(site(), "1.2.3", false);
    expect(assets[0].cacheControl).toBe("public, max-age=31536000, immutable");
    expect(latest[0].cacheControl).toBe("public, max-age=300");
  });

  it("refuses a build holding another release's files", () => {
    const dir = site();
    mkdirSync(join(dir, "releases/1.0.0"), { recursive: true });
    writeFileSync(join(dir, "releases/1.0.0/index.html"), "x");
    expect(() => plan(dir, "1.2.3", false)).toThrow("another release");
  });
});

describe("compareVersions", () => {
  it("orders by number, not text", () => {
    expect(["0.10.0", "0.2.0", "1.0.0", "0.9.1"].sort(compareVersions)).toEqual(["0.2.0", "0.9.1", "0.10.0", "1.0.0"]);
  });
});

describe("patchRedoc", () => {
  const font = Buffer.from("wOFF font").toString("base64");
  const bundle =
    "a();function l2({full:e=!1}){let[t,n]=(0,z.useState)(!1);return t?(0,B.jsx)(`img`,{alt:`redocly logo`,onError:()=>n(!1)," +
    "src:e?`https://cdn.redoc.ly/redoc/logo-mini-full.svg`:`https://cdn.redoc.ly/redoc/logo-mini.svg`}):null}b();" +
    "function RFe(){let e=globalThis;try{return e._factory??=Function(LFe),!0}catch{return!1}}" +
    `const css=\`@font-face{src:url('data:application/font-woff;base64,${font}') format('woff');}\`;`;

  it("removes the logo and the worker test, and serves the font from the site", () => {
    const fonts: Buffer[] = [];
    const patched = patchRedoc(bundle, (body) => {
      fonts.push(body);
      return "/assets/font.woff";
    });
    expect(patched).toContain("function l2(){return null}b();");
    expect(patched).toContain("try{return!1}catch");
    expect(patched).toContain("url(/assets/font.woff) format('woff')");
    expect(patched).not.toMatch(/cdn\.redoc\.ly|Function\(|data:/);
    expect(fonts.map(String)).toEqual(["wOFF font"]);
  });

  it("stops when a patch no longer matches", () => {
    expect(() => patchRedoc(bundle.replace("_factory", "_worker"), () => "x")).toThrow("worker test");
    expect(() => patchRedoc(bundle.replace("{full:e=!1}", "{full:t=!1}"), () => "x")).toThrow("logo");
  });
});

describe("typedocFilters", () => {
  const main = Buffer.from('var be=document.head.appendChild(document.createElement("style"));be.dataset.for="filters";');

  it("gives TypeDoc's filters a constructed stylesheet", () => {
    const patched = String(typedocFilters("assets/main.js", main));
    expect(patched).toContain("new CSSStyleSheet");
    expect(patched).not.toContain('createElement("style")');
  });

  it("leaves other files alone, and stops when TypeDoc changes", () => {
    expect(typedocFilters("assets/search.js", main)).toBe(main);
    expect(() => typedocFilters("assets/main.js", Buffer.from("var be=1;"))).toThrow("0 times");
  });
});

describe("the site's stylesheets", () => {
  const theme = join(import.meta.dirname, "..", "theme");
  const sheets = readdirSync(theme, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".css"));
  // A value of its own in any file but tokens.css: a colour, a font stack or a size of text.
  const own = [
    /#[0-9a-f]{3,8}\b/i,
    /\b(?:rgb|rgba|hsl|hsla)\(/i,
    /font-family:(?!\s*var\()/i,
    /font-size:(?!\s*(?:var\(|inherit\b))/i,
    /line-height:(?!\s*(?:var\(|inherit\b))/i,
    /font-weight:(?!\s*var\()/i,
  ];

  it("has the one set of values, in tokens.css", () => {
    expect(sheets).toContain("tokens.css");
  });

  it.each(sheets.filter((f) => f !== "tokens.css"))("%s uses only tokens.css's values", (file) => {
    const css = readFileSync(join(theme, file), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
    const found = own.filter((pattern) => pattern.test(css)).map(String);
    expect(found).toEqual([]);
  });
});

describe("highlight", () => {
  it("marks tokens, and the punctuation highlight.js leaves plain", () => {
    const html = highlight('const a: Array<string> = f("x", 1);', "ts");
    expect(html).toContain('<span class="hljs-keyword">const</span>');
    expect(html).toContain('<span class="hljs-string">&quot;x&quot;</span>');
    expect(html).toContain('<span class="hljs-number">1</span>');
    expect(html).toContain('<span class="hljs-punctuation">&lt;</span>');
    expect(html).not.toMatch(/&(?:lt|quot)<\/span>|<span class="hljs-punctuation">;<\/span>[a-z]/);
  });

  it("leaves a shell command's punctuation as text", () => {
    expect(highlight("npm install sagamento@0.1.0", "sh")).toBe("npm install sagamento@0.1.0");
  });

  it("stops at a code block in a language it doesn't know", () => {
    expect(() => highlight("x", "cobol")).toThrow("cobol");
    expect(() => highlight("x", "")).toThrow("no language");
  });
});

describe("withFont", () => {
  const css = '@font-face { src: url("source-code-pro-latin-wght-normal.woff2") } /* url("source-code-pro-OFL.txt") */';

  it("serves the font and its licence from the site", () => {
    const served: string[] = [];
    const out = withFont(css, (_, extension) => {
      served.push(extension);
      return `/assets/x.${extension}`;
    });
    expect(served).toEqual(["woff2", "txt"]);
    expect(out).toBe('@font-face { src: url("/assets/x.woff2") } /* url("/assets/x.txt") */');
  });

  it("stops when tokens.css doesn't name them once", () => {
    expect(() => withFont("", () => "x")).toThrow("other than once");
  });
});

describe("typedocHighlight", () => {
  it("stops when TypeDoc colours code blocks in its own theme", () => {
    expect(() => typedocHighlight("assets/highlight.css", Buffer.from(":root { --light-hl-0: #795E26; }"))).toThrow("code roles");
    expect(String(typedocHighlight("assets/highlight.css", Buffer.from(":root { --light-code-background: #FFF; }")))).toContain("code-background");
  });
});
