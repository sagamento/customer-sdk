---
layout: layout.njk
title: Python · Sagamento developers
description: Getting started with the Sagamento SDK for Python.
---
# Python

The `sagamento` package has a client for plain code and one for asyncio. It needs Python 3.11 or later.

## Install

```sh
pip install sagamento=={{ site.version }}
```

## Sign in

Every call carries an OAuth 2.0 access token from `auth.sagamento.com`, with the scopes the call needs. Each endpoint in [the API reference]({{ site.base }}reference/) names its scopes.

```python
from sagamento import Sagamento

api = Sagamento(token=token)
```

For asyncio, use `AsyncSagamento(token=token)` and `await` each call.

## Your first call

The client follows the API's URLs: each part of a path is a group, and each group has the same five verbs, `list`, `get`, `create`, `update` and `delete`.

```python
station = api.stations.get(station_id)

for s in api.organizations.stations.list(organization_id):
    print(s.name)
```

`list` follows the pages for you. Writes are retried safely: each call gets one `Idempotency-Key`, reused on every retry. Every error is a `SagamentoError`, carrying the API's problem details and the request ID.

## Reference

[Every class, method and type in the SDK]({{ site.base }}sdk/python/api/).
