/** Package two gallery pages of @gramlot/gramlot-examples into .grmltx files and open each one in the offline
 * reader, from file: in a new browser context (a cold cache), with every HTTP(S) request refused. Open the same
 * page on the Node server. The text of #gramlot-root is the same at the start; then the element that a remote
 * Source (04-rpc 01-remote) or an endpoint (04-rpc 01-endpoint) fills has the same text on the Worker and on
 * the server. */
import assert from 'node:assert/strict';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {dirname, join, resolve} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {buildPackage, buildReader} from '../src/build-package.js';
import {startServer} from '@gramlot/gramlot-js-server/node';

const [playwrightEntry, executablePath = '-', engineName = 'chromium'] = process.argv.slice(2);
if (!playwrightEntry) throw new Error('Usage: verify_package_gallery_browser.mjs PLAYWRIGHT [EXECUTABLE] [ENGINE]');
const pages = join(dirname(fileURLToPath(import.meta.resolve('@gramlot/gramlot-examples/gallery/gallery-page.js'))), '..', 'pages', '04-rpc');
const cases = [
    {folder: join(pages, '02-remote_data'), name: '01-remote', target: '#details', act: async page => {
        await page.locator('#record .toggle').click();
        await page.getByRole('option', {name:'Desk', exact:true}).click();
        await page.waitForFunction(() => document.querySelector('#name')?.textContent === 'Desk');
    }},
    {folder: join(pages, '01-server_calls'), name: '01-endpoint', target: '#gross', act: async page => {
        await page.waitForFunction(() => document.querySelector('#gross')?.textContent !== '');
    }},
];
const engine = (await import(pathToFileURL(resolve(playwrightEntry))))[engineName];
const browser = await engine.launch({headless: true, ...(executablePath === '-' ? {} : {executablePath})});
const output = await mkdtemp(join(tmpdir(), 'gramlot-grmltx-'));

/** Open `url` in a new context and wait for the start and the reveal of the page: PageBootstrap removes
 * data-gramlot-loading when the startup calls settle. `artifact` is chosen in the reader when given. */
async function open(url, artifact) {
    const context = await browser.newContext();
    const external = [];
    if (artifact) await context.route(/^https?:/, route => { external.push(route.request().url()); return route.abort(); });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(String(error)));
    page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
    await page.goto(url);
    if (artifact) await page.setInputFiles('#gramlot-package', artifact);
    await page.waitForFunction(() => globalThis.gramlot?.state === 'started' &&
        !document.documentElement.hasAttribute('data-gramlot-loading'));
    return {context, page, errors, external};
}

const text = (page, selector) => page.evaluate(selector => document.querySelector(selector).innerText, selector);
try {
    const reader = join(output, 'reader.html');
    await buildReader({output: reader});
    for (const {folder, name, target, act} of cases) {
        const artifact = join(output, `${name}.grmltx`);
        await buildPackage({page: join(folder, `${name}.js`), output: artifact});
        const hosted = await startServer({pages: folder, onError: error => { throw error; }});
        try {
            const served = await open(`${hosted.url}/${name}`);
            const offline = await open(pathToFileURL(reader).href, artifact);
            assert.equal(await text(offline.page, '#gramlot-root'), await text(served.page, '#gramlot-root'), name);
            await act(served.page);
            await act(offline.page);
            assert.equal(await text(offline.page, target), await text(served.page, target), `${name} ${target}`);
            assert.deepEqual(offline.external, [], name);
            assert.deepEqual(offline.errors, [], name);
            assert.deepEqual(served.errors, [], name);
            await served.context.close();
            await offline.context.close();
        } finally { await hosted.close(); }
    }
    console.log(`${engineName} ${browser.version()} PASS: gallery pages ${cases.map(({name}) => name).join(', ')} from .grmltx ` +
        'packages, offline in a new context: same #gramlot-root text as the Node server at the start, same text after a remote Source and an endpoint.');
} finally {
    await browser.close();
    await rm(output, {recursive: true, force: true});
}
