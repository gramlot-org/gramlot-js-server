import {PageBootstrap} from '@gramlot/gramlot';
import {readGrmltx} from '@gramlot/gramlot/documents';
import {WorkerServerAdapter} from './worker-server-adapter.js';
import {WorkerTransport} from './worker-transport.js';

// A logic module imports @gramlot/gramlot/page from the core of the window (GramlotStandalone): the window
// exports every name of that entry, so a name the core adds there reaches the logic modules without a list here.
export * from '@gramlot/gramlot/page';
export * from '@gramlot/gramlot';

function exportRoot(assetRoot) {
    if (assetRoot === null) return null;
    if (typeof assetRoot !== 'string' || !assetRoot.endsWith('/')) {
        throw new TypeError('Standalone assetRoot must be an absolute directory URL ending in /');
    }
    const root = new URL(assetRoot);
    if (!['file:', 'http:', 'https:'].includes(root.protocol)) {
        throw new TypeError('Standalone assetRoot must use file, http or https');
    }
    return root;
}

/** A declared CSS URL for the document; with an export root it must stay under it. */
function styleUrl(href, root) {
    if (!root) return href;
    if (!href.startsWith('/') || href.startsWith('//') ||
        href.split('/').some(segment => segment === '.' || segment === '..')) {
        throw new TypeError('Standalone CSS with assetRoot must be root-relative without traversal');
    }
    const resolved = new URL(href.slice(1), root);
    if (!resolved.href.startsWith(root.href)) {
        throw new TypeError('Standalone CSS must remain under assetRoot');
    }
    return resolved.href;
}

/** The bootstrap of a page whose server is its Worker: the server adapter hands out the Worker transport, which
 * closes the server page with the close message and releases the Worker with dispose. */
class WorkerBootstrap extends PageBootstrap {
    constructor({transport, ...options}) {
        super(options);
        this.serverAdapter = new WorkerServerAdapter(transport);
    }
}

/** Start one JS Page in a dedicated bundled Worker through PageBootstrap.
 * modules maps each JS resource URL returned by the Worker to the URL the window
 * imports; logic modules never pass through the Worker. A CSS URL that modules maps is
 * replaced in the same way. main is null, or {source, data, icons, metaformats} of a
 * .grmltx file: the page mounts them, and the Worker does not run main (WorkerTransport). */
export async function mount({workerUrl, modules = {}, element = null, rootId = 'gramlot-root',
                             document = globalThis.document, signal, assetRoot = null, nonce = null, main = null} = {}) {
    if (!workerUrl) throw new TypeError('Standalone mount requires a Worker URL');
    const root = exportRoot(assetRoot);
    const transport = new WorkerTransport(new Worker(workerUrl), {main});
    const window = document.defaultView;
    const previous = window.gramlot;
    const abort = () => transport.dispose(signal.reason);
    signal?.addEventListener('abort', abort, {once: true});
    try {
        const {pageId, title, resources, capabilities, nameSyntax, locale, timeZone} = await transport.open(signal);
        document.title = title;
        // Preserve the same declared dependency imports as hosted pages. The
        // module URLs are the verified derived blobs supplied by the exporter.
        const imports = Object.fromEntries((resources.collections ?? []).map(({name,url}) => {
            if (!Object.hasOwn(modules,url)) throw new TypeError(`Standalone collection not provided: ${url}`);
            return [`@gramlot/collections/${encodeURIComponent(name)}`,modules[url]];
        }));
        // loadLibrary imports the local copy of a third-party library as @gramlot/libraries/<name> (GC-325 §160).
        for (const [name, url] of Object.entries(resources.libraries ?? {})) {
            if (!Object.hasOwn(modules, url)) throw new TypeError(`Standalone library not provided: ${url}`);
            imports[`@gramlot/libraries/${name}`] = modules[url];
        }
        const inspector = '@gramlot/gramlot/tools/inspector';
        if (Object.hasOwn(modules, inspector)) imports[inspector] = modules[inspector];
        if (Object.keys(imports).length) {
            const map = document.createElement('script');
            if (nonce !== null) map.nonce = nonce;
            map.type = 'importmap'; map.textContent = JSON.stringify({imports});
            document.head.append(map);
        }
        const bootstrap = new WorkerBootstrap({document, transport, config: {pageId, element, rootId, capabilities, nameSyntax, locale, timeZone}, resources: {
            css: resources.css.map(href => Object.hasOwn(modules, href) ? modules[href] : styleUrl(href, root)),
            collections: (resources.collections ?? []).map(record => {
                const {url} = record;
                if (!Object.hasOwn(modules, url)) throw new TypeError(`Standalone collection not provided: ${url}`);
                return {...record,url:modules[url]};
            }),
            js: resources.js.map(({url, group}) => {
                if (!Object.hasOwn(modules, url)) throw new TypeError(`Standalone module not provided: ${url}`);
                return {url: modules[url], group};
            }),
        }});
        const app = await bootstrap.run();
        signal?.throwIfAborted();
        return app;
    } catch (error) {
        // PageBootstrap publishes the app before start; a failed start leaves it behind.
        if (window.gramlot !== previous) window.gramlot.dispose();
        transport.dispose();
        throw error;
    } finally {
        signal?.removeEventListener('abort', abort);
    }
}

/** The media type of a resource Blob, from the extension of its path. */
function mediaType(path) {
    const extension = path.slice(path.lastIndexOf('.') + 1).toLowerCase();
    return {js: 'text/javascript', mjs: 'text/javascript', css: 'text/css', json: 'application/json',
        svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif',
        webp: 'image/webp', woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf', otf: 'font/otf',
        wasm: 'application/wasm'}[extension] ?? 'application/octet-stream';
}

/** The bytes of a base64 text. */
function decodeBase64(text) {
    return Uint8Array.from(atob(text), character => character.charCodeAt(0));
}

/** Start the page of the `.grmltx` text (GC-230 §020): the startup of the serverless package.
 * 1. Every resource gets a Blob URL, under its path.
 * 2. The window resources are the modules of mount, by the URL `/<path>`: the page logic, the collections and
 *    the libraries load as for an exported file. A CSS URL `/<path>` takes the Blob URL of the asset.
 * 3. The Worker starts with the one worker resource.
 * 4. The page installs the packaged Data, then mounts the packaged Source; the Worker does not run main. The
 *    page receives the packaged icons and metaformats as from the envelope of a `source` answer.
 * 5. Remote Source and endpoints go to the Worker.
 * The Blob URLs stay for the life of the page: a library loads on first use. */
export async function mountPackage(text, options = {}) {
    const {source, data, resources, icons, metaformats} = readGrmltx(text);
    const workers = resources.filter(({realm}) => realm === 'worker');
    if (workers.length !== 1) throw new TypeError('A .grmltx package needs exactly one worker resource');
    const urls = new Map(resources.map(({path, encoding, content}) => [path, URL.createObjectURL(new Blob(
        [encoding === 'base64' ? decodeBase64(content) : content], {type: mediaType(path)}))]));
    const modules = Object.fromEntries(resources.filter(({realm}) => realm !== 'worker')
        .map(({path}) => [`/${path}`, urls.get(path)]));
    return mount({...options, workerUrl: urls.get(workers[0].path), modules, main: {source, data, icons, metaformats}});
}
