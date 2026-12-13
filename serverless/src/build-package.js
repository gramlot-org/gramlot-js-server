import {toTytx} from '@gramlot/gramlot';
import {GramlotServer, GramlotFileServer, collectionAssets} from '@gramlot/gramlot/server';
import {readAnswer, writeGrmltx} from '@gramlot/gramlot/documents';
import {absentPackagePlugin, libraryPlugin} from '@gramlot/gramlot/build-plugins';
import {collectionBundle, libraryBundles} from './collection-bundle.js';
import {build as bundle} from 'esbuild';
import {runtimeNotices} from './runtime-notices.js';
import {markdownBundlePlugin} from './markdown-bundle.js';
import {coreAssetPlugin} from './collection-assets.js';
import {checkPage, loadPage, logicBundle, logicModule, pageStylesheet, stylesheetFiles, workerBundle} from './bundles.js';
import {HtmlBuilder} from '@genrojs/builders';
import {readFile, writeFile, mkdir, rename, rm} from 'node:fs/promises';
import {basename, dirname, extname, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createRequire} from 'node:module';
import {createHash, randomUUID} from 'node:crypto';

const require = createRequire(import.meta.url);
const packageRoot = fileURLToPath(new URL('../', import.meta.url));
const options = {bundle: true, platform: 'browser', format: 'iife', write: false, legalComments: 'inline'};
const sha256 = text => createHash('sha256').update(text);

/** The path of the worker resource, as the directory export names the Worker of the index route. */
export const WORKER_PATH = 'assets/workers/index.js';

/** The resource path of a root-relative URL: the URL without its first /. */
function resourcePath(url) {
    if (!url.startsWith('/')) throw new TypeError(`A packaged resource needs a root-relative URL: ${url}`);
    return url.slice(1);
}

/** Write `text` to `destination` through a temporary file, as build.js. */
async function writeArtifact(destination, text) {
    await mkdir(dirname(destination), {recursive: true});
    const temporary = `${destination}.${randomUUID()}.tmp`;
    try {
        await writeFile(temporary, text, {flag: 'wx'});
        await rename(temporary, destination);
    } finally { await rm(temporary, {force: true}); }
    return {output: destination, bytes: Buffer.byteLength(text), sha256: sha256(text).digest('hex')};
}

/** The blocks {source, data} that main of the page answers. The page runs in Node through GramlotFileServer
 * on the folder of the page, as a hosted page. A failed main, or a main answer with icons or metaformats,
 * raises: the .grmltx file has no place for them. */
async function mainBlocks(input) {
    const server = new GramlotFileServer(dirname(input));
    const {pageId} = await server.registerPage(`/${basename(input, '.js')}`);
    try {
        const text = await server.call(toTytx({id: 'main', pageId, contentType: 'source', name: 'main', params: {}}));
        const [envelope, blocks] = readAnswer(text);
        if (envelope.error) throw new Error(`main of ${input} failed: ${envelope.error.message}`);
        if (envelope.icons || envelope.metaformats) {
            throw new Error(`A .grmltx package has no place for the icons and metaformats of main: ${input}`);
        }
        const [source, data = null] = blocks;
        return {source, data};
    } finally {
        server.closePage(pageId);
    }
}

/** Package one JS Page into one .grmltx file (GC-230 §020). The Source and Data blocks are the answer of main
 * in Node. The resources are those of the exported file of build.js: the Worker script (realm worker); the page
 * logic, the collections and the libraries (realm window); the CSS that the Worker names (realm asset). Each
 * resource path is the URL that the Worker returns, without its first /. */
export async function buildPackage({page, output}) {
    const input = resolve(page);
    const destination = resolve(output);
    if (extname(input) !== '.js') throw new TypeError('A packaged page must be a .js file');
    if (extname(destination) !== '.grmltx') throw new TypeError('Output must be a .grmltx file');
    checkPage(input);
    const module = await loadPage(input);
    if (module.Page.installable === true) throw new Error('Installable root pages require a directory export');
    const logic = await logicModule(input, module);
    const own = await pageStylesheet(input);
    const worker = (await workerBundle(input, options, {logic: logic?.url ?? null,
        stylesheet: own === null ? null : `/${basename(own)}`})).text;
    const modules = logic ? {[logic.url]: await logicBundle(logic, options)} : {};
    const coreAssets = new Map(collectionAssets().map(({url, file}) => [url, fileURLToPath(file)]));
    // The standard collections and those the page declares in Page.gramlots, as build.js.
    const server = new GramlotServer();
    const collections = server.pageCollections(module.Page);
    for (const collection of collections) {
        const entry = coreAssets.get(collection.module);
        if (!entry) throw new Error(`A .grmltx package requires a collection packaged with the core: ${collection.name}`);
        modules[collection.module] = await collectionBundle(collection, entry);
    }
    Object.assign(modules, await libraryBundles(server, collections, coreAssets));
    const resources = [{path: WORKER_PATH, realm: 'worker', encoding: 'text', content: worker}];
    for (const [url, content] of Object.entries(modules)) {
        resources.push({path: resourcePath(url), realm: 'window', encoding: 'text', content});
    }
    for (const {url, file} of await stylesheetFiles(input, module.Page)) {
        resources.push({path: resourcePath(url), realm: 'asset', encoding: 'text', content: await readFile(file, 'utf8')});
    }
    const {source, data} = await mainBlocks(input);
    return writeArtifact(destination, writeGrmltx(source, data, resources));
}

/** Profile of the reader, the profile of build.js: the runtime script is allowed by the hash of its final bytes;
 * the Worker, the modules and the stylesheets of a package are Blob URLs. */
function policy(script, nonce) {
    return `default-src 'none'; script-src 'sha256-${sha256(script).digest('base64')}' 'nonce-${nonce}' 'unsafe-eval' blob:; worker-src blob:; ` +
        "style-src 'unsafe-inline' blob:; img-src data: blob:; font-src data: blob:; connect-src *; base-uri 'none'; form-action 'none'";
}

/** Write the offline reader of .grmltx files: one HTML file that holds the serverless runtime (standalone.js).
 * The user chooses a .grmltx file; the reader starts its page with mountPackage. */
export async function buildReader({output}) {
    const destination = resolve(output);
    if (!['.html', '.htm'].includes(extname(destination))) throw new TypeError('Output must be an HTML file');
    const nonce = randomUUID();
    const runtime = (await bundle({...options, globalName: 'GramlotStandalone', plugins: [await markdownBundlePlugin(), absentPackagePlugin, libraryPlugin, coreAssetPlugin], stdin: {
        resolveDir: packageRoot,
        contents: `import {mountPackage} from './src/standalone.js';
export * from './src/standalone.js';
const input = document.getElementById('gramlot-package');
input.addEventListener('change', async () => {
    const [file] = input.files;
    if (!file) return;
    input.remove();
    try { globalThis.gramlot = await mountPackage(await file.text(), {nonce: ${JSON.stringify(nonce)}}); }
    catch (error) { console.error(error); }
});`,
    }})).outputFiles[0].text;
    // Prevent the HTML parser from ending the script inside bundled string data.
    const script = runtime.replace(/<\/script/gi, '<\\/script');
    const notices = await runtimeNotices(require.resolve('@gramlot/gramlot/runtime'));
    const document = new HtmlBuilder();
    const html = document.root.html({lang: 'en'});
    const head = html.head();
    head.meta({charset: 'utf-8'});
    head.meta({name: 'viewport', content: 'width=device-width,initial-scale=1'});
    head.meta({'http-equiv': 'Content-Security-Policy', content: policy(script, nonce)});
    head.title('Gramlot package');
    head.script(JSON.stringify(notices).replaceAll('<', '\\u003c'),
        {type: 'application/json', id: 'gramlot-runtime-notices'});
    const body = html.body();
    body.input({type: 'file', accept: '.grmltx', id: 'gramlot-package'});
    body.div({id: 'gramlot-root'});
    body.script(script);
    const artifact = '<!doctype html>' + document.render();
    if (!artifact.includes(`<script>${script}</script>`)) {
        throw new Error('HtmlBuilder changed the runtime script: its CSP hash would not match');
    }
    return writeArtifact(destination, artifact);
}
