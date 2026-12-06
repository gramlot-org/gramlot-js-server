# 005 · Architecture

Document ID: **GS-005**.

[Paired view](../../../docs_llm/internal/serverless/005-architecture.md).

<a id="gs-005-005"></a>

## 005 · Responsibility boundary

Block ID: **GS-005-005**.

Serverless owns JS bundling and HTML packaging, and
the standalone GramlotWorkerServer, WorkerTransport and mount orchestration. It uses
HtmlBuilder for the shell. Shared `GramlotServer`/Page execution, Source, Data and rendering
remain in Gramlot core. GramlotWorkerServer delegates execution to the core `GramlotServer`; WorkerTransport
correlates messages and owns Worker disposal. Serverless mount opens the page in the
Worker, resolves export asset paths, maps the page logic module and runs the core
`PageBootstrap`. `PageBootstrap` writes the CSS links, imports the logic module,
registers its `Logic` and exposes the app before start. A `PageBootstrap` subclass gives it
the `WorkerServerAdapter` (a core `ServerAdapter`, GC-230 §045), whose `createTransport()` hands
`Gramlot` the Worker transport. That transport has no synchronous call (`supportsCallSync` is
not declared): `gramlot.rpc.callSync` throws and a `dataRemote` with `sync` reads asynchronously.
A page that closes sends the close message through the transport, which then terminates the Worker.

<a id="gs-005-010"></a>

## 010 · Browser/Worker profile

Block ID: **GS-005-010**.

One JS Page, one classic bundled Worker and one browser runtime, written as one
HTML file or as one folder of a static directory. The build imports the page
module, as the core `GramlotFileServer` does, to read `Page.css` and `Page.js_auto_requires`;
`main` does not run at build time, module-level code does. At runtime mount opens
the page, prepares Gramlot, calls main and renders the returned typed Source.
Marked Source methods use that same `GramlotWorkerServer` through messages, without HTTP.

The page logic is the `Logic` export of the automatic JavaScript file of the page,
which `Page.js_auto_requires` names: by default `foo_aux.js` beside the page file
`foo.js`. A `Logic` export of `foo.js` is not the page logic. The logic is bundled
separately as an ES module for the window; it takes `@gramlot/gramlot/page` from
the window runtime (`GramlotStandalone`). The Worker returns only the URL that
names it (`GramlotWorkerServer` option `logic`) in the `open` resources, with group null.
The window replaces that URL with a Blob URL, keeping order and group, and
`PageBootstrap` imports it. The logic never runs in the Worker. A `*_aux` file is
never a page. The core inline compiler (`binding/inline.js`) is not in the
GramlotWorkerServer bundle.

<a id="gs-005-015"></a>

## 015 · Data boundary

Block ID: **GS-005-015**.

Database and application-data import/export are excluded. The former envelope and
complete-v1 provider are removed from the active package, not emulated.

<a id="gs-005-020"></a>

## 020 · Limits

Block ID: **GS-005-020**.

Node-specific imports fail browser bundling.
The single-file profile requires self-contained styling; its CSP blocks external CSS.
Its CSP: `script-src` allows the runtime script by the SHA-256 hash of its final
bytes, `'unsafe-eval'` and `blob:` for the Worker and the logic module, without
`'unsafe-inline'`; `connect-src *`. Named logic and the inline code of the received
Source run (core amendment 11.53); `serverless/scripts/verify_inline_browser.mjs`
checks inline code of main and of a remote Source in Chromium. The directory profile
writes no CSP (core amendment 11.40).
The directory profile supports declared Page.css with explicitly exported assets. CSP leaves network connections open. The exporter has no custom runtime,
manual application DOM construction, eval bootstrap or fallback compiler.

Runtime license notices are embedded as inert JSON metadata in the HTML head,
not as a visible panel in the application.


<a id="gs-005-055"></a>

## 055 · Shared optional collection modules

Block ID: **GS-005-055**.

The directory exporter writes collection module strings once in the reserved
`assets/collections.js`, loaded before each route bootstrap. The bootstrap merges
that map with page-specific Logic and makes local Blob module URLs as before.
This keeps large optional engines such as Typst out of every page Worker bundle
and preserves directory exports without runtime module fetches. The internal
`gramlotCollectionModules` name follows the existing camelCase module-map naming.
Typst compilation itself belongs to the core optional collection; it does not
introduce a compiler or server endpoint into the exporter. The current single-HTML
export command does not accept optional collections; use directory export.
