// Tests for github-app: the JWT verifies with the App's public key, the
// region fallback, and the token request with and without a narrower
// scope. A local RSA key stands in for KMS; nothing reaches AWS or GitHub.

import assert from "node:assert/strict";
import { createSign, createVerify, generateKeyPairSync } from "node:crypto";
import { test } from "node:test";

import { appJwt, installationToken, type AppIdentity, type Fetch, type Signer } from "./github-app.ts";

const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const localSigner: Signer = async (message) => createSign("sha256").update(message).sign(privateKey);

const app: AppIdentity = {
  clientId: "Iv23test",
  installationId: "42",
  keyAlias: "alias/test",
  regions: ["us-east-1", "us-west-2"],
  userAgent: "sagamento-test",
};

test("the JWT is RS256, issued by the App's client ID, and verifies", async () => {
  const jwt = await appJwt(app, localSigner, 1_800_000_000);
  const [header, claims, signature] = jwt.split(".");
  assert.equal(JSON.parse(Buffer.from(claims!, "base64url").toString()).iss, "Iv23test");
  const ok = createVerify("sha256").update(`${header}.${claims}`).verify(publicKey, Buffer.from(signature!, "base64url"));
  assert.ok(ok);
});

test("signing falls back to the replica's region", async () => {
  const regions: string[] = [];
  const signer: Signer = async (message, region) => {
    regions.push(region);
    if (region === "us-east-1") throw new Error("unavailable");
    return localSigner(message, region);
  };
  await appJwt(app, signer, 1_800_000_000);
  assert.deepEqual(regions, ["us-east-1", "us-west-2"]);
});

test("a scoped token asks for those repositories and permissions only", async () => {
  let request: { url: string; init?: RequestInit } | undefined;
  const fakeFetch: Fetch = async (url, init) => {
    request = { url: String(url), init };
    return new Response(JSON.stringify({ token: "ghs_x" }), { status: 201 });
  };
  const token = await installationToken(app, localSigner, fakeFetch, 1_800_000_000, {
    repositories: ["workforce-agents"],
    permissions: { actions: "write" },
  });
  assert.equal(token, "ghs_x");
  assert.equal(request?.url, "https://api.github.com/app/installations/42/access_tokens");
  assert.deepEqual(JSON.parse(String(request?.init?.body)), { repositories: ["workforce-agents"], permissions: { actions: "write" } });
  assert.equal((request?.init?.headers as Record<string, string>)["User-Agent"], "sagamento-test");
});

test("an unscoped token sends no body, and a refusal is an error", async () => {
  let body: unknown = "unset";
  const ok: Fetch = async (_url, init) => {
    body = init?.body;
    return new Response(JSON.stringify({ token: "ghs_y" }), { status: 201 });
  };
  await installationToken(app, localSigner, ok, 1_800_000_000);
  assert.equal(body, undefined);
  const refused: Fetch = async () => new Response("Bad credentials", { status: 401 });
  await assert.rejects(installationToken(app, localSigner, refused, 1_800_000_000), /401/);
});
