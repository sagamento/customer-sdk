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

## Local work

```bash
npm ci && npm ci --prefix generators
pip install -r generators/requirements.txt -r python/requirements-test.txt
scripts/generate.sh --from pipeline/test/fixtures    # or no flag: every live spec, with AWS access
(cd typescript && npx vitest run)
(cd python && PYTHONPATH=src python -m pytest tests)
```

## Not here yet

The release (versions from the spec diff and the public surface, D3 and
D12; tokenless publishing to npm and PyPI, D9) and the developer site
(D5) come next.
