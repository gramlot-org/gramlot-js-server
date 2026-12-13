# 130 · Reference

Document ID: **GS-130**.

[Paired view](../docs_llm/130-reference.md).

<a id="gs-130-005"></a>

## 005 · Package and entries

Block ID: **GS-130-005**.

`@gramlot/gramlot-serverless` (`serverless/package.json`) declares five entries, Node 22
or later:

| Import | Export | Where it runs |
| --- | --- | --- |
| `@gramlot/gramlot-serverless` | `build({page, output})` | Node, at build time |
| `@gramlot/gramlot-serverless/directory` | `buildDirectory({pages, output, assets})`, `folderPages(folder)` | Node, at build time |
| `@gramlot/gramlot-serverless/package` | `buildPackage({page, output})`, `buildReader({output})` | Node, at build time |
| `@gramlot/gramlot-serverless/standalone` | `mount(options)`, `mountPackage(text, options)` | Browser window |
| `@gramlot/gramlot-serverless/gramlot-worker-server` | `GramlotWorkerServer` | Web Worker |

Command `gramlot-serverless` (`bin` of the package; from the checkout,
`node serverless/src/cli.js`): `build PAGE.js -o OUTPUT.html`, `build PAGE.js -o
OUTPUT.grmltx`, `build FOLDER -o OUTPUT`, `reader -o READER.html`, `gallery OUTPUT
[--catalog CATALOG.json PAGES]...`
([GS-120-005](120-configuration.md)). Dependencies: `@genrojs/builders`,
`esbuild`. Peer dependencies: `@gramlot/gramlot`; `@gramlot/gramlot-examples` is optional, needed by `gallery` only.

<a id="gs-130-010"></a>

## 010 · Build-time API

Block ID: **GS-130-010**.

- `build({page, output}) → Promise<{output, bytes, sha256}>`. Imports the page
  module, bundles the page and its logic, writes one HTML document with the
  stylesheets through the core `HtmlBuilder`, with the policy of
  [GS-120-015](120-configuration.md). Errors: `TypeError` for the extensions, for
  a `*_aux` page, for a module without `Page` and for a stylesheet that cannot be
  inlined; `Page.js_auto_requires must be a string`, `Page.js_auto_requires names one file`; esbuild errors for the bundle, `HtmlBuilder changed the runtime script: its CSP hash would not match`
  if the rendered script differs from the hashed one.
- `buildDirectory({pages, output, assets = []}) → Promise<{output, routes}>`.
  Validates everything before writing, stages the directory and renames it over a
  previous export. Errors: `TypeError` for the shapes and patterns, `Output
  directory already exists and is not a previous export`, the two "same Gramlot
  core installation" errors, the errors of `build` for a page, esbuild errors.
- `folderPages(folder) → Promise<{pages, assets}>`: the pages and the files of a
  folder, as the command uses them ([GS-115-005](115-writing-pages.md)).
- `serverless/src/bundles.js` holds the shared pieces (`checkPage`, `loadPage`,
  `logicModule`, `pageStylesheet`, `inlineStylesheets`, `workerBundle`,
  `logicBundle`); `serverless/src/gallery.js` holds `buildStaticGallery`. They are
  not package entries.

<a id="gs-130-015"></a>

## 015 · Runtime API

Block ID: **GS-130-015**.

- `mount(options) → Promise<Gramlot>`: options in
  [GS-120-020](120-configuration.md). The exported documents call it
  and set `globalThis.gramlot`.
- `Gramlot` instance (core): `state` (`'started'` once the page runs), `src.source`,
  `data`, `src.remoteSource(node, method, params)`, `dispose()`. In the export,
  `rpc.transport` is the `WorkerTransport` and `dispose()` terminates the Worker.
- `WorkerTransport` (`serverless/src/worker-transport.js`): `open(signal)` resolves
  with `{pageId, title, resources, capabilities, nameSyntax}`; `call(text, signal, contentType)`
  sends a request envelope (TYTX text) and resolves with the JSONL answer text, as the
  core `HttpTransport`; it ignores `contentType`, because the Worker has one channel. With the `main`
  option `{source, data}` of a `.grmltx` package, the first `main` call answers those blocks and does not
  reach the Worker ([GS-130-045](130-reference.md)). `close(pageId)` sends the close message; `dispose(error)`;
  `pending` (outstanding requests), `closed`. A Worker `error` or `messageerror`
  event disposes it and rejects every pending request. It declares no
  `supportsCallSync`: `gramlot.rpc.callSync` throws and a `dataRemote` with `sync`
  reads asynchronously.
- `WorkerServerAdapter` (`serverless/src/worker-server-adapter.js`, not a package
  entry): the core `ServerAdapter` of a page whose server runs in a Worker. Its
  `createTransport()` returns the `WorkerTransport` that opened the page; the
  exported documents give it to `PageBootstrap`.
- `GramlotWorkerServer` (`serverless/src/gramlot-worker-server.js`): extends the core
  `GramlotServer` and realises the server protocol in a Worker (Part C of the
  public [server protocol](https://gramlot.readthedocs.io/en/latest/docs/public/101-server-protocol.html)) over
  `postMessage`:

  | Window sends | Worker answers |
  | --- | --- |
  | `{id, open: true}` | `{id, open: {pageId, title, resources, capabilities: [], nameSyntax}}` |
  | `{id, text}`, `text` the request envelope | `{id, text}`, `text` the JSONL [answer](https://gramlot.readthedocs.io/en/latest/docs/public/101-server-protocol.html#gc-101-020) of `call` |
  | `{pageId}`, no `id` | nothing; the page is closed |

  Outcomes (`page_expired`, `not_found`, `not_authenticated`, `not_authorized`,
  `application_error`) travel inside the answer envelope. A failed open, an
  envelope that `call` refuses (`InvalidRequest`) and an unknown message
  (`Unknown Worker message`) answer `{id, error: {name, message}}`. The owner is
  null; `auth` rules answer `not_authenticated`.

Declare Source fragments with `Page.registerSource` and mount them with `remote`;
use `dataRpc` for endpoint values and `dataRemote` for lazy Data. See [Calling the server](https://github.com/gramlot-org/gramlot/blob/main/docs/public/098-server-calls.md#gc-095-100)
and [Remote content and lazy Data](https://github.com/gramlot-org/gramlot/blob/main/docs/public/099-remote-content.md#gc-095-105).

<a id="gs-130-020"></a>

## 020 · Exported files

Block ID: **GS-130-020**.

Single file: `<!doctype html>`, `<meta charset>`, viewport, the policy meta, the
title, `<script type="application/json" id="gramlot-runtime-notices">` (the
license notices of the bundled runtime and of this package), `<div id="gramlot-root">`
one `<style>` per stylesheet in `<head>`, and one `<script>` with the runtime
(global `GramlotStandalone`, which exposes `Page` to the logic
module), the Worker source and the logic module source as strings turned into
Blob URLs at start and revoked after it.

Directory: see [GS-120-010](120-configuration.md). The bootstrap
`assets/workers/<route>.js` is a classic script that calls
`GramlotStandalone.mount({workerUrl, modules, assetRoot})` with the document's
directory as `assetRoot`.

Prepared collection bundles import the actual public exports of
`@gramlot/gramlot`, `/components` and `/page` from the window's shared runtime.
Each entry keeps its own export surface: a name available in core is not
implicitly available through `/components` or `/page`. Artifact verification and
declared collection dependency checks still apply before bundling.

<a id="gs-130-025"></a>

## 025 · Verification scripts

Block ID: **GS-130-025**.

| Script | Checks |
| --- | --- |
| `npm test` | Exporter output and failure handling, stylesheets, page logic, directory and folder export, gallery, bundles, `GramlotWorkerServer` and transport, `mount`, the quick start with typing (jsdom) |
| `serverless/scripts/verify_page_module_browser.mjs PLAYWRIGHT [ENGINE]` | A page with `Page` and its `Logic` in `page_aux.js`, a core theme, `Page.css` and its stylesheet, and a page whose `Logic` imports `Bag` and `createDecimal` from `@gramlot/gramlot/page`, each as one file and as a directory |
| `serverless/scripts/verify_gallery_browser.mjs PLAYWRIGHT [ENGINE]` | `gramlot-serverless gallery` from disk: the gallery page, frames and theme, every example, the `Logic` of the examples that call its methods |
| `serverless/scripts/verify_quickstart_browser.mjs PLAYWRIGHT [ENGINE] [EXECUTABLE]` | The quick start as one file and as a directory export in a real browser: initial values, typing, the stylesheet, no HTTP(S) |
| `serverless/scripts/verify_export_browser.mjs HTML PLAYWRIGHT EXECUTABLE TEXT [METHOD] [ENGINE]` | An exported file: `main`, live Source edits, optional `remoteSource`, Worker termination, no HTTP(S) |
| `serverless/scripts/verify_inline_browser.mjs HTML PLAYWRIGHT [EXECUTABLE] [ENGINE]` | An exported file with inline code (`examples/inline-code`): formula, controller, `==`, `_if`/`_else`, `action`, `connect_onclick` and a remote Source, no CSP violation, no HTTP(S) |
| `serverless/scripts/verify_worker_sentinel_browser.mjs PLAYWRIGHT [ENGINE] [EXECUTABLE]` | The core fixture `avvio` (Page, with its Logic in `page_aux.js`) under the policy of the single file: the Logic runs in the window only, a tampered copy blocked (needs a linked core checkout) |
| `serverless/scripts/verify_shared_sanitizer_browser.mjs PLAYWRIGHT [ENGINE]` | File-origin grid editing and Data updates, shared runtime and lazy Markdown, editor identity and sanitization, with HTTP(S) blocked |
| `scripts/check_docs.py` | Paired guides and Sphinx build of both views |

<a id="gs-130-030"></a>

## 030 · The gallery command

Block ID: **GS-130-030**.

`gramlot-serverless gallery OUTPUT [--catalog CATALOG.json PAGES]...` builds a directory.
Open `OUTPUT/index.html` directly from disk. Keep the directory together.
The default menu opens Base, Tutorial, Chart and Documentation. Advanced needs hosted
services. Registration form and additional environment catalogues appear in Base.
An explicit common catalogue replaces the default set. As with `buildDirectory`,
a previous export at the destination is replaced.

Each index holds its navigation Bag. Every lesson has its own Worker, relative URL
and embedded resources. The Page runs `main` on a bare URL. `?wrapper=data`
applies the lesson's initial TYTX. `?wrapper=data,gallery` also builds Example,
Explanation and read-only Code. The Worker needs no filesystem. The browser loads
the gallery proxy and the lesson's automatic companion. Stack and Gallery tray
select the data-only wrapper. The build includes source texts in the exported
files, so only export examples intended for the reader.

<a id="gs-130-035"></a>

## 035 · Install a directory export

Block ID: **GS-130-035**.

`buildDirectory` reads the root Page's `installable` flag. When true, it writes
`app.webmanifest` from `new Page().manifest({baseUrl: './'})` and adds a manifest
link only to `index.html`. The output reserves the name `app.webmanifest`; an
asset with that name is rejected. Copy the icon named by `appIcon` through the
build's asset map. The default manifest declares a square 512×512 PNG. The gallery
export includes that asset automatically. Child Page flags do not create manifests.
A single-file `build` rejects an installable root; use directory export instead.

Serve the directory over HTTPS or localhost for browser installation. The app
still executes in the browser Worker; a static server only serves its files.
Opening `index.html` directly remains supported for execution, but is not the
installation path. No service worker or offline cache is added. Safari on macOS
Sonoma or later uses File → Add to Dock; Chromium can offer its installation prompt.

The reusable `IndexPage` and `IndexLogic` are available through the existing Page
entry in both Worker and window bundles. Use concrete exported URLs such as
`hello/index.html` in navigation. See the
[core index guide](https://github.com/gramlot-org/gramlot/blob/main/docs/public/095-writing-pages.md#gc-095-110).


Development route update, 2026-10-20: explicit buildDirectory page maps may use slash-separated route segments, each following the existing lowercase route-identifier grammar. Empty segments and traversal remain invalid. The gallery uses nested routes for filesystem index pages and child pages; relative runtime/worker/frame paths reflect their depth. Its normal root Logic is staged as index_aux.js. Filesystem discovery is completed at export time and its one-level Bags are serialized through TYTX; browser expansion still requests individual directory Bags from the Worker.

<a id="gs-130-040"></a>

## 040 · Worker uploads

Block ID: **GS-130-040**.

The Worker advertises `upload`. After preparation the browser reads the selected
file and sends ordered `Uint8Array` blocks of up to 256 KiB. Each message carries
`pageId`, `transferId`, `authorization`, `offset` and `block`. The shared engine
reports progress from confirmed offsets and checks status after a lost reply.
The final block returns the target outcome. A JavaScript Page registers its
operation with `Page.registerUpload('method')`; the method returns an
`UploadTarget` imported from `@gramlot/gramlot/page`. It validates its untrusted
metadata and chooses its destination. The target implements `write`, `finish`,
`abort` and `status` and declares `maxBytes`.

The Worker registry is in memory. Terminating the Worker loses its upload status
and can interrupt cleanup; this cannot establish that an external destination
is unsaved. The shared queue does not retry an uncertain outcome automatically.


Browser page Logic may import `BrowserCameraProvider` from the shared Gramlot runtime and explicitly attach it to `page.dvc`. The provider and camera preview run in the window; the Worker continues to own page execution and upload operations. Capture requires a secure browser context and user permission.


The older whole-file Worker failed to read a selected File in WebKit from
`file://`. The current client reads blocks in the window. Qualify browser
support with the actual file picker and transfer on each target platform.

The following Chromium probes exercise real Worker transfers from file-origin
exports. Run from the repository root after building the core collections:

- `node serverless/scripts/verify_upload_browser.mjs PLAYWRIGHT`: bounded chunks,
  byte progress, per-file metadata and the reconciled outcome in one HTML file.
- `node serverless/scripts/verify_upload_ui_browser.mjs PLAYWRIGHT`: file
  selection and manual upload through the shared widget in a directory export.
- `node serverless/scripts/verify_upload_after_save_browser.mjs PLAYWRIGHT`:
  files stay queued until the record-save signal, then carry the record context
  separately from per-file metadata.

`PLAYWRIGHT` is the absolute path to Playwright's module. These checks do not
claim WebKit file-origin upload support or enable a public HTTP upload endpoint.

<a id="gs-130-045"></a>

## 045 · The .grmltx package

Block ID: **GS-130-045**.

`gramlot-serverless build PAGE.js -o OUTPUT.grmltx` writes one page as one `.grmltx`
file (GC-230 §020 of the core). `gramlot-serverless reader -o READER.html` writes the
offline reader: one HTML file with the serverless runtime and a file input. The user
opens the reader from disk and chooses a `.grmltx` file; the reader starts the page.

- `buildPackage({page, output}) → Promise<{output, bytes, sha256}>`
  (`@gramlot/gramlot-serverless/package`). The page file must be `.js`. The export runs
  `main` in Node through the core `GramlotFileServer` on the folder of the page. The
  Source block, and the Data block when present, are the blocks of its answer. A failed
  `main` raises. The icons and metaformats of its answer envelope go in the header of
  the file.
- The resources are those of the single file of `build`. The Worker script has the
  realm `worker` and the path `assets/workers/index.js`. The page logic, the collections
  and the libraries have the realm `window`. The CSS that the Worker names has the realm
  `asset`. The path of a resource is the URL that the Worker returns, without its first
  `/`.
- `buildReader({output}) → Promise<{output, bytes, sha256}>` writes the reader. Its
  policy is the policy of the single file, with `blob:` in `style-src` and `font-src`.
- `mountPackage(text, options) → Promise<Gramlot>` (`/standalone`) starts the page of a
  `.grmltx` text. It gives each resource a Blob URL under its path. It starts the
  Worker with the worker resource and calls `mount` with the other resources as
  `modules`, by the URL `/<path>`. The page installs the packaged Data, then mounts the
  packaged Source. The Worker does not run `main`: `WorkerTransport` answers the first
  `main` call with the packaged blocks (`main` option of `mount`). The envelope of that
  answer carries the packaged icons and metaformats, so the page receives them as from
  any `source` answer. Remote Source and endpoints go to the Worker.
- Limits: resolvers in the packaged Source are signed with no page secret, so the
  Worker refuses their `resolver` requests.

Checks: `serverless/tests/package.test.js`;
`serverless/scripts/verify_package_browser.mjs READER PACKAGE PLAYWRIGHT EXECUTABLE TEXT
[METHOD] [ENGINE]` (a package from disk in a new browser context, the packaged Source,
no `main` call to the Worker, a remote Source); `verify_package_gallery_browser.mjs
PLAYWRIGHT [EXECUTABLE] [ENGINE]` (two gallery pages: the same text as on the Node
server at the start, and after a remote Source and an endpoint);
`verify_package_icons_browser.mjs READER PACKAGE PLAYWRIGHT EXECUTABLE [ENGINE]` (the
package of `examples/package-icons`: the packaged icon on a button, the packaged
metaformat on a boolean).
