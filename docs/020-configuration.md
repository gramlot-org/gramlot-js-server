# 020 · Configuration

Document ID: **GN-120**. [Concise mirror](../docs_llm/020-configuration.md).

Every option is a property of the object passed to `startServer`.
Node also supports a PageStore channel over WebSocket.

<a id="gn-120-005"></a>

## 005 · Options

Block ID: **GN-120-005**.

| Option | Type | Default | Effect |
| --- | --- | --- | --- |
| `pages` | string | — | Path of the pages folder; builds `new GramlotFileServer(pages, options)` when `server` is not given |
| `server` | `GramlotServer` | `null` | A custom `GramlotServer` implementing `resolvePage` and `resolveResources`; `pages` is then ignored. The core themes under `/themes/` are served for any `GramlotServer`; the files below the pages folder only for a `GramlotFileServer` |
| `hostname` | string | `'127.0.0.1'` | Listening address |
| `port` | number | `0` | Listening port; `0` selects a free port, reported in `app.url` |
| `mountPath` | string | `''` | Mount prefix: added once to the root-relative bootstrap URLs and carried by every request path |
| `websocket` (Node) | boolean | `false` | Enable the PageStore at `<mountPath>/gramlot/store` |
| `assets` | object | `{}` | Application files: URL path (without the prefix) → `{file, type}`, served by `GET` and `HEAD` |
| `contentSecurityPolicy` | string or null | `null` | Policy sent on HTML pages, composed by `server.contentSecurityPolicy(policy, nonce)`: `{nonce}` replaced by the bootstrap nonce and the library origins added; see section 015 |
| `ownerForRequest` | `async (request) => owner` | `null`: the cookie `gramlot_owner` | Identity of the request, compared on rpc and close; replaces the cookie |
| `onError` | `(error) => void` | `console.error` | Receives unexpected errors; the response is 500 |
| `runtimeUrl` | string | `'/assets/gramlot.js'` | `GramlotServer` option: URL of the runtime |
| `rpcUrl` | string | `'/gramlot/rpc'` | `GramlotServer` option: URL that receives every request envelope |
| `closeUrl` | string | `'/gramlot/close'` | `GramlotServer` option: URL of the close endpoint |
| `rootId` | string | `'gramlot-root'` | `GramlotServer` option: id of the root element |
| `pageTtl` | number | `1800` | `GramlotServer` option: seconds a registered page stays open without a call; opening it and every call to it start the period again |
| `maxPages` | integer | `1000` | `GramlotServer` option: registered pages at most; above it, 503 |
| `cssTheme` | string or `false` | `'gramlot-base'` | `GramlotServer` option: the base theme of every page, the name of a folder of the core themes; `false` loads none. A page replaces it with `static css_theme` |
| `librarySource` | `'cdn'` or `'local'` | `'cdn'` | `GramlotServer` option: where the pages take the third-party libraries of the components; see section 015 |
| `collections` | array | `[]` | `GramlotServer` option: the component collections of the application; see section 035 |
| `reload` | boolean or `null` | `null` | `GramlotFileServer` option: import a page module again when its file changes; `null` takes the value from `GRAMLOT_DEV` |

The `GramlotServer` options and `reload` reach `GramlotFileServer` only when the adapter builds it. A custom `server`
carries its own.

The environment variable `GRAMLOT_DEV` is read by the core at start: unset (deployment)
serves the minified runtime `gramlot.min.js` and imports each page module once;
`YES` (development) serves the minified runtime and imports a page module again
when its file changes; `DEBUG` serves the readable runtime `gramlot.js` and imports
again as `YES`. Any other value fails the start. The runtime URL is `runtimeUrl` in
every mode.

`rpcUrl` receives the request envelopes of `main`, of the Source methods and of the
endpoints; the adapter has no route `/gramlot/main` or `/gramlot/source`.

<a id="gn-120-010"></a>

## 010 · Mount prefix

Block ID: **GN-120-010**.

`mountPath: '/app'` (leading and trailing slashes are trimmed) is passed to
`openPage` as the mount prefix. The bootstrap document then carries
`/app/assets/gramlot.js`, `/app/gramlot/rpc`, `/app/gramlot/close` and
`/app/index.css`; a relative or absolute `Page.css`
URL stays as written. The prefix is added once: `/app/app/…` never appears.

Request paths carry the prefix: `GET /app/orders` opens the page `orders`. The
adapter removes the prefix before serving runtime, themes, assets, companions,
endpoints and pages; a path outside the prefix answers 404, and the prefix
without its final slash (`/app`) answers 301 to `/app/`. A front server forwards
the path unchanged ([Deployment](025-deployment.md)).

<a id="gn-120-015"></a>

## 015 · Content Security Policy

Block ID: **GN-120-015**.

The application chooses the policy; Gramlot defines two profiles. The adapter
writes the header on HTML pages only, composed by the core
`server.contentSecurityPolicy(policy, nonce)`: the nonce of that opening in place
of `{nonce}` and the origins of the third-party libraries added. The runtime, the
companions and the error responses carry no header.

| Profile | `contentSecurityPolicy` | Pages that run |
| --- | --- | --- |
| Strict | `script-src 'nonce-{nonce}'; object-src 'none'; base-uri 'none'` | Named logic only |
| Permissive | `script-src 'nonce-{nonce}' 'unsafe-eval'; object-src 'none'; base-uri 'none'` | Named logic and inline code |

Under the strict profile an inline declaration does not run. The page reports an
`EvalError` that names the node and the attribute:

```text
dataFormula 'dataFormula_0' 'formula': inline code blocked by the Content Security
Policy of the page (no 'unsafe-eval'); move the code to named logic (a method of
the page's class Logic) or serve the page with the permissive CSP profile, which
allows 'unsafe-eval'
```

Nothing is written to the Data. With `contentSecurityPolicy: null` no header is
sent and the browser applies no policy; inline code runs.

`librarySource` says where the components take their third-party libraries, for
example ECharts. With `'cdn'` (the default) the libraries that have a CDN copy
load from jsDelivr (`https://cdn.jsdelivr.net`) at the exact version of the core
manifest. The import map carries the integrity of each CDN module, and the core
adds the jsDelivr origin to `script-src` (else `default-src`) and to `connect-src`
(else `default-src`). A policy without such a directive leaves that kind
unrestricted. The strict profile is sent as
`script-src 'nonce-…' https://cdn.jsdelivr.net; object-src 'none'; base-uri 'none'`.
With `'local'` the libraries load from the copies served with the collections and
the policy is sent as configured. The bootstrap `<html>` carries
`data-gramlot-library-source` with the value of the option. Another value raises
`TypeError` when the server is built.

<a id="gn-120-020"></a>

## 020 · Request identity

Block ID: **GN-120-020**.

Each browser is the owner of the pages it opens. The page response sets the cookie
`gramlot_owner` (a random value, `Path` the mount prefix or `/`, `HttpOnly`,
`SameSite=Lax`, no lifetime) and reuses the value that the browser already sends; rpc
and close requests carry it back. The owner is stored with the page at opening. A
request whose owner differs, or that has no cookie, receives the outcome `page_expired`;
a close request whose owner differs answers 200 and closes nothing. A client that learns
a page ID cannot use it from another browser.

`ownerForRequest(request)` replaces the cookie with the identity system of the
application: it receives the Fetch `Request` of every page, rpc and close request and
returns the owner, any value compared with `===`. The adapter then sets no cookie. An
application that serves several users derives the owner from its own session cookie or
header.

Pass `websocket: true` to the Node entry point when a page uses a server-side
`dataBinder` or publishes to another page. Export the page's `PageStore` beside
its `Page`. For example, a child page in the same mount can bind to its own
customer record, while an action in its parent publishes a customer ID to the child.
The browser multiplexes bound changes, publications and asynchronous RPC for
these related pages over one connection.

The upgrade checks the browser origin against the connection's scheme and host
and resolves the owner with the same resolver as HTTP RPC. Each attached page
must belong to that owner. Detaching a child closes the child. Closing the
connection releases all its pages on the standard Node host.

<a id="gn-120-025"></a>

## 025 · Limits

Block ID: **GN-120-025**.

- The bodies of rpc and close have no size limit in the adapter; a proxy in front
  may set one. The media type must be `application/json` (parameters such as
  `charset` are accepted), else 415. A body is read as UTF-8; a leading byte
  order mark is removed and invalid bytes answer 400.
- A page expires `pageTtl` seconds after its last use: opening it and every call
  that names it for its owner start the period again. Expired pages are pruned at
  each opening and each rpc request. `pageTtl` must be positive and finite.
- `maxPages` registered pages at most; `ServerCapacity` answers 503.
- `close()` on the returned application clears every registered page and stops
  the server.

<a id="gn-120-030"></a>

## 030 · Application assets

Block ID: **GN-120-030**.

`assets` serves files of the application that are not below the pages folder:

```js
await startServer({pages, mountPath: '/app', assets: {
    '/img/logo.svg': {file: '/srv/app/logo.svg', type: 'image/svg+xml'},
}});
```

`GET /app/img/logo.svg` answers the file with that `Content-Type`; `HEAD` answers
the headers; another method answers 405. A key that does not start with `/`, or an
entry without `file` and `type`, is an error at start. The file is read at each
request. Order of the rules: runtime, core themes (`/themes/`, when the core has
the file), assets, companions below the pages folder, pages.

<a id="gn-120-035"></a>
## 035 · Application component collections

Block ID: **GN-120-035**.

GramlotServer provides all packaged standard collections automatically.
Declare custom prepared collections in `static gramlots = [customCollection]` on
`Page`. Import their generated descriptors, including `name`, `buildId`, `grammar`,
`module`, `css` and `dependencies`; do not import browser widget implementations
just to declare server dependencies. Base-class declarations accumulate before
subclass declarations. Dependencies name other declared records and are ordered
before consumers. Missing dependencies, cycles and conflicting identities fail.
Server-wide `collections` remain additive defaults for every page.

At startup the file server imports candidate page modules beneath its pages root
and discovers their declarations, without constructing pages or calling `main`.
Hidden/private entries, symlinks and `_aux.js` companions are excluded; modules
without a Page export are ignored, while an invalid Page export fails startup.
These are trusted application imports and may run module-level code. The adapter
resolves standard entries from the core package and requires custom collection
entries in `assets`, verifies each entire artifact and
retains a fixed snapshot for the process lifetime. A custom neutral server uses
its explicitly supplied server-wide collection registry.

Each page bootstrap activates only its own graph; the registry of hosted files
may contain more collections. The core reuses compiled grammars per builder class
and ordered composition, while creating fresh Source, Data and authorization
contexts. Fingerprinted asset GET/HEAD responses carry
`Cache-Control: public, max-age=31536000, immutable`; page and RPC responses remain
`no-store`. Unknown fingerprints return 404. Rebuilds produce new URLs. Restart
the process after rebuilding a collection: changing package files never changes
bytes already served under an existing build identity.

The gallery shell selects inputs, layout, tree and editors; basic field lessons
select inputs/layout, and Typst is selected only by its lesson. The core guide
[Components](https://gramlot.readthedocs.io/en/latest/docs/public/105-components.html)
describes the prepared collection contract.

<a id="gn-120-040"></a>
## 040 · Optional Markdown resource

Block ID: **GN-120-040**.

The core's `markdownUrl` is the sibling `gramlot-markdown.js` of `runtimeUrl`.
The host serves this packaged asset with JavaScript media type, `no-cache`, `ETag`
and `Last-Modified`, using GET or HEAD, and answers 304 to a matching condition; the bootstrap import map prefixes it with the mount path.
Registering collections does not fetch the parser. It loads once when an editor,
preview, guide or gallery description first needs Markdown. Deploy the matching
core runtime, optional asset and prepared collections together.

<a id="gn-120-045"></a>
## 045 · Visual Editor documents

Block ID: **GN-120-045**.

The gallery option `editorJavaScript` (CLI `--editor-javascript`) supplies one JS
page to the Visual Editor. It is read-only unless `remoteEdit` (`--remote-edit`)
is explicitly enabled. The adapter's VisualEditorDocuments service accepts a
host-owned key/file map, not arbitrary browser paths.

Save validates UTF-8, size, syntax and revision and atomically replaces the file;
it does not execute the module. Preview requires editing permission and the saved
revision, and runs Page.main in a bounded Node/Bun child process. The process is
resource-bounded, not a security sandbox for untrusted code. Preview does not
install target RPC endpoints or companion Logic.

The serverless Worker supports the visual Source editor and shared SourceImport,
without filesystem save/preview or a provider. The existing runtime export bridge
shares VisualEditorLogic/SourcePicker rather than bundling another core instance.
WebKit file-origin upload remains limited; HTTP WebKit and Chromium file export
use the same protocol. No alternate File reader was added.


Standard collections are server-owned defaults for every site, not gallery or
launcher configuration. A page adds a collection packaged with the core but outside
the standard set (`typst`) in `Page.gramlots`. The entry files of both come from
`collectionAssets()` and retain the existing artifact fingerprint checks; custom
collections come from `assets`. The server and the exports serve only the
collections of the page graph, so the typst WebAssembly reaches only the pages that
declare it (gramlot-org/gramlot#84). External engines remain lazy in hosted pages.
Directory and single-file exports embed the bundles of that graph for file-origin
use; the window runtime of an export leaves out big.js and @xmldom/xmldom, which the
Worker keeps, and the third-party libraries of the components (ECharts, uPlot, Jodit,
xterm and the others), as the core runtime does. The exports embed the module
`assets/libraries/<name>.js` of each library of the page graph, taken from the
verified artifact of its collection, and `mount` maps it to `@gramlot/libraries/<name>`
in the import map, where `loadLibrary` imports it on first use. The directory export
embeds them as well, in `assets/collections.js`, because a page opened from `file://`
cannot import a module file. The single-file import map uses a generated CSP nonce while
the runtime script remains hash-authorized. No `unsafe-inline` script policy is added.
