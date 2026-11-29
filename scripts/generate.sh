#!/usr/bin/env bash
# Builds both SDKs' source from the live specs (platform ADR 0089 D2, D10,
# D13). Nothing it writes is committed.
#
#   scripts/generate.sh                  every live spec, through its pointer (needs AWS)
#   scripts/generate.sh --from <dir>     the *.yaml in a folder, for tests and local work
#
# Needs: node, npm ci in the root and in generators/, and openapi-python-client
# from generators/requirements.txt on PATH.
set -euo pipefail
cd "$(dirname "$0")/.."

node pipeline/src/cli.ts assemble "$@"

rm -rf typescript/src/generated
generators/node_modules/.bin/openapi-ts -f generators/openapi-ts.config.mjs

rm -rf python/src/sagamento/_generated
openapi-python-client generate --path build/openapi.json --output-path python/src/sagamento/_generated --meta none
rm -rf python/src/sagamento/_generated/.ruff_cache

node pipeline/src/cli.ts resources
