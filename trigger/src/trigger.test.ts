// Tests for the trigger: what it accepts from the rule, and the requests
// it makes to start the release. A local RSA key stands in for KMS and a
// fake fetch for GitHub.

import assert from "node:assert/strict";
import { createSign, generateKeyPairSync } from "node:crypto";
import { test } from "node:test";

import type { AppIdentity, Fetch, Signer } from "./github-app.ts";
import { handleQueue, parseChange, start } from "./trigger.ts";

const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const sign: Signer = async (message) => createSign("sha256").update(message).sign(privateKey);
const app: AppIdentity = {
  clientId: "Iv23release",
  installationId: "7",
  keyAlias: "alias/broadcast-platform-developer-site-release-app",
  regions: ["us-east-1"],
  userAgent: "sagamento-sdk-release",
};

// The shape EventBridge sends for a Parameter Store change.
const event = {
  version: "0",
  source: "aws.ssm",
  "detail-type": "Parameter Store Change",
  detail: { name: "/broadcast/platform-stations/v1/api-spec", type: "String", operation: "Update" },
};

test("a change to a live-spec pointer is accepted, whatever the operation", () => {
  assert.deepEqual(parseChange(event), { pointer: "/broadcast/platform-stations/v1/api-spec", operation: "Update" });
  for (const operation of ["Create", "Delete"]) {
    assert.equal(parseChange({ ...event, detail: { ...event.detail, operation } }).operation, operation);
  }
});

test("anything the rule can't have passed is refused", () => {
  assert.throws(() => parseChange(null), /not an object/);
  assert.throws(() => parseChange({ ...event, source: "aws.s3" }), /not a Parameter Store Change/);
  assert.throws(() => parseChange({ ...event, detail: { ...event.detail, name: "/broadcast/platform-stations/v2/api-spec" } }), /pointer/);
  assert.throws(() => parseChange({ ...event, detail: { ...event.detail, name: "/broadcast/../v1/api-spec" } }), /pointer/);
  assert.throws(() => parseChange({ ...event, detail: { ...event.detail, operation: "LabelParameterVersion" } }), /operation/);
});

type Call = { url: string; init: RequestInit };

function fakeGitHub(dispatchStatus = 204): { fetch: Fetch; calls: Call[] } {
  const calls: Call[] = [];
  const fetchFn = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    if (String(url).endsWith("/access_tokens")) {
      return new Response(JSON.stringify({ token: "ghs_test" }), { status: 201 });
    }
    return new Response(dispatchStatus === 204 ? null : "no", { status: dispatchStatus });
  }) as Fetch;
  return { fetch: fetchFn, calls };
}

test("it starts release.yml on main, with a token that may only start workflows in platform-sdk", async () => {
  const github = fakeGitHub();
  await start(app, sign, github.fetch, 1_800_000_000);

  const [tokenCall, dispatchCall] = github.calls;
  assert.equal(tokenCall.url, "https://api.github.com/app/installations/7/access_tokens");
  assert.deepEqual(JSON.parse(String(tokenCall.init.body)), { repositories: ["platform-sdk"], permissions: { actions: "write" } });

  assert.equal(dispatchCall.url, "https://api.github.com/repos/sagamento/platform-sdk/actions/workflows/release.yml/dispatches");
  assert.equal(dispatchCall.init.method, "POST");
  assert.equal((dispatchCall.init.headers as Record<string, string>).Authorization, "Bearer ghs_test");
  assert.deepEqual(JSON.parse(String(dispatchCall.init.body)), { ref: "main" });
});

test("a start GitHub refuses fails, naming the status", async () => {
  const github = fakeGitHub(422);
  await assert.rejects(start(app, sign, github.fetch, 1_800_000_000), /GitHub refused to start release.yml: 422/);
});

test("the queue gets back exactly the messages that failed", async () => {
  const lines: string[] = [];
  const started: string[] = [];
  const result = await handleQueue(
    {
      Records: [
        { messageId: "good", body: JSON.stringify(event) },
        { messageId: "not-json", body: "{" },
        { messageId: "refused", body: JSON.stringify({ ...event, detail: { ...event.detail, name: "/broadcast/platform-messages/v1/api-spec" } }) },
      ],
    },
    async (change) => {
      if (change.pointer.includes("messages")) throw new Error("GitHub refused");
      started.push(change.pointer);
    },
    (line) => lines.push(line),
  );
  assert.deepEqual(started, ["/broadcast/platform-stations/v1/api-spec"]);
  assert.deepEqual(result, { batchItemFailures: [{ itemIdentifier: "not-json" }, { itemIdentifier: "refused" }] });
  assert.equal(lines.length, 2);
});
