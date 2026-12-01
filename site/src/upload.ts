// Uploads build/site to the developer site's bucket, and refreshes the
// latest addresses (api-0004 D2, D6). Signed in with platform-infra's role
// broadcast-platform-developer-site-release.
//
//   node site/src/upload.ts <dir> <version> <bucket> <distribution-id>
//
// In this order, so no page ever points at a file that isn't there yet:
//
//   1. releases/<version>/assets/: every script and style, named by its hash.
//   2. releases/<version>/…: the release's pages, unless its home page is
//      already there (an earlier run finished them). The home page goes
//      last, so it marks the release as complete.
//   3. The latest addresses: every other file, replaced.
//   4. Latest files the new release no longer has are deleted, and the
//      latest addresses are invalidated.
//
// Under releases/ a file is only ever created (If-None-Match: *; the bucket
// refuses anything else). When it is already there, it must be the same
// bytes, or this stops: a release's pages never change.

import { createHash } from "node:crypto";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { CloudFrontClient, CreateInvalidationCommand, waitUntilInvalidationCompleted } from "@aws-sdk/client-cloudfront";
import { DeleteObjectsCommand, HeadObjectCommand, ListObjectsV2Command, PutObjectCommand, S3Client, S3ServiceException } from "@aws-sdk/client-s3";
import { contentType } from "./serve.ts";

const YEAR = "public, max-age=31536000, immutable";
const LATEST = "public, max-age=300";
const PARALLEL = 16;

export interface Upload {
  key: string;
  file: string;
  cacheControl: string;
  createOnly: boolean;
}

/** What to upload, in order, as batches: each batch finishes before the next starts. */
export function plan(dir: string, version: string, releaseComplete: boolean): Upload[][] {
  const release = `releases/${version}/`;
  const home = `${release}index.html`;
  const all = readdirSync(dir, { recursive: true, encoding: "utf8" })
    .filter((name) => statSync(join(dir, name)).isFile())
    .map((name) => name.split(sep).join("/"))
    .sort();

  const outside = all.filter((key) => key.startsWith("releases/") && !key.startsWith(release) && key !== "releases/index.html");
  if (outside.length > 0) throw new Error(`build/site has files of another release: ${outside[0]}`);

  const upload = (key: string, createOnly: boolean): Upload => ({
    key,
    file: join(dir, key),
    cacheControl: createOnly ? YEAR : LATEST,
    createOnly,
  });
  const assets = all.filter((key) => key.startsWith(`${release}assets/`)).map((key) => upload(key, true));
  const pages = all.filter((key) => key.startsWith(release) && !key.startsWith(`${release}assets/`) && key !== home);
  const latest = all.filter((key) => !key.startsWith(release)).map((key) => upload(key, false));

  return [
    assets,
    ...(releaseComplete ? [] : [pages.map((key) => upload(key, true)), [upload(home, true)]]),
    latest,
  ].filter((batch) => batch.length > 0);
}

async function put(s3: S3Client, bucket: string, u: Upload): Promise<void> {
  const body = readFileSync(u.file);
  try {
    await s3.send(
      new PutObjectCommand({
        Bucket: bucket,
        Key: u.key,
        Body: body,
        ContentType: contentType(u.key),
        CacheControl: u.cacheControl,
        ...(u.createOnly ? { IfNoneMatch: "*" } : {}),
      }),
    );
  } catch (error) {
    if (!(u.createOnly && error instanceof S3ServiceException && error.$metadata.httpStatusCode === 412)) throw error;
    // Already there: it must be these bytes. The bucket encrypts with
    // SSE-S3 and these are single-part uploads, so the ETag is the MD5.
    const head = await s3.send(new HeadObjectCommand({ Bucket: bucket, Key: u.key }));
    const md5 = createHash("md5").update(body).digest("hex");
    if (head.ETag !== `"${md5}"`) {
      throw new Error(`${u.key} is already published with other content: a release's pages never change, so this needs a new release`);
    }
  }
}

async function exists(s3: S3Client, bucket: string, key: string): Promise<boolean> {
  try {
    await s3.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
    return true;
  } catch (error) {
    if (error instanceof S3ServiceException && error.$metadata.httpStatusCode === 404) return false;
    throw error;
  }
}

/** Every key outside releases/, except /releases/ itself. */
async function latestKeys(s3: S3Client, bucket: string): Promise<string[]> {
  const keys: string[] = [];
  let token: string | undefined;
  do {
    const page = await s3.send(new ListObjectsV2Command({ Bucket: bucket, ContinuationToken: token }));
    for (const o of page.Contents ?? []) {
      if (o.Key && (!o.Key.startsWith("releases/") || o.Key === "releases/index.html")) keys.push(o.Key);
    }
    token = page.NextContinuationToken;
  } while (token);
  return keys;
}

export async function upload(dir: string, version: string, bucket: string, distribution: string): Promise<void> {
  const s3 = new S3Client({});
  const complete = await exists(s3, bucket, `releases/${version}/index.html`);
  console.log(complete ? `releases/${version}/ is complete; refreshing its assets and the latest addresses` : `publishing releases/${version}/`);

  const batches = plan(dir, version, complete);
  for (const batch of batches) {
    for (let i = 0; i < batch.length; i += PARALLEL) {
      await Promise.all(batch.slice(i, i + PARALLEL).map((u) => put(s3, bucket, u)));
    }
  }

  const keep = new Set(batches.flat().filter((u) => !u.createOnly).map((u) => u.key));
  const stale = (await latestKeys(s3, bucket)).filter((key) => !keep.has(key));
  for (let i = 0; i < stale.length; i += 1000) {
    const result = await s3.send(
      new DeleteObjectsCommand({ Bucket: bucket, Delete: { Objects: stale.slice(i, i + 1000).map((Key) => ({ Key })), Quiet: true } }),
    );
    if (result.Errors?.length) throw new Error(`couldn't delete ${result.Errors.map((e) => e.Key).join(", ")}`);
  }
  if (stale.length > 0) console.log(`deleted ${stale.length} latest files the new release doesn't have`);

  const cloudfront = new CloudFrontClient({});
  const invalidation = await cloudfront.send(
    new CreateInvalidationCommand({
      DistributionId: distribution,
      InvalidationBatch: { CallerReference: `${version}-${Date.now()}`, Paths: { Quantity: 1, Items: ["/*"] } },
    }),
  );
  await waitUntilInvalidationCompleted({ client: cloudfront, maxWaitTime: 900 }, { DistributionId: distribution, Id: invalidation.Invalidation!.Id! });
  console.log(`https://developer.sagamento.com/ serves sagamento ${version}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [dir, version, bucket, distribution] = process.argv.slice(2);
  if (!dir || !version || !bucket || !distribution) throw new Error("usage: upload.ts <dir> <version> <bucket> <distribution-id>");
  await upload(dir, version, bucket, distribution);
}
