// This repository's pipeline, one step per command:
//
//   assemble [--from <dir>]   every live spec → build/openapi.json, build/specs.json
//                             (--from reads *.yaml in a folder, as if each were a pointer's document)
//   resources                 build/openapi.json → the resource classes and data types for each language
//   samples                   build/openapi.json → each operation's TypeScript, JavaScript and curl
//                             samples (build/samples.json, build/samples/<language>/), the
//                             curl ones checked against the spec here, and what
//                             scripts/python_samples.py writes the Python ones from
//                             (scripts/samples.sh runs both; platform-api api-0006 D5)
//   release <commit>          the comparisons in build/ → build/release.json and notes.md;
//                             prints the version, or nothing if nothing changed
//   normalize <in> <out>      a document in the standard form the breaking-change guard
//                             compares (normalize.ts): the same meaning, written one way
//   stamp <version> <file>    sets the document's info.version: a release's own version
//                             once it is worked out, or 0.0.0 (UNRELEASED) to compare
//                             the last release's document with this run's
//
// The generators run between the two (scripts/generate.sh).

import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { basename, join, resolve as resolvePath } from "node:path";
import { emitPython, emitPythonModels } from "./emit-python.ts";
import { emitTypeScript, emitTypeScriptTypes } from "./emit-typescript.ts";
import { fromBytes, liveSpecs } from "./live-specs.ts";
import { merge, openApi, stamp, UNRELEASED, type Document, type LiveSpec } from "./merge.ts";
import { normalize } from "./normalize.ts";
import { writeRelease } from "./release.ts";
import { checkCurl, samples, SampleError } from "./samples.ts";
import { resources, type Group, type Operation } from "@sagamento/api-conventions";

const ROOT = resolvePath(import.meta.dirname, "../..");
const BUILD = join(ROOT, "build");

async function assemble(from: string | undefined): Promise<void> {
  const specs = from ? await fromFolder(from) : await liveSpecs();
  const merged = merge(specs);
  resources(openApi(merged)); // refuse a document the SDK can't name before anything is generated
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
  const root = resources(openApi(merged));
  await writeFile(join(ROOT, "typescript/src/resources.gen.ts"), emitTypeScript(root, merged));
  await writeFile(join(ROOT, "typescript/src/types.gen.ts"), emitTypeScriptTypes(merged));
  await writeFile(join(ROOT, "python/src/sagamento/resources.py"), emitPython(root, merged));
  await writeFile(join(ROOT, "python/src/sagamento/models.py"), emitPythonModels(merged));
  console.log("wrote the resource classes and the data types");
}

async function emitSamples(): Promise<void> {
  const merged = JSON.parse(await readFile(join(BUILD, "openapi.json"), "utf8")) as Document;
  const { samples: all, python } = samples(merged);
  const ops = new Map<string, Operation>();
  const walk = (group: Group): void => {
    for (const op of group.operations) ops.set(op.operationId, op);
    group.children.forEach(walk);
  };
  walk(resources(openApi(merged)));
  const problems = all.flatMap((s) => checkCurl(merged, ops.get(s.operationId)!, s.curl).map((p) => `${s.operationId} (curl): ${p}`));
  if (problems.length > 0) throw new SampleError(`the samples break the spec:\n${problems.join("\n")}`);
  const dir = join(BUILD, "samples");
  for (const [language, extension] of [["typescript", "ts"], ["javascript", "js"], ["curl", "sh"]] as const) {
    await mkdir(join(dir, language), { recursive: true });
    for (const s of all) await writeFile(join(dir, language, `${s.operationId}.${extension}`), s[language]);
  }
  await writeFile(join(BUILD, "samples.json"), JSON.stringify(all, null, 2) + "\n");
  await writeFile(join(BUILD, "samples.python.json"), JSON.stringify(python, null, 2) + "\n");
  console.log(`wrote ${all.length} operations' TypeScript, JavaScript and curl samples; the curl ones keep the spec`);
}

async function stampFile(version: string, file: string): Promise<void> {
  const document = stamp(JSON.parse(await readFile(file, "utf8")) as Document, version);
  await writeFile(file, JSON.stringify(document, null, 2) + "\n");
  console.log(`${file}: info.version ${version}${version === UNRELEASED ? " (unreleased, for the comparison)" : ""}`);
}

const [command, ...args] = process.argv.slice(2);
const fromIndex = args.indexOf("--from");
try {
  if (command === "assemble") await assemble(fromIndex >= 0 ? resolvePath(args[fromIndex + 1]) : undefined);
  else if (command === "resources") await emitResources();
  else if (command === "samples") await emitSamples();
  else if (command === "normalize" && args[0] && args[1]) {
    const document = JSON.parse(await readFile(resolvePath(args[0]), "utf8")) as Document;
    await writeFile(resolvePath(args[1]), JSON.stringify(normalize(document), null, 2) + "\n");
  } else if (command === "stamp" && args[0] && args[1]) await stampFile(args[0], resolvePath(args[1]));
  else if (command === "release" && args[0]) process.stdout.write((await writeRelease(ROOT, args[0])) ?? "");
  else throw new Error("usage: cli.ts assemble [--from <dir>] | resources | samples | release <commit> | normalize <in> <out> | stamp <version> <file>");
} catch (error) {
  console.error(error instanceof Error ? `${error.name}: ${error.message}` : error);
  process.exitCode = 1;
}
