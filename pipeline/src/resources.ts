// Derives the SDK's resource-style shape from the merged document
// (platform ADR 0089 D13): each collection or singleton in a path is a
// group, a parent's child collection is a group inside it, and the verb
// comes from the method and the kind of path. No team declares anything
// and no list of names is kept: an operation the rule can't name stops the
// pipeline.

import { array, entries, object, type Document, type Json } from "./merge.ts";

export type Verb = "list" | "get" | "create" | "update" | "delete";
export const VERBS: readonly Verb[] = ["list", "get", "create", "update", "delete"];

export interface Parameter {
  name: string;
  required: boolean;
  /** format: uuid, which the Python client takes as a UUID. */
  uuid: boolean;
}

export interface Operation {
  operationId: string;
  method: "get" | "post" | "patch" | "delete";
  path: string;
  verb: Verb;
  summary: string | undefined;
  pathParams: Parameter[];
  query: Parameter[];
  body: "required" | "optional" | "none";
  idempotencyKey: boolean;
  /** The operation's first tag, which the Python generator groups modules by. */
  tag: string | undefined;
}

export interface Group {
  /** kebab-case path segments from the root, such as ["stations", "allowed-actions"]. */
  segments: string[];
  operations: Operation[];
  children: Group[];
}

export class ResourceError extends Error {
  override name = "ResourceError";
}

const METHODS = ["get", "put", "post", "patch", "delete", "head", "options", "trace"] as const;

export function resources(doc: Document): Group {
  const root: Group = { segments: [], operations: [], children: [] };
  for (const [path, rawItem] of entries(doc.paths)) {
    const item = object(rawItem);
    const segments = path.split("/").filter(Boolean);
    if (segments[0] !== "v1") throw new ResourceError(`${path}: only /v1 paths have an SDK shape yet`);
    const parts = segments.slice(1);
    if (parts.length === 0 || isParam(parts[0])) throw new ResourceError(`${path}: a path starts with a collection`);
    for (let i = 1; i < parts.length; i++) {
      if (isParam(parts[i]) && isParam(parts[i - 1])) throw new ResourceError(`${path}: two IDs in a row`);
    }
    const literals = parts.filter((p) => !isParam(p));
    const endsWithId = isParam(parts[parts.length - 1]);

    for (const method of METHODS) {
      if (!(method in item)) continue;
      const op = object(item[method]);
      const where = `${method.toUpperCase()} ${path}`;
      const operationId = String(op.operationId ?? "");
      if (!/^[a-z][A-Za-z0-9]*$/.test(operationId)) throw new ResourceError(`${where}: operationId must be camelCase, not "${operationId}"`);
      if (method !== "get" && method !== "post" && method !== "patch" && method !== "delete") {
        throw new ResourceError(`${where}: no SDK verb for ${method.toUpperCase()}`);
      }
      const params = [...array(item.parameters), ...array(op.parameters)].map((p) => object(resolve(doc, p)));
      const parameter = (p: Record<string, Json>): Parameter => ({
        name: String(p.name),
        required: p.required === true,
        uuid: object(resolve(doc, p.schema)).format === "uuid",
      });
      const pathParams = parts.filter(isParam).map((segment) => {
        const name = segment.slice(1, -1);
        const declared = params.find((p) => p.in === "path" && p.name === name);
        if (!declared) throw new ResourceError(`${where}: {${name}} is not declared`);
        return parameter(declared);
      });
      const query = params.filter((p) => p.in === "query").map(parameter);
      const idempotencyKey = params.some((p) => p.in === "header" && p.name === "Idempotency-Key");
      const verb = verbFor(doc, method, endsWithId, op, where);
      if (verb === "list" && !query.some((q) => q.name === "cursor")) {
        throw new ResourceError(`${where} answers a page but takes no cursor, so its pages can't be followed`);
      }
      const requestBody = op.requestBody === undefined ? undefined : object(resolve(doc, op.requestBody));
      const body = requestBody === undefined ? "none" : requestBody.required === true ? "required" : "optional";
      if (verb === "update" && body === "none") throw new ResourceError(`${where}: an update needs a body`);
      if ((verb === "list" || verb === "get" || verb === "delete") && body !== "none") {
        throw new ResourceError(`${where}: a ${verb} takes no body`);
      }
      const summary = typeof op.summary === "string" ? op.summary : undefined;
      add(root, literals, {
        operationId,
        method,
        path,
        verb,
        summary,
        pathParams,
        query: verb === "list" ? query.filter((q) => q.name !== "cursor") : query,
        body,
        idempotencyKey,
        tag: typeof array(op.tags)[0] === "string" ? String(array(op.tags)[0]) : undefined,
      });
    }
  }
  check(root);
  return root;
}

function verbFor(doc: Document, method: Operation["method"], endsWithId: boolean, op: Record<string, Json>, where: string): Verb {
  switch (method) {
    case "get":
      return !endsWithId && isPage(doc, op) ? "list" : "get";
    case "post":
      if (endsWithId) throw new ResourceError(`${where}: POST goes to a collection, never to one resource`);
      return "create";
    case "patch":
      return "update";
    case "delete":
      return "delete";
  }
}

function isPage(doc: Document, op: Record<string, Json>): boolean {
  const ok = object(resolve(doc, object(op.responses)["200"]));
  const schema = object(resolve(doc, object(object(object(ok.content)["application/json"]).schema)));
  const props = object(schema.properties);
  return "items" in props && "nextCursor" in props;
}

function add(root: Group, literals: string[], operation: Operation): void {
  let group = root;
  for (const segment of literals) {
    let child = group.children.find((c) => c.segments[c.segments.length - 1] === segment);
    if (!child) {
      child = { segments: [...group.segments, segment], operations: [], children: [] };
      group.children.push(child);
    }
    group = child;
  }
  group.operations.push(operation);
}

function check(group: Group): void {
  const seen = new Map<Verb, Operation>();
  for (const op of group.operations) {
    const other = seen.get(op.verb);
    if (other) {
      throw new ResourceError(
        `${op.method.toUpperCase()} ${op.path} and ${other.method.toUpperCase()} ${other.path} would both be ${dotted(group)}.${op.verb}`,
      );
    }
    seen.set(op.verb, op);
  }
  for (const child of group.children) {
    const name = camel(child.segments[child.segments.length - 1]);
    if ((VERBS as readonly string[]).includes(name) || name === "listPage") {
      throw new ResourceError(`${dotted(child)} would hide a verb of ${dotted(group)}`);
    }
    check(child);
  }
  group.children.sort((a, b) => (a.segments.join("/") < b.segments.join("/") ? -1 : 1));
  group.operations.sort((a, b) => VERBS.indexOf(a.verb) - VERBS.indexOf(b.verb));
}

export function resolve(doc: Document, value: Json | undefined): Json | undefined {
  let current = value;
  for (let hops = 0; hops < 16; hops++) {
    const ref = object(current).$ref;
    if (typeof ref !== "string") return current;
    if (!ref.startsWith("#/")) throw new ResourceError(`${ref}: only local references are supported`);
    current = ref
      .slice(2)
      .split("/")
      .reduce<Json | undefined>((node, key) => object(node)[key.replace(/~1/g, "/").replace(/~0/g, "~")], doc);
    if (current === undefined) throw new ResourceError(`${ref} doesn't exist`);
  }
  throw new ResourceError("a reference loops");
}

function isParam(segment: string): boolean {
  return segment.startsWith("{") && segment.endsWith("}");
}

export function camel(kebab: string): string {
  return kebab.replace(/-([a-z0-9])/g, (_, c: string) => c.toUpperCase());
}

export function snake(name: string): string {
  return name
    .replace(/-/g, "_")
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .toLowerCase();
}

export function dotted(group: Group): string {
  return ["api", ...group.segments.map(camel)].join(".");
}
