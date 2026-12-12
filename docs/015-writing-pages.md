# 015 · Writing pages for this host

Document ID: **GN-115**. [Concise mirror](../docs_llm/015-writing-pages.md).

The binding, the data elements and the lifecycle are the core's and are described
in [Data binding and controllers](https://gramlot.readthedocs.io/en/latest/docs/public/097-data-binding.html); the structure of a page
is [Writing pages](https://gramlot.readthedocs.io/en/latest/docs/public/095-writing-pages.html). This guide covers what depends on
this host: files, folders, the page logic and what is served. What the adapter
answers is the public [server protocol](https://gramlot.readthedocs.io/en/latest/docs/public/101-server-protocol.html).

<a id="gn-115-005"></a>

## 005 · Files and folders

Block ID: **GN-115-005**.

The adapter serves one pages folder through the core's `GramlotFileServer`. The page
path of a request maps to a file:

| Request path | Page file | Then |
| --- | --- | --- |
| `/` | `index.js` | `index/index.js` |
| `/orders` | `orders.js` | `orders/orders.js` |
| `/shop/orders` | `shop/orders.js` | `shop/orders/orders.js` |

The file page wins when both exist. As on a static host, `/orders/index.html`
opens the page `/orders` and `/index.html` the page `/`. Path segments contain
letters, digits, `_` and `-`; any other character answers 404. A path whose real location leaves the
pages folder answers 404. A page module exports a class `Page` that extends the
core's `Page`; `static title` is the document title (default `Gramlot`). The
module may also export a class `Logic`, the page logic (section 015); a page
without named logic needs no `Logic`.

Beside the page file, files that share its name:

- `orders.css`: the page stylesheet, loaded after the `Page.css` URLs;
- `orders_aux.js`: a separate logic module exporting `Logic`, for a page module
  that does not export it;
- `orders.md`: the README, never served.

The `_aux` suffix is reserved: `orders_aux.js` is never a page and no page is
called `*_aux`. Modules are trusted ESM application files, imported by the server
process; the runtime module cache applies, so a changed page needs a restart.

<a id="gn-115-010"></a>

## 010 · Stylesheets

Block ID: **GN-115-010**.

`static css` is a list of URLs written as in `<link href>`. The server loads the
theme of the page before them: the base theme `gramlot-base`, which every page has
without a line in `static css`.

```js
static css = ['/themes/gramlot-compact/theme.css', '/site.css', 'print.css', 'https://cdn.example/font.css'];
```

- A root-relative URL (`/site.css`) receives the mount prefix once. The adapter
  serves it when the file is below the pages folder or listed in `assets`;
  otherwise it is an application asset served by the front server.
- `/themes/<name>/<file>` is a file of the core themes: the adapter serves it
  from the installed core, as the runtime, with the media type of its extension.
  A `/themes/` path that the core does not have goes on to the assets and the
  pages folder.
- A relative URL (`print.css`) resolves against the page document in the browser.
- An absolute URL stays as written.

Load order: the theme of the page, the `Page.css` URLs as written, then
`orders.css`. A URL repeated loads once, in its last position.

A page replaces the base theme with `static css_theme = '<name>'` and loads none
with `static css_theme = false`. The adapter passes the option `cssTheme` of
`startServer` to the core server: it is the base theme of every page
([Configuration](020-configuration.md)). See
[Themes and CSS](https://gramlot.readthedocs.io/en/latest/docs/public/096-themes-and-css.html).

<a id="gn-115-015"></a>

## 015 · Named logic

Block ID: **GN-115-015**.

On this host a page has at most one logic module: the `Logic` export of the page
module `orders.js`, else `orders_aux.js`; both at once raise an error when the
page opens. A page with neither has no logic methods. Its methods form the root
group: `func: 'add'`. `static js_requires` and
`static css_requires` need a `GramlotServer` with a resource system; on `GramlotFileServer` a name in
either field raises `InvalidResourceName` when the page opens. The resource
system comes with genro-kajenn, part of Genro, the framework that succeeds GenroPy.

```js
export class Logic {
    add(kwargs) { return kwargs.a + kwargs.b; }          // formula: returns the value
    reset(node, kwargs) { node.SET('.count', 0); }       // controller: writes the Data
}
```

The browser imports the logic module, so it is public and its imports resolve in
the browser: `@gramlot/gramlot/page` resolves to the runtime through the import map
of the bootstrap. A page module with server-only imports keeps its logic in
`orders_aux.js`.

A `Logic` class with an explicit constructor, a method named `page`, or a missing
method name is an error reported by the bootstrap. A misspelt export (`logic`) is
not an error when the module loads: the error appears when a `func` looks for its
method. Named logic runs under the
strict Content Security Policy profile; inline code (`formula`, `script`, `==`,
`action`, `connect_on<event>`, `_if`/`_else`) needs the permissive profile
([Configuration](020-configuration.md)).

<a id="gn-115-020"></a>

## 020 · Remote Source

Block ID: **GN-115-020**.

Declare Source fragments with `Page.registerSource` and mount them with `remote`;
use `dataRpc` for endpoint values and `dataRemote` for lazy Data. See [Calling the server](https://github.com/gramlot-org/gramlot/blob/main/docs/public/098-server-calls.md#gc-095-100)
and [Remote content and lazy Data](https://github.com/gramlot-org/gramlot/blob/main/docs/public/099-remote-content.md#gc-095-105).
The adapter answers them on `POST /gramlot/rpc` with `contentType: 'source'`; the
[Reference](030-reference.md) lists the route. A `dataRemote` with `sync` (the
default) reads the endpoint synchronously over HTTP: the browser sends a
synchronous request and the page waits for the answer
([Remote content and lazy Data](https://gramlot.readthedocs.io/en/latest/docs/public/099-remote-content.html)).

<a id="gn-115-025"></a>

## 025 · What is served and what is not

Block ID: **GN-115-025**.

The companion rule of the adapters: `GET` and `HEAD` serve a `.css` or `.js`
file whose real path is below the pages folder, with `Content-Type` `text/css`
or `text/javascript`: the page modules, whose `Logic` the browser imports, the
`_aux.js` modules and the stylesheets. Everything else answers 404: READMEs, any
other extension, a symlink that leaves the folder, an encoded `..`. Any other
method on a companion answers 405 with `Allow: GET, HEAD`. A path that does not
decode answers 400. Every `.js` file of the pages folder is public, as the page
logic is.

The adapter also serves, with `GET` and `HEAD`, the runtime at
`/assets/gramlot.js` and every file of the core themes under `/themes/`, both from
the installed core, and the files of the option `assets`
([Configuration](020-configuration.md)). Nothing else is served: other
application assets belong to a front server or to the application
([Deployment](025-deployment.md)).


<a id="gn-115-030"></a>

## 030 · Initial Data companion

Block ID: **GN-115-030**.

The optional `foo_data.tytx` beside the page supplies a typed initial Data Bag before browser defaults and rendering. No loader declaration is needed in main. Existing dataSetter, default and remote data mechanisms remain available. Invalid files fail loading; missing files leave behavior unchanged. Client edits do not write back to the file. The gallery copies the Data companion beside its staged JavaScript wrapper.


<a id="gn-115-035"></a>
## Environment collections

Block ID: **GN-115-035**.

Configure the host's `collections` once or provide a shared Page base with
`gramlots`. Each opened page inherits those collections without repeating imports.
The host caches the environment Page composition and prepared grammar; it does
not mutate application classes shared with another host. Explicit extra page
collections still accumulate. The gallery supplies its environment selection.
Component definitions load at bootstrap; external editor/compiler engines use
verified dynamic module files and load only on first use on HTTP hosts.

<a id="gn-115-040"></a>

## 040 · Asqueel model tree

Block ID: **GN-115-040**.

Use the model tree when a user needs to discover fields and the relations between tables.
A page extends `AsqueelRelations` from `@gramlot/gramlot-js-server/db/asqueel-relations`
and lists its permitted entry tables in `static relationRoots`. Give its instances the
Asqueel queries service as `database`. The service provides the resolved model.
In `main`, the same module's `relationTree(pane, {datapath:'model', table:'invc.customer'})`
builds the native tree. The page logic module exports `TreeStoreLogic` from
`@gramlot/gramlot` as `Logic`.

The model tree reads table metadata as each branch opens. Its badges distinguish fields,
forward relations and reverse relations. Internal names, favorites and the attribute
inspector use the shared tree controls. The root allowlist exposes the metadata reachable
from those tables. To browse records, use `treeStore` from `@gramlot/gramlot/page` with
a page endpoint that checks the full record ancestry and reads through the application's
database service.
