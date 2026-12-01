// Makes a generated HTML page work under the site's security policy
// (api-0004 D4: script-src 'self', style-src 'self', set by CloudFront):
//
//   * each inline <script> becomes a file, loaded from the same place in
//     the page, so it runs at the same moment;
//   * each <style> becomes a file, linked from the same place;
//   * each style="…" attribute becomes a class, its rule in one file per page;
//   * anything else the policy would block stops the build, naming the page:
//     an event handler attribute, a javascript: URL, or a script, stylesheet,
//     image or frame from another site.
//
// Files are named by their content's hash, so the same content is one file
// however many pages use it, and a file never changes once published.

import { createHash } from "node:crypto";
import { defaultTreeAdapter as tree, parse, parseFragment, serialize } from "parse5";
import type { DefaultTreeAdapterMap } from "parse5";

type Node = DefaultTreeAdapterMap["node"];
type Element = DefaultTreeAdapterMap["element"];
type ParentNode = DefaultTreeAdapterMap["parentNode"];
type ChildNode = DefaultTreeAdapterMap["childNode"];

/** A file the page needs, at `path` below the assets URL. */
export interface Asset {
  name: string;
  body: string | Buffer;
}

export interface Options {
  /** The URL path the assets are served from, ending in "/". */
  assets: string;
  /** The page's file name, for errors. */
  where: string;
  /** HTML added at the end of <head>. */
  head?: string;
  /** HTML added at the start of <body>. */
  bodyStart?: string;
  /**
   * Keep <style> elements and style attributes in the page: only for pages
   * the policy lets use inline styles (Redoc's, api-0004 D4). Fonts embedded
   * in them as data: URLs still become files.
   */
  inlineStyles?: boolean;
}

export interface Result {
  html: string;
  assets: Asset[];
}

const URL_ATTRIBUTES = new Set(["href", "src", "action", "formaction", "xlink:href"]);
const FETCHED_ELSEWHERE = /^(?:[a-z][a-z0-9+.-]*:)?\/\//i;

export function externalize(html: string, options: Options): Result {
  const document = parse(html);
  const assets = new Map<string, Asset>();
  const styleRules: string[] = [];
  const problems: string[] = [];

  const asset = (body: string | Buffer, extension: "js" | "css" | "woff" | "woff2"): string => {
    const name = `${hash(body)}.${extension}`;
    assets.set(name, { name, body });
    return options.assets + name;
  };

  walk(document, (element) => {
    for (const attribute of element.attrs) {
      const name = attribute.name.toLowerCase();
      if (name.startsWith("on")) problems.push(`<${element.tagName} ${name}="…">: an event handler attribute`);
      if (URL_ATTRIBUTES.has(name) && /^\s*javascript:/i.test(attribute.value)) {
        problems.push(`<${element.tagName} ${name}="javascript:…">`);
      }
    }

    const style = attributeOf(element, "style");
    if (style !== undefined && !options.inlineStyles) {
      removeAttribute(element, "style");
      if (style.trim() !== "") {
        const className = `sa-${hash(style)}`;
        styleRules.push(`.${className}{${style}}`);
        setAttribute(element, "class", [attributeOf(element, "class"), className].filter(Boolean).join(" "));
      }
    }

    switch (element.tagName) {
      case "script": {
        const src = attributeOf(element, "src");
        if (src !== undefined) {
          if (FETCHED_ELSEWHERE.test(src)) problems.push(`<script src="${src}">: a script from another site`);
          return;
        }
        const body = textOf(element);
        element.childNodes = [];
        setAttribute(element, "src", asset(body, "js"));
        return;
      }
      case "style": {
        if (options.inlineStyles) {
          const text = element.childNodes.find((child) => child.nodeName === "#text");
          if (text && "value" in text) text.value = fontsToFiles(text.value, asset);
          return;
        }
        const link = tree.createElement("link", element.namespaceURI, [
          { name: "rel", value: "stylesheet" },
          { name: "href", value: asset(textOf(element), "css") },
        ]);
        replace(element, link);
        return;
      }
      case "link": {
        const href = attributeOf(element, "href") ?? "";
        const rel = (attributeOf(element, "rel") ?? "").toLowerCase().split(/\s+/);
        const fetched = ["stylesheet", "modulepreload", "preload", "prefetch", "icon", "manifest"].some((r) => rel.includes(r));
        if (fetched && FETCHED_ELSEWHERE.test(href)) problems.push(`<link rel="${rel.join(" ")}" href="${href}">: from another site`);
        return;
      }
      case "img":
      case "iframe":
      case "frame":
      case "embed":
      case "object":
      case "audio":
      case "video":
      case "source": {
        if (element.tagName !== "img" && element.tagName !== "source") {
          problems.push(`<${element.tagName}>: the policy allows no frames or embedded objects`);
          return;
        }
        const src = attributeOf(element, "src") ?? "";
        if (FETCHED_ELSEWHERE.test(src)) problems.push(`<${element.tagName} src="${src}">: from another site`);
        return;
      }
    }
  });

  if (problems.length > 0) {
    throw new Error(`${options.where} can't work under the site's security policy:\n  ${problems.join("\n  ")}`);
  }

  const head = find(document, "head");
  const body = find(document, "body");
  if (!head || !body) throw new Error(`${options.where}: no <head> or <body>`);

  if (styleRules.length > 0) {
    head.childNodes.push(
      ...adopt(head, `<link rel="stylesheet" href="${asset([...new Set(styleRules)].join("\n") + "\n", "css")}">`),
    );
  }
  if (options.head) head.childNodes.push(...adopt(head, options.head));
  if (options.bodyStart) body.childNodes.unshift(...adopt(body, options.bodyStart));

  return { html: serialize(document), assets: [...assets.values()] };
}

/** Fonts embedded as data: URLs become files: the policy loads fonts only from the site. */
export function fontsToFiles(css: string, asset: (body: Buffer, extension: "woff" | "woff2") => string): string {
  return css.replace(/url\(\s*(["']?)data:(?:application|font)\/(?:font-)?(woff2?);base64,([A-Za-z0-9+/=]+)\1\s*\)/g, (_, _quote, kind: "woff" | "woff2", data: string) => {
    return `url(${asset(Buffer.from(data, "base64"), kind)})`;
  });
}

/** The first 16 hex digits of the content's SHA-256: enough to never collide here. */
export function hash(content: string | Uint8Array): string {
  return createHash("sha256").update(content).digest("hex").slice(0, 16);
}

function walk(node: Node, visit: (element: Element) => void): void {
  if ("tagName" in node) visit(node);
  const children = "content" in node && node.content ? node.content.childNodes : "childNodes" in node ? node.childNodes : [];
  // A copy: visiting may replace the child it is given.
  for (const child of [...children]) walk(child, visit);
}

function find(node: Node, tagName: string): Element | undefined {
  if ("tagName" in node && node.tagName === tagName) return node;
  for (const child of "childNodes" in node ? node.childNodes : []) {
    const found = find(child, tagName);
    if (found) return found;
  }
  return undefined;
}

function textOf(element: Element): string {
  return element.childNodes.map((child) => ("value" in child && child.nodeName === "#text" ? child.value : "")).join("");
}

function attributeOf(element: Element, name: string): string | undefined {
  return element.attrs.find((attribute) => attribute.name === name)?.value;
}

function setAttribute(element: Element, name: string, value: string): void {
  const existing = element.attrs.find((attribute) => attribute.name === name);
  if (existing) existing.value = value;
  else element.attrs.push({ name, value });
}

function removeAttribute(element: Element, name: string): void {
  element.attrs = element.attrs.filter((attribute) => attribute.name !== name);
}

function replace(old: Element, replacement: Element): void {
  const parent = old.parentNode as ParentNode;
  tree.insertBefore(parent, replacement, old);
  tree.detachNode(old);
}

function adopt(parent: Element, html: string): ChildNode[] {
  const nodes = parseFragment(html).childNodes;
  for (const node of nodes) node.parentNode = parent;
  return nodes;
}
