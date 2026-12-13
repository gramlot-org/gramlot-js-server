import {HOSTED_ICON_WEIGHTS} from '@gramlot/gramlot';
import {collectionAssets} from '@gramlot/gramlot/server';
import {absentPackagePlugin, libraryPlugin} from '@gramlot/gramlot/build-plugins';
import {coreAssetPlugin} from './collection-assets.js';
import {GramlotServer} from '@gramlot/gramlot/gramlot-server';
import {collectionBundle, libraryBundles} from './collection-bundle.js';
import {build as bundle} from 'esbuild';
import {runtimeNotices} from './runtime-notices.js';
import {markdownBundlePlugin} from './markdown-bundle.js';
import {checkPage, collectionStylesheets, loadPage, logicBundle, logicModule, pageStyleUrls, pageStylesheet, workerBundle} from './bundles.js';
import {HtmlBuilder} from '@genrojs/builders';
import {copyFile, mkdir, readdir, readFile, realpath, rename, rm, stat, writeFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
const fromBrowser = createRequire(import.meta.url);
const standalone = fileURLToPath(new URL('./standalone.js', import.meta.url));
import {randomUUID} from 'node:crypto';
import {basename, dirname, extname, isAbsolute, join, relative, resolve, sep} from 'node:path';

const workerOptions = {
    bundle: true, platform: 'browser', format: 'iife', target: 'es2022',
    write: false, legalComments: 'inline',
};
const routePattern = /^[a-z0-9][a-z0-9_-]*$/;
const targetPattern = /^[A-Za-z0-9._/-]+$/;

export function checkRoute(route) {
    if (!route.split('/').every(segment => routePattern.test(segment))) throw new TypeError(`Invalid route identifier: ${route}`);
}

function checkTarget(target) {
    if (typeof target !== 'string' || !targetPattern.test(target) ||
        target.startsWith('/') || target.split('/').some(part => !part || part === '.' || part === '..')) {
        throw new TypeError(`Invalid asset target: ${String(target)}`);
    }
    return target;
}

function conflicts(left, right) {
    return left === right || left.startsWith(`${right}/`) || right.startsWith(`${left}/`);
}

function validate({pages, output, assets}) {
    if (!pages || typeof pages !== 'object' || Array.isArray(pages) ||
        ![Object.prototype, null].includes(Object.getPrototypeOf(pages))) {
        throw new TypeError('pages must be an object mapping route identifiers to absolute JS Page files');
    }
    const entries = Object.entries(pages).sort(([a], [b]) => a.localeCompare(b));
    if (!entries.length || !Object.hasOwn(pages, 'index')) {
        throw new TypeError('pages must include an index route');
    }
    for (const [route, page] of entries) {
        checkRoute(route);
        if (typeof page !== 'string' || !isAbsolute(page) || !['.js', '.mjs'].includes(extname(page))) {
            throw new TypeError(`Page for ${route} must be an absolute .js or .mjs file`);
        }
        checkPage(page);
    }
    if (typeof output !== 'string' || !output.trim()) {
        throw new TypeError('output must be a directory path');
    }
    if (!Array.isArray(assets)) throw new TypeError('assets must be an array');
    const generated = [
        'index.html', 'app.webmanifest', 'assets/standalone.js', 'assets/runtime-notices.json', 'assets/collections.js',
        'assets/icon-assets.js',
        ...entries.map(([route]) => `assets/workers/${route}.js`),
        ...entries.filter(([route]) => route !== 'index').map(([route]) => `${route}/index.html`),
    ];
    const copied = [];
    for (const asset of assets) {
        if (!asset || typeof asset !== 'object' || Array.isArray(asset) ||
            typeof asset.source !== 'string' || !isAbsolute(asset.source)) {
            throw new TypeError('Each asset needs an absolute source and a relative target');
        }
        const target = checkTarget(asset.target);
        if (['assets/workers', 'assets/styles'].some(folder => target === folder || target.startsWith(`${folder}/`)) ||
            generated.some(path => conflicts(target, path)) || copied.some(path => conflicts(target, path))) {
            throw new TypeError(`Asset target conflicts with generated output: ${target}`);
        }
        copied.push(target);
    }
    return {entries, destination: resolve(output), assets};
}

async function regularFile(path, description) {
    const info = await stat(path);
    if (!info.isFile()) throw new TypeError(`${description} must be a file: ${path}`);
}

/** Check the output path: absent (false) or a previous export holding assets/standalone.js
 * (true), replaced by the new one; anything else raises an Error. */
async function previousExport(destination) {
    if (await missing(destination)) return false;
    if ((await stat(destination)).isDirectory() && !(await missing(join(destination, 'assets/standalone.js')))) return true;
    throw new Error(`Output directory already exists and is not a previous export: ${destination}`);
}

async function missing(path) {
    try { await stat(path); return false; }
    catch (error) {
        if (error.code === 'ENOENT') return true;
        throw error;
    }
}

/** The script assets/icon-assets.js: every hosted icon of the core and its weights as data: URLs, given to
 * setHostedIconAssets before the page mounts. A page opened from file: cannot use a drawing file under the theme
 * root as a CSS mask image, because the browser refuses it. */
async function hostedIconScript() {
    const folder = dirname(fromBrowser.resolve('@gramlot/gramlot/themes/gramlot-index/phosphor/names.json'));
    const names = JSON.parse(await readFile(join(folder, 'names.json'), 'utf8'));
    const assets = {};
    for (const name of Object.keys(names)) {
        assets[name] = {};
        for (const weight of HOSTED_ICON_WEIGHTS) {
            const file = weight === 'regular' ? join(folder, `${name}.svg`) : join(folder, 'weights', `${name}-${weight}.svg`);
            assets[name][weight] = 'data:image/svg+xml;base64,' + (await readFile(file)).toString('base64');
        }
    }
    return `GramlotStandalone.setHostedIconAssets(document, ${JSON.stringify(assets)});\n`;
}

function documentFor(route, PageClass) {
    const relativeRoot = route === 'index' ? './' : '../'.repeat(route.split('/').length);
    const document = new HtmlBuilder();
    const html = document.root.html({lang: 'en', 'data-gramlot-theme-root': relativeRoot + 'themes/'});
    const head = html.head();
    head.meta({charset: 'utf-8'});
    head.meta({name: 'viewport', content: 'width=device-width,initial-scale=1'});
    head.title(PageClass.title);
    const body = html.body();
    body.div({id: 'gramlot-root'});
    body.script(null, {src: `${relativeRoot}assets/standalone.js`});
    body.script(null, {src: `${relativeRoot}assets/icon-assets.js`});
    body.script(null, {src: `${relativeRoot}assets/collections.js`});
    body.script(null, {src: `${relativeRoot}assets/workers/${route}.js`});
    return '<!doctype html>' + document.render();
}

function bootstrapFor(worker, modules, route, collectionUrls, libraryUrls, installable) {
    const relativeRoot = route === 'index' ? './' : '../'.repeat(route.split('/').length);
    const manifest = installable ? `
    if (['http:', 'https:'].includes(new URL(document.baseURI).protocol)) {
        const link = document.createElement('link');
        link.rel = 'manifest';
        link.href = new URL('./app.webmanifest', document.baseURI).href;
        document.head.append(link);
    }
` : '';
    return `(() => {${manifest}
    const blob = text => URL.createObjectURL(new Blob([text], {type: 'text/javascript'}));
    const workerUrl = blob(${JSON.stringify(worker)});
    const libraries = ${JSON.stringify(libraryUrls)};
    const selected = Object.fromEntries([...${JSON.stringify(collectionUrls)}, ...libraries].map(url => [url, gramlotCollectionModules[url]]));
    const modules = Object.fromEntries(Object.entries({...${JSON.stringify(modules)}, ...selected}).map(([url, text]) => [url, blob(text)]));
    GramlotStandalone.mount({workerUrl, modules, assetRoot: new URL(${JSON.stringify(relativeRoot)}, document.baseURI).href})
        .then(app => { globalThis.gramlot = app; })
        .catch(error => { console.error(error); })
        // Keep lazy modules and their imports available for the life of the page.
        .finally(() => { for (const url of [workerUrl, ...Object.entries(modules).filter(([key]) => !libraries.includes(key)).map(([, url]) => url)]) URL.revokeObjectURL(url); });
})();`;
}

/** The pages and assets of a folder: each .js or .mjs file at the first level is a page, its
 * name the route (index.js is the index route); a *_aux file is a companion. Modules imported
 * by the pages live in subfolders. Every other file, except names starting with a dot, is an
 * asset copied to the same relative path. */
export async function folderPages(folder) {
    const root = resolve(folder);
    const pages = {}, assets = [];
    for (const entry of await readdir(root, {recursive: true, withFileTypes: true})) {
        const file = join(entry.parentPath, entry.name);
        const target = relative(root, file).split(sep).join('/');
        if (!entry.isFile() || target.split('/').some(part => part.startsWith('.'))) continue;
        const script = ['.js', '.mjs'].includes(extname(entry.name));
        if (script && entry.parentPath === root && !basename(entry.name, extname(entry.name)).endsWith('_aux')) {
            const route = basename(entry.name, extname(entry.name));
            if (!routePattern.test(route)) {
                throw new TypeError(`Page file ${entry.name}: a page name starts with a lowercase letter, ` +
                    'followed by lowercase letters, digits, _ or -');
            }
            if (Object.hasOwn(pages, route)) throw new TypeError(`Two page files for the route ${route}`);
            pages[route] = file;
        } else if (!script) {
            assets.push({source: file, target});
        }
    }
    return {pages, assets};
}

/** Export a set of JS Pages that open directly from the resulting directory, replacing a
 * previous export at output (a directory with assets/standalone.js). The same-name
 * stylesheet foo.css of a page is written to assets/styles/<route>.css; the theme of a page
 * (the base theme unless Page.css_theme says otherwise) and a Page.css URL under /themes/ are
 * copied from the @gramlot/gramlot package unless an asset already has its path. */
export async function buildDirectory({pages, output, assets = [], collections = []}) {
    const {entries, destination} = validate({pages, output, assets});
    await previousExport(destination);

    let core;
    const loaded = {};
    for (const [route, page] of entries) {
        await regularFile(page, `Page for ${route}`);
        const module = await loadPage(page);
        loaded[route] = {module, logic: await logicModule(page, module), stylesheet: await pageStylesheet(page)};
        const fromPage = createRequire(page);
        const resolved = {
            entry: await realpath(fromPage.resolve('@gramlot/gramlot')),
            runtime: await realpath(fromPage.resolve('@gramlot/gramlot/runtime')),
        };
        if (core && (core.entry !== resolved.entry || core.runtime !== resolved.runtime)) {
            throw new Error('All Pages must resolve the same Gramlot core installation');
        }
        core = resolved;
    }
    if (core.entry !== await realpath(fromBrowser.resolve('@gramlot/gramlot'))) {
        throw new Error('Pages and @gramlot/gramlot-serverless must resolve the same Gramlot core installation');
    }
    await regularFile(join(dirname(core.runtime), 'runtime-notices.json'), 'Runtime notices');
    const registry = new GramlotServer({collections});
    const declared = registry.collectionGraph(
        Object.values(loaded).flatMap(({module}) => registry.pageCollections(module.Page)));
    const copies = [...assets];
    // The collections of the page graph only: the standard set and those the pages declare in Page.gramlots.
    const coreAssets = new Map(collectionAssets().map(({url,file})=>[url,file]));
    for (const {module: url} of declared) {
        const file = coreAssets.get(url);
        if (!file) continue;
        const target = url.slice(1);
        if (!copies.some(asset=>asset.target===target)) copies.push({source:fileURLToPath(file),target});
    }
    for (const [, {module}] of Object.entries(loaded)) {
        for (const {url, file} of collectionStylesheets(module.Page)) {
            const target = url.slice(1);
            if (!copies.some(asset => asset.target === target)) copies.push({source: file, target});
        }
        for (const url of pageStyleUrls(module.Page)) {
            const target = url.slice(1);
            if (!url.startsWith('/themes/') || copies.some(asset => asset.target === target)) continue;
            checkTarget(target);
            copies.push({source: fromBrowser.resolve(`@gramlot/gramlot${url}`), target});
        }
    }
    for (const asset of copies) await regularFile(asset.source, 'Asset source');

    await mkdir(dirname(destination), {recursive: true});
    const stage = `${destination}.${randomUUID()}.tmp`;
    await mkdir(stage);
    try {
        await mkdir(join(stage, 'assets/workers'), {recursive: true});
        const runtime = await bundle({...workerOptions, entryPoints: [standalone], globalName: 'GramlotStandalone', plugins:[await markdownBundlePlugin(), absentPackagePlugin, libraryPlugin, coreAssetPlugin]});
        await writeFile(join(stage, 'assets/standalone.js'), runtime.outputFiles[0].text);
        await writeFile(join(stage, 'assets/runtime-notices.json'),
            JSON.stringify(await runtimeNotices(core.runtime), null, 2) + '\n');
        if (loaded.index.module.Page.installable === true) {
            const manifest = await new loaded.index.module.Page().manifest({baseUrl: './'});
            if (!manifest || Object.getPrototypeOf(manifest) !== Object.prototype) throw new TypeError('Page.manifest must return a JSON object');
            await writeFile(join(stage, 'app.webmanifest'), JSON.stringify(manifest, null, 2) + '\n');
        }
        // Collection code (including optional WASM engines) is shared by every route.
        // A classic script keeps file-origin exports independent of module fetch.
        // DevHandler imports this tool by name on first use. Share its source across all routes.
        const inspector = '@gramlot/gramlot/tools/inspector';
        const collectionModules = {[inspector]: await logicBundle({file:fromBrowser.resolve(inspector)}, workerOptions)};
        for (const collection of declared) {
            const {module}=collection;
            const asset = copies.find(item => '/' + item.target === module);
            if (!asset) throw new Error(`Collection module asset not provided: ${module}`);
            collectionModules[module] = await collectionBundle(collection,asset.source);
        }
        // The libraries load as blob modules: an export opened from file:// cannot import a module file.
        Object.assign(collectionModules, await libraryBundles(registry, declared,
            new Map(copies.map(({source, target}) => ['/' + target, source]))));
        await writeFile(join(stage, 'assets/icon-assets.js'), await hostedIconScript());
        await writeFile(join(stage, 'assets/collections.js'),
            `const gramlotCollectionModules = ${JSON.stringify(collectionModules)};\n`);
        for (const [route, page] of entries) {
            const {logic, stylesheet} = loaded[route];
            if (stylesheet) {
                await mkdir(dirname(join(stage, 'assets/styles', `${route}.css`)), {recursive: true});
                await copyFile(stylesheet, join(stage, 'assets/styles', `${route}.css`));
            }
            const worker = (await workerBundle(page, workerOptions, {logic: logic?.url ?? null,
                stylesheet: stylesheet ? `/assets/styles/${route}.css` : null, collections})).text;
            const modules = logic ? {[logic.url]: await logicBundle(logic, workerOptions)} : {};
            await mkdir(dirname(join(stage, 'assets/workers', `${route}.js`)), {recursive:true});
            const PageClass = loaded[route].module.Page;
            const pageCollections = registry.pageCollections(PageClass);
            const collectionUrls = pageCollections.map(item => item.module);
            // The inspector imports layout and tree when the user opens it, after bootstrap.
            const inspectorImports = pageCollections.filter(item => ['layout', 'tree'].includes(item.name));
            const libraryUrls = [inspector, ...inspectorImports.map(item => item.module),
                ...Object.values(registry.libraryModules(pageCollections))];
            const installable = route === 'index' && PageClass.installable === true;
            await writeFile(join(stage, 'assets/workers', `${route}.js`),
                bootstrapFor(worker, modules, route, collectionUrls, libraryUrls, installable));
            const htmlPath = route === 'index' ? join(stage, 'index.html') : join(stage, route, 'index.html');
            await mkdir(dirname(htmlPath), {recursive: true});
            await writeFile(htmlPath, documentFor(route, loaded[route].module.Page));
        }
        for (const {source, target} of copies) {
            const path = join(stage, target);
            await mkdir(dirname(path), {recursive: true});
            await copyFile(source, path);
        }
        if (await previousExport(destination)) {
            const previous = `${destination}.${randomUUID()}.previous`;
            await rename(destination, previous);
            await rename(stage, destination);
            await rm(previous, {recursive: true, force: true});
        } else {
            await rename(stage, destination);
        }
        return {output: destination, routes: entries.map(([route]) => route)};
    } finally {
        await rm(stage, {recursive: true, force: true});
    }
}
