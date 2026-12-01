---
layout: layout.njk
title: TypeScript · Sagamento developers
description: Getting started with the Sagamento SDK for TypeScript and JavaScript.
---
# TypeScript and JavaScript

The `sagamento` package works in browsers, Node.js and edge runtimes, over the platform's own `fetch`. It needs Node.js 20 or later.

## Install

```sh
npm install sagamento@{{ site.version }}
```

## Sign in

Every call carries an OAuth 2.0 access token from `auth.sagamento.com`, with the scopes the call needs. Each endpoint in [the API reference]({{ site.base }}reference/) names its scopes.

```ts
import { Sagamento } from "sagamento";

const api = new Sagamento({ token });
```

## Your first call

The client follows the API's URLs: each part of a path is a group, and each group has the same five verbs, `list`, `get`, `create`, `update` and `delete`.

```ts
const station = await api.stations.get(stationId);

for await (const s of api.organizations.stations.list(organizationId)) {
  console.log(s.name);
}
```

`list` follows the pages for you. Writes are retried safely: each call gets one `Idempotency-Key`, reused on every retry. Every error is a `SagamentoError`, carrying the API's problem details and the request ID.

## Reference

[Every class, method and type in the SDK]({{ site.base }}sdk/typescript/api/).
