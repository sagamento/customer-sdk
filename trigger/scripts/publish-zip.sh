#!/usr/bin/env bash
# publish-zip.sh — uploads the release trigger's zip to this repository's folder
# in the platform's artifacts bucket, has AWS Signer sign it with the
# platform's profile, and prints the pin for platform-infra's
# stacks/platform-developer-site/lambdas.json (platform ADR 0080 D2–D4, D6).
#
#   scripts/publish-zip.sh <zip> <name> <attestation bundle>
#
# The attestation (cosign's Sigstore bundle for the zip) is stored beside
# the unsigned zip, as <sha256>.zip.sigstore.json, for the pin check.
#
# Runs in CI on main, as broadcast-platform-developer-site-lambda-publish, which
# may write only under platform-developer-site/. The same bytes are uploaded and
# signed once: a rebuild of unchanged code finds its signed zip and prints
# the same pin.
set -euo pipefail
zip="$1"
name="$2"
bundle="$3"
bucket=broadcast-lambda-artifacts-804170663926
profile=broadcast_platform_lambda
folder=platform-developer-site

sha="$(sha256sum "$zip" | cut -d' ' -f1)"
unsigned="unsigned/${folder}/${name}/${sha}.zip"
signed_prefix="signed/${folder}/${name}/${sha}-"
attestation="${unsigned}.sigstore.json"

if ! aws s3api head-object --bucket "$bucket" --key "$attestation" >/dev/null 2>&1; then
  aws s3api put-object --bucket "$bucket" --key "$attestation" --body "$bundle" \
    --content-type application/json --checksum-algorithm SHA256 >/dev/null
  echo "publish: stored its attestation at s3://${bucket}/${attestation}" >&2
fi

signed="$(aws s3api list-objects-v2 --bucket "$bucket" --prefix "$signed_prefix" --query 'Contents[0].Key' --output text)"
if [ "$signed" = None ]; then
  if ! version="$(aws s3api head-object --bucket "$bucket" --key "$unsigned" --query VersionId --output text 2>/dev/null)"; then
    version="$(aws s3api put-object --bucket "$bucket" --key "$unsigned" --body "$zip" --checksum-algorithm SHA256 --query VersionId --output text)"
    echo "publish: uploaded s3://${bucket}/${unsigned}" >&2
  fi
  job="$(aws signer start-signing-job --profile-name "$profile" \
    --source "s3={bucketName=${bucket},key=${unsigned},version=${version}}" \
    --destination "s3={bucketName=${bucket},prefix=${signed_prefix}}" \
    --query jobId --output text)"
  aws signer wait successful-signing-job --job-id "$job"
  signed="$(aws signer describe-signing-job --job-id "$job" --query signedObject.s3.key --output text)"
  echo "publish: signed it, job ${job}" >&2
else
  echo "publish: these bytes are already signed" >&2
fi

tmp="$(mktemp)"
trap 'rm -f "$tmp"' EXIT
aws s3api get-object --bucket "$bucket" --key "$signed" "$tmp" >/dev/null
jq -n --arg name "$name" --arg key "$signed" --arg sha256 "$(sha256sum "$tmp" | cut -d' ' -f1)" --arg built "$sha" \
  --arg attestation "$attestation" \
  '{($name): {key: $key, sha256: $sha256, built: $built, attestation: $attestation}}'
