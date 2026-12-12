import {VisualEditorDocuments} from './visual-editor.mjs';
/** The gallery of @gramlot/gramlot-examples on the Node or Bun host (GE-010 §025). */
import {copyFile, mkdir, mkdtemp, rm, writeFile} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname, join, resolve} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';

const JAVASCRIPT = 'text/javascript; charset=utf-8';
const RUNTIMES = {node: './node.mjs', bun: './bun.mjs'};

/** buildGallery and the gallery page of @gramlot/gramlot-examples, an optional peer dependency. */
async function examplesPackage() {
    try {
        return {buildGallery: (await import('@gramlot/gramlot-examples')).buildGallery,
            collections: (await import('@gramlot/gramlot-examples/gallery/collections.js')).collections,
            galleryPage: fileURLToPath(import.meta.resolve('@gramlot/gramlot-examples/gallery/page.js'))};
    } catch (error) {
        if (error.code === 'ERR_MODULE_NOT_FOUND' && error.message.includes('@gramlot/gramlot-examples')) {
            throw new Error('The gallery needs @gramlot/gramlot-examples: npm install @gramlot/gramlot-examples');
        }
        throw error;
    }
}

/** The catalogue of this package for runtime, as a [catalog.json, pages folder] pair, when it exists. */
function runtimeCatalog(runtime) {
    const folder = fileURLToPath(new URL(`../gallery/${runtime}/`, import.meta.url));
    const catalog = join(folder, 'catalog.json');
    return existsSync(catalog) ? [[catalog, join(folder, 'pages')]] : [];
}

/** Stage one page module per route in folder: the gallery for index, and for each example a
 * subclass with its PageStore, frame.js and stylesheet. Add a browser companion only for an
 * explicit logic module or a page that exports Logic. Returns the assets of the mount. */
async function stage(folder, {buildGallery, galleryPage}, catalogs, prefix, serverlessDownloadUrl, editorJavaScript, remoteEdit) {
    const {routes, assets} = buildGallery({catalogs});
    const urlOf = Object.fromEntries(Object.entries(assets).map(([url, {file}]) => [file, url]));
    await writeFile(join(folder, 'index.js'), `import {Page as Gallery} from ${JSON.stringify(pathToFileURL(galleryPage).href)};
export class Page extends Gallery {
    static catalogs = ${JSON.stringify(catalogs)};
    static serverlessDownloadUrl = ${JSON.stringify(serverlessDownloadUrl)};
    static logoUrl = ${JSON.stringify(`${prefix}/assets/branding/svg/gramlot-horizontal-primary.svg`)};
}
`);
    await writeFile(join(folder, 'index_aux.js'), `export {Logic} from ${JSON.stringify(`${prefix}/gallery/dist/gallery.js`)};\n`);
    const galleryUrls = Object.fromEntries(Object.entries(routes).filter(([key]) => key !== 'index').map(([key, route]) => [key, `${prefix}/${route.url}`]));
    for (const [routeKey, {page, data, stylesheet, logic, presentation, url: key}] of Object.entries(routes)) {
        if (routeKey === 'index') continue;
        await mkdir(dirname(join(folder, `${key}.js`)), {recursive:true});
        const codeEditor = routeKey === 'visual_source' && editorJavaScript !== null;
        const fileMap = codeEditor ? JSON.stringify({page:resolve(editorJavaScript)}) : null;
        const url = pathToFileURL(page).href;
        const pageModule = await import(url);
        await writeFile(join(folder, `${key}.js`), `import {Page as Example} from ${JSON.stringify(url)};
${Object.hasOwn(pageModule, 'PageStore') ? `export {PageStore} from ${JSON.stringify(url)};` : ''}
${codeEditor ? `import {VisualEditorDocuments} from ${JSON.stringify(new URL('./visual-editor.mjs', import.meta.url).href)};` : ''}
export class Page extends Example {
    ${codeEditor ? `editorDocuments = new VisualEditorDocuments({files:${fileMap}, remoteEdit:${JSON.stringify(remoteEdit)}});
    editor_document_save(params) { return this.editorDocuments.save(params); }
    editor_document_preview(root, params) { return this.editorDocuments.preview(root, params); }` : ''}
    static galleryUrls = ${JSON.stringify(galleryUrls)};
    async main(root, ...args) {
        ${codeEditor ? `this.codeDocument = await this.editorDocuments.document('page');` : ''}
        await super.main(${presentation === 'content' ? "root.main({class: 'example-page stack'})" : 'root'}, ...args);
        root.script({src: ${JSON.stringify(`${prefix}/gallery/dist/frame.js`)}});
    }
}
`);
        if (codeEditor) await writeFile(join(folder, `${key}.js`), `Page.registerEndpoint('editor_document_save');\nPage.registerSource('editor_document_preview');\n`, {flag:'a'});
        if (data) await copyFile(data, join(folder, `${key}_data.tytx`));
        if (stylesheet) await copyFile(stylesheet, join(folder, `${key}.css`));
        if (logic && (logic !== page || Object.hasOwn(pageModule, 'Logic'))) {
            const url = urlOf[logic];
            if (!url) throw new Error(`The logic module of ${key} is not a gallery asset: ${logic}`);
            assets[url] = {...assets[url], type: JAVASCRIPT};
            await writeFile(join(folder, `${key}_aux.js`), `export * from ${JSON.stringify(prefix + url)};\n`);
        }
    }
    return assets;
}

/** Serve the gallery: the common families, the catalogue of this package for the runtime and
 * catalogs ([catalog.json, pages folder] pairs). mountPath is the prefix of every URL. */
export async function startGallery({runtime = 'node', catalogs = [], mountPath = '', serverlessDownloadUrl = null, editorJavaScript = null, remoteEdit = false, ...options} = {}) {
    if (!Object.hasOwn(RUNTIMES, runtime)) throw new TypeError(`Unknown runtime: ${runtime}`);
    if (editorJavaScript !== null) await new VisualEditorDocuments({files:{page:editorJavaScript}, remoteEdit}).document('page');
    const examples = await examplesPackage();
    const {startServer} = await import(RUNTIMES[runtime]);
    const trimmed = mountPath.replace(/^\/+|\/+$/g, '');
    const prefix = trimmed ? `/${trimmed}` : '';
    const pages = await mkdtemp(join(tmpdir(), 'gramlot-gallery-'));
    try {
        const assets = await stage(pages, examples, [...runtimeCatalog(runtime), ...catalogs], prefix, serverlessDownloadUrl, editorJavaScript, remoteEdit);
        const app = await startServer({...options, pages, mountPath: prefix, assets,
            collections: [...examples.collections, ...(options.collections ?? [])]});
        return {...app, pages, url: app.url, galleryUrl: `${app.url}${prefix}/`,
            async close() { await app.close(); await rm(pages, {recursive: true, force: true}); }};
    } catch (error) {
        await rm(pages, {recursive: true, force: true});
        throw error;
    }
}
