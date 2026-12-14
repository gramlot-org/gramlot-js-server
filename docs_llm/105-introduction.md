# 105 · Introduction

Document ID: **GS-105**.

[Paired view](../docs/105-introduction.md).

<a id="gs-105-005"></a>

## 005 · What @gramlot/gramlot-serverless does

Block ID: **GS-105-005**.

Gramlot describes a web interface in Python or JavaScript and keeps it bound to the
application state in the browser; see [The Gramlot family](https://gramlot.readthedocs.io/en/latest/docs/public/055-family.html).
`gramlot-serverless build page.js -o page.html` exports one page to one HTML file
(stylesheets inside, CSP of the file); `gramlot-serverless build pages -o dist`
exports a folder of pages to one static directory; `build page.js -o page.grmltx` writes one `.grmltx`
package, opened offline in the reader of `gramlot-serverless reader` ([GS-130-045](130-reference.md)). `gramlot-serverless gallery`
writes the gramlot-examples gallery; `npm create @gramlot page|site` writes a
project ([No server: a tutorial](135-serverless-tutorial.md)). The Page runs in a
Web Worker; the window renders and binds. No HTTP, no database, no Python:
JavaScript pages behind a server use `@gramlot/gramlot-js-server`
([Introduction](005-introduction.md)), pages in Python gramlot-py-server.

<a id="gs-105-010"></a>

## 010 · How a page runs here

Block ID: **GS-105-010**.

Build: the page module is imported (as `GramlotFileServer`) for `Page.css` and `Page.js_auto_requires`;
`main` does not run; the page is bundled for the Worker, its logic for the window.
Run: `mount` creates the Worker and sends `{id, open: true}`; `GramlotWorkerServer` returns the page ID, the title, `capabilities: []`,
the `nameSyntax`, the stylesheet URLs (none in the single file) and the logic URL, if the page has logic; `PageBootstrap`
(with a `WorkerServerAdapter`, a core `ServerAdapter` that hands out the Worker transport)
writes the CSS links, imports the logic, registers `Logic`, creates
`window.gramlot`, starts; the Worker transport has no synchronous call: `callSync` throws and a
`dataRemote` with `sync` reads asynchronously (synchronously over HTTP); `main` runs in the Worker; the window renders and binds;
`dispose()` ends the Worker. Calls are request envelopes and JSONL answers of the server
protocol (`source` for Source, `data` for endpoints). Declare Source fragments with `Page.registerSource` and mount them with `remote`;
use `dataRpc` for endpoint values and `dataRemote` for lazy Data. See [Calling the server](https://github.com/gramlot-org/gramlot/blob/main/docs/public/098-server-calls.md#gc-095-100)
and [Remote content and lazy Data](https://github.com/gramlot-org/gramlot/blob/main/docs/public/099-remote-content.md#gc-095-105).
Logic: `Logic` of the automatic JavaScript file (`Page.js_auto_requires`, default `<page>_aux.js`), else none;
a `Logic` export of the page module is ignored; window only; imports
`@gramlot/gramlot/page` from the core of the window ([Configuration](120-configuration.md)).
