---
layout: guide.njk
title: Your first call · Sagamento developers
description: The client follows the API's addresses; every method in the reference shows its call.
menu: Your first call
order: 3
tags: guide
---
# Your first call

<p data-for="typescript javascript python">The client follows the API's addresses: each part of a path is a group, and each group has the same verbs, <code>list</code>, <code>get</code>, <code>create</code>, <code>update</code> and <code>delete</code>. An address's IDs are the method's first arguments, and its body the last.</p>
<p data-for="curl">Each method is an HTTP request to <code>https://api.sagamento.com</code>, with a JSON body where it takes one, and answers with JSON.</p>

{% set method = reference.firstOf.get %}
{%- if method %}
This is the first method in [the reference]({{ site.base }}reference/#{{ method.id }}) that gets something, as it is called and what it answers:

{% include "sample.njk" %}
{%- endif %}

Every method in [the reference]({{ site.base }}reference/) shows its call in each language, made from the team's own example and checked against the release.

Next, [errors]({{ site.base }}guides/errors/).
