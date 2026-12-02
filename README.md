# platform-sdk

The Sagamento SDKs for TypeScript and Python, and the pipeline that builds
them from every live API spec (platform ADR 0089). Public, under the
Apache License 2.0.

```ts
import { Sagamento } from "sagamento";

const api = new Sagamento({ token });
const station = await api.stations.get(stationId);
for await (const s of api.organizations.stations.list(organizationId)) { … }
```

```python
from sagamento import Sagamento

api = Sagamento(token=token)
station = api.stations.get(station_id)
for s in api.organizations.stations.list(organization_id): ...
```

## How it works

1. **Every live spec, through its pointer (D2).** Each stack that deploys an
   API publishes `/broadcast/<stack>/v1/api-spec` = `{key, sha256}`, tagged
   `sagamento:contract = api-spec/v1`. The pipeline finds them by the tag,
   reads each document from the artifacts bucket, and stops if its bytes
   don't match the sha256.
2. **One document (D11).** The specs merge into `build/openapi.json`
   without renaming anything: a path two specs claim, or a component name
   two specs define differently, stops the pipeline and names both. Each
   spec's OAuth scopes are combined on the shared sign-in (ADR 0088).
3. **The generated clients (D10):** `@hey-api/openapi-ts` for TypeScript and
   `openapi-python-client` for Python, pinned in `generators/`.
4. **The resource-style client (D13),** written by machine over them. The
   shape follows the URL: `/v1/stations/{stationId}` is
   `api.stations.get(stationId)`, and `/v1/organizations/{organizationId}/stations`
   is `api.organizations.stations.list(organizationId)`. The verbs are
   `list`, `get`, `create`, `update` and `delete`. An operation the rule
   can't name stops the pipeline.
5. **The hand-written layer, once per language:** retries with one
   `Idempotency-Key` per call (network failures, 5xx, 429 with
   `Retry-After`, and 409 `request-in-progress`), `list` that follows the
   cursor for you, and one error, `SagamentoError`, carrying the Problem
   Details and the request ID.

Generated code is never committed (D7): every run builds it from the live
specs.

## Layout

| Folder | What |
| --- | --- |
| `pipeline/` | Finds, checks and merges the live specs; derives the resource shape; writes the resource classes. |
| `generators/` | The pinned generators, with their own lockfile. |
| `typescript/` | The `sagamento` npm package: the hand-written layer, and the generated code once built. |
| `python/` | The `sagamento` PyPI package, the same. |
| `scripts/generate.sh` | Runs the steps in order. |
| `site/` | developer.sagamento.com (D5; platform-api [api-0004](https://github.com/sagamento/platform-api/blob/main/adrs/api-0004-the-developer-sites-addresses-look-and-rules.md)): our own pages (Eleventy), the themes, and the scripts that assemble a release's references, check them in Chromium under the site's security policy, and upload them. `scripts/site.sh` runs them in order. |
| `trigger/` | The release trigger (D8): a Lambda function, deployed by platform-infra's stack `platform-developer-site`, that starts `release.yml` as the platform's release App `sagamento-release` (platform ADR 0096). Also `token.ts`, the record job's sign-in as that App. |

## Local work

```bash
npm ci && npm ci --prefix generators
pip install -r generators/requirements.txt -r python/requirements-test.txt
scripts/generate.sh --from pipeline/test/fixtures    # or no flag: every live spec, with AWS access
(cd typescript && npx vitest run)
(cd python && PYTHONPATH=src python -m pytest tests)
```

## Releases

`release.yml` releases both packages at one version, when a live spec
changes (D8) and when `main` changes. Nobody picks the number (D3, D12):

- **The comparison, with the last release:** the spec diff (oasdiff), each
  language's public surface (api-extractor's report, griffe), and the
  packages' content. The largest change wins; nothing changed means no
  release.
- **The numbers:** the first release is 0.1.0, and the SDK stays below
  1.0.0 until launch. Below 1.0.0 a breaking change raises the second
  number (0.1.x → 0.2.0) and anything else the third.
- **A breaking change inside a live API version stops the run** (ADR 0045
  D3); the service's own CI should have refused it.
- **Publishing:** npm, then PyPI, by trusted publishing, with provenance.
  No token exists. A version a registry already has is skipped, so a
  failed run can run again.
- **The record:** the GitHub release `v<version>`, with the specs it was
  built from (`specs.json`), its spec, its surfaces and its packages. The
  next run compares against it. The record job makes it as the platform's
  release App `sagamento-release`, the only one besides admins that may
  create a `v*` tag; no tag is ever moved or deleted.
- **The developer site,** last, from the release's own files on its GitHub
  release: the REST reference (Redocly), the SDK references (TypeDoc,
  pdoc) and our own pages, under `/releases/<version>/` and at the latest
  addresses. Every page is opened in Chromium under the live site's
  security policy first. A release's files are only ever created, never
  replaced; a run that releases nothing rebuilds the latest addresses from
  the last release.

**The trigger (D8):** a change to any `/broadcast/<stack>/v1/api-spec`
pointer goes, through EventBridge and a queue, to the function in
`trigger/`. It signs the App's JWT with the App's key in KMS (the key never
leaves it) and starts `release.yml` on `main`. A start GitHub refuses comes
back every 5 minutes for 24 hours, then raises an alarm. CI on `main`
builds, attests and signs the function's zip; a deploy is a pin pull
request in platform-infra (`stacks/platform-developer-site/lambdas.json`).

CI's `live` job works out the version the next release would get, by the
same comparison, on every pull request.

