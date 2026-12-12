import {loadStyles} from './styles.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {toTytx} from '@genrojs/tytx';
import {readAnswer} from '@gramlot/gramlot/documents';
import {Page} from '@gramlot/gramlot/page';
import {NAME_SYNTAX, NameSyntax} from '@gramlot/gramlot/server';
import {GramlotWorkerServer} from '../src/gramlot-worker-server.js';
import {WorkerServerAdapter} from '../src/worker-server-adapter.js';
import {WorkerTransport} from '../src/worker-transport.js';
import {Bag, Gramlot, ServerAdapter, getUuid} from '@gramlot/gramlot';
import {collectionCss, files, libraries, mount, records} from './standard-collections.js';
import {mount as mountPage} from '../src/standalone.js';

const BASE_THEME = '/themes/gramlot-base/theme.css';

// Browser-like endpoints with structured cloning; actual Worker execution is
// covered by scripts/verify_worker_host_browser.mjs.
function channel(PageClass, options, Server = GramlotWorkerServer) {
    const worker = new EventTarget();
    const scope = new EventTarget();
    let terminated = false;
    const send = target => data => {
        const copy = structuredClone(data);
        queueMicrotask(() => { if (!terminated) target.dispatchEvent(new MessageEvent('message', {data: copy})); });
    };
    worker.postMessage = send(scope);
    scope.postMessage = send(worker);
    worker.terminate = () => { terminated = true; };
    const previous = Object.getOwnPropertyDescriptor(globalThis, 'self');
    globalThis.self = scope;
    let server;
    try { server = new Server(PageClass, options); }
    finally { if (previous) Object.defineProperty(globalThis, 'self', previous); else delete globalThis.self; }
    return {worker, server, transport: new WorkerTransport(worker), terminated: () => terminated};
}
class Hello extends Page {
    main(root) { root.h1('Hello Worker'); root.section(null, {id: 'details'}); return null; }
    details(root, {name}) { root.p(name); }
    broken() { throw new TypeError('Page failed'); }
}
Hello.registerSource('details');
Hello.registerSource('broken');

const document = () => loadStyles(new JSDOM('<div id="gramlot-root"></div>').window.document);

/** The answer envelope of one request envelope sent through transport.call (GC-230 §020): value is the
 * Bag of the one block when the answer has one; text is the whole JSONL answer. */
async function call(transport, pageId, contentType, name, params = {}, {signal} = {}) {
    const id = crypto.randomUUID();
    const text = await transport.call(toTytx({id, pageId, contentType, name, params}), signal);
    const [response, blocks] = readAnswer(text);
    assert.equal(response.id, id);
    assert.equal(response.contentType, contentType);
    assert.ok(blocks.length <= 1);
    return {...response, ...(blocks.length ? {value: blocks[0]} : {}), text};
}

test('Worker server uses shared main/Source execution, typed Source and normal live rendering', async () => {
    const {transport, server, terminated} = channel(Hello);
    const {pageId} = await transport.open();
    const doc = document();
    const app = new Gramlot({pageId, transport, document: doc});
    await app.start();
    const nodes = app.src.source.getItem('main').getNodes();
    assert.equal(doc.querySelectorAll('h1, section').length, 2);
    assert.equal(nodes[0].value, 'Hello Worker');
    await app.src.remoteSource(nodes[1], 'details', {name: 'From Worker'});
    assert.equal(doc.querySelector('#details').textContent, 'From Worker');
    nodes[0].setValue('Live');
    assert.equal(doc.querySelector('h1').textContent, 'Live');
    await assert.rejects(app.src.remoteSource(nodes[1], 'missing'), {name: 'RpcError', code: 'not_found'});
    await assert.rejects(app.src.remoteSource(nodes[1], 'broken'),
        {name: 'RpcError', code: 'application_error', remoteName: 'TypeError', message: 'Page failed'});
    assert.equal(server.pages.size, 1);
    app.dispose();
    assert.equal(terminated(), true);
    assert.equal(transport.pending.size, 0);
    assert.equal(doc.querySelector('h1'), null);
    await assert.rejects(call(transport, pageId, 'source', 'main'), /disposed/);
});

test('aborted Worker request drops its late reply without cancelling another request', async () => {
    let release;
    class Slow extends Hello {
        async wait(root) { await new Promise(resolve => { release = resolve; }); root.p('late'); }
    }
    Slow.registerSource('wait');
    const {transport} = channel(Slow);
    const {pageId} = await transport.open();
    const abort = new AbortController();
    const pending = call(transport, pageId, 'source', 'wait', {}, {signal: abort.signal});
    await new Promise(resolve => setImmediate(resolve));
    abort.abort();
    await assert.rejects(pending, {name: 'AbortError'});
    assert.equal(transport.pending.size, 0);
    release();
    assert.match((await call(transport, pageId, 'source', 'main')).text, /Hello Worker/);
    transport.dispose();
});

test('Worker crash rejects pending requests and terminates its owned Worker', async () => {
    const {worker, transport, terminated} = channel(Hello);
    const pending = transport.open();
    worker.dispatchEvent(new Event('error'));
    await assert.rejects(pending, /communication failed/);
    assert.equal(terminated(), true);
    assert.equal(transport.pending.size, 0);
    await assert.rejects(transport.open(), /disposed/);
});

test('Worker rejects unknown messages, invalid envelopes, unsupported pages and malformed CSS', async () => {
    for (const PageClass of [class {}, class extends Hello { static css = ['/external.css', 1]; }]) {
        const {transport} = channel(PageClass);
        await assert.rejects(transport.open(), {name: 'TypeError'});
        transport.dispose();
    }
    class Styled extends Hello { static css = ['/theme.css', '/runner.css']; }
    const styled = channel(Styled);
    assert.deepEqual((await styled.transport.open()).resources, {css: [BASE_THEME, ...collectionCss, ...Styled.css], js: [], collections: records, libraries});
    styled.transport.dispose();
    const {transport} = channel(Hello);
    await assert.rejects(transport.request({operation: 'main'}), {name: 'TypeError', message: 'Unknown Worker message'});
    const {pageId, capabilities, nameSyntax} = await transport.open();
    assert.deepEqual(capabilities, ['upload']);
    assert.deepEqual(nameSyntax, NAME_SYNTAX.toJSON());
    await assert.rejects(transport.call('{'), {name: 'InvalidRequest'});
    await assert.rejects(transport.call(toTytx({id: 'r', pageId, contentType: 'source', name: 'main', params: null})),
        {name: 'InvalidRequest'});
    assert.equal((await call(transport, pageId, 'source', 'missing')).error.code, 'not_found');
    assert.equal((await call(transport, 'unknown', 'source', 'details')).error.code, 'page_expired');
    await assert.rejects(transport.request({text: 'x', uncloneable() {}}), {name: 'DataCloneError'});
    assert.equal(transport.pending.size, 0);
    transport.dispose();
});

test('standalone mount owns startup and failure cleanup', async t => {
    const endpoints = [];
    const previous = Object.getOwnPropertyDescriptor(globalThis, 'Worker');
    t.after(() => { if (previous) Object.defineProperty(globalThis, 'Worker', previous); else delete globalThis.Worker; });
    globalThis.Worker = function () {
        const endpoint = channel(Hello);
        // mount creates its own transport; remove the helper's listener first.
        endpoint.worker.removeEventListener('message', endpoint.transport.receive);
        endpoints.push(endpoint);
        return endpoint.worker;
    };
    const doc = document();
    const app = await mount({workerUrl: 'page-worker.js', document: doc});
    assert.equal(doc.querySelector('h1').textContent, 'Hello Worker');
    app.dispose();
    assert.equal(endpoints[0].terminated(), true);
    await assert.rejects(mount({workerUrl: 'page-worker.js', document: loadStyles(new JSDOM('').window.document)}));
    assert.equal(endpoints[1].terminated(), true);
});

function workers(t, PageClass, options, Server) {
    const endpoints = [];
    const previous = Object.getOwnPropertyDescriptor(globalThis, 'Worker');
    t.after(() => { if (previous) Object.defineProperty(globalThis, 'Worker', previous); else delete globalThis.Worker; });
    globalThis.Worker = function () {
        const endpoint = channel(PageClass, options, Server);
        endpoint.worker.removeEventListener('message', endpoint.transport.receive);
        endpoints.push(endpoint);
        return endpoint.worker;
    };
    return endpoints;
}
const module = text => `data:text/javascript,${encodeURIComponent(text)}`;

test('mount maps each library the Worker names to @gramlot/libraries/<name> in the import map', async t => {
    workers(t, Hello);
    const doc = document();
    const app = await mount({workerUrl: 'page-worker.js', document: doc, nonce: 'n0'});
    t.after(() => app.dispose());
    const map = doc.querySelector('script[type=importmap]');
    assert.equal(map.nonce, 'n0');
    const {imports} = JSON.parse(map.textContent);
    assert.ok(Object.keys(libraries).length > 0);
    for (const [name, url] of Object.entries(libraries)) {
        assert.match(imports[`@gramlot/libraries/${name}`], new RegExp(`/assets/libraries/${name}\\.js$`), url);
    }
    workers(t, Hello);
    // The collections alone: the first library the Worker names has no module.
    const collectionModules = Object.fromEntries(Object.entries(files).map(([url, file]) => [url, file.href]));
    await assert.rejects(mountPage({workerUrl: 'page-worker.js', document: document(), modules: collectionModules}),
        {message: `Standalone library not provided: ${Object.values(libraries)[0]}`});
});

class Formula extends Page {
    static title = 'Companion';
    main(root) {
        root.div('^pronto', {id: 'pronto'});
        root.dataFormula({result_path: 'pronto', func: 'prepara', base: '=base', _init: true});
        root.dataSetter({destination_path: 'base', value: 'ok'});
    }
}

test('PageBootstrap writes Page.css links and receives the Worker transport in its config', async t => {
    class Styled extends Hello { static css = ['/theme.css', '/runner.css']; }
    const endpoints = workers(t, Styled);
    const doc = document();
    const app = await mount({workerUrl: 'page-worker.js', document: doc});
    assert.equal(doc.title, 'Gramlot');
    assert.deepEqual([...doc.querySelectorAll('link[rel="stylesheet"]')].map(link => link.getAttribute('href')),
        [BASE_THEME, ...collectionCss, ...Styled.css]);
    assert.equal(doc.querySelector('h1').textContent, 'Hello Worker');
    assert.equal(app.rpc.transport, doc.defaultView.gramlot.rpc.transport);
    assert.equal(app.rpc.transport.worker, endpoints[0].worker);
    app.dispose();
    assert.equal(endpoints[0].terminated(), true);
});

test('the page has the server adapter of its Worker, which hands out the Worker transport', async t => {
    const endpoints = workers(t, Hello);
    const app = await mount({workerUrl: 'page-worker.js', document: document()});
    assert.ok(app.serverAdapter instanceof WorkerServerAdapter);
    assert.ok(app.serverAdapter instanceof ServerAdapter);
    assert.equal(app.serverAdapter.createTransport(), app.rpc.transport);
    assert.equal(app.rpc.transport.worker, endpoints[0].worker);
    app.dispose();
    assert.equal(endpoints[0].terminated(), true);
});

test('the page builder takes the name syntax that the Worker server declares', async t => {
    const narrow = new NameSyntax(String.raw`[a-z]+(?:\.[a-z]+)*`);
    class NarrowServer extends GramlotWorkerServer { get nameSyntax() { return narrow; } }
    for (const [Server, syntax] of [[GramlotWorkerServer, NAME_SYNTAX], [NarrowServer, narrow]]) {
        workers(t, Hello, {}, Server);
        const app = await mount({workerUrl: 'page-worker.js', document: document()});
        assert.deepEqual(app.src.builder.nameSyntax.toJSON(), syntax.toJSON());
        app.dispose();
    }
});

test('a Worker transport has no synchronous call: callSync throws and a dataRemote with sync reads asynchronously', async t => {
    class Menu extends Page {
        main(root) {
            root.dataRemote({destination_path: 'menu', method: 'loadMenu', table: 'users'});
            root.p('^menu', {id: 'menu'});
        }
        loadMenu({table}) { return `rows of ${table}`; }
    }
    Menu.registerEndpoint('loadMenu');
    workers(t, Menu);
    const doc = document();
    const app = await mount({workerUrl: 'page-worker.js', document: doc});
    t.after(() => app.dispose());
    assert.equal(app.rpc.transport.supportsCallSync, undefined);
    assert.equal(app.rpc.supportsCallSync, false);
    assert.throws(() => app.rpc.callSync('data', 'loadMenu', {table: 'users'}),
        /rpc 'loadMenu': the transport of this page has no synchronous call/);
    // The dataRemote reads with sync: true by default; the Worker answers it asynchronously.
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.equal(doc.querySelector('#menu').textContent, 'rows of users');
});

test('the window imports the logic module named by the Worker and registers its Logic', async t => {
    const endpoints = workers(t, Formula, {logic: '/page_aux.js'});
    const doc = document();
    const app = await mount({workerUrl: 'page-worker.js', document: doc, modules: {
        '/page_aux.js': module('export class Logic { prepara(kwargs) { return `${kwargs.base}: window`; } }'),
    }});
    assert.equal(doc.title, 'Companion');
    assert.equal(doc.querySelector('#pronto').textContent, 'ok: window');
    assert.equal(endpoints[0].server.logic, '/page_aux.js');
    app.dispose();
    assert.equal(endpoints[0].terminated(), true);
});

test('a missing or failing logic module stops startup and releases the Worker', async t => {
    const endpoints = workers(t, Formula, {logic: '/page_aux.js'});
    await assert.rejects(mount({workerUrl: 'page-worker.js', document: document()}),
        {name: 'TypeError', message: 'Standalone module not provided: /page_aux.js'});
    assert.equal(endpoints[0].terminated(), true);
    const doc = document();
    const beacons = [];
    doc.defaultView.navigator.sendBeacon = url => { beacons.push(url); return true; };
    await assert.rejects(mount({workerUrl: 'page-worker.js', document: doc,
        modules: {'/page_aux.js': module('throw new Error("broken companion");')}}), /import failed: broken companion/);
    // The transport of the Worker closes the server page with a message, not with a beacon, and releases the Worker.
    assert.deepEqual(beacons, []);
    assert.equal(endpoints[1].terminated(), true);
    assert.equal(doc.defaultView.gramlot, undefined);
});

test('explicit assetRoot resolves declared root CSS inside a local export directory', async t => {
    class Styled extends Hello { static css = ['/themes/theme.css']; }
    const endpoints = workers(t, Styled);
    const doc = document();
    const app = await mount({workerUrl: 'page-worker.js', document: doc, assetRoot: 'file:///export/site/'});
    assert.deepEqual([...doc.querySelectorAll('link[rel="stylesheet"]')].map(link => link.href),
        ['file:///export/site/themes/gramlot-base/theme.css', ...collectionCss.map(url => 'file:///export/site' + url),
            'file:///export/site/themes/theme.css']);
    app.dispose();
    assert.equal(endpoints[0].terminated(), true);

    await assert.rejects(mount({workerUrl: 'page-worker.js', document: document(),
        assetRoot: 'file:///export/site'}), /ending in \//);
    assert.equal(endpoints.length, 1);
    class Escaping extends Hello { static css = ['../outside.css']; }
    const escaping = workers(t, Escaping);
    await assert.rejects(mount({workerUrl: 'page-worker.js', document: document(),
        assetRoot: 'file:///export/site/'}), /root-relative without traversal/);
    assert.equal(escaping[0].terminated(), true);
});

test('the Worker returns the theme, Page.css, then the same-name stylesheet, and no CSS with inlineCss', async () => {
    class Styled extends Hello { static css = ['/theme.css']; }
    class Compact extends Styled { static css_theme = 'gramlot-compact'; }
    class Bare extends Styled { static css_theme = false; }
    class Listed extends Hello { static css = [BASE_THEME, '/theme.css']; }
    const linked = channel(Styled, {stylesheet: '/assets/styles/index.css', logic: '/index.js'});
    assert.deepEqual((await linked.transport.open()).resources,
        {css: [BASE_THEME, ...collectionCss, '/theme.css', '/assets/styles/index.css'], js: [{url: '/index.js', group: null}], collections: records, libraries});
    linked.transport.dispose();
    for (const [PageClass, css] of [[Compact, ['/themes/gramlot-compact/theme.css', ...collectionCss, '/theme.css']],
        [Bare, [...collectionCss, '/theme.css']], [Listed, [...collectionCss, BASE_THEME, '/theme.css']]]) {
        const themed = channel(PageClass);
        assert.deepEqual((await themed.transport.open()).resources.css, css, PageClass.name);
        themed.transport.dispose();
    }
    const base = channel(Styled, {cssTheme: false});
    assert.deepEqual((await base.transport.open()).resources.css, [...collectionCss, '/theme.css']);
    base.transport.dispose();
    for (const PageClass of [Styled, Compact, Listed]) {
        const inline = channel(PageClass, {stylesheet: '/assets/styles/index.css', inlineCss: true});
        assert.deepEqual((await inline.transport.open()).resources, {css: [], js: [], collections: records, libraries}, PageClass.name);
        inline.transport.dispose();
    }
});

class Contract extends Page {
    static title = 'Contract fixture';
    main(root) { root.h1('Contract fixture'); }
    check_fragment(root, {text = 'check'} = {}) { root.span(text); }
    check_fragment_auth(root) {
        root.span('check-public');
        root.div(null, {auth: 'admin'}).span('check-refused');
    }
    check_endpoint({value}) { return value; }
    check_endpoint_auth() { return 'allowed'; }
    check_endpoint_raise() { throw new Error('check'); }
}
Contract.registerSource('check_fragment');
Contract.registerSource('check_fragment_auth');
Contract.registerEndpoint('check_endpoint');
Contract.registerEndpoint('check_endpoint_auth', {auth: 'admin'});
Contract.registerEndpoint('check_endpoint_raise');

test('GC-230 §205: the envelope part of the conformance list (items 10, 12-16) over postMessage', async () => {
    const {transport, server} = channel(Contract);
    const {pageId, capabilities} = await transport.open();
    assert.deepEqual(capabilities, ['upload']);
    assert.match(pageId, /^Z[0-9A-Za-z]{21}$/);
    // 10 · source/main: an answer echoing id and contentType, the Source as one Bag block.
    assert.ok((await call(transport, pageId, 'source', 'main')).value instanceof Bag);
    // 12 · outcomes of an unknown page, fragment and endpoint, and of data/main.
    const code = async (...args) => (await call(transport, ...args)).error?.code;
    assert.equal(await code(getUuid(), 'source', 'main'), 'page_expired');
    assert.equal(await code(pageId, 'source', 'gramlot_conformance_missing'), 'not_found');
    assert.equal(await code(pageId, 'data', 'gramlot_conformance_missing'), 'not_found');
    assert.equal(await code(pageId, 'data', 'main'), 'not_found');
    // 13 · a fragment with params; an endpoint answering typed values, a date included.
    assert.match((await call(transport, pageId, 'source', 'check_fragment', {text: 'gramlot-conformance'})).text,
        /gramlot-conformance/);
    for (const value of [3, 'x', new Date(Date.UTC(2020, 0, 1))]) {
        assert.deepEqual((await call(transport, pageId, 'data', 'check_endpoint', {value})).value, value);
    }
    // 14 · auth is closed without the auth capability; 15 · a raising endpoint is application_error.
    assert.equal(await code(pageId, 'data', 'check_endpoint_auth'), 'not_authenticated');
    const {error} = await call(transport, pageId, 'data', 'check_endpoint_raise');
    assert.deepEqual([error.code, error.name, error.message], ['application_error', 'Error', 'check']);
    // 16 · the close message {pageId} without id; main of the closed page is page_expired.
    transport.close(pageId);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(server.pages.size, 0);
    assert.equal(await code(pageId, 'source', 'main'), 'page_expired');
    transport.dispose();
    assert.doesNotThrow(() => transport.close(pageId));
});


test('page locale and timezone cross the Worker boundary and drive formatted display', async t => {
    class Localized extends Hello {
        static locale = 'it-IT';
        static timeZone = 'Europe/Rome';
        main(root) {
            root.dataSetter({destination_path: 'amount', value: 1234.5});
            root.p('^amount', {id: 'amount', format: '0.00', mask: 'Total: {}'});
        }
    }
    workers(t, Localized);
    const doc = document();
    const app = await mount({workerUrl: 'page-worker.js', document: doc});
    t.after(() => app.dispose());
    assert.equal(app.locale, 'it-IT');
    assert.equal(app.timeZone, 'Europe/Rome');
    assert.equal(doc.querySelector('#amount').textContent, 'Total: 1234,50');
    app.data.setItem('amount', 5);
    assert.equal(doc.querySelector('#amount').textContent, 'Total: 5,00');
});


test('the Worker server has no start data of its own', async () => {
    class Initial extends Page {
        main(root) { root.input({id:'name',value:'^name',default:'Default',live:true}); }
    }
    const {transport,server} = channel(Initial);
    const {pageId}=await transport.open(), doc=document();
    const app=new Gramlot({pageId,transport,document:doc});
    try {
        await app.start();
        assert.equal(doc.querySelector('#name').value,'Default');
        assert.equal('resolveData' in server,false);
    } finally { app.dispose();doc.defaultView.close(); }
});
