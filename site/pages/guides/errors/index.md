---
layout: guide.njk
title: Errors · Sagamento developers
description: Every error is a problem with a code from one list; each method in the reference lists the codes it may answer with.
menu: Errors
order: 4
tags: guide
---
# Errors

Every error answers with a problem (RFC 9457) in JSON: its HTTP `status`, a `code`, a `title` and often a `detail` for people, the request in `instance`, and for a request that isn't valid, `errors`: each field that failed, at its JSON Pointer, and why.

Act on `code`. It comes from one list that every method shares and never changes once published; the wording may. Each method in [the reference]({{ site.base }}reference/) lists the codes it may answer with, and what each means.

<p data-for="typescript javascript python">The SDK raises every error as a <code>SagamentoError</code>, with the problem's parts and the request's ID. It has already retried what can be retried (<a href="{{ site.base }}guides/retries/">retries</a>).</p>

```typescript
import { SagamentoError } from "sagamento";

export function explain(error: unknown): string {
  if (!(error instanceof SagamentoError)) throw error;
  if (error.code === "not-found") return "It doesn't exist, or you may not see it.";
  const fields = error.errors.map((field) => `${field.pointer}: ${field.detail}`);
  return [`${error.status} ${error.code}: ${error.detail ?? error.title}`, ...fields, `request ${error.requestId}`].join("\n");
}
```

```javascript
import { SagamentoError } from "sagamento";

export function explain(error) {
  if (!(error instanceof SagamentoError)) throw error;
  if (error.code === "not-found") return "It doesn't exist, or you may not see it.";
  const fields = error.errors.map((field) => `${field.pointer}: ${field.detail}`);
  return [`${error.status} ${error.code}: ${error.detail ?? error.title}`, ...fields, `request ${error.requestId}`].join("\n");
}
```

```python
from sagamento import SagamentoError


def explain(error: Exception) -> str:
    if not isinstance(error, SagamentoError):
        raise error
    if error.code == "not-found":
        return "It doesn't exist, or you may not see it."
    fields = [f"{field.get('pointer')}: {field.get('detail')}" for field in error.errors]
    return "\n".join([f"{error.status} {error.code}: {error.detail or error.title}", *fields, f"request {error.request_id}"])
```

<div data-for="curl">

A problem, as the API sends it, with `Content-Type: application/problem+json` and the request's ID in the `Request-Id` header:

```json
{
  "type": "https://api.sagamento.com/problems/malformed-request",
  "title": "The request is malformed",
  "status": 400,
  "code": "malformed-request",
  "instance": "urn:uuid:0193a5e2-7e4f-7a5b-8c6d-4e5f60718293",
  "errors": [{ "pointer": "/name", "code": "malformed-request", "detail": "Write a name." }]
}
```

</div>

When you ask us about an error, send its request ID.
