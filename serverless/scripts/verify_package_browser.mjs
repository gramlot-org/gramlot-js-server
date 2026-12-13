/** Open a .grmltx package in the offline reader, from file: in a new browser context (a cold cache), with every
 * HTTP(S) request refused. Check the startup of GC-230 §020: the page mounts the packaged Source, the Worker
 * receives no main call, and a remote Source goes to the Worker. */
import assert from 'node:assert/strict';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
const [reader, artifact, playwrightEntry, executablePath, expectedText, method = '', engineName = 'chromium'] = process.argv.slice(2);
if (!expectedText) throw new Error('Usage: verify_package_browser.mjs READER.html PACKAGE.grmltx PLAYWRIGHT EXECUTABLE TEXT [SOURCE_METHOD] [ENGINE]');
const engine = (await import(pathToFileURL(resolve(playwrightEntry))))[engineName];
const browser = await engine.launch({headless: true, ...(executablePath === '-' ? {} : {executablePath})});
try {
    const context = await browser.newContext();
    const external = [];
    await context.route(/^https?:/, route => { external.push(route.request().url()); return route.abort(); });
    // Record the text of each message the window sends to a Worker: the request envelopes of the page.
    await context.addInitScript(() => {
        const send = Worker.prototype.postMessage;
        globalThis.workerTexts = [];
        Worker.prototype.postMessage = function (message, ...rest) {
            if (typeof message?.text === 'string') globalThis.workerTexts.push(message.text);
            return send.call(this, message, ...rest);
        };
    });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(String(error)));
    page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
    await page.goto(pathToFileURL(resolve(reader)).href);
    await page.setInputFiles('#gramlot-package', resolve(artifact));
    await page.waitForFunction(() => globalThis.gramlot?.state === 'started');
    assert.equal(await page.locator('#gramlot-root h1').textContent(), expectedText);
    const result = await page.evaluate(async method => {
        const app = globalThis.gramlot;
        const names = () => globalThis.workerTexts.map(text => GramlotStandalone.fromTytx(text).name);
        const atStart = names();
        let remote = null;
        if (method) {
            const target = app.src.source.getItem('main').getNodes().find(node => node.attr.id === 'details');
            await app.src.remoteSource(target, method, {text: 'From Worker'});
            remote = document.querySelector('#details').textContent;
        }
        return {atStart, after: names(), remote, input: document.querySelector('#gramlot-package') === null};
    }, method);
    assert.deepEqual(result, {atStart: [], after: method ? [method] : [], remote: method ? 'From Worker' : null, input: true});
    assert.deepEqual(external, []);
    assert.deepEqual(errors, []);
    console.log(`${engineName} ${browser.version()} PASS: .grmltx package from file: in a new context, packaged Source mounted, ` +
        `no main call to the Worker, ${method ? 'remote Source on the Worker, ' : ''}no HTTP(S) or browser errors.`);
} finally { await browser.close(); }
