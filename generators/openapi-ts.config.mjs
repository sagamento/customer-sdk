// @hey-api/openapi-ts's settings (platform ADR 0089 D10): the fetch client,
// over the merged document the pipeline writes, with .js import paths so
// the output compiles as Node ESM.
import { join } from "node:path";

const root = join(import.meta.dirname, "..");

export default {
  input: join(root, "build/openapi.json"),
  output: { path: join(root, "typescript/src/generated"), importFileExtension: ".js" },
  plugins: ["@hey-api/client-fetch", "@hey-api/typescript", "@hey-api/sdk"],
};
