# Changelog

All notable changes to `@gramlot/gramlot-js-server`, `@gramlot/gramlot-serverless`
and `@gramlot/create` are recorded here. The three packages have the same version.
The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/);
versions follow [Semantic Versioning](https://semver.org/). Releases up to 0.3.31
are described in `.github/release-notes/`.

## [Unreleased]

## [0.7.0] — 2026-12-24

### Added

- Support Asqueel selection projections, aggregates over related rows and totals.
- Resolve field metadata and reuse selections across flat and grouped grids.

## [0.6.3] — 2026-12-20

### Fixed

- Support PageStore WebSocket upgrades behind a TLS-terminating proxy
  on Node (#45). Set `GRAMLOT_TRUSTED_PROXY` to the immediate proxy address.
  Keep the original browser Origin and have the proxy overwrite
  `X-Forwarded-Proto`. Direct connections retain the origin check.
- Include the Gallery and tree styles in static exports made with
  Gramlot Examples 0.6.3. Rebuild the complete directory to update an
  existing offline copy.

## [0.6.1] — 2026-12-15

### Changed

- Serve the PageStore channel on Node and Bun (#45).
- Expose the Asqueel gallery modules and preserve compiled query keys
  and column metadata (#44, #267).
- Check page requirements when exporting offline galleries.

## [0.6.0] — 2026-12-13

### Breaking changes

- The packages require `@gramlot/gramlot` `^0.6.0`. Install the 0.6 core
  together with these packages.
- The Node.js and Bun adapter answers `POST /gramlot/rpc` with the JSON Lines
  answer of the core (`application/jsonl`): one envelope line, then the
  `.tytxl` Bag blocks. A client reads it with the core `readAnswer`.
- The logic of a JavaScript page is the `Logic` export of its automatic
  JavaScript file. `Page.js_auto_requires` names the file. The default is
  `foo_aux.js` beside the page file `foo.js`. A `Logic` export of `foo.js` is not
  the page logic, and the browser does not import the page file. The rule applies
  to the Node.js and Bun adapter, to the serverless export and to the templates of
  `npm create @gramlot`. Move the class `Logic` of each page from `foo.js` to
  `foo_aux.js`. Install `@gramlot/gramlot` 0.6 together with these packages.
- The serverless export does not embed `foo_data.tytx`. A file `foo_data.tytx`
  beside a page has no effect. `GramlotWorkerServer` has no option `initialData`
  and no method `resolveData`. Give the data to the page with its own logic:
  `default`, `dataSetter`, an endpoint or remote data.
- The command `gramlot <node|bun> gallery` and the `bin` entry of
  `@gramlot/gramlot-js-server` are removed. The package installs no command.
  Start the hosted gallery from the gramlot-examples repository. Use
  `gramlot-serverless gallery` for a gallery that opens from disk.

### Added

- `gramlot-serverless build PAGE.js -o OUTPUT.grmltx` exports one page to a
  `.grmltx` package. `gramlot-serverless reader -o READER.html` writes the
  offline reader of these packages. The export `@gramlot/gramlot-serverless/package`
  builds a package from code.
- `@gramlot/gramlot-js-server`: the class `Application`, the server of one pages
  folder. A page reads it as `this.application`. `startServer` takes the option
  `appClass`, a subclass of `Application`, and also returns `application`.
- `@gramlot/gramlot-js-server`: `startSite`, `createSite`, `Site` and
  `siteApplications`. A site serves several applications in one process, each
  below its mount.
- `@gramlot/gramlot-js-server/storage`: `Storage` and `StorageNode`. A storage
  gives names to folders of the local file system. A page reads its storage as
  `this.storage`.
- `@gramlot/gramlot-js-server/visual-editor`: `VisualEditorDocuments`. An
  application reads and saves the file of a page with it.
- The Node.js and Bun adapter serves the optional inspector of the core at
  `/assets/gramlot-tools-inspector.js`.

### Changed

- The peer dependency of `@gramlot/gramlot-js-server` and
  `@gramlot/gramlot-serverless` on `@gramlot/gramlot` is `^0.6.0`.
- The Node.js and Bun adapter does not serve the WebSocket page channel
  `/gramlot/store` yet. Pages send all RPC calls over HTTP. The WebSocket
  channel on Node.js and Bun is planned for 0.6.1 (#45).
- `npm create @gramlot` writes `*` for `@gramlot/gramlot`,
  `@gramlot/gramlot-js-server` and `@gramlot/gramlot-serverless` in the
  `package.json` of a new project. The templates put `Logic` in `index_aux.js`
  and `registration_aux.js`.
- With Gramlot 0.6 a page ID is the 22-character Toolbox id. The adapters pass it
  unchanged.
- A value of `Page.js_auto_requires` that is not a string, or that names two
  files, makes the serverless build fail with `InvalidResourceName`.
- `gramlot-serverless gallery` exports each index of the gallery with its
  navigation. Each lesson has its own Worker and embeds its resources. The
  Worker needs no file system.
- The serverless Worker receives an upload as ordered blocks of up to 256 KiB.
  The window reads the selected file.

### Removed

- The error `Two logic modules for one page` of the serverless build.

### Fixed

- The collection grammar is read from `grammar.jsonl`. The Visual Editor
  preview uses the prepared builder. The serverless exports include the CSS of
  the collections, and the directory export writes the hosted icons.
- `StorageNode` no longer writes outside the folder of its mount through a link
  to a file that does not exist. Two links that name each other give an error.
- The single-file export allows fonts embedded as `data:` URLs
  (`font-src data:`). Theme fonts load offline.
- `startGallery` mounts the hosted gallery index with the standard `IndexLogic`
  of the core and finds the route of the Visual Editor example.

## [0.5.0] — 2026-12-02

The version follows the shared Gramlot 0.5.0 line: all Gramlot repositories have
the same MAJOR.MINOR. A fix in one repository changes only its PATCH.

### Changed

- **Breaking:** the peer dependency of `@gramlot/gramlot-js-server` and
  `@gramlot/gramlot-serverless` is `@gramlot/gramlot >=0.5.0 <0.6.0`. Install
  `@gramlot/gramlot` 0.5 together with these packages.
- `npm create @gramlot` writes `@gramlot/gramlot >=0.5.0 <0.6.0` in the
  `package.json` of a new project.
- `@gramlot/gramlot-serverless` loads the component libraries of a page (for
  example xterm, Jodit and uPlot) as modules. The single-file and the directory
  export embed each library that the page uses. A library loads when the page
  uses it for the first time.

### Fixed

- An export of a page that uses a component library with CSS imports no longer
  fails in the browser.
- The capabilities of the serverless Worker server list `upload` once. Core 0.4.0
  and later already announce it.
