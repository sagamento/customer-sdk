#!/usr/bin/env bash
# Builds developer.sagamento.com for one release into build/site (platform
# ADR 0089 D5; api-0004), from that release's own files, so the pages
# describe exactly what was released:
#
#   scripts/site.sh <release-dir> <version> <releases.json>
#
#   <release-dir>    the release's files, as on its GitHub release:
#                    openapi.json, sagamento-<version>.tgz (npm) and the wheel
#   <releases.json>  every release, [{"version", "published"}], for /releases/
#
# Needs: npm ci in the root and in generators/; pdoc from
# generators/requirements.txt; and the release's wheel installed, which pdoc
# documents.
set -euo pipefail
cd "$(dirname "$0")/.."

release="$(cd "$1" && pwd)"
version="$2"
releases="$3"
raw=build/site-raw

rm -rf "$raw"
mkdir -p "$raw"

# The spec the pages show, with the release's version: releases from 0.2.0
# carry it already; 0.1.0's record says 0.0.0, so the site stamps it.
cp "$release/openapi.json" "$raw/openapi.json"
node pipeline/src/cli.ts stamp "$version" "$raw/openapi.json"

# The REST reference: Redocly's static build of the spec (rewritten by build.ts).
node_modules/.bin/redocly build-docs "$raw/openapi.json" --output "$raw/reference.html" --title "Sagamento API reference"

# TypeScript: TypeDoc over the released package's types.
mkdir -p "$raw/typescript-package"
tar xzf "$release/sagamento-$version.tgz" -C "$raw/typescript-package"
cat > "$raw/typescript-package/package/tsconfig.typedoc.json" <<'JSON'
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "NodeNext",
    "moduleResolution": "NodeNext",
    "strict": true,
    "skipLibCheck": true,
    "types": []
  },
  "include": ["dist/**/*.d.ts"]
}
JSON
generators/node_modules/.bin/typedoc \
  --tsconfig "$raw/typescript-package/package/tsconfig.typedoc.json" \
  --entryPoints "$raw/typescript-package/package/dist/index.d.ts" \
  --name "sagamento $version" \
  --readme none \
  --customCss site/theme/typedoc.css \
  --githubPages false \
  --disableSources \
  --treatWarningsAsErrors false \
  --out "$raw/typescript"

# Python: pdoc over the installed release, in the site's theme.
python -c "import importlib.metadata as m, sys; v = m.version('sagamento'); sys.exit(0 if v == '$version' else f'pdoc would document sagamento {v}, not $version')"
pdoc sagamento --template-directory site/theme/pdoc --output-directory "$raw/python"

node site/src/build.ts --raw "$raw" --spec "$raw/openapi.json" --version "$version" --releases "$releases" --out build/site
