#!/usr/bin/env bash
# Writes every operation's sample in every language (platform-api api-0006
# D5): TypeScript, JavaScript and curl from the pipeline, which also checks
# the curl ones against the spec, then Python from the SDK's own typed
# classes; and the guides' code, each block a program of its own (D4).
# scripts/check-samples.sh then checks them all against the packages.
#
# Needs: build/openapi.json and the generated SDKs (scripts/generate.sh),
# npm ci in the root, and the Python SDK's requirements.
set -euo pipefail
cd "$(dirname "$0")/.."
node pipeline/src/cli.ts samples
PYTHONPATH=python/src python scripts/python_samples.py build
node site/src/guide-code.ts build/samples
