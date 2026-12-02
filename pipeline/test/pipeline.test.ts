// The merge (D11), the naming rule (D13) and the pointer checks (D2).

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { fromBytes, pointer } from "../src/live-specs.ts";
import { merge, stamp, UNRELEASED, type Document, type LiveSpec } from "../src/merge.ts";
import { emitPythonModels } from "../src/emit-python.ts";
import { emitTypeScript, emitTypeScriptTypes } from "../src/emit-typescript.ts";
import { dotted, resources, type Group } from "../src/resources.ts";
import { dataTypes } from "../src/types.ts";

const stations = parse(readFileSync(new URL("./fixtures/stations.yaml", import.meta.url), "utf8")) as Document;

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
  it("follows the URL for the stations spec", () => {
    expect(shape(resources(merge([spec("stations", stations)])))).toEqual([
      "api.me.stations.list()",
      "api.organizations.get(organizationId)",
      "api.organizations.create()",
      "api.organizations.update(organizationId)",
      "api.organizations.allowedActions.get(organizationId)",
      "api.organizations.stations.list(organizationId)",
      "api.stations.get(stationId)",
      "api.stations.create()",
      "api.stations.update(stationId)",
      "api.stations.allowedActions.get(stationId)",
    ]);
  });

  it("stops when two operations would get the same name", () => {
    const doc = minimal({
      "/v1/a/{aId}": { parameters: [id("aId")], get: { operationId: "readA", responses: ok() } },
      "/v1/a": { get: { operationId: "readAll", responses: ok() } },
    });
    expect(() => resources(doc)).toThrow("would both be api.a.get");
  });

  it("stops on a page that can't be followed", () => {
    const doc = minimal({ "/v1/a": { get: { operationId: "listA", responses: ok(page) } } });
    expect(() => resources(doc)).toThrow("takes no cursor");
  });

  it("stops on a verb path", () => {
    const doc = minimal({ "/v1/a/{aId}": { parameters: [id("aId")], post: { operationId: "startA", responses: ok() } } });
    expect(() => resources(doc)).toThrow("POST goes to a collection");
  });

  it("stops on a child that would hide a verb", () => {
    const doc = minimal({ "/v1/a/{aId}/list": { parameters: [id("aId")], get: { operationId: "readList", responses: ok() } } });
    expect(() => resources(doc)).toThrow("would hide a verb");
  });

  it("stops on a path outside /v1", () => {
    expect(() => resources(minimal({ "/v2/a": {} }))).toThrow("only /v1");
  });
});

describe("pointers", () => {
  it("reads the stack from the name", () => {
    expect(pointer("/broadcast/platform-stations/v1/api-spec", JSON.stringify({ key: "k", sha256: "a".repeat(64) }))).toEqual({
      stack: "platform-stations",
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
  const stationsDoc = merge([spec("stations", stations)]);

  it("are the specs' named schemas, and nothing the generators make", () => {
    expect(dataTypes(stationsDoc)).toEqual([
      "AllowedActions", "CallLetters", "Name", "NewOrganization", "NewStation", "Organization",
      "OrganizationChanges", "PostalAddress", "Station", "StationChanges", "StationPage", "Website",
    ]);
  });

  it("type every TypeScript method by those names, never the generator's", () => {
    const code = emitTypeScript(resources(stationsDoc), stationsDoc);
    expect(code).toContain("create(body: t.NewStation): Promise<t.Station>");
    expect(code).toContain("list(organizationId: string, query?: { callLetters?: t.CallLetters }): AsyncGenerator<t.Station, void, undefined>");
    expect(code).not.toMatch(/t\.\w+(Data|Response|Responses|Error|Errors)\b/);
    expect(emitTypeScriptTypes(stationsDoc)).toContain("  PostalAddress,\n  Station,\n");
  });

  it("export a Python model for each object type, and none for a plain alias", () => {
    const models = emitPythonModels(stationsDoc);
    expect(models).toContain('"PostalAddress", "Station"');
    expect(models).not.toContain('"CallLetters"');
  });

  it("stop on a body, response or page with no name", () => {
    const inline = minimal({ "/v1/a": { post: { operationId: "createA", requestBody: { content: { "application/json": { schema: { type: "object" } } } }, responses: ok({ $ref: "#/components/schemas/A" }) } } }, { schemas: { A: { type: "object" } } });
    expect(() => emitTypeScript(resources(inline), inline)).toThrow("POST /v1/a: its request body must be a named schema");
    const answer = minimal({ "/v1/a/{aId}": { get: { operationId: "getA", parameters: [id("aId")], responses: ok({ type: "object" }) } } });
    expect(() => emitTypeScript(resources(answer), answer)).toThrow("GET /v1/a/{aId}: its response must be a named schema");
  });

  it("stop on a schema name that isn't PascalCase", () => {
    expect(() => dataTypes(minimal({}, { schemas: { "postal-address": { type: "object" } } }))).toThrow("a type's name is PascalCase");
  });
});
