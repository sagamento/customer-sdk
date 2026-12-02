# platform-sdk

The Sagamento SDKs for TypeScript and Python, the pipeline that builds them
from every live API spec, and developer.sagamento.com. Public, under the
Apache License 2.0.

- **Using the SDKs:** [developer.sagamento.com](https://developer.sagamento.com)
- **Why it is built this way:** platform [ADR 0089](https://github.com/sagamento/platform-architecture/blob/main/adrs/0089-the-api-reference-and-sdks-are-assembled-into-a-static-developer-site.md)
  and the Public API & SDK capability's [ADRs](https://github.com/sagamento/platform-api/tree/main/adrs)
- **How a release happens:** the header of [`release.yml`](.github/workflows/release.yml),
  started by the trigger in [`trigger/src/trigger.ts`](trigger/src/trigger.ts)
- **What CI checks, and the commands to run it locally:** [`ci.yml`](.github/workflows/ci.yml)

| Folder | What |
| --- | --- |
| `pipeline/` | Finds, checks and merges the live specs, and writes the resource classes and the samples |
| `generators/` | The pinned generators |
| `typescript/` | The `sagamento` npm package |
| `python/` | The `sagamento` PyPI package |
| `scripts/` | Each step, in the order the workflows run them |
| `site/` | developer.sagamento.com |
| `trigger/` | The release trigger |
