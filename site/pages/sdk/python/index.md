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

Every call carries an OAuth 2.0 access token from `auth.sagamento.com`. There are three ways to get one, depending on who is calling:

- **A person**, in an app: signs in with their Sagamento account, and the app gets a token for them (the authorization code flow).
- **An organization's agent**, such as an integration, a script or an AI host acting for the organization: has its own client ID and secret, and gets its tokens with the client credentials flow. Its organization decides what it may do, as for a person.
- **A person's own scripts**: use an access token the person creates for them, with the actions it may take and an end date. It can only do less than the person can, never more.

Creating agents and access tokens arrives with Sagamento's identity and access service. Each endpoint in [the API reference]({{ site.base }}reference/) names the scopes its token needs.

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
