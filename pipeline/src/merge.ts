// Merges every live spec into the one public document (platform ADR 0089
// D2, D11). Nothing is renamed: a path or a component name that two specs
// define differently stops the pipeline and names both.
//
// The shared types, parameters, pages and problem examples are
// @sagamento/api-conventions', defined once there and owned by Public API &
// SDK (ADR 0093 D4), not by any service. A service's document carries the
// ones its build added; the merge leaves them out and adds the ones the
// merged document uses from the api-conventions this SDK is built with.

import { isDeepStrictEqual } from "node:util";
import { isSharedName, requiredComponents, type OpenApiDocument } from "@sagamento/api-conventions";

/**
 * The merged document's version until a release stamps it (cli.ts stamp):
 * the version is worked out by comparing documents, so it can't be in the
 * document being compared. Every comparison sets both sides to this.
 */
export const UNRELEASED = "0.0.0";

/** The document with info.version set to a release's version, or to UNRELEASED. */
export function stamp(document: Document, version: string): Document {
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error(`not a version: ${version}`);
  const info = document.info;
  if (info === null || typeof info !== "object" || Array.isArray(info)) throw new Error("the document has no info");
  return { ...document, info: { ...info, version } };
}

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
export type Document = { [key: string]: Json };

/**
 * The document as api-conventions reads it (its resource rule, its
 * resolver), once it is known to be one: an OpenAPI version, a title and a
 * version, and paths and components that are objects of objects.
 */
export function openApi(document: Document): OpenApiDocument {
  const info = object(document.info);
  if (typeof document.openapi !== "string") throw new MergeError("the document has no openapi version");
  if (typeof info.title !== "string" || typeof info.version !== "string") throw new MergeError("the document's info has no title or version");
  for (const section of ["paths", "components"] as const) {
    const value = document[section];
    if (value === undefined) continue;
    if (!isObject(value) || !Object.values(value).every(isObject)) throw new MergeError(`the document's ${section} is not an object of objects`);
  }
  return document as OpenApiDocument;
}

function isObject(value: Json | undefined): value is { [key: string]: Json } {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** One stack's live spec, as its pointer names it. */
export interface LiveSpec {
  stack: string;
  key: string;
  sha256: string;
  document: Document;
}

export class MergeError extends Error {
  override name = "MergeError";
}

const SERVER = "https://api.sagamento.com";
const COMPONENT_SECTIONS = ["schemas", "responses", "parameters", "requestBodies", "headers", "examples", "links"] as const;

export function merge(specs: readonly LiveSpec[]): Document {
  if (specs.length === 0) throw new MergeError("no live specs");
  const sorted = [...specs].sort((a, b) => a.stack.localeCompare(b.stack));
  for (const spec of sorted) checkVersion(spec);

  const paths: Record<string, Json> = {};
  const pathOwner = new Map<string, string>();
  const components: Record<string, Record<string, Json>> = {};
  const componentOwner = new Map<string, string>();
  const schemes: Record<string, Json> = {};
  const tags = new Map<string, Json>();

  for (const spec of sorted) {
    const doc = spec.document;
    for (const [path, item] of entries(doc.paths)) {
      const owner = pathOwner.get(path);
      if (owner) throw new MergeError(`${path} is in both ${owner} and ${spec.stack}`);
      pathOwner.set(path, spec.stack);
      paths[path] = item;
    }
    const docComponents = object(doc.components);
    const ownSchemas = object(docComponents.schemas);
    for (const section of COMPONENT_SECTIONS) {
      for (const [name, value] of entries(docComponents[section])) {
        const page = section === "schemas" && name.endsWith("Page") && Object.hasOwn(ownSchemas, name.slice(0, -4));
        if (isSharedName(section, name) || page) continue; // api-conventions', added below
        const id = `${section}/${name}`;
        const target = (components[section] ??= {});
        if (name in target) {
          if (!isDeepStrictEqual(target[name], value)) {
            throw new MergeError(`components/${id} differs between ${componentOwner.get(id)} and ${spec.stack}`);
          }
          continue;
        }
        target[name] = value;
        componentOwner.set(id, spec.stack);
      }
    }
    for (const [name, scheme] of entries(docComponents.securitySchemes)) {
      schemes[name] = name in schemes ? mergeScheme(name, schemes[name], scheme, spec.stack) : scheme;
    }
    for (const tag of array(doc.tags)) {
      const name = String(object(tag).name);
      if (tags.has(name) && !isDeepStrictEqual(tags.get(name), tag)) {
        throw new MergeError(`tag ${name} differs in ${spec.stack}`);
      }
      tags.set(name, tag);
    }
  }

  // api-conventions' parts the merged document uses, from this SDK's version.
  const shared = requiredComponents({ paths, components } as never);
  for (const [section, named] of Object.entries(shared)) {
    if (Object.keys(named).length > 0) components[section] = { ...(components[section] ?? {}), ...(named as Record<string, Json>) };
  }

  const merged: Document = {
    openapi: "3.1.1",
    info: {
      title: "Sagamento API",
      version: UNRELEASED,
      description: "One API for every Sagamento capability, assembled from each service's live spec.",
    },
    servers: [{ url: SERVER }],
    paths: sortKeys(paths),
    components: sortKeys({
      ...Object.fromEntries(Object.entries(components).map(([k, v]) => [k, sortKeys(v)])),
      ...(Object.keys(schemes).length ? { securitySchemes: sortKeys(schemes) } : {}),
    }),
  };
  if (tags.size) merged.tags = [...tags.values()];
  return merged;
}

function checkVersion(spec: LiveSpec): void {
  const version = String(spec.document.openapi ?? "");
  if (!version.startsWith("3.1.")) throw new MergeError(`${spec.stack} is OpenAPI ${version || "?"}, not 3.1`);
  const servers = array(spec.document.servers).map((s) => object(s).url);
  if (servers.length !== 1 || servers[0] !== SERVER) {
    throw new MergeError(`${spec.stack} must name exactly one server, ${SERVER}`);
  }
}

// Every service signs in through the same OAuth flows; each spec lists its
// own scopes (ADR 0088), so the merged scheme carries their union. Anything
// else about a scheme must be identical.
function mergeScheme(name: string, a: Json, b: Json, stack: string): Json {
  if (!isDeepStrictEqual(withoutScopes(a), withoutScopes(b))) {
    throw new MergeError(`security scheme ${name} differs in ${stack}`);
  }
  const flows: Record<string, Json> = {};
  for (const [kind, flow] of entries(object(a).flows)) {
    const scopes = { ...object(object(flow).scopes) };
    for (const [scope, text] of entries(object(object(object(b).flows)[kind]).scopes)) {
      if (scope in scopes && scopes[scope] !== text) {
        throw new MergeError(`scope ${scope} is described differently in ${stack}`);
      }
      scopes[scope] = text;
    }
    flows[kind] = { ...object(flow), scopes: sortKeys(scopes) };
  }
  return { ...object(a), ...(Object.keys(flows).length ? { flows } : {}) };
}

function withoutScopes(scheme: Json): Json {
  const flows = entries(object(scheme).flows).map(([kind, flow]) => {
    const { scopes: _scopes, ...rest } = object(flow);
    return [kind, rest];
  });
  return { ...object(scheme), flows: Object.fromEntries(flows) };
}

export function object(value: Json | undefined): Record<string, Json> {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value : {};
}

export function array(value: Json | undefined): Json[] {
  return Array.isArray(value) ? value : [];
}

export function entries(value: Json | undefined): [string, Json][] {
  return Object.entries(object(value));
}

function sortKeys<T extends Json>(value: Record<string, T>): Record<string, T> {
  return Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}
