// The next release's version, worked out by machine (platform ADR 0089 D3,
// D12): the larger of the spec diff and each language's public-surface
// diff. Nobody picks a number.
//
// The SDK starts at 0.1.0 and stays below 1.0.0 until launch, as the
// project owner chose on 2026-11-30. Below 1.0.0, semver's first number is
// 0, so the second plays the major's part: a breaking change raises it, and
// anything else raises the third.

export type Kind = "major" | "minor" | "patch" | "none";
const ORDER: readonly Kind[] = ["none", "patch", "minor", "major"];

export const FIRST = "0.1.0";

export class VersionError extends Error {
  override name = "VersionError";
}

export function largest(kinds: readonly Kind[]): Kind {
  return kinds.reduce<Kind>((a, b) => (ORDER.indexOf(b) > ORDER.indexOf(a) ? b : a), "none");
}

/** undefined: nothing changed, so nothing is released. */
export function nextVersion(previous: string | undefined, kind: Kind): string | undefined {
  if (previous === undefined) return FIRST;
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(previous);
  if (!match) throw new VersionError(`the last release's version ${previous} isn't x.y.z`);
  const [major, minor, patch] = match.slice(1).map(Number);
  if (kind === "none") return undefined;
  if (major === 0) return kind === "major" ? `0.${minor + 1}.0` : `0.${minor}.${patch + 1}`;
  if (kind === "major") return `${major + 1}.0.0`;
  if (kind === "minor") return `${major}.${minor + 1}.0`;
  return `${major}.${minor}.${patch + 1}`;
}

/** One entry of oasdiff's `breaking` or `changelog` output (-f json). */
export interface OasdiffChange {
  id: string;
  text: string;
  level: number; // 1 info, 2 warning, 3 error
  operation?: string;
  path?: string;
}

const ERROR = 3;

/**
 * The spec diff's kind (ADR 0065 D6 rules). A breaking change inside a live
 * API version stops the pipeline (ADR 0045 D3): the service's own CI should
 * have refused it, so it is never released as a surprise major.
 */
export function specKind(changelog: readonly OasdiffChange[], diff: unknown): Kind {
  const breaking = changelog.filter((c) => c.level >= ERROR);
  if (breaking.length) {
    throw new VersionError(
      `a live API version changed in a breaking way:\n${breaking.map((c) => `  ${c.operation ?? ""} ${c.path ?? ""}: ${c.text}`).join("\n")}`,
    );
  }
  if (changelog.length) return "minor";
  return diff !== null && typeof diff === "object" && Object.keys(diff).length > 0 ? "patch" : "none";
}

/**
 * The TypeScript surface's kind, from two api-extractor reports: a line
 * gone (removed or changed) is a major, a line only added is a minor.
 * Comments and blank lines don't count.
 */
export function reportKind(previous: string, current: string): Kind {
  const lines = (report: string) =>
    report
      .split("\n")
      .map((l) => l.trimEnd())
      .filter((l) => l.trim() !== "" && !l.trim().startsWith("//"));
  const count = (list: string[]) => list.reduce((m, l) => m.set(l, (m.get(l) ?? 0) + 1), new Map<string, number>());
  const before = count(lines(previous));
  const after = count(lines(current));
  for (const [line, n] of before) if ((after.get(line) ?? 0) < n) return "major";
  for (const [line, n] of after) if ((before.get(line) ?? 0) < n) return "minor";
  return "none";
}

/** The Python surface's kind: the first line python-surface.py prints. */
export function pythonKind(output: string): Kind {
  const first = output.split("\n")[0]?.trim();
  if (first === "major" || first === "minor" || first === "none") return first;
  throw new VersionError(`python-surface.py printed ${JSON.stringify(first)}`);
}
