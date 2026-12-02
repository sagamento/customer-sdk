---
layout: guide.njk
title: Retries · Sagamento developers
description: What the SDK retries, how long it waits, and why a retried change is made only once.
menu: Retries
order: 6
tags: guide
---
# Retries

<div data-for="typescript javascript python">

The SDK retries a request that failed on the way, a `429 rate-limited`, any `5xx`, and a `409 request-in-progress`: up to 3 times after the first, waiting a random time up to 0.25 seconds, then up to 0.5, then up to 1, never longer than 20 seconds. Where the answer says how long to wait in `Retry-After`, it waits that long.

A change is made once however often it is retried: the SDK sends each `POST` and `PATCH` with a new `Idempotency-Key`, and the same key on each retry of it, so the API answers a repeat with the first answer.

Change the policy when you create the client. No retries at all is `0`.

</div>

```typescript
import { Sagamento } from "sagamento";

const api = new Sagamento({
  token: process.env.SAGAMENTO_TOKEN!,
  retry: { maxRetries: 5, maxDelayMs: 10_000 },
});
```

```javascript
import { Sagamento } from "sagamento";

const api = new Sagamento({
  token: process.env.SAGAMENTO_TOKEN,
  retry: { maxRetries: 5, maxDelayMs: 10_000 },
});
```

```python
import os

from sagamento import RetryPolicy, Sagamento

api = Sagamento(
    token=os.environ["SAGAMENTO_TOKEN"],
    retry=RetryPolicy(max_retries=5, max_delay=10.0),
)
```

<div data-for="curl">

Retry a request that failed on the way, a `429`, any `5xx` and a `409 request-in-progress`, waiting longer each time, or as long as `Retry-After` says.

Send each `POST` and `PATCH` with a new `Idempotency-Key`, a UUID, and send the same key when you retry it: the API makes the change once, and answers a repeat with the first answer. Reusing a key for a different request is refused with `422 idempotency-key-reused`.

</div>
