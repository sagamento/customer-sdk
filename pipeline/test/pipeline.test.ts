// The merge (D11), the SDK's shape from the naming rule (D13; the rule
// itself is tested in @sagamento/api-conventions) and the pointer checks (D2).

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { fromBytes, pointer } from "../src/live-specs.ts";
import { merge, openApi, stamp, UNRELEASED, type Document, type LiveSpec } from "../src/merge.ts";
import { emitPythonModels } from "../src/emit-python.ts";
import { emitTypeScript, emitTypeScriptTypes } from "../src/emit-typescript.ts";
import { dotted, pageSchema, requiredComponents, resources, type Group } from "@sagamento/api-conventions";
import { dataTypes } from "../src/types.ts";

const books = parse(readFileSync(new URL("./fixtures/libraries.yaml", import.meta.url), "utf8")) as Document;

function spec(stack: string, document: Document): LiveSpec {
  return { stack, key: `${stack}.yaml`, sha256: "0".repeat(64), document };
}

function minimal(paths: Record<string, unknown>, components: Record<string, unknown> = {}): Document {
  return { openapi: "3.1.1", info: { title: "t", version: "1" }, servers: [{ url: "https://api.sagamento.com" }], paths, components } as Document;
}

const ok = (schema: unknown = { type: "object" }) => ({ "200": { description: "ok", content: { "application/json": { schema } } } });
const page = { type: "object", properties: { items: { type: "array" }, nextCursor: { type: ["string", "null"] } } };
const cursor = { name: "cursor", in: "query", schema: { type: "string", format: "uuid" } };
const id = (name: string) => ({ name, in: "path", required: true, schema: { type: "string", format: "uuid" } });

function shape(group: Group): string[] {
  return [
    ...group.operations.map((op) => `${dotted(group)}.${op.verb}(${op.pathParams.map((p) => p.name).join(", ")})`),
    ...group.children.flatMap(shape),
  ];
}

describe("merge", () => {
  it("takes every path and shares identical components", () => {
    const a = minimal({ "/v1/a": { get: { operationId: "listA", parameters: [cursor], responses: ok(page) } } }, { schemas: { Name: { type: "string" } } });
    const b = minimal({ "/v1/b": { get: { operationId: "listB", parameters: [cursor], responses: ok(page) } } }, { schemas: { Name: { type: "string" } } });
    const merged = merge([spec("b", b), spec("a", a)]);
    expect(Object.keys(merged.paths as object)).toEqual(["/v1/a", "/v1/b"]);
    expect((merged.components as { schemas: object }).schemas).toEqual({ Name: { type: "string" } });
  });

  it("stops on a name two specs define differently, naming both", () => {
    const a = minimal({}, { schemas: { Name: { type: "string" } } });
    const b = minimal({}, { schemas: { Name: { type: "string", maxLength: 9 } } });
    expect(() => merge([spec("a", a), spec("b", b)])).toThrow("components/schemas/Name differs between a and b");
  });

  it("takes the shared types from api-conventions, never from a service's document", () => {
    const problem = (content: string) => ({
      "404": { description: "Not Found", content: { "application/problem+json": { schema: { $ref: "#/components/schemas/Problem" } } } },
      default: { description: content },
    });
    const a = minimal(
      { "/v1/books": { get: { operationId: "listBooks", parameters: [cursor], responses: { ...ok({ $ref: "#/components/schemas/BookPage" }), ...problem("a") } } } },
      { schemas: { Book: { type: "object" }, BookPage: { type: "object", description: "a's page" }, Problem: { type: "object", description: "a's copy" } } },
    );
    const b = minimal(
      { "/v1/shelves": { get: { operationId: "getShelf", responses: { ...ok(), ...problem("b") } } } },
      { schemas: { Problem: { type: "string", description: "b's copy" } } },
    );
    const schemas = (merge([spec("a", a), spec("b", b)]).components as { schemas: Record<string, unknown> }).schemas;
    const shared = requiredComponents({ paths: { x: { $ref: "#/components/schemas/Problem" } }, components: { schemas: { Book: {} } } }).schemas!;
    expect(schemas.Problem).toEqual(shared.Problem);
    expect(schemas.BookPage).toEqual(pageSchema("Book"));
    expect(schemas.Book).toEqual({ type: "object" });
  });

  it("stops on a path two specs both claim", () => {
    const a = minimal({ "/v1/a": {} });
    expect(() => merge([spec("x", a), spec("y", a)])).toThrow("/v1/a is in both x and y");
  });

  it("unions each spec's scopes on the shared sign-in", () => {
    const scheme = (scopes: Record<string, string>) => ({
      securitySchemes: { signedIn: { type: "oauth2", flows: { authorizationCode: { authorizationUrl: "u", tokenUrl: "t", scopes } } } },
    });
    const merged = merge([spec("a", minimal({}, scheme({ "a:read": "Read a" }))), spec("b", minimal({}, scheme({ "b:read": "Read b" })))]);
    const flows = (merged.components as any).securitySchemes.signedIn.flows;
    expect(flows.authorizationCode.scopes).toEqual({ "a:read": "Read a", "b:read": "Read b" });
  });

  it("refuses a spec on another server", () => {
    const other = { ...minimal({}), servers: [{ url: "https://example.com" }] } as Document;
    expect(() => merge([spec("a", other)])).toThrow("exactly one server");
  });
});

describe("the resource shape", () => {
  it("follows the URL for the books spec", () => {
    expect(shape(resources(openApi(merge([spec("books", books)]))))).toEqual([
      "api.books.get(bookId)",
      "api.books.create()",
      "api.books.update(bookId)",
      "api.books.allowedActions.get(bookId)",
      "api.libraries.get(libraryId)",
      "api.libraries.create()",
      "api.libraries.update(libraryId)",
      "api.libraries.allowedActions.get(libraryId)",
      "api.libraries.books.list(libraryId)",
      "api.me.books.list()",
    ]);
  });
});

describe("pointers", () => {
  it("reads the stack from the name", () => {
    expect(pointer("/broadcast/example-library/v1/api-spec", JSON.stringify({ key: "k", sha256: "a".repeat(64) }))).toEqual({
      stack: "example-library",
      key: "k",
      sha256: "a".repeat(64),
    });
  });

  it("refuses a parameter with another name", () => {
    expect(() => pointer("/broadcast/x/api-spec", "{}")).toThrow("isn't named");
  });

  it("stops when a document's bytes don't match its pointer", () => {
    const bytes = Buffer.from("openapi: 3.1.1\n");
    const good = createHash("sha256").update(bytes).digest("hex");
    expect(fromBytes({ stack: "s", key: "k", sha256: good }, bytes).document).toEqual({ openapi: "3.1.1" });
    expect(() => fromBytes({ stack: "s", key: "k", sha256: "b".repeat(64) }, bytes)).toThrow("but its pointer says");
  });
});

describe("stamp", () => {
  const document: Document = { openapi: "3.1.1", info: { title: "Sagamento API", version: UNRELEASED }, paths: {} };

  it("sets the release's version, and changes nothing else", () => {
    expect(stamp(document, "0.2.0")).toEqual({ ...document, info: { title: "Sagamento API", version: "0.2.0" } });
    expect(document.info).toEqual({ title: "Sagamento API", version: UNRELEASED });
  });

  it("puts a release's document back to unreleased, for the comparison", () => {
    expect(stamp(stamp(document, "0.2.0"), UNRELEASED)).toEqual(document);
  });

  it("refuses what isn't a version", () => {
    expect(() => stamp(document, "v0.2.0")).toThrow("not a version");
    expect(() => stamp(document, "1.2")).toThrow("not a version");
  });
});

describe("the data types (platform-api api-0005)", () => {
  const booksDoc = merge([spec("books", books)]);

  it("are the specs' named schemas, and nothing the generators make", () => {
    expect(dataTypes(booksDoc)).toEqual([
      "AllowedActions", "Book", "BookChanges", "BookPage", "Isbn", "Library", "LibraryChanges",
      "Locale", "Name", "NewBook", "NewLibrary", "PostalAddress", "Problem", "ProblemField",
      "TimeZone", "Website",
    ]);
  });

  it("type every TypeScript method by those names, never the generator's", () => {
    const code = emitTypeScript(resources(openApi(booksDoc)), booksDoc);
    expect(code).toContain("create(body: t.NewBook): Promise<t.Book>");
    expect(code).toContain("list(libraryId: string, query?: { isbn?: t.Isbn }): AsyncGenerator<t.Book, void, undefined>");
    expect(code).not.toMatch(/t\.\w+(Data|Response|Responses|Error|Errors)\b/);
    expect(emitTypeScriptTypes(booksDoc)).toContain("  PostalAddress,\n  Problem,\n");
  });

  it("export a Python model for each object type, and none for a plain alias", () => {
    const models = emitPythonModels(booksDoc);
    expect(models).toContain('"PostalAddress", "Problem"');
    expect(models).not.toContain('"Isbn"');
  });

  it("stop on a body, response or page with no name", () => {
    const inline = minimal({ "/v1/a": { post: { operationId: "createA", requestBody: { content: { "application/json": { schema: { type: "object" } } } }, responses: ok({ $ref: "#/components/schemas/A" }) } } }, { schemas: { A: { type: "object" } } });
    expect(() => emitTypeScript(resources(openApi(inline)), inline)).toThrow("POST /v1/a: its request body must be a named schema");
    const answer = minimal({ "/v1/a": { get: { operationId: "getA", responses: ok({ type: "object" }) } } });
    expect(() => emitTypeScript(resources(openApi(answer)), answer)).toThrow("GET /v1/a: its response must be a named schema");
  });

  it("stop on a schema name that isn't PascalCase", () => {
    expect(() => dataTypes(minimal({}, { schemas: { "postal-address": { type: "object" } } }))).toThrow("a type's name is PascalCase");
  });
});
