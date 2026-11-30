// build.mjs — the release trigger's Lambda zip (platform ADR 0080 D1): the same
// commit gives the same bytes. One bundle, the handler with the AWS SDK's
// KMS client and github-app.ts, and nothing beside it.
//
//   dist/lambda.zip         the zip
//   dist/lambda.zip.sha256  its digest

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";

import { build } from "esbuild";

const out = "dist/lambda";
rmSync("dist", { recursive: true, force: true });
mkdirSync(out, { recursive: true });

await build({
  entryPoints: ["src/handler.ts"],
  outfile: `${out}/handler.mjs`,
  bundle: true,
  platform: "node",
  target: "node24",
  format: "esm",
  legalComments: "none",
  banner: { js: "import{createRequire}from'module';const require=createRequire(import.meta.url);" },
});

// The file gets a fixed time, so the zip depends only on its content.
const fixed = new Date("1980-01-01T00:00:00Z");
utimesSync(`${out}/handler.mjs`, fixed, fixed);

execFileSync("zip", ["-q", "-X", "-D", "-9", "../lambda.zip", "handler.mjs"], { cwd: out, env: { ...process.env, TZ: "UTC" } });
const digest = createHash("sha256").update(readFileSync("dist/lambda.zip")).digest("hex");
writeFileSync("dist/lambda.zip.sha256", `${digest}\n`);
console.log(`dist/lambda.zip ${digest}`);
