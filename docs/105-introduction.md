# 105 · Introduction

Document ID: **GS-105**.

[Paired view](../docs_llm/105-introduction.md).

<a id="gs-105-005"></a>

## 005 · What @gramlot/gramlot-serverless does

Block ID: **GS-105-005**.

Gramlot describes a web interface in Python or JavaScript and keeps it bound to the
application state in the browser. [The Gramlot family](https://gramlot.readthedocs.io/en/latest/docs/public/055-family.html)
explains the core concepts (Page, Source, Data, logic, server) and lists the repositories.

`@gramlot/gramlot-serverless` takes JavaScript Gramlot pages and produces something
that opens without a server. One command, `gramlot-serverless build`, writes three forms:

- **one HTML file** from one page (`build page.js -o page.html`): the page, its
  stylesheets, the Gramlot runtime and a Web Worker in a single file, under the
  Content Security Policy of the file;
- **one static directory** from a folder of pages (`build pages -o dist`): one
  folder per page, one shared runtime, the stylesheets and the other files of the
  folder, opened from `index.html`;
- **one `.grmltx` package** from one page (`build page.js -o page.grmltx`): the
  Source and Data of the page and its resources in one JSONL file, opened offline in
  the reader that `gramlot-serverless reader` writes
  ([GS-130-045](130-reference.md)).

`gramlot-serverless gallery <folder>` writes the gallery of
`@gramlot/gramlot-examples` the same way. `npm create @gramlot page|site` writes a
new project with the build ready ([No server: a tutorial](135-serverless-tutorial.md)).

The Page runs in a dedicated Web Worker; the window renders its Source and keeps
the Data bound to the controls. There is no HTTP endpoint, no database and no
Python process. JavaScript pages behind a server belong to
`@gramlot/gramlot-js-server`, in this repository ([Introduction](005-introduction.md));
pages in Python to [gramlot-py-server](https://github.com/gramlot-org/gramlot-py-server).

<a id="gs-105-010"></a>

## 010 · How a page runs here

Block ID: **GS-105-010**.

At build time the exporter imports the page module, as the core `GramlotFileServer` does,
to read `Page.css` and `Page.js_auto_requires`; `main` does not run. It bundles the
page for the Worker and the page logic for the window. At run time, in the
browser:

1. The runtime script of the exported document calls `mount`. `mount` creates the
   Worker from the bundled script and sends it the `open` request.
2. The window sends `{id, open: true}`. In the Worker, `GramlotWorkerServer` registers
   the Page and answers with the page ID, the title, `capabilities: []`, the
   `nameSyntax` of method names and the resources: the stylesheet URLs (none in the
   single file, which holds the stylesheets and the theme) and, when the page has
   named logic, the URL that names the page logic module.
3. In the window, the core `PageBootstrap` writes the stylesheet links, imports
   the logic module and registers its `Logic` class, creates the `Gramlot`
   instance (`window.gramlot`) and starts the page. The server adapter of the page
   is a `WorkerServerAdapter`, a core `ServerAdapter` that hands the Worker
   transport to the core: over `postMessage` there is no synchronous call, so
   `gramlot.rpc.callSync` throws and a `dataRemote` with `sync` reads
   asynchronously. Over HTTP it reads synchronously.
4. The start sends the request envelope of `main` to the Worker, the same envelope a
   server receives on `/gramlot/rpc`. The Worker passes it to `GramlotServer.call`,
   which runs `Page.main` and answers with the JSONL answer: the envelope line, then the
   Source as one Bag block.
   The window renders the DOM and binds the Data.
5. Every other call is an envelope as well: `contentType: 'source'` builds a Source
   branch, `contentType: 'data'` runs an endpoint (`Page.registerEndpoint`), by
   message instead of HTTP. Declare Source fragments with `Page.registerSource` and mount them with `remote`;
use `dataRpc` for endpoint values and `dataRemote` for lazy Data. See [Calling the server](https://github.com/gramlot-org/gramlot/blob/main/docs/public/098-server-calls.md#gc-095-100)
and [Remote content and lazy Data](https://github.com/gramlot-org/gramlot/blob/main/docs/public/099-remote-content.md#gc-095-105).
6. `window.gramlot.dispose()` terminates the Worker; a dedicated Worker also
   ends with its document. Nothing is sent anywhere.

The page logic is in the automatic JavaScript file of the page, which
`Page.js_auto_requires` names: by default the module `<page>_aux.js` beside the
page file, which exports `Logic`. A `Logic` export of the page module is not the
page logic. A page with no `<page>_aux.js` has no logic methods. The logic runs in
the window only, and imports
`@gramlot/gramlot/page` from the core of the window: one core instance in the
window. Inline code of the Source runs in the window as well
([Configuration](120-configuration.md)).
