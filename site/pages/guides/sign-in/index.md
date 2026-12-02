---
layout: guide.njk
title: Sign in · Sagamento developers
description: Every call carries an OAuth 2.0 access token; the three ways to get one, and how the SDK sends it.
menu: Sign in
order: 2
tags: guide
---
# Sign in

Every call carries an OAuth 2.0 access token from `auth.sagamento.com`. There are three ways to get one, depending on who is calling:

- **A person**, in an app: signs in with their Sagamento account, and the app gets a token for them (the authorization code flow).
- **An organization's agent**, such as an integration, a script or an AI host acting for the organization: has its own client ID and secret, and gets its tokens with the client credentials flow. Its organization decides what it may do, as for a person.
- **A person's own scripts**: use an access token the person creates for them, with the actions it may take and an end date. It can only do less than the person can, never more.

Creating agents and access tokens arrives with Sagamento's identity and access service. Each method in [the reference]({{ site.base }}reference/) names what it does, and the token must allow it.

## Give the client a token

The samples read the token from `SAGAMENTO_TOKEN`.

```typescript
import { Sagamento } from "sagamento";

const api = new Sagamento({ token: process.env.SAGAMENTO_TOKEN! });
```

```javascript
import { Sagamento } from "sagamento";

const api = new Sagamento({ token: process.env.SAGAMENTO_TOKEN });
```

```python
import os

from sagamento import Sagamento

api = Sagamento(token=os.environ["SAGAMENTO_TOKEN"])
```

```curl
curl https://api.sagamento.com/v1/... \
  -H "Authorization: Bearer $SAGAMENTO_TOKEN"
```

## A token that changes

A token expires. <span data-for="typescript javascript python">Give the client a function instead, and it asks for the current token before each request.</span><span data-for="curl">Send the current one with each request.</span>

```typescript
import { Sagamento } from "sagamento";

// Returns a token that is valid now, refreshing it when it has expired.
async function currentToken(): Promise<string> {
  return process.env.SAGAMENTO_TOKEN!;
}

const api = new Sagamento({ token: currentToken });
```

```javascript
import { Sagamento } from "sagamento";

// Returns a token that is valid now, refreshing it when it has expired.
async function currentToken() {
  return process.env.SAGAMENTO_TOKEN;
}

const api = new Sagamento({ token: currentToken });
```

```python
import os

from sagamento import Sagamento


def current_token() -> str:
    """Returns a token that is valid now, refreshing it when it has expired."""
    return os.environ["SAGAMENTO_TOKEN"]


api = Sagamento(token=current_token)
```

Next, [your first call]({{ site.base }}guides/first-call/).
