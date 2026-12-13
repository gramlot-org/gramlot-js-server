/** Open the .grmltx package of examples/package-icons in the offline reader, from file: in a new browser context
 * (a cold cache), with every HTTP(S) request refused. Check that the icons and metaformats of the package header
 * reach the page as from the envelope of a `source` answer (GC-230 §020): the button shows the packaged icon,
 * and the packaged metaformat formats a boolean. The Worker receives no main call. */
import assert from 'node:assert/strict';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
const [reader, artifact, playwrightEntry, executablePath, engineName = 'chromium'] = process.argv.slice(2);
if (!executablePath) throw new Error('Usage: verify_package_icons_browser.mjs READER.html PACKAGE.grmltx PLAYWRIGHT EXECUTABLE [ENGINE]');
const {BRAND} = await import(new URL('../examples/package-icons/page.js', import.meta.url));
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
    assert.equal(await page.locator('#gramlot-root h1').textContent(), 'Packaged icons');
    const result = await page.evaluate(() => ({
        icon: document.querySelector('#brand').shadowRoot.querySelector('[iconslot] img')?.getAttribute('src') ?? null,
        yes: String(globalThis.gramlot.format(true, {dtype: 'B', pattern: '#yesno'})),
        no: String(globalThis.gramlot.format(false, {dtype: 'B', pattern: '#yesno'})),
        names: globalThis.workerTexts.map(text => GramlotStandalone.fromTytx(text).name),
    }));
    assert.equal(result.icon, BRAND, 'the button shows the packaged icon');
    assert.deepEqual([result.yes, result.no], ['Yes', 'No'], 'the packaged metaformat formats a boolean');
    assert.ok(!result.names.includes('main'), `the Worker received main: ${result.names}`);
    assert.deepEqual(external, [], `HTTP(S) requests: ${external.join(', ')}`);
    assert.deepEqual(errors, [], `browser errors: ${errors.join(' | ')}`);
    console.log(`${engineName} ${browser.version()} PASS: package icons and metaformats in the header, received as from a source answer, no main to the Worker, no HTTP(S) or browser errors.`);
} finally {
    await browser.close();
}
