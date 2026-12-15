# 030 · Reference

Document ID: **GN-130**. [Expanded version](../docs/030-reference.md).

<a id="gn-130-005"></a>

## 005 · Package exports

Block ID: **GN-130-005**.

`@gramlot/gramlot-js-server/node` → `startServer`, `startSite` (Node 22+, `node:http`);
`@gramlot/gramlot-js-server/bun` → `startServer`, `startSite` (Bun; elsewhere throws `The Bun
host requires Bun`). Both also export `Application`, `Site`, `createApplication`, `createSite`,
`siteApplications` (035). `@gramlot/gramlot-js-server/storage` → `Storage`, `StorageNode`.
`@gramlot/gramlot-js-server/visual-editor` → `VisualEditorDocuments`.
`@gramlot/gramlot` is a peer: one copy for adapter and
pages. `Page`: `@gramlot/gramlot/page`; `GramlotServer`, `GramlotFileServer`:
`@gramlot/gramlot/server`. No command. Optional peer
`@gramlot/gramlot-examples` provides the `gramlot-gallery` command and the invoice model.
The command mounts one application per gallery and serves the original files directly.
The optional peer `@asqueel/asqueel-js` supplies the model queries for `AsqueelDb`.
Pass the database as the application's `db`. `DbPage` from `@gramlot/gramlot/db` supplies
`dbSelect` using `table`, `select_qs` or `select_id`. `AsqueelPage` adds the requirement
`db: ['extended.table']`. `AsqueelRelations` uses that database, `static relationRoots`
and the `relation_tree` endpoint. `relationTree` and `relationLevel` compose the tree.
`openInvoiceDatabase()` uses the PostgreSQL environment (default `gramlot_base_asqueel`)
and requires a read-only connection. The owner calls `await db.close()` on shutdown.

The application exposes `dbCapabilities`, `asyncDb`, `getDb(name)` and `getAsyncDb(name)`.
Without a database, pages requiring database access are unavailable. Storage nodes support
`open(mode)` and `asyncOpen(mode)` for incremental reads, writes and close. The static
export checks the Worker capabilities before including a lesson in the menu or the build.

<a id="gn-130-010"></a>

## 010 · startServer

Block ID: **GN-130-010**.

`const app = await startServer(options)` ([Configuration](020-configuration.md));
rejects when it cannot listen or read the runtime. Result: `url`
(`http://<hostname>:<port>`), `application` (the `Application`, 035), `gramlotServer` (the `GramlotServer`), `server` (`http.Server` or `Bun.Server`),
`close()` (clears the registry, closes connections, stops).

<a id="gn-130-015"></a>

## 015 · HTTP endpoints

Block ID: **GN-130-015**.

In order, each path under `mountPath`:

| Method | Path | Request | Response |
| --- | --- | --- | --- |
| `GET`/`HEAD` | `/app.webmanifest` | — | 200 `application/manifest+json` (installable root); else 404 |
| `GET`/`HEAD` | `/assets/gramlot.js` | — | 200 runtime of `runtimeAsset()` (`GRAMLOT_DEV`) |
| `GET`/`HEAD` | `/assets/gramlot-tools-inspector.js` | — | 200 optional inspector of the core (`gramlot.dev.openInspector`) |
| `GET`/`HEAD` | `/themes/<path>` of the core | — | 200, type by extension |
| `GET`/`HEAD` | key of `assets` | — | 200, its `type` |
| `GET`/`HEAD` | `*.css`, `*.js` below pages | — | 200 file |
| `POST` | `/gramlot/rpc` | envelope `{id, pageId, contentType, name, params}`, TYTX JSON | 200 `application/jsonl`, `X-TYTX-Transport: jsonl`: JSONL [answer](https://gramlot.readthedocs.io/en/latest/docs/public/101-server-protocol.html#gc-101-020), line 1 `{"__envelope": {id, contentType, value?, error?, __blocks}}`, then `__blocks` Bag blocks |
| `GET` with WebSocket upgrade | `/gramlot/store?pageId=…` | Same origin and page owner | 101 for an authorized page, 403 on failed authorization |
| `POST` | `/gramlot/close` | `{pageId}` | 200 `{"ok":true}` |
| `GET` | page path, `<path>/index.html` | — | 200 HTML bootstrap, CSP header when configured, `Set-Cookie: gramlot_owner` |

`startServer` and `startSite` advertise `websocketUrl` under the application mount.
Node uses `ws` and Bun uses its native WebSocket server. A standalone `fetch` handler
does not handle upgrades. The browser keeps Source calls on HTTP. A page and its
attached children share a socket for data RPC, publications and binder updates.
Each JSONL answer carries the destination `pageId` in its first line and retains
the original Bag blocks. Cancel discards the reply to a pending call. An endpoint
already running may still complete. Disconnect closes attached pages unless the
server advertises `pageStoreReconnect`, in which case they can reconnect until expiry.

Page/RPC and ordinary assets use `Cache-Control: no-store`; runtime adds `X-Content-Type-Options: nosniff`. Runtime, Markdown runtime, inspector and theme files use `no-cache` with a strong `ETag` (SHA-256 of the content; runtimes at startup, theme files once per path, mtime and size) and `Last-Modified`; a matching `If-None-Match`, or without it an `If-Modified-Since` not older than the file, answers 304 with no body. Verified collection files use fingerprinted URLs and `public, max-age=31536000, immutable`, serving the bytes verified at startup.
A page response sets the cookie `gramlot_owner`. Every 405 has `Allow`: `GET, HEAD` runtime, themes,
assets, companions, manifest; `POST` rpc, close; `GET` page (`HEAD` on a page: 405). Rules of the
public [server protocol](https://gramlot.readthedocs.io/en/latest/docs/public/101-server-protocol.html), Part B.
`/gramlot/rpc`: `source`/`main` the page, `source`/other a Source method, `data` an endpoint;
`page_expired`, `not_found`, `not_authenticated`, `not_authorized`, `application_error` are
outcomes with status 200. Declare Source fragments with `Page.registerSource` and mount them with `remote`;
use `dataRpc` for endpoint values and `dataRemote` for lazy Data. See [Calling the server](https://github.com/gramlot-org/gramlot/blob/main/docs/public/098-server-calls.md#gc-095-100)
and [Remote content and lazy Data](https://github.com/gramlot-org/gramlot/blob/main/docs/public/099-remote-content.md#gc-095-105).

RPC and close require the exact media type `application/json`, compared without
case sensitivity and with semicolon parameters allowed (`Application/JSON` and
`application/json; charset=utf-8` are accepted). Missing/empty types and lookalikes
such as `application/jsonp` answer 415. Both bodies are read with `decodeBody` of the core:
strict UTF-8, a leading byte order mark removed; invalid bytes answer 400 `Request body is
not UTF-8` before endpoint execution or page closure. Rejected requests leave the page usable.

<a id="gn-130-020"></a>

## 020 · Status codes

Block ID: **GN-130-020**.

301 bare prefix → prefix `/`; 400 invalid UTF-8 body, undecodable path, the message of the
`InvalidRequest` of `call` (`Request is not TYTX text`, `Request must be a mapping`, `Request <field> must be a
string`, `Request contentType must be source or data`, `Request params must be a mapping`), close body
not JSON or without string `pageId` (`Close message is not JSON`, `Close message pageId must be a string`);
404 `Not found` (outside the prefix, unknown page, bad segment, escaping path, non-companion file);
405 wrong method, with `Allow`; 415 not `application/json`; 503 `maxPages`; 500 other errors → `onError`.

<a id="gn-130-025"></a>

<a id="gn-130-030"></a>

## 030 · Root manifest and reusable index

Block ID: **GN-130-030**.

A root Page with `static installable = true`, `static title` and
`static appIcon = '/app-icon.png'` advertises `<prefix>/app.webmanifest`.
Supply that square 512×512 PNG in the existing asset map. GET/HEAD return `application/manifest+json`, without
a page session or RPC envelope; other verbs return 405. A disabled root answers
404. Child pages never advertise their own manifest.

Override `manifest({baseUrl = './'} = {})` to extend the object returned by
`super.manifest({baseUrl})`. Default scope, identity, launch and icon URLs use the
mount prefix. Keep the metadata public; no endpoint registration is needed.

`IndexPage` and `IndexLogic` are exported from `@gramlot/gramlot/page` for grouped
navigation, iframe tabs and configurable frame regions. See the
[core authoring guide](https://github.com/gramlot-org/gramlot/blob/main/docs/public/095-writing-pages.md#gc-095-110).
Install using HTTPS or localhost and keep the Node server running. The gallery
Settings panel explains browser installation and exposes the native prompt when offered.
Safari on macOS Sonoma or later uses File → Add to Dock. No offline cache is added.

<a id="gn-130-035"></a>

## 035 · Application, site and storage

Block ID: **GN-130-035**.

`Application`: server of one pages folder; `startServer` returns it as `application`; a page
reads it as `this.application`. `new Application(pages, options)`: options of 020 without
`hostname`/`port`/`onError`, plus `code`. Members: `code` (name in the site, `null` with no
site), `mountPath`, `gramlotServer`, `storage`, `initialize()` (async; collections, runtime
files), `fetch(request)`, `shutdown()`. `createApplication(pages, options)` = `new` +
`initialize()`. Subclass: own options in the constructor, the others to `super`;
`startServer({appClass, …})`.

`Storage`: `addMount({name, protocol: 'local', base_path})` (same name replaces; other
protocol `TypeError`), `hasMount(name)`, `node('<mount>:<path>')` → `StorageNode` (`path`,
`exists()`, `readText()`, `readBytes()`, `writeText(text)`, `writeBytes(bytes)`); unknown mount
`RangeError`; path outside the mount, also through a link, `TypeError`. Page: `this.storage`.

Site: `startSite(applications, {hostname, port, onError})` → `{site, server, url, close()}`.
Declaration keys: `code`, `pages`, `mount` (`''` root; default the `code`), `appClass`
(subclass of `Application`); other keys are application options. Same mount twice
`RangeError`; wrong `appClass` `TypeError`. Longest mount first; a path below no mount 404.
`site.applications`, `site.applicationOf(path)`, `site.fetch(request)`; `createSite(applications)`
builds it with no listener.
