// The guard's standard form (platform ADR 0089 D3): each step accepts
// exactly the values the original did, a spec rewritten without changing
// its meaning compares as unchanged, and a real break still shows.

import { Ajv2020 } from "ajv/dist/2020.js";
import { describe, expect, it } from "vitest";
import type { Document, Json } from "../src/merge.ts";
import { normalize } from "../src/normalize.ts";

const VALUES: Json[] = [null, "", "x".repeat(30), "x".repeat(300), 0, 1.5, true, [], ["a"], {}, { city: "Copenhagen" }, { city: "x".repeat(30) }, { city: 7 }, { other: "x" }];

function doc(schemas: Record<string, Json>, schema: Json): Document {
  return {
    openapi: "3.1.1",
    info: { title: "t", version: "1" },
    paths: { "/v1/a": { get: { responses: { "200": { description: "ok", content: { "application/json": { schema } } } } } } },
    components: { schemas },
  } as Document;
}

function answer(d: Document): Json {
  return (d as any).paths["/v1/a"].get.responses["200"].content["application/json"].schema;
}

/** Which of VALUES a document's answer accepts, refs resolved by Ajv itself. */
function accepted(d: Document): boolean[] {
  const ajv = new Ajv2020({ strict: false, validateFormats: false });
  const root = { components: (d as any).components ?? {}, ...(answer(d) as object) };
  const validate = ajv.compile(root);
  return VALUES.map((v) => validate(v) as boolean);
}

const address = { type: "object", additionalProperties: false, properties: { city: { type: "string", maxLength: 200 } } };
const nullableAddress = { ...address, type: ["object", "null"] };

describe("each step accepts exactly what the original did", () => {
  const cases: [string, Record<string, Json>, Json][] = [
    ["a reference, inlined", { A: address }, { $ref: "#/components/schemas/A" }],
    ["a reference with its own description", { A: address }, { $ref: "#/components/schemas/A", description: "Its address." }],
    ["a reference beside a check of its own", { A: address }, { $ref: "#/components/schemas/A", minProperties: 1 }],
    ["a nullable type, referenced", { A: nullableAddress }, { $ref: "#/components/schemas/A" }],
    ["anyOf a type and null", { A: address }, { anyOf: [{ $ref: "#/components/schemas/A" }, { type: "null" }], description: "Or none." }],
    ["oneOf a type and null", { A: address }, { oneOf: [{ $ref: "#/components/schemas/A" }, { type: "null" }] }],
    ["oneOf a type that already takes null, and null", { A: nullableAddress }, { oneOf: [{ $ref: "#/components/schemas/A" }, { type: "null" }] }],
    ["a list of types, unsorted", {}, { type: ["string", "null"], maxLength: 20 }],
    ["a list of one type", {}, { type: ["string"], maxLength: 20 }],
  ];
  for (const [name, schemas, schema] of cases) {
    it(name, () => {
      const original = doc(schemas, schema);
      expect(accepted(normalize(original))).toEqual(accepted(original));
    });
  }
});

describe("the standard form", () => {
  it("is the same for a nullable type and a field that says or null", () => {
    const before = doc({ A: nullableAddress }, { type: "object", properties: { address: { $ref: "#/components/schemas/A" } } });
    const after = doc({ A: address }, { type: "object", properties: { address: { anyOf: [{ $ref: "#/components/schemas/A" }, { type: "null" }] } } });
    expect(normalize(after)).toEqual(normalize(before));
    expect(answer(normalize(after))).toEqual({ type: "object", properties: { address: { ...address, type: ["null", "object"] } } });
  });

  it("still shows a real break: a tightened maxLength", () => {
    const tighter = { ...address, properties: { city: { type: "string", maxLength: 20 } } };
    const before = doc({ A: nullableAddress }, { $ref: "#/components/schemas/A" });
    const after = doc({ A: tighter }, { anyOf: [{ $ref: "#/components/schemas/A" }, { type: "null" }] });
    expect(normalize(after)).not.toEqual(normalize(before));
    expect(accepted(normalize(after))).not.toEqual(accepted(before));
  });

  it("keeps a check beside a reference as allOf, never merged over the type", () => {
    expect(answer(normalize(doc({ A: address }, { $ref: "#/components/schemas/A", minProperties: 1 })))).toEqual({ allOf: [address, { minProperties: 1 }] });
  });

  it("leaves example values as written", () => {
    const value = { type: ["b", "a"], $ref: "not a reference" };
    const d = doc({}, { type: "object", examples: [value] });
    expect((answer(normalize(d)) as any).examples).toEqual([value]);
  });

  it("drops the components it inlined, but keeps the sign-in", () => {
    const d = { ...doc({ A: address }, { $ref: "#/components/schemas/A" }) } as any;
    d.components.securitySchemes = { signedIn: { type: "http", scheme: "bearer" } };
    expect(normalize(d).components).toEqual({ securitySchemes: { signedIn: { type: "http", scheme: "bearer" } } });
  });

  it("keeps a reference that loops, and the components it needs", () => {
    const tree = { type: "object", properties: { children: { type: "array", items: { $ref: "#/components/schemas/Tree" } } } };
    const out = normalize(doc({ Tree: tree }, { $ref: "#/components/schemas/Tree" }));
    expect((answer(out) as any).properties.children.items).toEqual({ $ref: "#/components/schemas/Tree" });
    expect((out.components as any).schemas.Tree).toBeDefined();
  });
});
