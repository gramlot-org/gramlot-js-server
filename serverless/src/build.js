import {GramlotServer, collectionAssets} from '@gramlot/gramlot/server';
import {collectionBundle, libraryBundles} from './collection-bundle.js';
import {build as bundle} from 'esbuild';
import {runtimeNotices} from './runtime-notices.js';
import {markdownBundlePlugin} from './markdown-bundle.js';
import {absentPackagePlugin, libraryPlugin} from '@gramlot/gramlot/build-plugins';
import {coreAssetPlugin} from './collection-assets.js';
import {checkPage, inlineStylesheets, loadPage, logicBundle, logicModule, workerBundle} from './bundles.js';
import {HtmlBuilder} from '@genrojs/builders';
import {readFile, writeFile, mkdir, rename, rm} from 'node:fs/promises';
import {dirname, resolve, extname, basename} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createRequire} from 'node:module';
import {createHash, randomUUID} from 'node:crypto';

const require = createRequire(import.meta.url);
const packageRoot = fileURLToPath(new URL('../', import.meta.url));
const options = {bundle: true, platform: 'browser', format: 'iife', write: false, legalComments: 'inline'};
const sha256 = text => createHash('sha256').update(text);

/** Profile of the single file: the runtime script is allowed by the hash of its final bytes, no
 * 'unsafe-inline'; 'unsafe-eval' lets the page compile the inline code of the Source it receives from
 * its Worker, the only inline code the core runs. Named logic runs as well. Connections stay open
 * (`connect-src *`) until the page can declare its own CSP. */
function policy(script, nonce) {
    return `default-src 'none'; script-src 'sha256-${sha256(script).digest('base64')}' 'nonce-${nonce}' 'unsafe-eval' blob:; worker-src blob:; ` +
        "style-src 'unsafe-inline'; img-src data: blob:; font-src data:; connect-src *; base-uri 'none'; form-action 'none'";
}

/** Bundle one JS Page into one HTML file. The page module is imported, as GramlotFileServer does, to
 * read Page.css; main runs only in the browser. Runtime behavior belongs to Gramlot. */
export async function build({page, output}) {
    const input = resolve(page);
    const destination = resolve(output);
    if (!['.js', '.mjs'].includes(extname(input))) throw new TypeError('Standalone pages must be JavaScript (.js or .mjs)');
    if (!['.html', '.htm'].includes(extname(destination))) throw new TypeError('Output must be an HTML file');
    checkPage(input);
    const module = await loadPage(input);
    if (module.Page.installable === true) throw new Error('Installable root pages require a directory export');
    const logic = await logicModule(input, module);
    const styles = await Promise.all((await inlineStylesheets(input, module.Page)).map(file => readFile(file, 'utf8')));
    const worker = (await workerBundle(input, options, {logic: logic?.url ?? null, inlineCss: true})).text;
    const modules = logic ? {[logic.url]: await logicBundle(logic, options)} : {};
    const coreAssets = new Map(collectionAssets().map(({url,file})=>[url,fileURLToPath(file)]));
    // The standard collections and those the page declares in Page.gramlots: an undeclared typst stays out.
    const server = new GramlotServer();
    const collections = server.pageCollections(module.Page);
    for (const collection of collections) {
        const entry = coreAssets.get(collection.module);
        if (!entry) throw new Error(`Single-file export requires a collection packaged with the core: ${collection.name}`);
        modules[collection.module] = await collectionBundle(collection,entry);
    }
    const libraries = await libraryBundles(server, collections, coreAssets);
    Object.assign(modules, libraries);
    const nonce = randomUUID();
    const runtime = (await bundle({...options, globalName: 'GramlotStandalone', plugins:[await markdownBundlePlugin(), absentPackagePlugin, libraryPlugin, coreAssetPlugin], stdin: {
        resolveDir: packageRoot,
        contents: `import {mount} from './src/standalone.js';
export * from './src/standalone.js';
const blob = text => URL.createObjectURL(new Blob([text], {type:'text/javascript'}));
const workerUrl = blob(${JSON.stringify(worker)});
const modules = Object.fromEntries(Object.entries(${JSON.stringify(modules)}).map(([url, text]) => [url, blob(text)]));
// A library loads on first use, after the start: its module stays available for the life of the page.
const libraries = new Set(${JSON.stringify(Object.keys(libraries))});
mount({workerUrl, modules, nonce:${JSON.stringify(nonce)}}).then(app => { globalThis.gramlot=app; })
    .catch(error => { console.error(error); })
    .finally(() => { for (const url of [workerUrl, ...Object.entries(modules).filter(([key]) => !libraries.has(key)).map(([, url]) => url)]) URL.revokeObjectURL(url); });`,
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
    head.title(basename(input, extname(input)));
    // Page.css and foo.css, in load order; the policy allows inline styles only.
    for (const text of styles) head.style(text.replace(/<\/style/gi, '<\\/style'));
    const body = html.body();
    body.div({id: 'gramlot-root'});
    // Preserve attribution as inert metadata, without adding application UI.
    head.script(JSON.stringify(notices).replaceAll('<', '\\u003c'),
        {type: 'application/json', id: 'gramlot-runtime-notices'});
    body.script(script);
    const artifact = '<!doctype html>' + document.render();
    if (!artifact.includes(`<script>${script}</script>`)) {
        throw new Error('HtmlBuilder changed the runtime script: its CSP hash would not match');
    }
    await mkdir(dirname(destination), {recursive: true});
    const temporary = `${destination}.${randomUUID()}.tmp`;
    try {
        await writeFile(temporary, artifact, {flag: 'wx'});
        await rename(temporary, destination);
    } finally { await rm(temporary, {force: true}); }
    return {output: destination, bytes: Buffer.byteLength(artifact), sha256: sha256(artifact).digest('hex')};
}
