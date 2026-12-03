// Decides the release (platform ADR 0089 D3, D12) from what scripts/
// release-inputs.sh put in build/, and writes its record and notes.
//
// Reads (each "previous" file only exists after the first release):
//   build/previous/release.json        the last release's record
//   build/previous/typescript.api.md   its TypeScript surface
//   build/oasdiff-changelog.json       oasdiff changelog, last spec → this one
//   build/oasdiff-diff.json            oasdiff diff, the same
//   build/surface/typescript.api.md    this run's TypeScript surface
//   build/surface/python.txt           python-surface.py, last release → this one
//   build/commits.txt                  commit subjects since the last release
//   build/specs.json                   the live specs this run built from
//   build/samples.json                 every operation's samples (scripts/samples.sh)
//   site/pages/guides/                 the guides, whose code is checked with the release
// Writes build/release.json and build/notes.md, and prints the version, or
// nothing when nothing changed.

import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { readdir, readFile, stat, writeFile } from "node:fs/promises";
import { join, relative } from "node:path";
import { largest, nextVersion, pythonKind, reportKind, specKind, type Kind, type OasdiffChange } from "./version.ts";

export interface ReleaseRecord {
  version: string;
  commit: string;
  specs: { stack: string; key: string; sha256: string }[];
  /**
   * sha256 over both packages' files and the samples, so a change to the
   * code or to a sample alone is a patch: the site shows only what was
   * released, so a sample reaches it only in a release (platform-api api-0006 D5).
   */
  content: string;
  kinds: { spec: Kind; typescript: Kind; python: Kind; content: Kind };
}

export async function decide(root: string, commit: string): Promise<ReleaseRecord | undefined> {
  const build = join(root, "build");
  const read = (path: string) => readFile(join(build, path), "utf8");
  const content = await contentHash([join(root, "typescript/dist"), join(root, "python/src/sagamento"), join(build, "samples.json"), join(root, "site/pages/guides")], root);
  const specs = JSON.parse(await read("specs.json")) as ReleaseRecord["specs"];

  if (!existsSync(join(build, "previous/release.json"))) {
    const kinds = { spec: "none", typescript: "none", python: "none", content: "none" } as const;
    return { version: nextVersion(undefined, "none")!, commit, specs, content, kinds };
  }
  const previous = JSON.parse(await read("previous/release.json")) as ReleaseRecord;
  const kinds = {
    spec: specKind(JSON.parse(await read("oasdiff-changelog.json")) as OasdiffChange[], JSON.parse(await read("oasdiff-diff.json"))),
    typescript: reportKind(await read("previous/typescript.api.md"), await read("surface/typescript.api.md")),
    python: pythonKind(await read("surface/python.txt")),
    content: (content === previous.content ? "none" : "patch") as Kind,
  };
  const version = nextVersion(previous.version, largest(Object.values(kinds)));
  return version ? { version, commit, specs, content, kinds } : undefined;
}

export async function notes(root: string, record: ReleaseRecord): Promise<string> {
  const build = join(root, "build");
  const optional = async (path: string) => (existsSync(join(build, path)) ? readFile(join(build, path), "utf8") : "");
  const changes = existsSync(join(build, "oasdiff-changelog.json"))
    ? (JSON.parse(await optional("oasdiff-changelog.json")) as OasdiffChange[])
    : [];
  const python = (await optional("surface/python.txt")).split("\n").slice(1).filter(Boolean);
  const commits = (await optional("commits.txt")).split("\n").filter(Boolean);
  const section = (title: string, lines: string[]) => (lines.length ? [`### ${title}`, "", ...lines.map((l) => `- ${l}`), ""] : []);
  return [
    `Built from ${record.specs.map((s) => `${s.stack} (\`${s.sha256.slice(0, 12)}\`)`).join(", ")}.`,
    "",
    ...section(
      "API changes",
      changes.map((c) => `${c.operation ?? ""} \`${c.path ?? ""}\`: ${c.text}`),
    ),
    ...section("Python surface", python),
    ...section("Commits", commits),
  ].join("\n");
}

/** sha256 over every file in `paths`, each a folder or a file, by its path from `root` and its bytes. */
async function contentHash(paths: string[], root: string): Promise<string> {
  const hash = createHash("sha256");
  const files: string[] = [];
  const walk = async (dir: string): Promise<void> => {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      if (entry.name === "__pycache__") continue;
      const path = join(dir, entry.name);
      if (entry.isDirectory()) await walk(path);
      else files.push(path);
    }
  };
  for (const path of paths) {
    if ((await stat(path)).isDirectory()) await walk(path);
    else files.push(path);
  }
  for (const file of files.map((f) => relative(root, f)).sort()) {
    hash.update(file).update("\0").update(await readFile(join(root, file))).update("\0");
  }
  return hash.digest("hex");
}

export async function writeRelease(root: string, commit: string): Promise<string | undefined> {
  const record = await decide(root, commit);
  if (!record) return undefined;
  await writeFile(join(root, "build/release.json"), JSON.stringify(record, null, 2) + "\n");
  await writeFile(join(root, "build/notes.md"), await notes(root, record));
  return record.version;
}
