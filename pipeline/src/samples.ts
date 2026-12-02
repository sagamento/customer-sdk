// Each operation's code sample in every language, generated from the team's
// examples (platform-api api-0006 D2, D5). The request is api-conventions'
// exampleRequest: exactly what each service's own test sends (ADR 0093 D11).
// Each language only writes that request down:
//
//   TypeScript, JavaScript  the resource-style call (api-0001), with the
//   and Python              token read from SAGAMENTO_TOKEN; a list walks every
//                           result, the SDK fetching the pages. TypeScript
//                           names the SDK's types it uses, as Python does;
//                           JavaScript is the same call without them
//   curl                    the HTTP request, the first page for a list
//
// The Python is written by scripts/python_samples.py from the call described
// here (PythonCall): its body becomes the SDK's typed class through that
// class's own from_dict, so the Python generator's naming is never repeated.
//
// The checks (scripts/check-samples.sh) compile the TypeScript and check the
// JavaScript (tsc's checkJs) against the package being released, type-check
// the Python against its wheel, and
// check the curl here against the spec (checkCurl). A failure names the
// operation and the language, and stops the release.

import {
  camel,
  dotted,
  exampleRequest,
  exampleResponse,
  resources,
  snake,
  Validator,
  type ExampleRequest,
  type Group,
  type Operation,
} from "@sagamento/api-conventions";
import { openApi, type Document } from "./merge.ts";
import { bodyType, itemType, responseType } from "./types.ts";

export const SERVER = "https://api.sagamento.com";
export const TOKEN = "SAGAMENTO_TOKEN";

export type Language = "typescript" | "javascript" | "python" | "curl";
export const LANGUAGES: readonly Language[] = ["typescript", "javascript", "python", "curl"];

export interface Sample {
  operationId: string;
  typescript: string;
  javascript: string;
  /** Written by scripts/python_samples.py from `pythonCall`. */
  python: string;
  curl: string;
  /** The success answer the samples get, composed from the schema's examples. */
  response: { status: string; body: unknown };
}

/** What scripts/python_samples.py needs to write an operation's Python sample. */
export interface PythonCall {
  operationId: string;
  /** The resource, such as api.organizations.stations. */
  chain: string;
  verb: string;
  /** Each path parameter's example. */
  path: unknown[];
  /** Each required query parameter, by its Python name, and its example. */
  query: [string, unknown][];
  /** The body's type in sagamento.models, and the team's example JSON; null where there is no body. */
  bodyType: string | null;
  body: unknown;
  /** The variable the result goes in (each item, for a list); null where there is none. */
  result: string | null;
}

export class SampleError extends Error {
  override name = "SampleError";
}

/** Every operation's samples, in the SDK's order, and what the Python ones are written from. */
export function samples(doc: Document): { samples: Sample[]; python: PythonCall[] } {
  const api = openApi(doc);
  const out: Sample[] = [];
  const calls: PythonCall[] = [];
  const walk = (group: Group): void => {
    for (const op of group.operations) {
      const request = exampleRequest(api, op.path, op.method);
      const response = exampleResponse(api, op.path, op.method);
      out.push({
        operationId: op.operationId,
        typescript: typescript(doc, group, op, request, true),
        javascript: typescript(doc, group, op, request, false),
        python: "",
        curl: curl(op, request),
        response: { status: response.status, body: response.body },
      });
      calls.push(pythonCall(doc, group, op, request));
    }
    for (const child of group.children) walk(child);
  };
  walk(resources(api));
  return { samples: out, python: calls };
}

/** The values the call passes: each path parameter, then a required query parameter, then the body. */
function call(op: Operation, request: ExampleRequest) {
  const path = op.pathParams.map((p) => request.pathValues[p.name]);
  const required = new Set(op.query.filter((q) => q.required).map((q) => q.name));
  const query = request.query.filter(([name]) => required.has(name));
  return { path, query, body: op.body === "none" ? undefined : request.body };
}

/** The variable a result goes in: its type's name, lower camelCase (`AllowedActions` → `allowedActions`). */
function variable(type: string): string {
  return type.charAt(0).toLowerCase() + type.slice(1);
}

/** The call in TypeScript, naming the SDK's types it uses (`typed`), or in JavaScript, without them. */
function typescript(doc: Document, group: Group, op: Operation, request: ExampleRequest, typed: boolean): string {
  const { path, query, body } = call(op, request);
  const result = op.verb === "list" ? undefined : responseType(doc, op);
  const input = body === undefined ? undefined : bodyType(doc, op);
  const types = typed ? [...new Set([input, result].filter((t): t is string => t !== undefined))].sort() : [];
  const names = ["Sagamento", ...types.map((t) => `type ${t}`)].join(", ");
  const head = `import { ${names} } from "sagamento";\n\nconst api = new Sagamento({ token: process.env.${TOKEN}${typed ? "!" : ""} });\n`;

  const args = [...path.map((v) => JSON.stringify(v))];
  if (query.length > 0) args.push(tsLiteral(Object.fromEntries(query), 0));
  let setup = "";
  if (body !== undefined) {
    if (typed) {
      // The body in a variable of its type, so the sample names it.
      const name = variable(input!) === variable(result ?? "") ? `${variable(input!)}Body` : variable(input!);
      setup = `\nconst ${name}: ${input} = ${tsLiteral(body, 0)};\n`;
      args.push(name);
    } else args.push(tsLiteral(body, 0));
  }
  const method = `${dotted(group)}.${op.verb}(${args.join(", ")})`;
  if (op.verb === "list") {
    const item = variable(itemType(doc, op));
    return `${head}\nfor await (const ${item} of ${method}) {\n  console.log(${item});\n}\n`;
  }
  if (result === undefined) return `${head}${setup}\nawait ${method};\n`;
  return `${head}${setup}\nconst ${variable(result)}${typed ? `: ${result}` : ""} = await ${method};\n`;
}

function pythonCall(doc: Document, group: Group, op: Operation, request: ExampleRequest): PythonCall {
  const { path, query, body } = call(op, request);
  const type = op.verb === "list" ? itemType(doc, op) : responseType(doc, op);
  return {
    operationId: op.operationId,
    chain: ["api", ...group.segments.map((s) => snake(camel(s)))].join("."),
    verb: op.verb,
    path,
    query: query.map(([name, value]) => [snake(name), value]),
    bodyType: body === undefined ? null : bodyType(doc, op),
    body: body ?? null,
    result: type === undefined ? null : snake(type),
  };
}

function curl(op: Operation, request: ExampleRequest): string {
  let path = op.path;
  for (const [name, value] of Object.entries(request.pathValues)) path = path.replace(`{${name}}`, encodeURIComponent(String(value)));
  const required = new Set(op.query.filter((q) => q.required).map((q) => q.name));
  const query = request.query.filter(([name]) => required.has(name));
  const search = query.map(([name, value]) => `${encodeURIComponent(name)}=${encodeURIComponent(String(value))}`).join("&");
  const url = `${SERVER}${path}${search ? `?${search}` : ""}`;
  const lines = [op.method === "get" ? `curl ${shell(url)}` : `curl -X ${op.method.toUpperCase()} ${shell(url)}`];
  lines.push(`-H "Authorization: Bearer $${TOKEN}"`);
  for (const [name, value] of request.headers) lines.push(`-H ${shell(`${name}: ${String(value)}`)}`);
  if (request.idempotencyKey) lines.push(`-H "Idempotency-Key: \\"$(uuidgen)\\""`);
  if (op.body !== "none" && request.body !== undefined) {
    lines.push(`-H "Content-Type: application/json"`);
    lines.push(`-d ${shell(JSON.stringify(request.body, null, 2))}`);
  }
  return lines.join(" \\\n  ") + "\n";
}

/** A word for a POSIX shell, in single quotes unless it needs none. */
function shell(text: string): string {
  return /^[A-Za-z0-9_./:?=&%-]+$/.test(text) ? text : `'${text.replace(/'/g, `'\\''`)}'`;
}

function tsLiteral(value: unknown, depth: number): string {
  const pad = "  ".repeat(depth + 1);
  const end = "  ".repeat(depth);
  if (Array.isArray(value)) {
    return value.length === 0 ? "[]" : `[\n${value.map((v) => `${pad}${tsLiteral(v, depth + 1)},`).join("\n")}\n${end}]`;
  }
  if (value !== null && typeof value === "object") {
    const fields = Object.entries(value);
    if (fields.length === 0) return "{}";
    const key = (k: string) => (/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(k) ? k : JSON.stringify(k));
    return `{\n${fields.map(([k, v]) => `${pad}${key(k)}: ${tsLiteral(v, depth + 1)},`).join("\n")}\n${end}}`;
  }
  return JSON.stringify(value);
}

// The curl check: the sample read back as a request, and that request held
// to the spec (api-0006 D5). It reads only the form `curl` writes above.

export interface CurlRequest {
  method: string;
  url: URL;
  headers: Map<string, string>;
  body: unknown;
}

/** Reads a curl sample back into its request. */
export function readCurl(text: string): CurlRequest {
  const words = shellWords(text.replace(/ \\\n\s*/g, " ").trim());
  if (words.shift() !== "curl") throw new SampleError("doesn't start with curl");
  let method = "GET";
  let url: URL | undefined;
  const headers = new Map<string, string>();
  let body: unknown = undefined;
  while (words.length > 0) {
    const word = words.shift()!;
    if (word === "-X") method = words.shift() ?? "";
    else if (word === "-H") {
      const header = words.shift() ?? "";
      const colon = header.indexOf(":");
      headers.set(header.slice(0, colon).trim().toLowerCase(), header.slice(colon + 1).trim());
    } else if (word === "-d") body = JSON.parse(words.shift() ?? "");
    else if (url === undefined) url = new URL(word);
    else throw new SampleError(`doesn't know ${word}`);
  }
  if (!url) throw new SampleError("has no address");
  return { method, url, headers, body };
}

/** What a POSIX shell makes of the line: single quotes, double quotes with \" and $(…) or $VAR kept as written. */
function shellWords(line: string): string[] {
  const out: string[] = [];
  let i = 0;
  while (i < line.length) {
    while (line[i] === " ") i++;
    if (i >= line.length) break;
    let word = "";
    while (i < line.length && line[i] !== " ") {
      const c = line[i]!;
      if (c === "'") {
        const close = line.indexOf("'", i + 1);
        word += line.slice(i + 1, close);
        i = close + 1;
      } else if (c === '"') {
        i++;
        while (line[i] !== '"') {
          if (line[i] === "\\" && line[i + 1] === '"') {
            word += '"';
            i += 2;
          } else if (line.startsWith("$(", i)) {
            const close = line.indexOf(")", i);
            word += line.slice(i, close + 1);
            i = close + 1;
          } else word += line[i++];
        }
        i++;
      } else if (c === "\\" && line[i + 1] === "'") {
        word += "'";
        i += 2;
      } else word += line[i++];
    }
    out.push(word);
  }
  return out;
}

/** Every way a curl sample breaks the spec: its method and address, its headers, and its body against the request schema. */
export function checkCurl(doc: Document, op: Operation, text: string): string[] {
  const problems: string[] = [];
  let request: CurlRequest;
  try {
    request = readCurl(text);
  } catch (error) {
    return [error instanceof Error ? error.message : String(error)];
  }
  if (request.method !== op.method.toUpperCase()) problems.push(`sends ${request.method}, not ${op.method.toUpperCase()}`);
  if (request.url.origin !== SERVER) problems.push(`goes to ${request.url.origin}, not ${SERVER}`);
  const template = new RegExp(`^${op.path.replace(/\{[^}]+\}/g, "[^/]+")}$`);
  if (!template.test(request.url.pathname)) problems.push(`goes to ${request.url.pathname}, which isn't ${op.path}`);
  for (const q of op.query) {
    if (q.required && !request.url.searchParams.has(q.name)) problems.push(`leaves out the required query parameter ${q.name}`);
  }
  for (const name of request.url.searchParams.keys()) {
    if (!op.query.some((q) => q.name === name)) problems.push(`sends ${name}, which isn't a query parameter of ${op.path}`);
  }
  if (request.headers.get("authorization") !== `Bearer $${TOKEN}`) problems.push(`doesn't sign in with $${TOKEN}`);
  if (op.idempotencyKey && !/^"\$\(uuidgen\)"$/.test(request.headers.get("idempotency-key") ?? "")) {
    problems.push("sends no new Idempotency-Key");
  }
  const api = openApi(doc);
  const media = Object.entries(
    ((api.paths?.[op.path]?.[op.method] as { requestBody?: { content?: Record<string, { schema?: unknown }> } } | undefined)?.requestBody?.content ?? {}),
  )[0];
  if (media === undefined) {
    if (request.body !== undefined) problems.push("sends a body to an operation that takes none");
  } else if (request.body === undefined) {
    if (op.body === "required") problems.push("sends no body, which the operation requires");
  } else {
    if (request.headers.get("content-type") !== media[0]) problems.push(`sends its body as ${request.headers.get("content-type")}, not ${media[0]}`);
    const why = new Validator(api).check(media[1].schema, request.body);
    if (why) problems.push(`its body isn't valid against the request schema: ${why}`);
  }
  return problems;
}
