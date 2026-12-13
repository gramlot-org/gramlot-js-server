# 005 · Introduction

Document ID: **GN-105**. [Concise mirror](../docs_llm/005-introduction.md).

Gramlot describes web interfaces in Python or JavaScript and keeps them bound to
the application state in the browser. [The Gramlot family](https://gramlot.readthedocs.io/en/latest/docs/public/055-family.html)
explains Page, Source, Data, logic and server, and lists the repositories.

Start with [the Node/Bun tutorial](010-tutorial.md) for a live server, or
[the serverless tutorial](135-serverless-tutorial.md) for a browser/Worker export.
Use [configuration](020-configuration.md) and [deployment](025-deployment.md)
after the first page works.

For HTML, components and binding, follow the
[core learning route](https://gramlot.readthedocs.io/en/latest/docs/public/025-try.html).
This manual explains hosting; it does not repeat the widget reference.

<a id="gn-105-005"></a>

## 005 · What this adapter does

Block ID: **GN-105-005**.

gramlot-js-server serves JavaScript Gramlot pages from Node.js 22 or Bun. It
connects a folder of trusted Page modules to the core's `GramlotFileServer` and exposes
the pages over HTTP. `startServer` from `@gramlot/gramlot-js-server/node` runs on
`node:http`; the same function from `@gramlot/gramlot-js-server/bun` runs on `Bun.serve`.
The package installs no command. The gallery of `@gramlot/gramlot-examples` starts
from the gramlot-examples repository.

The adapter owns the HTTP side: routing, payload parsing, the response
and error mapping, the owner of each request, the mount prefix and the Content
Security Policy header. The core's `GramlotServer` owns the pages: it finds the Page class,
builds the bootstrap document, runs `main` and the remote Source methods, and
closes the page. No database and no Python process are involved.

What the adapter answers over HTTP is the public
[server protocol](https://gramlot.readthedocs.io/en/latest/docs/public/101-server-protocol.html) of the core: Part A is the
contract that `GramlotServer` implements, Part B the HTTP rules that the adapter
implements (methods and `Allow`, status codes, the owner cookie, headers,
companion and theme files). The adapter calls the common API of the core
(`decodeBody`, `call`, `close`, `companionFile`, `themeFile`, `openPage`) and
adds only HTTP.

<a id="gn-105-010"></a>

## 010 · The request flow on this host

Block ID: **GN-105-010**.

1. **Page URL.** The browser requests `GET /` or `GET /orders`. The adapter asks
   the `GramlotServer` to open the page: `GramlotFileServer` maps the path to `index.js` or
   `orders.js` in the pages folder and registers a page instance with a TTL.
2. **Bootstrap document.** The answer is a small HTML document: a root `div`, a
   module script with a nonce, the page's resources (the base theme, the
   `Page.css` URLs, the page stylesheet and, when the page has named logic, the page
   logic module), the URLs `rpcUrl` and `closeUrl`, the `capabilities` of the server
   (none: `[]`) and the `nameSyntax` of method names.
   The page logic module is the automatic JavaScript file of the page, which
   `Page.js_auto_requires` names: by default `<name>_aux.js`, which exports `Logic`.
   The browser does not import the page module.
   When a Content Security Policy is configured, the header carries the nonce. The
   response sets the owner cookie `gramlot_owner`, unless the application gives
   `ownerForRequest`.
3. **Runtime.** The script imports the Gramlot runtime from `/assets/gramlot.js`,
   served by the adapter from the installed core. An import map of the bootstrap
   resolves `@gramlot/gramlot/page`, imported by the logic module, to the same
   runtime.
4. **Main.** The runtime posts the request envelope
   `{id, pageId, contentType: 'source', name: 'main', params: {}}` to `/gramlot/rpc`.
   The adapter passes it to `GramlotServer.call`, which creates the Page instance,
   runs `main(root)` and answers with one JSONL document
   ([answer](https://gramlot.readthedocs.io/en/latest/docs/public/101-server-protocol.html#gc-101-020)): line 1 is the envelope `{"__envelope": {id, contentType, __blocks}}`,
   then the Source as one Bag block. The adapter sends it as `application/jsonl`.
5. **Source to browser.** The runtime renders the DOM from the Source, installs the
   Data declarations and starts the bindings. Typing in a bound field writes the
   Data; formulas and controllers react; the DOM follows.
6. **Other calls.** Every other call is an envelope on the same `/gramlot/rpc`:
   `contentType: 'source'` builds a Source branch, `contentType: 'data'` runs an
   endpoint (`Page.registerEndpoint`, called by `dataRpc`). A failure is an outcome
   inside the answer envelope (`page_expired`, `not_found`, `not_authenticated`,
   `not_authorized`, `application_error`), always with status 200. Declare Source
   fragments with `Page.registerSource` and mount them with `remote`; `dataRemote`
   loads endpoint values on demand. See
   [Calling the server](https://github.com/gramlot-org/gramlot/blob/main/docs/public/098-server-calls.md#gc-095-100)
   and [Remote content and lazy Data](https://github.com/gramlot-org/gramlot/blob/main/docs/public/099-remote-content.md#gc-095-105).
7. **Close.** When the browser leaves the page it posts the page ID to
   `/gramlot/close`. A page that no call names for `pageTtl` seconds expires, which
   covers the cases where that request is lost; every call to a page that has
   not expired starts the period again.

<a id="gn-105-015"></a>

## 015 · What this adapter does not do

Block ID: **GN-105-015**.

- Python pages: use [gramlot-py-server](https://github.com/gramlot-org/gramlot-py-server).
- Pages without a server, as one HTML file or a static folder:
  use [@gramlot/gramlot-serverless](105-introduction.md).
- Every file of the application: the adapter serves the runtime, the files of the
  core themes under `/themes/`, the `.css` and `.js` files below the pages folder and the
  files listed in `assets` ([Configuration](020-configuration.md)); a front server
  serves the rest ([Deployment](025-deployment.md)).
- Authentication: the adapter gives each browser an owner, through the cookie
  `gramlot_owner` or the owner that `ownerForRequest` returns; it does not implement
  sessions or logins and passes no identity to the `GramlotServer`: an `auth` rule
  answers `not_authenticated`.
