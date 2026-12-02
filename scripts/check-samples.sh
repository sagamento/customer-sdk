#!/usr/bin/env bash
# Checks every generated sample against the packages being released
# (platform-api api-0006 D5); any failure stops the release, naming the
# operation (the file) and the language.
#
#   scripts/check-samples.sh <sagamento-<version>.tgz> <sagamento-<version>-py3-none-any.whl>
#
# Needs: node pipeline/src/cli.ts samples (which writes build/samples/ and
# checks the curl samples against the spec), npm ci in the root, and the
# Python tools from generators/requirements.txt and python/requirements-test.txt.
set -euo pipefail
cd "$(dirname "$0")/.."
tgz="$(realpath "$1")"
wheel="$(realpath "$2")"
samples="build/samples"

# TypeScript: compiled with tsc against the package as npm installs it.
ts="$samples/typescript"
mkdir -p "$ts/node_modules/sagamento"
tar -xzf "$tgz" -C "$ts/node_modules/sagamento" --strip-components=1
echo '{ "type": "module", "private": true }' > "$ts/package.json"
cat > "$ts/tsconfig.json" <<'JSON'
{
  "compilerOptions": {
    "target": "ES2024",
    "lib": ["ES2024"],
    "module": "NodeNext",
    "moduleResolution": "NodeNext",
    "strict": true,
    "noEmit": true,
    "types": ["node"],
    "typeRoots": ["../../../node_modules/@types"]
  },
  "include": ["*.ts"]
}
JSON
if ! node_modules/.bin/tsc -p "$ts/tsconfig.json"; then
  echo "::error::a TypeScript sample doesn't compile against $(basename "$tgz"); the file is the operation" >&2
  exit 1
fi

# Python: type-checked with mypy against the wheel, installed as pip installs it.
pip install --quiet --no-deps --force-reinstall "$wheel"
if ! python -m mypy --strict --no-incremental "$samples/python"; then
  echo "::error::a Python sample doesn't type-check against $(basename "$wheel"); the file is the operation" >&2
  exit 1
fi
echo "every sample compiles against $(basename "$tgz") and type-checks against $(basename "$wheel")"
