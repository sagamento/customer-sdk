// Serves build/site as CloudFront serves the bucket (platform-infra's stack
// platform-developer-site): a folder's index.html, a path without an
// extension redirected to its folder, a missing file as /404.html with a
// 404, and the site's Content-Security-Policy on every response: the
// reference pages' own policy on theirs (api-0004 D4). For the browser
// check (check.ts) and for looking at the site locally.
//
//   node site/src/serve.ts <dir> <port> <policy> <reference-pages-policy>

import { createServer, type Server } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".yaml": "application/yaml",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".txt": "text/plain; charset=utf-8",
  ".woff2": "font/woff2",
};

export function contentType(path: string): string {
  return TYPES[extname(path).toLowerCase()] ?? "application/octet-stream";
}

/** The REST reference's pages: the only ones whose policy allows inline styles. */
export const REFERENCE_PAGES = /^\/(?:releases\/[^/]+\/)?reference\//;

export interface Policies {
  site: string;
  reference: string;
}

export function serve(dir: string, port: number, policies: Policies): Promise<Server> {
  const server = createServer(async (request, response) => {
    const path = decodeURIComponent(new URL(request.url ?? "/", "http://localhost").pathname);
    const last = path.slice(path.lastIndexOf("/") + 1);
    if (last !== "" && !last.includes(".")) {
      response.writeHead(301, { location: `${path}/` }).end();
      return;
    }
    const file = normalize(join(dir, path.endsWith("/") ? `${path}index.html` : path));
    const headers = { "content-security-policy": REFERENCE_PAGES.test(path) ? policies.reference : policies.site };
    try {
      if (!file.startsWith(normalize(dir))) throw new Error("outside");
      const body = await readFile(file);
      response.writeHead(200, { ...headers, "content-type": contentType(file) }).end(body);
    } catch {
      const body = await readFile(join(dir, "404.html")).catch(() => Buffer.from("Not found"));
      response.writeHead(404, { ...headers, "content-type": TYPES[".html"] }).end(body);
    }
  });
  return new Promise((resolve) => server.listen(port, "127.0.0.1", () => resolve(server)));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [dir, port, site, reference] = process.argv.slice(2);
  if (!dir || !port || !site || !reference) throw new Error("usage: serve.ts <dir> <port> <policy> <reference-pages-policy>");
  await serve(dir, Number(port), { site, reference });
  console.log(`http://127.0.0.1:${port}/`);
}
