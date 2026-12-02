// The API's data types: the schemas the teams name in their specs, and
// nothing the generators make for their own wiring (platform-api api-0005).
// The SDKs export these names and type every method with them, so a
// developer only ever sees what the specs call things.

import { array, entries, object, openApi, type Document, type Json } from "./merge.ts";
import { resolve, ResourceError, type Operation } from "@sagamento/api-conventions";

const SCHEMA = "#/components/schemas/";

/** Every named schema, sorted: the packages' public types. */
export function dataTypes(doc: Document): string[] {
  const names = entries(object(doc.components).schemas).map(([name]) => name);
  for (const name of names) {
    if (!/^[A-Z][A-Za-z0-9]*$/.test(name)) throw new ResourceError(`components/schemas/${name}: a type's name is PascalCase`);
  }
  return names.sort();
}

/** The named schema a reference points at, or undefined for an inline one. */
export function schemaName(value: Json | undefined): string | undefined {
  const ref = object(value).$ref;
  return typeof ref === "string" && ref.startsWith(SCHEMA) ? ref.slice(SCHEMA.length) : undefined;
}

function operation(doc: Document, op: Operation): Record<string, Json> {
  return object(object(object(doc.paths)[op.path])[op.method]);
}

function where(op: Operation): string {
  return `${op.method.toUpperCase()} ${op.path}`;
}

function named(value: Json | undefined, op: Operation, what: string): string {
  const name = schemaName(value);
  if (!name) throw new ResourceError(`${where(op)}: its ${what} must be a named schema, so the SDK can call it by name`);
  return name;
}

function successSchema(doc: Document, op: Operation): Json | undefined {
  const responses = object(operation(doc, op).responses);
  const code = Object.keys(responses).find((c) => /^2\d\d$/.test(c));
  if (!code) throw new ResourceError(`${where(op)}: it has no success response`);
  const json = object(object(object(resolve(openApi(doc), responses[code])).content)["application/json"]);
  return "schema" in json ? json.schema : undefined;
}

/** What the call returns, or undefined when it answers with no body. */
export function responseType(doc: Document, op: Operation): string | undefined {
  const schema = successSchema(doc, op);
  return schema === undefined ? undefined : named(schema, op, "response");
}

/** What a list yields one by one: its page's items. */
export function itemType(doc: Document, op: Operation): string {
  const page = object(resolve(openApi(doc), successSchema(doc, op)));
  return named(object(object(page.properties).items).items, op, "page's items");
}

/** What the call takes as its body. */
export function bodyType(doc: Document, op: Operation): string {
  const body = object(resolve(openApi(doc), operation(doc, op).requestBody));
  return named(object(object(body.content)["application/json"]).schema, op, "request body");
}

/** A query parameter's schema, from the path's or the operation's parameters. */
export function querySchema(doc: Document, op: Operation, name: string): Json | undefined {
  const pathItem = object(object(doc.paths)[op.path]);
  const params = [...array(pathItem.parameters), ...array(operation(doc, op).parameters)].map((p) => object(resolve(openApi(doc), p)));
  const param = params.find((p) => p.in === "query" && p.name === name);
  if (!param) throw new ResourceError(`${where(op)}: query parameter ${name} is not declared`);
  return param.schema;
}
