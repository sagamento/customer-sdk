#!/usr/bin/env bash
# Builds developer.sagamento.com for one release into build/site (platform
# ADR 0089 D5; api-0004; api-0006), from that release's own files, so the
# pages show exactly what was released:
#
#   scripts/site.sh <release-dir> <version> <releases.json>
#
#   <release-dir>    the release's files, as on its GitHub release:
#                    openapi.json and samples.json
#   <releases.json>  every release, [{"version", "published"}], for /releases/
#
# Needs: npm ci in the root.
set -euo pipefail
cd "$(dirname "$0")/.."

release="$(cd "$1" && pwd)"
version="$2"
releases="$3"
raw=build/site-raw

rm -rf "$raw"
mkdir -p "$raw"

# The spec the pages show, with the release's version.
cp "$release/openapi.json" "$raw/openapi.json"
node pipeline/src/cli.ts stamp "$version" "$raw/openapi.json"

node site/src/build.ts --spec "$raw/openapi.json" --samples "$release/samples.json" --version "$version" --releases "$releases" --out build/site
