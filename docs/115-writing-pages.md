# 115 · Writing pages for this host

Document ID: **GS-115**.

[Paired view](../docs_llm/115-writing-pages.md).

The binding itself (pointers, setters, formulas, controllers, events) is the
core's: read [Data binding and controllers](https://gramlot.readthedocs.io/en/latest/docs/public/097-data-binding.html); the structure
of a page is [Writing pages](https://gramlot.readthedocs.io/en/latest/docs/public/095-writing-pages.html). This guide covers what is
specific to the export without a server. The messages between the window and the
Worker are Part C of the public [server protocol](https://gramlot.readthedocs.io/en/latest/docs/public/101-server-protocol.html).

<a id="gs-115-005"></a>

## 005 · Files and folders

Block ID: **GS-115-005**.

- A page is a `.js` or `.mjs` module that exports `class Page` extending the core
  `Page` from `@gramlot/gramlot/page`. A module without `Page` fails the build with
  `The module exports no class Page: <file>`; a `Page` that does not extend the
  core class fails at start with `Page modules must export a subclass of Page`.
- The page imports the core under the same name the exporter uses,
  `@gramlot/gramlot`, installed from npm. A page that imports another name of the
  same core bundles a second copy, and the start fails with the error above.
- A `*_aux.js` file is never accepted as a page:
  `A *_aux file is a page companion, not a page`.
- Imports must be browser-compatible. The page and its imports are bundled for the
  Worker with esbuild: a Node-only import (`node:fs`, …) fails the build, and the
  existing output is kept.
- The build imports the page module in Node, as the core `GramlotFileServer` does, to read
  `Page.css` and `Page.js_auto_requires`; `main` runs only in the Worker. Module-level
  code of the page runs at build time too.

**A folder of pages.** `gramlot-serverless build pages -o dist` takes every `.js`
and `.mjs` file at the first level of `pages/` as a page: `index.js` is the index,
`about.js` the page `about/` (`dist/about/index.html`). A page name starts with a
lowercase letter, followed by lowercase letters, digits, `_` or `-`. Modules
imported by the pages live in subfolders; they are bundled, not copied. Every
other file of the folder (stylesheets, images) is copied to the same relative
path, except names that start with a dot. A link between pages names the file:
`about/index.html` from the index, `../index.html` back; the same link works from
the folder on disk, on a static host and with `@gramlot/gramlot-js-server`.

<a id="gs-115-010"></a>

## 010 · The page logic

Block ID: **GS-115-010**.

The page logic is in the automatic JavaScript file of the page, which
`Page.js_auto_requires` names. The default is `'{page}_aux'`: the module
`<name>_aux.js` beside `<name>.js`, which exports `Logic`. A `Logic` export of the
page module is not the page logic and is ignored. A page with no `<name>_aux.js`
has no logic methods. `static js_auto_requires = ''` loads no automatic file. A
value that is not a string fails the build with `InvalidResourceName`
(`Page.js_auto_requires must be a string`); a value with two names fails with
`Page.js_auto_requires names one file`. The methods of `Logic` are the
root logic group of the page: `func: 'greeting'` names `Logic.prototype.greeting`.
A formula method is called as `method(kwargs)` and returns the value; a controller
method as `method(node, kwargs)`.

- The exporter bundles the logic module as one ES module for the window. Its
  import of `@gramlot/gramlot/page` resolves to the core of the window
  (`GramlotStandalone`), so the window holds one copy of the core and the module
  stays small.
- The Worker returns only the URL that names the logic module
  (`/<name>_aux.js`). The window replaces it with a Blob URL and `PageBootstrap`
  imports it before the page starts. A failing import stops the start and
  releases the Worker.
- Inline code (`formula`, `script`, `==`, `action`, `connect_on<event>`,
  `_if`/`_else`) runs in the window: the single file allows `'unsafe-eval'`, the
  directory has no policy ([Configuration](120-configuration.md)). A short
  computation fits inline; a longer one belongs in a method of `Logic`.
- `js_requires` groups (`func: 'business.discount'`) need a `GramlotServer` with a resource
  system. `GramlotWorkerServer` resolves `Page.css`, the page stylesheet and the page logic.

<a id="gs-115-015"></a>

## 015 · Stylesheets and styles

Block ID: **GS-115-015**.

`Page.css` is a static array of URL strings, as in `<link href>`. Anything else
fails with `Standalone Page.css must be an array of strings`. `<name>.css` beside
the page file is its stylesheet, loaded after the `Page.css` URLs.

| Export | `Page.css` and `<name>.css` |
| --- | --- |
| One file (`build page.js`) | Written into the file as `<style>` elements, in load order: the theme of the page first (the base theme `gramlot-base`, or the `css_theme` of the page; none for `css_theme = false`), then `Page.css`, then `<name>.css`. A URL listed twice stays once, in its last position. `/themes/…` is read from the `@gramlot/gramlot` package (`/themes/gramlot-base/theme.css`); any other URL (`/site.css`, `site.css`) from the folder of the page. `http(s)://`, `//…`, a `.`/`..` segment or a missing file fail the build. |
| Directory (`build pages`, `buildDirectory`) | Links. Root-relative URLs (`/site.css`) resolve inside the export directory: the folder build copies the files of the folder; `buildDirectory` copies the files listed in `assets`. The theme of each page and the `/themes/…` URLs are copied from the core package. `<name>.css` is written to `assets/styles/<route>.css`. A relative URL, `//…`, or a `.`/`..` segment is refused at start. |

A URL that points outside the export is not served by anything.

<a id="gs-115-020"></a>

## 020 · Source methods in the Worker

Block ID: **GS-115-020**.

Declare Source fragments with `Page.registerSource` and mount them with `remote`;
use `dataRpc` for endpoint values and `dataRemote` for lazy Data. See [Calling the server](https://github.com/gramlot-org/gramlot/blob/main/docs/public/098-server-calls.md#gc-095-100)
and [Remote content and lazy Data](https://github.com/gramlot-org/gramlot/blob/main/docs/public/099-remote-content.md#gc-095-105).
The Worker answers them with the envelope `contentType: 'source'`; the
[Reference](130-reference.md) lists the messages. The Worker transport has no
synchronous call: a `dataRemote` with `sync` (the default) reads asynchronously
here, and `gramlot.rpc.callSync` throws; over HTTP the same declaration reads
synchronously ([Remote content and lazy Data](https://gramlot.readthedocs.io/en/latest/docs/public/099-remote-content.html)).

<a id="gs-115-025"></a>

## 025 · What the export contains and what it does not

Block ID: **GS-115-025**.

- Contained: the Gramlot runtime, the `GramlotWorkerServer` with the page, the page logic,
  the stylesheets, the runtime license notices as inert JSON (`<script
  type="application/json" id="gramlot-runtime-notices">` in the file,
  `assets/runtime-notices.json` in the directory).
- Not contained: anything the page does not import, an external application
  server or database service. `dataRpc`, `remote` and
  `dataRemote` use the bundled Page methods in the Worker; they do not provide
  access to a Python server or persistent server state.
- Public: everything in the export is readable by whoever opens it, the page
  logic included. Keep secrets out of pages and their modules.

<a id="gs-115-035"></a>
## 035 · Page formatting context

Block ID: **GS-115-035**.

Development support: declare `static locale = 'it-IT'` and
`static timeZone = 'Europe/Rome'` on Page. The Worker transports this metadata
to the browser instance; it does not format with the Worker's environment.
`gramlot.format` and live HTML text declared with `format` use this context.
Call or node options override the page. Omitted page settings use the browser
locale/timezone at startup. Masks use `{}`; migrate legacy `%s`.
Example: `root.p('^amount', {format: '0.00', mask: 'Total: {}'})`.
See the core's [formatting contract](https://gramlot.readthedocs.io/en/latest/docs/public/095-writing-pages.html#gc-095-125)
for supported patterns, explicit dtype and current static-rendering limits.


<a id="gs-115-040"></a>

## 040 · Initial Data companion

Block ID: **GS-115-040**.

The optional `foo_data.tytx` beside the page supplies a typed initial Data Bag before browser defaults and rendering. No loader declaration is needed in main. Existing dataSetter, default and remote data mechanisms remain available. Invalid files fail loading; missing files leave behavior unchanged. Client edits do not write back to the file. The exporter embeds the serialized Bag in its Worker, freshly decoded for each main. It requires no fetch or filesystem API in the browser, including file-origin exports. Rebuild after editing the companion.
