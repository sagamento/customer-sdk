// platform-sdk's pipeline, one step per command:
//
//   assemble [--from <dir>]   every live spec → build/openapi.json, build/specs.json
//                             (--from reads *.yaml in a folder, as if each were a pointer's document)
//   resources                 build/openapi.json → the resource classes for each language
//   release <commit>          the comparisons in build/ → build/release.json and notes.md;
//                             prints the version, or nothing if nothing changed
//
// The generators run between the two (scripts/generate.sh).

import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { basename, join, resolve as resolvePath } from "node:path";
import { emitPython } from "./emit-python.ts";
import { emitTypeScript } from "./emit-typescript.ts";
import { fromBytes, liveSpecs } from "./live-specs.ts";
import { merge, type Document, type LiveSpec } from "./merge.ts";
import { writeRelease } from "./release.ts";
import { resources } from "./resources.ts";

const ROOT = resolvePath(import.meta.dirname, "../..");
const BUILD = join(ROOT, "build");

async function assemble(from: string | undefined): Promise<void> {
  const specs = from ? await fromFolder(from) : await liveSpecs();
  const merged = merge(specs);
  resources(merged); // refuse a document the SDK can't name before anything is generated
  await mkdir(BUILD, { recursive: true });
  await writeFile(join(BUILD, "openapi.json"), JSON.stringify(merged, null, 2) + "\n");
  const record = specs.map(({ stack, key, sha256 }) => ({ stack, key, sha256 }));
  await writeFile(join(BUILD, "specs.json"), JSON.stringify(record, null, 2) + "\n");
  console.log(`assembled ${specs.length} live spec(s): ${record.map((r) => r.stack).join(", ")}`);
}

async function fromFolder(dir: string): Promise<LiveSpec[]> {
  const files = (await readdir(dir)).filter((f) => f.endsWith(".yaml")).sort();
  return Promise.all(
    files.map(async (file) => {
      const bytes = await readFile(join(dir, file));
      const sha256 = createHash("sha256").update(bytes).digest("hex");
      return fromBytes({ stack: basename(file, ".yaml"), key: file, sha256 }, bytes);
    }),
  );
}

async function emitResources(): Promise<void> {
  const merged = JSON.parse(await readFile(join(BUILD, "openapi.json"), "utf8")) as Document;
  const root = resources(merged);
  await writeFile(join(ROOT, "typescript/src/resources.gen.ts"), emitTypeScript(root));
  await writeFile(join(ROOT, "python/src/sagamento/resources.py"), emitPython(root, merged));
  console.log("wrote the resource classes");
}

const [command, ...args] = process.argv.slice(2);
const fromIndex = args.indexOf("--from");
try {
  if (command === "assemble") await assemble(fromIndex >= 0 ? resolvePath(args[fromIndex + 1]) : undefined);
  else if (command === "resources") await emitResources();
  else if (command === "release" && args[0]) process.stdout.write((await writeRelease(ROOT, args[0])) ?? "");
  else throw new Error("usage: cli.ts assemble [--from <dir>] | resources | release <commit>");
} catch (error) {
  console.error(error instanceof Error ? `${error.name}: ${error.message}` : error);
  process.exitCode = 1;
}
