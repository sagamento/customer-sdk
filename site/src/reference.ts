// The reference page's content (platform-api api-0006 D2–D4): every
// resource's object and every method, drawn from a release's merged spec and
// its samples. Nothing here is written by this team: the descriptions and
// examples are each team's, the names and menu labels come from
// @sagamento/api-conventions' naming rule, and each error's meaning from its
// one shared list of codes. Each language sees its own names and types.
//
// The template (pages/reference/index.njk) only lays this out.

import MarkdownIt from "markdown-it";
import { camel, PROBLEMS, resources, snake, type Group, type Operation } from "@sagamento/api-conventions";
import { openApi, type Document } from "../../pipeline/src/merge.ts";
import { itemType, responseType } from "../../pipeline/src/types.ts";
import { highlight } from "./highlight.ts";

export const LANGUAGES = ["typescript", "javascript", "python", "curl"] as const;
export type Language = (typeof LANGUAGES)[number];
export const LANGUAGE_NAMES: Record<Language, string> = { typescript: "TypeScript", javascript: "JavaScript", python: "Python", curl: "curl" };
const GRAMMAR: Record<Language, string> = { typescript: "typescript", javascript: "javascript", python: "python", curl: "bash" };
/** The languages that call through an SDK, which sends the Idempotency-Key itself. */
const SDK: Language[] = ["typescript", "javascript", "python"];

/** One operation's samples, as scripts/samples.sh writes them into samples.json. */
export interface Sample {
  operationId: string;
  typescript: string;
  javascript: string;
  python: string;
  curl: string;
  response: { status: string; body: unknown };
}

/** A name or a type, as each language writes it. */
export type PerLanguage = Record<Language, string>;

export interface Field {
  name: PerLanguage;
  type: PerLanguage;
  required: boolean;
  /** HTML. */
  description: string;
  children: Field[];
}

export interface ErrorCode {
  status: number;
  code: string;
  title: string;
  /** HTML. */
  description: string;
}

export interface Method {
  id: string;
  title: string;
  /** HTML. */
  description: string;
  method: string;
  path: string;
  pathParameters: Field[];
  query: Field[];
  /** Headers the caller sends; for curl only where the SDKs send them themselves. */
  headers: { field: Field; sdkSends: boolean }[];
  body: Field[];
  returns: { description: string; object?: { title: string; id: string }; list: boolean };
  errors: ErrorCode[];
  /** Highlighted HTML, per language. */
  samples: PerLanguage;
  response: { status: string; html: string } | null;
}

export interface ObjectSection {
  id: string;
  title: string;
  /** HTML. */
  description: string;
  fields: Field[];
  /** Highlighted JSON. */
  example: string;
}

export interface Section {
  id: string;
  title: string;
  objects: ObjectSection[];
  methods: Method[];
}

export interface Reference {
  sections: Section[];
  /** The first operation of each verb, in the menu's order, for the guides' examples. */
  firstOf: Partial<Record<string, Method>>;
}

type Schema = Record<string, unknown>;

const md = new MarkdownIt({ html: false, linkify: false, typographer: true });
const inline = (text: unknown): string => (typeof text === "string" && text !== "" ? md.renderInline(text) : "");

const SUCCESS: Record<string, string> = { "200": "OK", "201": "Created", "202": "Accepted", "204": "No Content" };

export function reference(doc: Document, samples: Sample[]): Reference {
  const api = openApi(doc);
  const bySample = new Map(samples.map((s) => [s.operationId, s]));
  const schemas = ((doc.components as Schema | undefined)?.schemas ?? {}) as Record<string, Schema>;
  const shown = new Set<string>();
  const sections: Section[] = [];
  const firstOf: Reference["firstOf"] = {};

  const root = resources(api);
  if (root.operations.length > 0) throw new Error(`${root.operations[0]!.path}: an operation outside every resource has no place on the page`);
  for (const top of root.children) {
    const section: Section = { id: top.segments.join("-"), title: words(top.segments[0]!), objects: [], methods: [] };
    const walk = (group: Group): void => {
      for (const op of group.operations) {
        if (op.verb === "get" && group === top) {
          const type = responseType(doc, op);
          if (type && !shown.has(type) && isObject(schemas[type])) {
            shown.add(type);
            section.objects.push(objectSection(type, schemas, sampleOf(bySample, op)));
          }
        }
        const method = methodOf(doc, schemas, group, op, sampleOf(bySample, op));
        section.methods.push(method);
        firstOf[op.verb] ??= method;
      }
      group.children.forEach(walk);
    };
    walk(top);
    sections.push(section);
  }

  // A method's object, once every object has its place.
  const objects = new Map(sections.flatMap((s) => s.objects.map((o) => [o.title, o] as const)));
  for (const method of sections.flatMap((s) => s.methods)) {
    const name = method.returns.object?.title;
    if (name === undefined) continue;
    const object = objects.get(`The ${name} object`);
    if (object) method.returns.object = { title: name, id: object.id };
    else delete method.returns.object;
  }
  return { sections, firstOf };
}

function sampleOf(samples: Map<string, Sample>, op: Operation): Sample {
  const sample = samples.get(op.operationId);
  if (!sample) throw new Error(`${op.operationId} has no samples: the release's samples.json doesn't match its spec`);
  for (const language of LANGUAGES) {
    if (typeof sample[language] !== "string" || sample[language] === "") throw new Error(`${op.operationId} has no ${LANGUAGE_NAMES[language]} sample`);
  }
  return sample;
}

/** `allowed-actions` → `Allowed actions`. */
function words(segment: string): string {
  const text = segment.replace(/-/g, " ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function kebab(name: string): string {
  return name.replace(/([a-z0-9])([A-Z])/g, "$1-$2").toLowerCase();
}

function isObject(schema: Schema | undefined): boolean {
  return schema !== undefined && typeof schema.properties === "object" && schema.properties !== null;
}

function objectSection(type: string, schemas: Record<string, Schema>, sample: Sample): ObjectSection {
  const schema = schemas[type]!;
  return {
    id: `${kebab(type)}-object`,
    title: `The ${type} object`,
    description: inline(schema.description),
    fields: fields(schema, schemas),
    example: highlight(JSON.stringify(sample.response.body, null, 2), "json"),
  };
}

function methodOf(doc: Document, schemas: Record<string, Schema>, group: Group, op: Operation, sample: Sample): Method {
  const operation = ((doc.paths as Schema)[op.path] as Schema)[op.method] as Schema;
  const pathItem = (doc.paths as Schema)[op.path] as Schema;
  const parameters = [...((pathItem.parameters as Schema[] | undefined) ?? []), ...((operation.parameters as Schema[] | undefined) ?? [])].map((p) =>
    resolveRef(doc, p),
  );
  const field = (p: Schema): Field => {
    const name = String(p.name);
    const described = describe(p.schema as Schema | undefined, schemas);
    // The Python SDK takes an ID in the address as a string or a UUID.
    const type = p.in === "path" && described.type.python === "UUID" ? { ...described.type, python: "str | UUID" } : described.type;
    return {
      name: { typescript: name, javascript: name, python: snake(camel(name)), curl: name },
      type,
      required: p.required === true,
      description: inline(p.description ?? described.description),
      children: described.object ? fields(described.object, schemas) : [],
    };
  };
  const pathParameters = parameters.filter((p) => p.in === "path").map(field);
  const query = parameters.filter((p) => p.in === "query" && !(op.verb === "list" && p.name === "cursor")).map(field);
  const headers = parameters.filter((p) => p.in === "header").map((p) => ({ field: field(p), sdkSends: String(p.name).toLowerCase() === "idempotency-key" }));

  const body = (() => {
    const content = ((resolveRef(doc, (operation.requestBody as Schema | undefined) ?? {}).content ?? {}) as Record<string, Schema>)["application/json"];
    if (!content?.schema) return [];
    const target = describe(content.schema as Schema, schemas).object;
    return target ? fields(target, schemas) : [];
  })();

  const responses = (operation.responses ?? {}) as Record<string, Schema>;
  const success = Object.keys(responses).find((code) => /^2\d\d$/.test(code));
  const list = op.verb === "list";
  const returned = list ? itemType(doc, op) : responseType(doc, op);
  const errors: ErrorCode[] = [];
  for (const [status, value] of Object.entries(responses)) {
    if (!/^[45]\d\d$/.test(status)) continue;
    const examples = (((resolveRef(doc, value).content ?? {}) as Record<string, Schema>)["application/problem+json"]?.examples ?? {}) as Schema;
    for (const code of Object.keys(examples)) {
      const problem = (PROBLEMS as Record<string, { status: number; title: string; description: string }>)[code];
      if (!problem) throw new Error(`${op.operationId}: ${code} isn't in api-conventions' list of problem codes`);
      errors.push({ status: Number(status), code, title: problem.title, description: inline(problem.description) });
    }
  }

  const samples = Object.fromEntries(LANGUAGES.map((l) => [l, highlight(sample[l], GRAMMAR[l])])) as PerLanguage;
  const status = sample.response.status;
  return {
    id: [...group.segments, op.verb].join("-"),
    title: String(operation.summary ?? op.operationId),
    description: inline(operation.description),
    method: op.method.toUpperCase(),
    path: op.path,
    pathParameters,
    query,
    headers,
    body,
    returns: { description: inline(success ? responses[success]!.description : ""), list, ...(returned ? { object: { title: returned, id: "" } } : {}) },
    errors,
    samples,
    response:
      sample.response.body === undefined || sample.response.body === null
        ? null
        : { status: `${status} ${SUCCESS[status] ?? ""}`.trim(), html: highlight(JSON.stringify(sample.response.body, null, 2), "json") },
  };
}

function resolveRef(doc: Document, value: Schema): Schema {
  const ref = value.$ref;
  if (typeof ref !== "string") return value;
  const [, kind, name] = /^#\/components\/([^/]+)\/([^/]+)$/.exec(ref) ?? [];
  const target = ((doc.components as Schema | undefined)?.[kind ?? ""] as Record<string, Schema> | undefined)?.[name ?? ""];
  if (!target) throw new Error(`${ref} names nothing in the spec`);
  return resolveRef(doc, target);
}

/** An object schema's fields, in the spec's order. */
export function fields(schema: Schema, schemas: Record<string, Schema>): Field[] {
  const required = new Set((schema.required as string[] | undefined) ?? []);
  return Object.entries((schema.properties ?? {}) as Record<string, Schema>).map(([name, property]) => {
    const described = describe(property, schemas);
    return {
      name: { typescript: name, javascript: name, python: snake(name), curl: name },
      type: described.type,
      required: required.has(name),
      description: inline(property.description ?? described.description) + described.note,
      children: described.object ? fields(described.object, schemas) : [],
    };
  });
}

interface Described {
  type: PerLanguage;
  /** The object whose fields fold out under this one. */
  object?: Schema;
  description?: unknown;
  /** HTML added after the description, such as an enum's values. */
  note: string;
}

const same = (text: string): PerLanguage => ({ typescript: text, javascript: text, python: text, curl: text });

/** A schema's type in each language: TypeScript's notation for JavaScript, the JSON type for curl. */
export function describe(schema: Schema | undefined, schemas: Record<string, Schema>): Described {
  if (schema === undefined || Object.keys(schema).length === 0) return { type: { ...same("unknown"), python: "Any", curl: "any" }, note: "" };
  if (typeof schema.$ref === "string") {
    const name = schema.$ref.replace("#/components/schemas/", "");
    const target = schemas[name];
    if (!target) throw new Error(`${schema.$ref} names no schema`);
    if (isObject(target)) return { type: { ...same(name), curl: "object" }, object: target, description: target.description, note: "" };
    // A named string, number or list (CallLetters, TimeZone): its own type and description.
    const inner = describe(target, schemas);
    return { ...inner, description: inner.description ?? target.description };
  }
  const variants = (schema.anyOf ?? schema.oneOf) as Schema[] | undefined;
  if (Array.isArray(variants)) {
    const others = variants.filter((v) => v.type !== "null");
    const nullable = others.length < variants.length;
    const parts = others.map((v) => describe(v, schemas));
    const join = (l: Language, sep: string) => parts.map((p) => p.type[l]).join(sep);
    const type: PerLanguage = {
      typescript: join("typescript", " | ") + (nullable ? " | null" : ""),
      javascript: join("javascript", " | ") + (nullable ? " | null" : ""),
      python: join("python", " | ") + (nullable ? " | None" : ""),
      curl: join("curl", " or ") + (nullable ? " or null" : ""),
    };
    return { type, object: parts.length === 1 ? parts[0]!.object : undefined, description: schema.description ?? parts[0]?.description, note: parts.map((p) => p.note).join("") };
  }
  if (Array.isArray(schema.type)) {
    const types = schema.type as string[];
    const nullable = types.includes("null");
    const inner = describe({ ...schema, type: types.find((t) => t !== "null") }, schemas);
    if (!nullable) return inner;
    return {
      ...inner,
      type: {
        typescript: `${inner.type.typescript} | null`,
        javascript: `${inner.type.javascript} | null`,
        python: `${inner.type.python} | None`,
        curl: `${inner.type.curl} or null`,
      },
    };
  }
  const note = Array.isArray(schema.enum) ? ` One of ${schema.enum.map((v) => `<code>${escape(JSON.stringify(v))}</code>`).join(", ")}.` : "";
  switch (schema.type) {
    case "string": {
      const python = schema.format === "uuid" ? "UUID" : schema.format === "date-time" ? "datetime" : schema.format === "date" ? "date" : "str";
      return { type: { ...same("string"), python }, description: schema.description, note };
    }
    case "integer":
      return { type: { typescript: "number", javascript: "number", python: "int", curl: "integer" }, description: schema.description, note };
    case "number":
      return { type: { typescript: "number", javascript: "number", python: "float", curl: "number" }, description: schema.description, note };
    case "boolean":
      return { type: { ...same("boolean"), python: "bool" }, description: schema.description, note };
    case "array": {
      const item = describe(schema.items as Schema | undefined, schemas);
      const wrap = (t: string) => (t.includes(" ") ? `(${t})` : t);
      return {
        type: {
          typescript: `${wrap(item.type.typescript)}[]`,
          javascript: `${wrap(item.type.javascript)}[]`,
          python: `list[${item.type.python}]`,
          curl: `array of ${item.type.curl}`,
        },
        object: item.object,
        description: schema.description,
        note,
      };
    }
    case "object":
      return { type: { ...same("object"), python: "dict[str, Any]" }, object: isObject(schema) ? schema : undefined, description: schema.description, note };
    default:
      throw new Error(`a schema the reference can't name a type for: ${JSON.stringify(schema).slice(0, 120)}`);
  }
}

function escape(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

export { SDK as SDK_LANGUAGES };
