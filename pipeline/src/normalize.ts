// Writes an OpenAPI document in one standard form before the breaking-change
// guard compares two of them (platform ADR 0089 D3), so a spec rewritten
// without changing what it accepts or answers compares as unchanged.
//
// Every step is a plain JSON Schema equivalence: it never changes which
// values a schema accepts, so it can't hide a real change. A tightened
// maxLength, a removed field or a narrowed type still shows on both sides.
// It knows no team, type or convention.
//
//   1. A `$ref` is replaced by what it points at. Its sibling annotations
//      (description, examples, …) are laid over it; a sibling that
//      validates keeps both, as `allOf` (JSON Schema 2020-12's meaning).
//   2. `anyOf: [S, { type: "null" }]` is S with "null" added to its type,
//      where S is a plain typed schema. (`oneOf` too, where S itself
//      refuses null, so exactly one branch matches.)
//   3. A list of types is sorted, and a list of one is that type.
//
// Then the components it inlined are dropped; a reference that loops is
// kept as it is, with the components it needs.

import { type Document, type Json } from "./merge.ts";

type Schema = Record<string, Json>;

/** Keywords that describe a value without deciding whether it is valid. */
const ANNOTATIONS = new Set(["description", "title", "summary", "examples", "example", "default", "deprecated", "readOnly", "writeOnly", "$comment"]);

const DATA = new Set(["example", "default", "const", "enum", "value"]);

const COMPOSITIONS = ["allOf", "anyOf", "oneOf", "not", "enum", "const"];

function isAnnotation(key: string): boolean {
  return ANNOTATIONS.has(key) || key.startsWith("x-");
}

function isObject(value: Json | undefined): value is Schema {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function types(schema: Schema): string[] | undefined {
  if (typeof schema.type === "string") return [schema.type];
  if (Array.isArray(schema.type) && schema.type.every((t) => typeof t === "string")) return schema.type as string[];
  return undefined;
}

function withTypes(schema: Schema, list: string[]): Schema {
  const sorted = [...new Set(list)].sort();
  return { ...schema, type: sorted.length === 1 ? sorted[0]! : sorted };
}

function resolve(doc: Document, ref: string): Json | undefined {
  if (!ref.startsWith("#/")) return undefined;
  return ref
    .slice(2)
    .split("/")
    .reduce<Json | undefined>((node, key) => (isObject(node) ? node[key.replace(/~1/g, "/").replace(/~0/g, "~")] : undefined), doc as Json);
}

/** Step 2: "S, or null" as S that also takes null; anything else as it is. */
function foldOrNull(schema: Schema): Schema {
  for (const key of ["anyOf", "oneOf"] as const) {
    const list = schema[key];
    if (!Array.isArray(list) || list.length !== 2) continue;
    const isNull = (s: Json) => isObject(s) && Object.keys(s).length === 1 && s.type === "null";
    const other = list.find((s) => !isNull(s));
    if (!list.some(isNull) || !isObject(other)) continue;
    const otherTypes = types(other);
    if (!otherTypes || COMPOSITIONS.some((k) => k in other)) continue;
    if (key === "oneOf" && otherTypes.includes("null")) continue;
    const rest = Object.keys(schema).filter((k) => k !== key);
    if (!rest.every(isAnnotation)) continue;
    const annotations = Object.fromEntries(rest.map((k) => [k, schema[k]!]));
    return withTypes({ ...other, ...annotations }, [...otherTypes, "null"]);
  }
  return schema;
}

export function normalize(doc: Document): Document {
  let looped = false;

  const walk = (node: Json, refs: string[]): Json => {
    if (Array.isArray(node)) return node.map((item) => walk(item, refs));
    if (!isObject(node)) return node;

    if (typeof node.$ref === "string") {
      const ref = node.$ref;
      const target = resolve(doc, ref);
      if (target === undefined || refs.includes(ref)) {
        looped ||= target !== undefined;
        return node;
      }
      const inlined = walk(target, [...refs, ref]);
      const siblings = Object.fromEntries(Object.entries(node).filter(([k]) => k !== "$ref").map(([k, v]) => [k, walk(v, refs)]));
      const keys = Object.keys(siblings);
      if (keys.length === 0) return inlined;
      if (isObject(inlined) && keys.every(isAnnotation)) return foldOrNull({ ...inlined, ...siblings });
      return { allOf: [inlined, siblings] };
    }

    // Values are data, never schemas: an example, a default, an enum's
    // members, an Example object's value. A map of examples (on a media type
    // or parameter) is walked, for the references to named Example objects.
    const isData = (k: string, v: Json) => DATA.has(k) || (k === "examples" && Array.isArray(v));
    let out: Schema = Object.fromEntries(Object.entries(node).map(([k, v]) => [k, isData(k, v) ? v : walk(v, refs)]));
    out = foldOrNull(out);
    const list = types(out);
    if (list && Array.isArray(out.type)) out = withTypes(out, list);
    return out;
  };

  const out = walk(doc as Json, []) as Document;
  if (looped || !isObject(out.components)) return out;
  // Every reference is inlined, so only what is named, never referenced, stays.
  const { securitySchemes } = out.components as Schema;
  const { components: _, ...rest } = out;
  return (securitySchemes === undefined ? rest : { ...rest, components: { securitySchemes } }) as Document;
}
