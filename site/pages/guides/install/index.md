---
layout: guide.njk
title: Install · Sagamento developers
description: Install the Sagamento SDK for TypeScript, JavaScript or Python, or call the API with curl.
menu: Install
order: 1
tags: guide
---
# Install

The SDK is one package in each language, released together at the same version.

<div data-for="typescript javascript">

`sagamento` on npm serves both TypeScript and JavaScript: compiled JavaScript, with its types beside it. It runs in Node.js 20 or later, browsers and edge runtimes, over the runtime's own `fetch`. It is an ES module: load it with `import`, not `require`.

</div>
<div data-for="python">

`sagamento` on PyPI has a client for plain code and one for asyncio. It needs Python 3.11 or later.

</div>
<div data-for="curl">

curl sends the API's requests with no SDK: every sample shows the request in full. It comes with macOS, Windows and most Linux distributions.

</div>

```sh typescript javascript
npm install sagamento@{{ site.version }}
```

```sh python
pip install sagamento=={{ site.version }}
```

```sh curl
curl --version
```

Next, [sign in]({{ site.base }}guides/sign-in/).
