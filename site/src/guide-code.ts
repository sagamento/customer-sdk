// Writes the guides' TypeScript, JavaScript and Python into the samples'
// folders (platform-api api-0006 D4, D5), each block a program of its own,
// so scripts/check-samples.sh checks them against the packages being
// released as it checks the samples. A failure names the guide and block.
//
//   node site/src/guide-code.ts <build/samples>

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { guideCode } from "./fences.ts";

const [out] = process.argv.slice(2);
if (!out) throw new Error("usage: guide-code.ts <build/samples>");
const guides = join(dirname(dirname(fileURLToPath(import.meta.url))), "pages", "guides");
const code = guideCode(guides);
for (const block of code) {
  mkdirSync(join(out, block.language), { recursive: true });
  writeFileSync(join(out, block.language, block.file), block.code);
}
console.log(`wrote the guides' ${code.length} code blocks`);
