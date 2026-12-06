import {loadStyles} from './styles.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {Page as BasePage} from '@gramlot/gramlot/page';
import {logicBundle} from '../src/bundles.js';
import {JSDOM} from 'jsdom';
import {Page} from '../examples/quickstart/page.js';
import {GramlotWorkerServer} from '../src/gramlot-worker-server.js';
import {mount, records} from './standard-collections.js';

// The README quick start, run through mount with the Logic of page_aux.js imported by the window.
// The Worker is a structured-clone channel; the real export is opened by
// scripts/verify_quickstart_browser.mjs in headless Chromium.
function channel(PageClass, options) {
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
    try { new GramlotWorkerServer(PageClass, options); }
    finally { if (previous) Object.defineProperty(globalThis, 'self', previous); else delete globalThis.self; }
    return {worker, terminated: () => terminated};
}

test('the quick start greets Ada and follows the field while typing', async t => {
    const endpoints = [];
    const previous = Object.getOwnPropertyDescriptor(globalThis, 'Worker');
    t.after(() => { if (previous) Object.defineProperty(globalThis, 'Worker', previous); else delete globalThis.Worker; });
    globalThis.Worker = function () {
        const endpoint = channel(Page, {logic: '/page_aux.js'});
        endpoints.push(endpoint);
        return endpoint.worker;
    };
    const logic = await logicBundle({file: fileURLToPath(new URL('../examples/quickstart/page_aux.js', import.meta.url))},
        {bundle: true, platform: 'browser', write: false});
    globalThis.GramlotStandalone = {Page: BasePage};
    t.after(() => { delete globalThis.GramlotStandalone; });
    const {window} = new JSDOM('<div id="gramlot-root"></div>');
    loadStyles(window.document);
    const app = await mount({workerUrl: 'page-worker.js', document: window.document,
        modules: {'/page_aux.js': `data:text/javascript,${encodeURIComponent(logic)}`}});
    assert.equal(window.document.title, 'Hello');
    const field = window.document.querySelector('#name');
    assert.equal(field.value, 'Ada');
    assert.equal(window.document.querySelector('#greeting').textContent, 'Hello, Ada');
    field.value = 'Grace';
    field.dispatchEvent(new window.Event('input', {bubbles: true}));
    assert.equal(window.document.querySelector('#greeting').textContent, 'Hello, Grace');
    app.dispose();
    assert.equal(endpoints[0].terminated(), true);
});
