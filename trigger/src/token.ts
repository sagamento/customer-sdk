// token — prints an installation token of the release App sagamento-release
// that may only write this repository's contents, for an hour (platform
// ADR 0089 D3, D8).
//
//   node trigger/src/token.ts
//
// release.yml's record job runs it under the release role, which the KMS
// key's policy lets sign, to create the GitHub release v<version> and its
// tag: this repository's tag rule lets admins and this App create v* tags,
// and not GitHub Actions' own token. The job masks the token before
// anything else can print it.

import { app, sign } from "./app.ts";
import { installationToken } from "./github-app.ts";
import { repository } from "./trigger.ts";

const token = await installationToken(app, sign, fetch, Math.floor(Date.now() / 1000), {
  repositories: [repository],
  permissions: { contents: "write" },
});
process.stdout.write(token);
