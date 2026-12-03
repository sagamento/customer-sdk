import { mkdtempSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { merge, type Document } from "../../pipeline/src/merge.ts";
import { samples as makeSamples } from "../../pipeline/src/samples.ts";
import { compareVersions, withFont } from "../src/build.ts";
import { fence, guideCode } from "../src/fences.ts";
import { highlight } from "../src/highlight.ts";
import { describe as typeOf, reference, type Sample } from "../src/reference.ts";
import { plan } from "../src/upload.ts";

// The test API (pipeline/test/fixtures), and its samples as samples.sh
// writes them; the Python ones are written by a script, so a stand-in.
const fixture = parse(readFileSync(new URL("../../pipeline/test/fixtures/libraries.yaml", import.meta.url), "utf8")) as Document;
const doc = merge([{ stack: "books", key: "books.yaml", sha256: "0".repeat(64), document: fixture }]);
const samples: Sample[] = makeSamples(doc).samples.map((s) => ({ ...s, python: `# ${s.operationId}\n` }));
const page = reference(doc, samples);
const method = (id: string) => page.sections.flatMap((s) => s.methods).find((m) => m.id === id)!;

describe("the reference", () => {
  it("has a section for each resource, each object once, and every method", () => {
    expect(page.sections.map((s) => [s.id, s.title])).toEqual([
      ["books", "Books"],
      ["libraries", "Libraries"],
      ["me", "Me"],
    ]);
    expect(page.sections.flatMap((s) => s.objects.map((o) => [o.id, o.title]))).toEqual([
      ["book-object", "The Book object"],
      ["library-object", "The Library object"],
    ]);
    expect(page.sections.flatMap((s) => s.methods).length).toBe(samples.length);
  });

  it("names each method by the rule, and anchors it by its address", () => {
    const m = method("libraries-books-list");
    expect(m.title).toBe(m.title.charAt(0).toUpperCase() + m.title.slice(1));
    expect([m.method, m.path]).toEqual(["GET", "/v1/libraries/{libraryId}/books"]);
  });

  it("gives each field its name and type in every language", () => {
    const update = method("libraries-update");
    const name = update.body.find((f) => f.name.typescript === "name")!;
    expect(name.type).toEqual({ typescript: "string", javascript: "string", python: "str", curl: "string" });
    const id = update.pathParameters[0]!;
    expect(id.name).toEqual({ typescript: "libraryId", javascript: "libraryId", python: "library_id", curl: "libraryId" });
    expect(id.type.python).toBe("str | UUID");
  });

  it("lists each method's errors from api-conventions' one list, with what each means", () => {
    const errors = method("libraries-update").errors;
    expect(errors.map((e) => e.code)).toContain("not-found");
    const notFound = errors.find((e) => e.code === "not-found")!;
    expect(notFound).toMatchObject({ status: 404, title: "Not found" });
    expect(notFound.description).toMatch(/\.$/);
  });

  it("says the SDK sends the Idempotency-Key, and curl must", () => {
    expect(method("libraries-update").headers).toEqual([expect.objectContaining({ sdkSends: true })]);
  });

  it("points a method at the object it returns", () => {
    expect(method("libraries-get").returns.object).toEqual({ title: "Library", id: "library-object" });
    expect(method("libraries-books-list").returns).toMatchObject({ list: true, object: { title: "Book", id: "book-object" } });
  });

  it("colours every language's sample", () => {
    const m = method("libraries-update");
    expect(m.samples.typescript).toContain('<span class="hljs-keyword">const</span>');
    expect(m.samples.javascript).toContain('<span class="hljs-keyword">const</span>');
    expect(m.samples.curl).toContain("curl");
  });

  it("stops when the samples don't match the spec", () => {
    expect(() => reference(doc, samples.slice(1))).toThrow("has no samples");
  });
});

describe("a field's type", () => {
  const schemas = { Address: { type: "object", properties: { street: { type: "string" } } }, Code: { type: "string", description: "A code." } };

  it("is the named object, or what a named value is", () => {
    expect(typeOf({ $ref: "#/components/schemas/Address" }, schemas).type).toEqual({ typescript: "Address", javascript: "Address", python: "Address", curl: "object" });
    expect(typeOf({ $ref: "#/components/schemas/Code" }, schemas)).toMatchObject({ type: { python: "str" }, description: "A code." });
  });

  it("can be null, in each language's words", () => {
    const t = typeOf({ anyOf: [{ $ref: "#/components/schemas/Address" }, { type: "null" }] }, schemas).type;
    expect(t).toEqual({ typescript: "Address | null", javascript: "Address | null", python: "Address | None", curl: "object or null" });
    expect(typeOf({ type: ["integer", "null"] }, schemas).type.python).toBe("int | None");
  });

  it("is a UUID in Python where the string is one, and a list of its items", () => {
    expect(typeOf({ type: "string", format: "uuid" }, schemas).type.python).toBe("UUID");
    expect(typeOf({ type: "array", items: { $ref: "#/components/schemas/Address" } }, schemas).type).toEqual({
      typescript: "Address[]",
      javascript: "Address[]",
      python: "list[Address]",
      curl: "array of object",
    });
  });
});

describe("the guides' code blocks", () => {
  it("show for the languages they name", () => {
    expect(fence("typescript")).toEqual({ grammar: "typescript", languages: ["typescript"] });
    expect(fence("curl")).toEqual({ grammar: "bash", languages: ["curl"] });
    expect(fence("sh typescript javascript")).toEqual({ grammar: "bash", languages: ["typescript", "javascript"] });
    expect(fence("json")).toEqual({ grammar: "json", languages: [] });
  });

  it("stop at a language the site doesn't know", () => {
    expect(() => fence("ruby")).toThrow("name one of");
    expect(() => fence("sh rust")).toThrow("rust isn't one of");
  });

  it("are read back out of the guides, for the release to check", () => {
    const code = guideCode(join(import.meta.dirname, "..", "pages", "guides"));
    expect(code.map((c) => c.file)).toContain("guide_sign_in_1.ts");
    expect(code.map((c) => c.file)).toContain("guide_errors_1.py");
    expect(code.every((c) => ["typescript", "javascript", "python"].includes(c.language))).toBe(true);
  });

  it("name no team's resource: the guides are the SDK's own", () => {
    const guides = join(import.meta.dirname, "..", "pages", "guides");
    const text = readdirSync(guides, { recursive: true, encoding: "utf8" })
      .filter((f) => f.endsWith(".md"))
      .map((f) => readFileSync(join(guides, f), "utf8"))
      .join("\n");
    expect(text).not.toMatch(/\bapi\.(?!sagamento\.com)[a-z]+\./);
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

