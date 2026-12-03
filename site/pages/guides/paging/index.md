---
layout: guide.njk
title: Paging · Sagamento developers
description: A list answers a page at a time; the SDK walks every page for you.
menu: Paging
order: 5
tags: guide
---
# Paging

A list answers one page at a time: its `items`, and a `nextCursor` for the page after it, or `null` after the last.

<p data-for="typescript javascript">A <code>list</code> method walks every page for you: iterate it with <code>for await</code>, and the SDK fetches the next page as you reach it. Stop early with <code>break</code>, and it fetches no more. For one page at a time, call <code>listPage</code>, passing the last page's <code>nextCursor</code> as <code>cursor</code>.</p>
<p data-for="python">A <code>list</code> method walks every page for you: iterate it with <code>for</code> (<code>async for</code> on the asyncio client), and the SDK fetches the next page as you reach it. Stop early with <code>break</code>, and it fetches no more. For one page at a time, call <code>list_page</code>, passing the last page's <code>next_cursor</code> as <code>cursor</code>.</p>
<p data-for="curl">Send the last page's <code>nextCursor</code> as the <code>cursor</code> query parameter for the next page, until it is <code>null</code>.</p>

{% set method = reference.firstOf.list %}
{%- if method %}
The first list in [the reference]({{ site.base }}reference/#{{ method.id }}):

{% include "sample.njk" %}
{%- endif %}
