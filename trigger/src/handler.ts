// handler — the trigger's Lambda entry point (platform ADR 0089 D8).
// Lambda reads the trigger's queue and hands it each message. It gives
// trigger.ts what it needs from outside: KMS, under the function's own
// role, and fetch.

import { app, sign } from "./app.ts";
import { handleQueue, start, type BatchResponse, type QueueEvent } from "./trigger.ts";

export async function handler(event: QueueEvent): Promise<BatchResponse> {
  return handleQueue(
    event,
    async (change) => {
      await start(app, sign, fetch, Math.floor(Date.now() / 1000));
      console.log(JSON.stringify({ started: "release.yml", pointer: change.pointer, operation: change.operation }));
    },
    (line) => console.error(line),
  );
}
