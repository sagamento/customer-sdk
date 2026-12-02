// trigger — starts this repository's release workflow when a live spec
// changes (platform ADR 0089 D8).
//
// Each stack whose gateway is built from a pinned spec publishes the
// pointer /broadcast/<stack>/v1/api-spec (D2). An EventBridge rule in
// platform-infra's stack platform-developer-site matches every change to
// such a parameter (created, changed or deleted: an API that goes away
// changes the SDK too) and puts the event on the trigger's queue (SQS).
// Lambda hands this function one message at a time. It starts
// release.yml on main as the release App sagamento-release, and does nothing
// else: the release run reads every live spec itself, so the event only
// says *when*, never *what*.
//
// A start GitHub refuses stays on the queue: it comes back after the
// queue's visibility timeout, for up to 24 hours, then goes to the
// dead-letter queue, which raises an alarm (D8: retried, then an alarm).
// Two changes close together start two runs, which release.yml's
// concurrency group runs one after the other; each reads every live
// spec, so the last is always right.
//
// This file needs no AWS SDK and no network of its own, so its tests run
// with node --test; handler.ts gives it KMS and fetch.

import { installationToken, type AppIdentity, type Fetch, type Signer } from "./github-app.ts";

export const org = "sagamento";
export const repository = "platform-sdk";
export const workflow = "release.yml";

// The part of EventBridge's "Parameter Store Change" event the trigger
// reads (source aws.ssm). The rule matches only these, so anything else
// is a bug in the rule; it still goes to the dead-letter queue to be seen.
export type SpecChange = { pointer: string; operation: string };

const pointer = /^\/broadcast\/[a-z0-9-]+\/v1\/api-spec$/;
const operations = new Set(["Create", "Update", "Delete"]);

export function parseChange(event: unknown): SpecChange {
  if (typeof event !== "object" || event === null) throw new Error("the event is not an object");
  const e = event as Record<string, unknown>;
  if (e.source !== "aws.ssm" || e["detail-type"] !== "Parameter Store Change") {
    throw new Error(`the event is not a Parameter Store Change: ${JSON.stringify(e.source)} ${JSON.stringify(e["detail-type"])}`);
  }
  const detail = (typeof e.detail === "object" && e.detail !== null ? e.detail : {}) as Record<string, unknown>;
  if (typeof detail.name !== "string" || !pointer.test(detail.name)) {
    throw new Error(`the event's parameter isn't a live-spec pointer: ${JSON.stringify(detail.name)}`);
  }
  if (typeof detail.operation !== "string" || !operations.has(detail.operation)) {
    throw new Error(`the event's operation isn't Create, Update or Delete: ${JSON.stringify(detail.operation)}`);
  }
  return { pointer: detail.name, operation: detail.operation };
}

// Starts release.yml on main. The token may only start workflows, in
// this repository only, whatever the installation allows.
export async function start(app: AppIdentity, sign: Signer, fetchFn: Fetch, nowSeconds: number): Promise<void> {
  const token = await installationToken(app, sign, fetchFn, nowSeconds, {
    repositories: [repository],
    permissions: { actions: "write" },
  });
  const response = await fetchFn(`https://api.github.com/repos/${org}/${repository}/actions/workflows/${workflow}/dispatches`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": app.userAgent,
    },
    body: JSON.stringify({ ref: "main" }),
  });
  if (!response.ok) {
    throw new Error(`GitHub refused to start ${workflow}: ${response.status} ${await response.text()}`);
  }
}

// The part of an SQS event the trigger reads.
export type QueueEvent = { Records: { messageId: string; body: string }[] };

// Lambda's partial batch response: the messages to hand back to the
// queue, so only they are retried.
export type BatchResponse = { batchItemFailures: { itemIdentifier: string }[] };

// Starts the release for each message, and hands back every message
// whose body isn't a live-spec change or whose start GitHub refused. The
// queue's batch size is 1, so there is normally one message.
export async function handleQueue(
  event: QueueEvent,
  run: (change: SpecChange) => Promise<void>,
  log: (line: string) => void,
): Promise<BatchResponse> {
  const failures: { itemIdentifier: string }[] = [];
  for (const record of event.Records) {
    try {
      await run(parseChange(JSON.parse(record.body)));
    } catch (error) {
      log(JSON.stringify({ failed: record.messageId, error: error instanceof Error ? error.message : String(error) }));
      failures.push({ itemIdentifier: record.messageId });
    }
  }
  return { batchItemFailures: failures };
}
