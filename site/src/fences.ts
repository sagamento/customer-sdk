// The guides' code blocks (platform-api api-0006 D3, D4, D5). A block's info
// names its language, so the language switch shows it only to readers of
// that language, and the release checks it like a sample:
//
//   ```typescript   ```javascript   ```python   ```curl
//
// A command for some languages names them after `sh`; a plain `sh` or
// `json` block shows for every language:
//
//   ```sh typescript javascript
//
// guideCode() reads them back out of the guides for scripts/samples.sh.

import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { LANGUAGES, type Language } from "./reference.ts";

export interface Fence {
  /** highlight.js's grammar. */
  grammar: string;
  /** The languages it shows for; empty for every one. */
  languages: Language[];
}

const GRAMMARS: Record<Language, string> = { typescript: "typescript", javascript: "javascript", python: "python", curl: "bash" };
const OTHERS: Record<string, string> = { sh: "bash", json: "json" };

export function fence(info: string): Fence {
  const [first = "", ...rest] = info.trim().split(/\s+/);
  if ((LANGUAGES as readonly string[]).includes(first)) {
    if (rest.length > 0) throw new Error(`a \`\`\`${info} block: a language's block names nothing else`);
    return { grammar: GRAMMARS[first as Language], languages: [first as Language] };
  }
  const grammar = OTHERS[first];
  if (!grammar) throw new Error(`a \`\`\`${info || "(no language)"} block: name one of ${[...LANGUAGES, ...Object.keys(OTHERS)].join(", ")}`);
  for (const name of rest) {
    if (!(LANGUAGES as readonly string[]).includes(name)) throw new Error(`a \`\`\`${info} block: ${name} isn't one of ${LANGUAGES.join(", ")}`);
  }
  return { grammar, languages: rest as Language[] };
}

/** The checked languages' files, by extension. */
const CHECKED: Partial<Record<Language, string>> = { typescript: "ts", javascript: "js", python: "py" };

export interface GuideCode {
  language: Language;
  /** guide_<topic>_<n>.<ext>, the name the check reports: a module name in every language. */
  file: string;
  code: string;
}

/** Every TypeScript, JavaScript and Python block in the guides, each a whole program. */
export function guideCode(guides: string): GuideCode[] {
  const out: GuideCode[] = [];
  const pages = readdirSync(guides, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".md")).sort();
  for (const page of pages) {
    const topic = relative(guides, join(guides, page)).replace(/\/index\.md$/, "").replace(/\.md$/, "").replace(/\//g, "-");
    const text = readFileSync(join(guides, page), "utf8");
    const counts = new Map<Language, number>();
    for (const match of text.matchAll(/^```([^\n]*)\n([\s\S]*?)^```$/gm)) {
      const { languages } = fence(match[1]!);
      if (languages.length !== 1) continue;
      const language = languages[0]!;
      const extension = CHECKED[language];
      if (!extension || match[1]!.trim() !== language) continue;
      const n = (counts.get(language) ?? 0) + 1;
      counts.set(language, n);
      out.push({ language, file: `guide_${topic.replace(/-/g, "_")}_${n}.${extension}`, code: match[2]! });
    }
  }
  return out;
}
