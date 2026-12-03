---
layout: guide.njk
title: Async · Sagamento developers
description: Every call in TypeScript and JavaScript returns a promise; Python has a client for asyncio.
menu: Async
order: 7
tags: guide
---
# Async

<p data-for="typescript javascript">Every call returns a promise: <code>await</code> it. A <code>list</code> is an async iterator, walked with <code>for await</code>.</p>
<p data-for="curl">curl waits for each answer. Run several at once from your shell or your own code.</p>

<div data-for="python">

`AsyncSagamento` is the same client for asyncio: the same groups and methods, each awaited, and a `list` walked with `async for`.

</div>

```python
import asyncio
import os

from sagamento import AsyncSagamento


async def main() -> None:
    api = AsyncSagamento(token=os.environ["SAGAMENTO_TOKEN"])
    # Each method as in the reference, awaited; a list walked with async for.
    del api


asyncio.run(main())
```
