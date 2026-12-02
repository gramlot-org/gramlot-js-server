# Changelog

All notable changes to `@gramlot/gramlot-js-server`, `@gramlot/gramlot-serverless`
and `@gramlot/create` are recorded here. The three packages have the same version.
The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/);
versions follow [Semantic Versioning](https://semver.org/). Releases up to 0.3.31
are described in `.github/release-notes/`.

## [Unreleased]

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
