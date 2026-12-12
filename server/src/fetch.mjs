import {toTytx} from '@genrojs/tytx';
import {fileURLToPath} from 'node:url';
import {readCollectionArtifact} from './collection-artifact.mjs';
/** Gramlot server protocol (GC-230) over Request/Response, shared by the Node and Bun socket bridges. */
import {createHash, randomBytes} from 'node:crypto';
import {readFile, stat} from 'node:fs/promises';
import {extname} from 'node:path';
import {GramlotFileServer, InvalidRequest, PageExpired, PageNotFound, ServerCapacity, runtimeAsset, collectionAssets} from '@gramlot/gramlot/server';

const OWNER_COOKIE = 'gramlot_owner';
const COMPANION_TYPES = {'.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8'};
// Media types of the files of the core themes, by extension; any other extension is binary.
const MEDIA_TYPES = {
    '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json',
    '.md': 'text/markdown; charset=utf-8', '.txt': 'text/plain; charset=utf-8', '.svg': 'image/svg+xml',
    '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp',
    '.ico': 'image/x-icon', '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.otf': 'font/otf',
};

/** The owner the browser sends in its `gramlot_owner` cookie (GC-230 §135), or null. */
const cookieOwner = request => (request.headers.get('cookie') ?? '').split(';').map(part => part.trim())
    .find(part => part.startsWith(`${OWNER_COOKIE}=`))?.slice(OWNER_COOKIE.length + 1) || null;

/** The validators of a revalidated file: a strong ETag, the SHA-256 of its bytes, and Last-Modified,
 * its modification time. */
const validatorsOf = (bytes, mtime) => ({
    etag: `"${createHash('sha256').update(bytes).digest('hex')}"`,
    modified: new Date(Math.floor(mtime.getTime() / 1000) * 1000).toUTCString(),
});

/** Whether the conditions of request select the copy the browser already has. If-None-Match uses the
 * weak comparison; If-Modified-Since counts only without If-None-Match, and a date that cannot be parsed
 * is ignored. */
const notModified = (request, {etag, modified}) => {
    const match = request.headers.get('if-none-match');
    if (match) {
        const tags = match.split(',').map(tag => tag.trim().replace(/^W\//, ''));
        return tags.includes('*') || tags.includes(etag);
    }
    const since = Date.parse(request.headers.get('if-modified-since') ?? '');
    return !Number.isNaN(since) && Date.parse(modified) <= since;
};

/** mountPath is the mount prefix: openPage adds it to the browser URLs and every request
 * path carries it; the adapter removes it, answers 404 outside it and redirects the prefix
 * without its final slash. For any GramlotServer, GET and HEAD serve the file of its themeFile
 * (/themes/<path>: a file of the core themes, with the media type of its extension; when the core has
 * no such file the request goes on). When the server is a GramlotFileServer, they also serve the file of
 * its companionFile (a .css or .js file whose real path is below server.pagesDir: the page modules, whose
 * Logic reaches the browser, the companions and Page.css files placed there). assets maps a URL path (without the prefix) to {file, type}:
 * application files served by GET and HEAD. Order: runtime, themes, assets, companions, pages. A GET of
 * <path>/index.html opens the page <path>, and /index.html the index, as a static host does (openPage).
 * contentSecurityPolicy is the application's policy, sent on each HTML page as server.contentSecurityPolicy
 * composes it: {nonce} replaced by the bootstrap nonce and the origins of the third-party libraries added
 * (the core option librarySource, 'cdn' or 'local', reaches the server with the other options). Every 405
 * carries an Allow header. The runtime, the Markdown runtime and the files of the core themes are revalidated
 * files: they answer Cache-Control no-cache with a strong ETag (the SHA-256
 * of the content) and Last-Modified, and 304 with no body when If-None-Match matches the ETag or, without
 * If-None-Match, If-Modified-Since is not older than the file. The ETag of the runtimes is computed at
 * startup, that of a theme file once for each path, modification time and size. The collection files
 * answer public, max-age=31536000, immutable; the other responses no-store.
 * The owner of a request is the application's, ownerForRequest(request), when it is given. Without it each
 * browser is its own owner through the cookie gramlot_owner, which a page response sets (Path of the mount
 * prefix, HttpOnly, SameSite=Lax, a session cookie) and the browser sends back. POST of rpcUrl passes the
 * body through server.decodeBody and the request envelope to server.call with the owner, and answers 200
 * with the response envelope; POST of closeUrl passes the body to server.close. Both answer 400 on
 * InvalidRequest, take application/json only (415) and set no size limit.
 */
export async function createDispatch({pages, server = null, ownerForRequest = null,
                                            mountPath = '', contentSecurityPolicy = null, assets = {}, ...options} = {}) {
    server ??= new GramlotFileServer(pages, {uploadsEnabled:true, uploadUrl:'/gramlot/upload', ...options});
    const files = server instanceof GramlotFileServer;
    const trimmed = mountPath.replace(/^\/+|\/+$/g, '');
    const prefix = trimmed ? `/${trimmed}` : '';
    for (const [path, asset] of Object.entries(assets)) {
        if (!path.startsWith('/') || typeof asset?.file !== 'string' || typeof asset?.type !== 'string') {
            throw new TypeError(`Asset ${path} needs a root-relative URL path, a file and a media type`);
        }
    }
    // A fixed registry is verified before the host accepts requests.
    // The collections packaged with the core, standard and declared (typst); the others come from `assets`.
    const coreAssets = new Map(collectionAssets().map(({url,file})=>[url,fileURLToPath(file)]));
    const collectionResources = new Map();
    const declarations = [...server.collections];
    if (files) for await (const PageClass of server.iterPageClasses()) declarations.push(...server.pageCollections(PageClass));
    for (const collection of server.collectionGraph(declarations)) {
        const entry = coreAssets.has(collection.module)
            ? coreAssets.get(collection.module) : assets[collection.module]?.file;
        if (!entry) throw new Error(`Missing collection resource: ${collection.name}`);
        const expected = `/gramlot/collections/${encodeURIComponent(collection.name)}/${collection.buildId.slice(7)}/assets/index.js`;
        if (collection.module !== expected) throw new Error('Collection URL must contain its verified identity');
        const snapshot = await readCollectionArtifact(collection, entry);
        const rootUrl = collection.module.slice(0, -'assets/index.js'.length);
        for (const file of snapshot.content.keys()) {
            if (file.startsWith('assets/')) collectionResources.set(rootUrl + file, {bytes: snapshot.content.get(file), file});
        }
    }
    const runtime = await readFile(runtimeAsset());
    const runtimeValidators = validatorsOf(runtime, (await stat(runtimeAsset())).mtime);
    const markdown = await readFile(runtimeAsset("gramlot-markdown.js"));
    const markdownValidators = validatorsOf(markdown, (await stat(runtimeAsset("gramlot-markdown.js"))).mtime);
    // The validators of the theme files: filename -> {stamp: mtime and size, validators}.
    const themeValidators = new Map();
    const ownerOf = ownerForRequest ?? (async request => cookieOwner(request));
    return {server, prefix, ownerOf, async fetch(request) {
        const url = new URL(request.url);
        const reply = (body, status, type = 'text/plain; charset=utf-8', headers = {}) =>
            new Response(body, {status, headers: {'Content-Type': type, 'Cache-Control': 'no-store', ...headers}});
        const refuse = allow => reply('Method not allowed', 405, undefined, {Allow: allow});
        // A revalidated file: 304 when the browser copy is current, else 200; read() gives the bytes.
        const revalidated = async (validators, read, type, headers = {}) => {
            const common = {'Cache-Control': 'no-cache', ETag: validators.etag, 'Last-Modified': validators.modified, ...headers};
            if (notModified(request, validators)) return reply(null, 304, type, common);
            return reply(request.method === 'HEAD' ? null : await read(), 200, type, common);
        };
        const reading = ['GET', 'HEAD'].includes(request.method);
        if (prefix && url.pathname === prefix) return reply(null, 301, undefined, {Location: `${prefix}/${url.search}`});
        if (prefix && !url.pathname.startsWith(`${prefix}/`)) return reply('Not found', 404);
        const pathname = url.pathname.slice(prefix.length);
        if (pathname.startsWith('/gramlot/collections/')) {
            if (!['GET', 'HEAD'].includes(request.method)) return reply('Method not allowed', 405, undefined, {Allow: 'GET, HEAD'});
            const resource = collectionResources.get(pathname);
            if (!resource) return reply('Not found', 404);
            const bytes = resource.bytes;
            return reply(request.method === 'HEAD' ? null : bytes, 200,
                MEDIA_TYPES[extname(resource.file).toLowerCase()] ?? 'application/octet-stream',
                {'Content-Length': String(bytes.length), 'Cache-Control': 'public, max-age=31536000, immutable'});
        }
        let path;
        try { path = decodeURIComponent(url.pathname.slice(prefix.length)); }
        catch { return reply('Invalid path', 400); }
        if (path === '/app.webmanifest') {
            if (!reading) return refuse('GET, HEAD');
            try {
                const manifest = await server.pageManifest({prefix});
                return reply(request.method === 'HEAD' ? null : JSON.stringify(manifest), 200, 'application/manifest+json');
            } catch (error) {
                if (error instanceof PageNotFound) return reply('Not found', 404);
                throw error;
            }
        }
        if (path === server.markdownUrl) {
            if (!reading) return refuse("GET, HEAD");
            return revalidated(markdownValidators, () => markdown, COMPANION_TYPES['.js'],
                {'X-Content-Type-Options': 'nosniff'});
        }
        if (path === server.runtimeUrl) {
            if (!reading) return refuse('GET, HEAD');
            return revalidated(runtimeValidators, () => runtime, COMPANION_TYPES['.js'],
                {'X-Content-Type-Options': 'nosniff'});
        }
        if (path.startsWith('/themes/')) {
            const filename = await server.themeFile(path);
            if (filename) {
                if (!reading) return refuse('GET, HEAD');
                const {mtime, mtimeMs, size} = await stat(filename);
                const stamp = `${mtimeMs}:${size}`;
                let known = themeValidators.get(filename), bytes = null;
                if (known?.stamp !== stamp) {
                    bytes = await readFile(filename);
                    known = {stamp, validators: validatorsOf(bytes, mtime)};
                    themeValidators.set(filename, known);
                }
                return revalidated(known.validators, async () => bytes ?? readFile(filename),
                    MEDIA_TYPES[extname(filename).toLowerCase()] ?? 'application/octet-stream');
            }
        }
        if (Object.hasOwn(assets, path)) {
            if (!reading) return refuse('GET, HEAD');
            const {file, type} = assets[path];
            return reply(request.method === 'HEAD' ? null : await readFile(file), 200, type);
        }
        const suffix = Object.keys(COMPANION_TYPES).find(end => path.endsWith(end));
        if (suffix && files) {
            if (!reading) return refuse('GET, HEAD');
            const filename = await server.companionFile(path);
            if (!filename) return reply('Not found', 404);
            return reply(request.method === 'HEAD' ? null : await readFile(filename), 200, COMPANION_TYPES[suffix]);
        }
        const owner = await ownerOf(request);
        try {
            if (path.startsWith('/gramlot/attachment/')) {
                if (!reading) return refuse('GET, HEAD');
                const match = /^\/gramlot\/attachment\/([0-9a-f]{32})\/([0-9a-f]{32})$/.exec(path);
                if (!match) return reply('Not found', 404);
                try {
                    const image = await server.openChatImage(match[1], match[2], {owner});
                    if (image) return reply(request.method === 'HEAD' ? null : image.bytes, 200, image.type,
                        {'X-Content-Type-Options':'nosniff'});
                } catch (error) {
                    if (!(error instanceof PageExpired)) throw error;
                }
                return reply('Not found', 404);
            }
            if (path === server.uploadUrl) {
                if (request.method !== 'POST') return refuse('POST');
                if (request.headers.get('content-type') !== 'application/octet-stream') return reply('Expected binary data', 415);
                const pageId = request.headers.get('x-gramlot-page-id');
                const transferId = request.headers.get('x-gramlot-transfer-id');
                const authorization = request.headers.get('x-gramlot-upload-token');
                const admission = {pageId, transferId, authorization, owner};
                try { server.admitUpload(admission); }
                catch { return reply('Upload admission refused', 403); }
                const rawOffset = request.headers.get('x-gramlot-upload-offset');
                if (!rawOffset || !/^\d+$/.test(rawOffset)) return reply('Invalid upload offset', 400);
                if (Number(request.headers.get('content-length')) > 256 * 1024) return reply('Upload block too large', 413);
                const reader = request.body?.getReader();
                const block = new Uint8Array(256 * 1024);
                let count = 0;
                try {
                    while (reader) {
                        const {done, value} = await reader.read();
                        if (done) break;
                        if (count + value.length > block.length) {
                            return reply('Upload block too large', 413);
                        }
                        block.set(value, count);
                        count += value.length;
                    }
                    let transfer;
                    try { transfer = server.admitUpload(admission); }
                    catch { return reply('Upload admission refused', 403); }
                    const result = await transfer.block(Number(rawOffset), block.subarray(0, count));
                    return reply(toTytx(result), 200, 'application/json');
                } catch { return reply('Invalid or interrupted upload block', 400); }
                finally { reader?.releaseLock(); }
            }
            if (path === server.rpcUrl || path === server.closeUrl) {
                if (request.method !== 'POST') return refuse('POST');
                if ((request.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase() !== 'application/json') {
                    return reply('Expected application/json', 415);
                }
                const text = server.decodeBody(await request.arrayBuffer());
                if (path === server.rpcUrl) return reply(await server.call(text, {owner}), 200, 'application/json');
                server.close(text, {owner});
                return reply(JSON.stringify({ok: true}), 200, 'application/json');
            }
            if (request.method !== 'GET') return refuse('GET');
            const issued = ownerForRequest === null ? owner ?? randomBytes(24).toString('base64url') : owner;
            const {html, nonce} = await server.openPage(path, {owner: issued, prefix});
            const headers = contentSecurityPolicy === null ? {}
                : {'Content-Security-Policy': server.contentSecurityPolicy(contentSecurityPolicy, nonce)};
            if (ownerForRequest === null) {
                headers['Set-Cookie'] = `${OWNER_COOKIE}=${issued}; Path=${prefix || '/'}; HttpOnly; SameSite=Lax`;
            }
            return reply(html, 200, 'text/html; charset=utf-8', headers);
        } catch (error) {
            if (error instanceof InvalidRequest) return reply(error.message, 400);
            if (error instanceof PageNotFound) return reply('Not found', 404);
            if (error instanceof ServerCapacity) return reply('Page registry capacity reached', 503);
            // Unexpected application errors remain visible to the owning adapter.
            throw error;
        }
    }};
}
