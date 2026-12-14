import {build as bundle} from 'esbuild';
import {absentPackagePlugin, libraryPlugin} from '@gramlot/gramlot/build-plugins';
import {coreAssetPlugin} from './collection-assets.js';
import {GramlotServer} from '@gramlot/gramlot/gramlot-server';
import {InvalidResourceName, collectionAssets, parseRequires} from '@gramlot/gramlot/server';
import * as core from '@gramlot/gramlot';
import * as corePage from '@gramlot/gramlot/page';
import {realpath, stat} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {basename, dirname, extname, isAbsolute, join, relative, sep} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';

const workerServer = fileURLToPath(new URL('./gramlot-worker-server.js', import.meta.url));
const require = createRequire(import.meta.url);

/** The names of the core entry @gramlot/gramlot/page, read from the entry itself. */
export const pageNames = Object.keys(corePage).filter(name => name !== 'default');

/** The window exposes the entry @gramlot/gramlot/page of its own core as GramlotStandalone (standalone.js exports
 * every name of that entry): a logic module imports it from there, so the window holds one core instance. */
const windowCore = {
    name: 'gramlot-window-core',
    setup(build) {
        build.onResolve({filter: /^@gramlot\/collections\/(?:layout|tree)$/}, args => ({path: args.path, external: true}));
        build.onResolve({filter: /^@gramlot\/gramlot(?:\/page)?$/}, args => ({path: args.path.endsWith('/page') ? 'page' : 'core', namespace: 'gramlot-window-core'}));
        build.onLoad({filter: /.*/, namespace: 'gramlot-window-core'}, args => ({
            contents: `export const {${(args.path === 'page' ? pageNames : Object.keys(core)).join(', ')}} = globalThis.GramlotStandalone;`, loader: 'js',
        }));
    },
};

async function isFile(path) {
    try {
        return (await stat(path)).isFile();
    } catch (error) {
        if (['ENOENT', 'ENOTDIR'].includes(error.code)) return false;
        throw error;
    }
}

const inside = (filename, folder) => {
    const rel = relative(folder, filename);
    return rel === '' || !(rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel));
};

/** The _aux suffix is reserved for companions: a *_aux file is never a page. */
export function checkPage(page) {
    if (basename(page, extname(page)).endsWith('_aux')) {
        throw new TypeError(`A *_aux file is a page companion, not a page: ${page}`);
    }
}

/** Import the page module, as GramlotFileServer does; it must export a class Page. */
export async function loadPage(page) {
    const module = await import(pathToFileURL(page).href);
    if (typeof module.Page !== 'function') throw new TypeError(`The module exports no class Page: ${page}`);
    return module;
}

/** The page logic with the URL that names it, or null: the automatic JavaScript file of the page, which
 * Page.js_auto_requires names (foo_aux.js for Page), beside the page file, as GramlotFileServer.resolveResources.
 * The page file foo.js is the page on the Worker: its Logic export, if any, is not the page logic. */
export async function logicModule(page, module) {
    const stem = basename(page, extname(page));
    const PageClass = module.Page;
    if (typeof PageClass.js_auto_requires !== 'string') {
        throw new InvalidResourceName('Page.js_auto_requires must be a string');
    }
    const automatic = parseRequires(PageClass.js_auto_requires.replaceAll('{page}', stem));
    if (automatic.length > 1) throw new InvalidResourceName('Page.js_auto_requires names one file');
    for (const name of automatic) {
        const companionJs = join(dirname(page), `${name}.js`);
        if (await isFile(companionJs)) return {file: companionJs, url: `/${basename(companionJs)}`};
    }
    return null;
}

/** The same-name stylesheet foo.css beside the page file, or null. */
export async function pageStylesheet(page) {
    const file = join(dirname(page), `${basename(page, extname(page))}.css`);
    return await isFile(file) ? file : null;
}

/** The stylesheets of the collections of a page that are packaged with the core, in the order of
 * GramlotServer.registerPage: each URL `<artifact>/<path>` of collection.css is the file `<path>` of the
 * prepared artifact. A collection that is not packaged with the core has no entry. */
export function collectionStylesheets(PageClass) {
    const server = new GramlotServer();
    const entries = new Map(collectionAssets().map(({url, file}) => [url, fileURLToPath(file)]));
    const stylesheets = [];
    for (const collection of server.pageCollections(PageClass)) {
        const entry = entries.get(collection.module);
        if (!entry) continue;
        const hostRoot = collection.module.slice(0, -'assets/index.js'.length);
        for (const url of collection.css ?? []) {
            if (!url.startsWith(hostRoot)) throw new Error('Collection stylesheet escapes its artifact');
            stylesheets.push({url, file: join(dirname(dirname(entry)), ...url.slice(hostRoot.length).split('/'))});
        }
    }
    return stylesheets;
}

/** The URLs of the CSS of a page, in load order: its theme (GramlotServer.themeCss, the base theme unless
 * the page sets Page.css_theme), then the CSS of its collections, then Page.css. A repeated URL stays once,
 * in its last position, as the Worker returns them. */
export function pageStyleUrls(PageClass) {
    if (!Array.isArray(PageClass.css) || PageClass.css.some(url => typeof url !== 'string')) {
        throw new TypeError('Standalone Page.css must be an array of strings');
    }
    const urls = [...new GramlotServer().themeCss(PageClass), ...collectionStylesheets(PageClass).map(({url}) => url),
        ...PageClass.css];
    return urls.filter((url, index) => urls.lastIndexOf(url) === index);
}

/** The files of the CSS of one file: the theme and /themes/… of Page.css from the @gramlot/gramlot package,
 * the CSS of the collections from their prepared artifacts, any other URL of Page.css from the folder of the
 * page; then foo.css. A repeated file stays once, in its last position. */
export async function inlineStylesheets(page, PageClass) {
    const files = (await stylesheetFiles(page, PageClass)).map(({file}) => file);
    return files.filter((file, index) => files.lastIndexOf(file) === index);
}

/** The CSS of one page as [{url, file}], in load order: each URL of pageStyleUrls with its file, as
 * inlineStylesheets reads them, then foo.css with the URL /foo.css. */
export async function stylesheetFiles(page, PageClass) {
    const folder = await realpath(dirname(page));
    const collections = new Map(collectionStylesheets(PageClass).map(({url, file}) => [url, file]));
    const files = [];
    for (const url of pageStyleUrls(PageClass)) {
        if (collections.has(url)) {
            files.push({url, file: collections.get(url)});
            continue;
        }
        if (/^[a-z][a-z0-9+.-]*:/i.test(url) || url.startsWith('//')) {
            throw new TypeError(`One file cannot include the stylesheet ${url}: only local files are inlined`);
        }
        if (url.split('/').some(segment => segment === '.' || segment === '..')) {
            throw new TypeError(`Page.css ${url} has a . or .. segment`);
        }
        let file;
        if (url.startsWith('/themes/')) {
            file = require.resolve(`@gramlot/gramlot${url}`);
        } else {
            file = join(folder, ...url.split('/').filter(Boolean));
            if (!inside(file, folder) || !(await isFile(file)) || !inside(await realpath(file), folder)) {
                throw new TypeError(`Page.css ${url} is not a file in the folder of the page: ${folder}`);
            }
        }
        files.push({url, file});
    }
    const own = await pageStylesheet(page);
    if (own) files.push({url: `/${basename(own)}`, file: own});
    return files;
}

/** The Worker script: GramlotWorkerServer and the Page. The logic module runs in the window. */
export async function workerBundle(page, options, {logic = null, stylesheet = null, inlineCss = false, collections = []} = {}) {
    // The Worker keeps @xmldom/xmldom (it has no DOMParser); the libraries of components load only in the window.
    const result = await bundle({...options, metafile: true, plugins: [libraryPlugin, coreAssetPlugin], stdin: {
        resolveDir: dirname(page),
        contents: `import {GramlotWorkerServer} from ${JSON.stringify(workerServer)};
import {Page} from ${JSON.stringify(page)};
new GramlotWorkerServer(Page, ${JSON.stringify({logic, stylesheet, inlineCss, collections})});`,
    }});
    return {text: result.outputFiles[0].text, metafile: result.metafile};
}

/** Bundle the automatic browser file without executing it in Node. It can register proxies and export Logic. */
export async function logicBundle(logic, options) {
    return (await bundle({...options, format: 'esm', plugins: [windowCore, absentPackagePlugin, libraryPlugin], stdin: {
        resolveDir: dirname(logic.file),
        contents: `export * from ${JSON.stringify(logic.file)};`,
    }})).outputFiles[0].text;
}
