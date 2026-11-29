// Finds every live spec through its pointer (platform ADR 0089 D2): each
// stack's /broadcast/<stack>/v1/api-spec, tagged sagamento:contract =
// api-spec/v1, names a document in the artifacts bucket by key and sha256.
// A document whose bytes don't match its sha256 stops the pipeline.

import { createHash } from "node:crypto";
import { GetObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { DescribeParametersCommand, GetParameterCommand, GetParametersCommand, ListTagsForResourceCommand, SSMClient } from "@aws-sdk/client-ssm";
import { parse } from "yaml";
import type { Document, LiveSpec } from "./merge.ts";

const POINTER = /^\/broadcast\/([a-z0-9-]+)\/v1\/api-spec$/;
const CONTRACT_TAG = "sagamento:contract";
const CONTRACT = "api-spec/v1";
const BUCKET_PARAMETER = "/broadcast/platform-artifacts/bucket-arn";

export class LiveSpecError extends Error {
  override name = "LiveSpecError";
}

export interface Pointer {
  stack: string;
  key: string;
  sha256: string;
}

export async function liveSpecs(ssm = new SSMClient({}), s3 = new S3Client({})): Promise<LiveSpec[]> {
  const pointers = await findPointers(ssm);
  if (pointers.length === 0) throw new LiveSpecError("no live-spec pointers");
  const bucketArn = (await ssm.send(new GetParameterCommand({ Name: BUCKET_PARAMETER }))).Parameter?.Value ?? "";
  const bucket = bucketArn.replace(/^arn:aws:s3:::/, "");
  if (!bucket || bucket === bucketArn) throw new LiveSpecError(`${BUCKET_PARAMETER} is not a bucket ARN`);
  return Promise.all(
    pointers.map(async (pointer) => {
      const object = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: pointer.key }));
      const bytes = Buffer.from((await object.Body?.transformToByteArray()) ?? []);
      return fromBytes(pointer, bytes);
    }),
  );
}

// Lists every parameter under /broadcast/ and keeps those named like a
// pointer that carry the tag. (Filtering by tag in DescribeParameters would
// need tag:GetResources on the whole account; the role has only what this
// needs.)
export async function findPointers(ssm: SSMClient): Promise<Pointer[]> {
  const names: string[] = [];
  let next: string | undefined;
  do {
    const page = await ssm.send(
      new DescribeParametersCommand({
        ParameterFilters: [{ Key: "Path", Option: "Recursive", Values: ["/broadcast/"] }],
        NextToken: next,
      }),
    );
    for (const p of page.Parameters ?? []) if (p.Name && POINTER.test(p.Name)) names.push(p.Name);
    next = page.NextToken;
  } while (next);

  const tagged: string[] = [];
  for (const name of names) {
    const { TagList = [] } = await ssm.send(new ListTagsForResourceCommand({ ResourceType: "Parameter", ResourceId: name }));
    if (TagList.some((t) => t.Key === CONTRACT_TAG && t.Value === CONTRACT)) tagged.push(name);
    else console.warn(`${name} is named like a pointer but lacks ${CONTRACT_TAG} = ${CONTRACT}; skipped`);
  }

  const pointers: Pointer[] = [];
  for (let i = 0; i < tagged.length; i += 10) {
    const { Parameters = [], InvalidParameters = [] } = await ssm.send(
      new GetParametersCommand({ Names: tagged.slice(i, i + 10) }),
    );
    if (InvalidParameters.length) throw new LiveSpecError(`pointers vanished while reading: ${InvalidParameters.join(", ")}`);
    for (const p of Parameters) pointers.push(pointer(p.Name ?? "", p.Value ?? ""));
  }
  return pointers.sort((a, b) => a.stack.localeCompare(b.stack));
}

export function pointer(name: string, value: string): Pointer {
  const stack = POINTER.exec(name)?.[1];
  if (!stack) throw new LiveSpecError(`${name} isn't named /broadcast/<stack>/v1/api-spec`);
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch {
    throw new LiveSpecError(`${name} is not JSON`);
  }
  const { key, sha256 } = (parsed ?? {}) as { key?: unknown; sha256?: unknown };
  if (typeof key !== "string" || !key || typeof sha256 !== "string" || !/^[0-9a-f]{64}$/.test(sha256)) {
    throw new LiveSpecError(`${name} must be {"key": "…", "sha256": "<64 hex>"}`);
  }
  return { stack, key, sha256 };
}

export function fromBytes(pointer: Pointer, bytes: Buffer): LiveSpec {
  const actual = createHash("sha256").update(bytes).digest("hex");
  if (actual !== pointer.sha256) {
    throw new LiveSpecError(`${pointer.stack}: ${pointer.key} has sha256 ${actual}, but its pointer says ${pointer.sha256}`);
  }
  const document = parse(bytes.toString("utf8")) as Document;
  return { ...pointer, document };
}
