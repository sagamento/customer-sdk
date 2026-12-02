// The samples (platform-api api-0006 D5): written from the team's examples,
// and the curl check that holds each one to the spec.

import { readFileSync } from "node:fs";
import { resources, type Group, type Operation } from "@sagamento/api-conventions";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { merge, openApi, type Document } from "../src/merge.ts";
import { checkCurl, readCurl, samples } from "../src/samples.ts";

const books = parse(readFileSync(new URL("./fixtures/libraries.yaml", import.meta.url), "utf8")) as Document;
const doc = merge([{ stack: "books", key: "books.yaml", sha256: "0".repeat(64), document: books }]);
const { samples: all, python: calls } = samples(doc);
const sample = (id: string) => all.find((s) => s.operationId === id)!;
const ops = new Map<string, Operation>();
(function walk(group: Group) {
  for (const op of group.operations) ops.set(op.operationId, op);
  group.children.forEach(walk);
})(resources(openApi(doc)));
const op = (id: string) => ops.get(id)!;

describe("the samples", () => {
  it("cover every operation", () => {
    expect(all.map((s) => s.operationId).sort()).toEqual([...ops.keys()].sort());
  });

  it("read the token from SAGAMENTO_TOKEN in every language", () => {
    for (const s of all) {
      expect(s.typescript).toContain("new Sagamento({ token: process.env.SAGAMENTO_TOKEN! })");
      expect(s.javascript).toContain("new Sagamento({ token: process.env.SAGAMENTO_TOKEN })");
      expect(s.curl).toContain('-H "Authorization: Bearer $SAGAMENTO_TOKEN"');
    }
  });

  it("name the SDK's types in TypeScript, and none in JavaScript", () => {
    const s = sample("updateLibrary");
    expect(s.typescript).toContain('import { Sagamento, type Library, type LibraryChanges } from "sagamento";');
    expect(s.typescript).toMatch(/\nconst libraryChanges: LibraryChanges = \{\n  name: "Harbour Library North",\n\};\n/);
    expect(s.typescript).toMatch(/const library: Library = await api\.libraries\.update\("[^"]+", libraryChanges\);/);
    expect(s.javascript).toContain('import { Sagamento } from "sagamento";');
    expect(s.javascript).toMatch(/const library = await api\.libraries\.update\("[^"]+", \{\n  name: "Harbour Library North",\n\}\);/);
    for (const x of all) expect(x.javascript).not.toMatch(/\btype |: [A-Z]\w* =|TOKEN!/);
  });

  it("walk every result of a list, and leave the paging to the SDK", () => {
    const s = sample("listLibraryBooks");
    expect(s.typescript).toMatch(/for await \(const book of api\.libraries\.books\.list\("[^"]+"\)\) \{/);
    expect(calls.find((c) => c.operationId === "listLibraryBooks")).toMatchObject({
      chain: "api.libraries.books",
      verb: "list",
      path: ["0193a5e2-4b1c-7d2e-8f3a-1b2c3d4e5f60"],
      query: [],
      bodyType: null,
      result: "book",
    });
    expect(s.curl).not.toContain("cursor");
  });

  it("hand the Python writer each body as the team's JSON, with its type's name", () => {
    expect(calls.find((c) => c.operationId === "updateLibrary")).toMatchObject({
      bodyType: "LibraryChanges",
      body: { name: "Harbour Library North" },
      result: "library",
    });
  });

  it("send a PATCH's named example, and a new Idempotency-Key from curl", () => {
    const s = sample("updateLibrary");
    expect(readCurl(s.curl).body).toEqual({ name: "Harbour Library North" });
    expect(s.curl).toContain('-H "Idempotency-Key: \\"$(uuidgen)\\""');
  });

  it("keep the spec, every curl one", () => {
    for (const s of all) expect(checkCurl(doc, op(s.operationId), s.curl)).toEqual([]);
  });
});

describe("the curl check", () => {
  const create = sample("createBook").curl;

  it("refuses the wrong method or address", () => {
    expect(checkCurl(doc, op("createBook"), create.replace("-X POST", "-X PUT"))).toContain("sends PUT, not POST");
    expect(checkCurl(doc, op("createBook"), create.replace("/v1/books", "/v1/book"))).toContain(
      "goes to /v1/book, which isn't /v1/books",
    );
  });

  it("refuses a sample that doesn't sign in, or sends no new Idempotency-Key", () => {
    expect(checkCurl(doc, op("createBook"), create.replace("$SAGAMENTO_TOKEN", "abc"))).toContain("doesn't sign in with $SAGAMENTO_TOKEN");
    expect(checkCurl(doc, op("createBook"), create.replace(/ \\\n {2}-H "Idempotency-Key[^\n]*/, ""))).toContain("sends no new Idempotency-Key");
  });

  it("refuses a body the request schema doesn't allow", () => {
    const broken = create.replace('"isbn": "9788700000011"', '"isbn": 7');
    expect(checkCurl(doc, op("createBook"), broken)).toEqual([expect.stringMatching(/^its body isn't valid against the request schema: .*isbn must be string/)]);
  });
});
