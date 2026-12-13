# 120 · Configuration

Document ID: **GS-120**.

[Paired view](../docs/120-configuration.md).

No server: no mount prefix, request identity or payload limits. Configuration is
the command, `build`, `buildDirectory`, `mount`, and the policy of the file.

<a id="gs-120-005"></a>

## 005 · `build` and the command line

Block ID: **GS-120-005**.

`build({page, output})` (`@gramlot/gramlot-serverless`): `page` `.js`/`.mjs` path
(`Standalone pages must be JavaScript (.js or .mjs)`; `*_aux` refused); `output`
`.html`/`.htm` (`Output must be an HTML file`), parents created, temporary file
renamed, so a failed build keeps the existing output. Returns `{output, bytes,
sha256}`. Title: the file name until start, then `Page.title`. Imports the module
for `Page.css` and `Page.js_auto_requires`; stylesheets written into the file. Command:
`build PAGE.js -o OUTPUT.html` (`Built <output>: <bytes> bytes, sha256 <hash>`);
`build FOLDER -o OUTPUT` (`Built <output>: <n> pages (<routes>)`); `gallery OUTPUT
[--catalog CATALOG.json PAGES]...` ([Reference](130-reference.md)); `-h` usage;
errors `gramlot-serverless: <message>`, exit 1.

<a id="gs-120-010"></a>

## 010 · `buildDirectory`

Block ID: **GS-120-010**.

`buildDirectory({pages, output, assets = []})` (`@gramlot/gramlot-serverless/directory`):
`pages` route → absolute `.js`/`.mjs`, `index` required, routes
`^[a-z][a-z0-9_-]*$`; `output`: a previous export (with `assets/standalone.js`) is
replaced, any other existing path fails (`… is not a previous export`); staged then
renamed; `assets` `{source: absolute file, target: relative path
^[A-Za-z0-9._/-]+$, no leading /, no . or ..}`, no collision with generated files.
One core installation for pages and exporter (`… must resolve the same Gramlot core
installation`). Returns `{output, routes}`. Writes `index.html`,
`<route>/index.html`, `assets/standalone.js`, `assets/runtime-notices.json`,
`assets/workers/<route>.js`, `assets/styles/<route>.css` (`<name>.css`); the theme of each page
and the `/themes/` URLs of `Page.css` copied from the core; `folderPages(folder)` gives `{pages,
assets}` of a folder; relative script paths; `assetRoot` = the document's
directory; no Content Security Policy in the documents.

<a id="gs-120-015"></a>

## 015 · Content Security Policy of the single file

Block ID: **GS-120-015**.

```text
default-src 'none'; script-src 'sha256-<hash of the runtime script>' 'unsafe-eval' blob:;
worker-src blob:; style-src 'unsafe-inline'; img-src data: blob:; font-src data:;
connect-src *; base-uri 'none'; form-action 'none'
```

Script allowed by the hash of its final bytes (a changed byte blocks the start;
checked by `serverless/scripts/verify_worker_sentinel_browser.mjs`); `blob:` for Worker and
logic module; no `'unsafe-inline'`; `'unsafe-eval'` compiles the inline code of the Source
received from the Worker: named logic and inline code run; code written later is refused
([Troubleshooting](140-troubleshooting.md)); `<style>` (from the theme, the CSS of the collections, `Page.css`, `<name>.css`) and `style` attributes; `data:`/`blob:` images;
fonts embedded as `data:` URLs only;
connections open (`connect-src *`) until a page can declare its own policy. Only
profile; not an option of `build`.

<a id="gs-120-020"></a>

## 020 · `mount`

Block ID: **GS-120-020**.

`mount(options)` (`@gramlot/gramlot-serverless/standalone`): `workerUrl` (required);
`modules` `{}` (logic URL → import URL; missing: `Standalone module not
provided: <url>`); `element` `null`; `rootId` `'gramlot-root'`; `document`
`globalThis.document`; `signal` (abort disposes the Worker, rejects with the
reason); `assetRoot` `null` (absolute `file:`/`http:`/`https:` directory URL ending
in `/`; `Page.css` then root-relative, no `.`/`..`, resolved inside it). Resolves to
the started `Gramlot` (`window.gramlot`, `rpc.transport`, `dispose()`); on failure
disposes Worker and half-created instance.

<a id="gs-120-025"></a>

## 025 · `GramlotWorkerServer`

Block ID: **GS-120-025**.

`new GramlotWorkerServer(PageClass, {logic = null, stylesheet = null, inlineCss = false,
pageTtl = 1800, maxPages = 1000, …})` (`@gramlot/gramlot-serverless/gramlot-worker-server`), in
the Worker. The exporter
writes the entry itself; options matter for custom Worker bundles. Also `cssTheme` (base theme as a CSS URL
when `inlineCss` is false; the exporter itself inlines or copies the theme and the CSS of the collections of each page) and `collections`
(section 090). Other core `GramlotServer` options are server URLs. One page (`/`); `resolveResources` returns `Page.css`, the
page stylesheet (none with `inlineCss`, which also leaves out the theme and the CSS of the collections) and the logic URL.

<a id="gs-120-090"></a>
## 090 · Application component collections

Block ID: **GS-120-090**.

Declare prepared descriptors in `Page.gramlots`. The directory exporter uses the
core's inherited, dependency-first collection graph for each route. It verifies
and bundles the union of those graphs once, but creates module URLs and activates
only the collections required by the opened page. The optional `collections`
argument to `buildDirectory({pages, output, assets, collections})` supplies explicit
application-wide defaults; those intentionally apply to every route.

Provide the original artifact files in `assets`, at the targets of the descriptor's
root-relative module and CSS URLs. The exporter verifies their fingerprint and
wrapper before deriving the file-origin bundle, preserving the original `buildId`.
Missing assets, changed bytes and invalid dependencies fail the build. A prebundled
replacement is not an accepted original artifact. Theme CSS precedes collection
CSS and page CSS. Rebuild the export after changing an artifact.

The gallery declares its shell collections separately from lesson declarations.
For example, Typst is activated by its lesson, not by ordinary HTML pages. The
single-file JavaScript build has no collection-asset argument; use directory
export for pages with prepared collections.

For an installable root, directory export retains `app.webmanifest`. Startup links
it only under HTTP/HTTPS, where installation is supported; opening the same
export via `file:` does not request the web manifest. Child routes do not link it.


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

The directory export also writes `assets/icon-assets.js`. Each page loads it after
`assets/standalone.js` and before its Worker script. It gives every hosted icon of the
core (`themes/gramlot-index/phosphor`) and its weights `regular`, `thin`, `light` and
`bold` to `setHostedIconAssets` as `data:` URLs. A page opened from `file://` cannot use
a drawing file under the theme root as a CSS mask image. The single file sets no theme
root, so its icons come from the runtime and it needs no such script.
