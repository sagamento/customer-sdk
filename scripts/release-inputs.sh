#!/usr/bin/env bash
# Puts in build/ what the release decision compares (platform ADR 0089 D3,
# D12), after scripts/generate.sh and both SDKs' tests:
#   - this run's TypeScript surface (api-extractor) and the built package;
#   - the last release's record, spec, TypeScript surface and Python wheel,
#     from its GitHub release;
#   - the spec diff (oasdiff, over both documents in one standard form), the Python surface diff (griffe), and the
#     commit subjects since then.
# Before the first release there is no last release, and only this run's
# files are written.
#
# Needs: GH_TOKEN (reads this repository's releases), docker, and the
# Python tools from generators/requirements.txt.
set -euo pipefail
cd "$(dirname "$0")/.."

OASDIFF=tufin/oasdiff@sha256:cb7cd2acde680a724c9d08c27bc687c83628c02c5869ead033b857935fb4e9f4 # v1.41.0

rm -rf build/previous build/surface build/surface-temp build/oasdiff-*.json build/commits.txt
mkdir -p build/previous build/surface

(cd typescript && npx tsc -p tsconfig.build.json && ../generators/node_modules/.bin/api-extractor run --local)

if ! tag="$(gh release view --json tagName --jq .tagName 2>/dev/null)"; then
  echo "no earlier release: this is the first"
  exit 0
fi
echo "comparing with $tag"
gh release download "$tag" --dir build/previous \
  --pattern release.json --pattern openapi.json --pattern typescript.api.md --pattern 'sagamento-*.whl'
python -m zipfile -e build/previous/sagamento-*.whl build/previous/python

# The last release's document carries its version; this run's carries none
# yet (it is what this comparison works out). Compare them without it.
cp build/previous/openapi.json build/previous/openapi.unstamped.json
node pipeline/src/cli.ts stamp 0.0.0 build/previous/openapi.unstamped.json
# Both in one standard form first, so a spec rewritten without changing
# what it accepts or answers compares as unchanged (pipeline/src/normalize.ts).
node pipeline/src/cli.ts normalize build/previous/openapi.unstamped.json build/previous/openapi.normal.json
node pipeline/src/cli.ts normalize build/openapi.json build/openapi.normal.json
docker run --rm -v "$PWD/build:/b:ro" "$OASDIFF" changelog /b/previous/openapi.normal.json /b/openapi.normal.json -f json > build/oasdiff-changelog.json
docker run --rm -v "$PWD/build:/b:ro" "$OASDIFF" diff /b/previous/openapi.normal.json /b/openapi.normal.json -f json > build/oasdiff-diff.json
python scripts/python-surface.py build/previous/python python/src > build/surface/python.txt
git log --format=%s "$tag..HEAD" > build/commits.txt
