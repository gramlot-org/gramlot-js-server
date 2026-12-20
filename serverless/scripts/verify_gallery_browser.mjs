/** Exercise the exported site from disk with networking disabled. */
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {existsSync, readFileSync} from 'node:fs';
import {mkdtemp, rm} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {tmpdir} from 'node:os';
import {dirname, join, resolve} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';

const [playwrightEntry, engineName = 'chromium', directory] = process.argv.slice(2);
if (!playwrightEntry) throw new Error('Usage: verify_gallery_browser.mjs PLAYWRIGHT_ENTRY [ENGINE] [DIRECTORY]');
const catalog = createRequire(import.meta.url).resolve('@gramlot/gramlot-examples/catalog.json');
const routes = {};
for (const group of ['pages', 'chart_gallery', 'documentation_gallery', 'tutorial_gallery', 'serverless']) {
    const file = group === 'pages' ? catalog : group === 'serverless'
        ? fileURLToPath(new URL('../gallery/catalog.json', import.meta.url)) : join(dirname(catalog),group,'catalog.json');
    for (const family of JSON.parse(readFileSync(file, 'utf8')).families) {
        for (const item of family.examples) {
            const prefix = group === 'serverless' ? 'pages' : group;
            routes[item.key] = `${prefix}/${family.folder}/${item.folder}`;
        }
    }
}

const LOGIC = {
    async 'grid-charts'(page) {
        await page.locator('#sales-chart-view svg').waitFor();
        await page.getByRole('button', {name:'Chart settings', exact:true}).click();
        await page.locator('#sales-chart-engine').selectOption('plotly');
        await page.locator('#sales-chart-view .js-plotly-plot').waitFor();
    },
    async b08(page, text) {
        await page.click('#freeze');
        assert.equal(await text('#frozen'), 'Structural updates frozen: true');
        await page.click('#add');
        await page.click('#removeLast');
        await page.click('#removeLast');
        assert.equal(await page.locator('#items li').count(), 3, 'the removal waits for the thaw');
        await page.click('#thaw');
        assert.equal(await page.locator('#items li').count(), 1);
        assert.equal(await text('#count'), '1');
    },
    async c03(page, text) {
        assert.equal(await text('#final'), '80');
        await page.fill('#price input', '120');
        await page.locator('#price input').press('Tab');
        await page.waitForFunction(() => document.getElementById('final').textContent === '108');
        assert.equal(await text('#changes'), '1');
    },
    async c08(page, text) {
        await page.click('#press', {modifiers: ['Shift']});
        assert.equal(await text('#presses'), 'Pressed 1 times');
        assert.equal(await text('#modifiers'), 'with Shift');
        await page.click('#freeze');
        await page.click('#removeNote');
        assert.equal(await page.locator('#notes > *').count(), 2);
        await page.click('#thaw');
        assert.equal(await page.locator('#notes > *').count(), 1);
    },
};

/** A tab that collects page errors, console errors and any HTTP(S) request. */
async function open(context, url) {
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('requestfailed', request => errors.push(request.url() + ': ' + request.failure()?.errorText));
    page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
    await page.goto(url);
    await page.waitForFunction(() => ['started', 'failed'].includes(window.gramlot?.state)).catch(error => { throw new Error(`${error.message}; ${errors.join('; ')}`); });
    assert.equal(await page.evaluate(() => window.gramlot.state), 'started', `${url}: ${errors.join('; ')}`);
    return {page, errors};
}

const folder = await mkdtemp(join(tmpdir(), 'gramlot-static-gallery-check-'));
const engine = (await import(pathToFileURL(resolve(playwrightEntry))))[engineName];
const browser = await engine.launch({headless: true});
try {
    const output = directory ? resolve(directory) : join(folder, 'gallery');
    if (!directory) execFileSync(process.execPath, [fileURLToPath(new URL('../src/cli.js', import.meta.url)), 'gallery', output], {stdio:'inherit'});
    const context = await browser.newContext({offline:engineName !== 'webkit', locale:'en-US'});
    context.setDefaultTimeout(15000);
    // WebKit's offline flag also rejects file: navigations.
    await context.route(/^https?:/, route => route.abort());
    const external = [];
    context.on('request', request => { if (/^https?:/.test(request.url())) external.push(request.url()); });
    const address = route => pathToFileURL(join(output, route, 'index.html')).href;
    const {page, errors} = await open(context, address(''));
    assert.equal(await page.locator('link[rel=manifest]').count(), 0);
    const frame = async (root, url) => {
        const child = root.frameLocator(`iframe[src*="${url}"]`).first();
        await child.locator('#gramlot-root > *').first().waitFor({state:'attached'});
        return child;
    };
    const base = await frame(page, 'pages/index.html');
    await frame(base, '00-index/index.html');
    assert.equal(await page.locator('#gallery-search-button').count(), 0);
    const settings = page.locator('#multiframe-settings-button');
    await settings.click();
    await page.getByRole('treeitem', {name:/Appearance$/}).waitFor();
    await page.locator('#gallery-touch-mode').waitFor();
    await settings.click();
    const index = page.frames().find(f => f.url() === address('pages'));
    assert.ok(await index.evaluate(() => [...document.styleSheets].some(sheet =>
        sheet.href?.endsWith('/gallery/tree-inset.css'))));
    await index.evaluate(url => gramlot.publish('galleryOpen', {url}), routes.c03.slice(6) + '/index.html?wrapper=data,gallery');
    const example = await frame(base, '03-named_logic/index.html');
    await example.locator('#final').waitFor();
    for (const name of ['gallery.css', 'tree-inset.css']) {
        await example.locator(`link[href$="/gallery/${name}"]`).first().waitFor({state:'attached'});
    }
    assert.equal(await example.locator('#final').textContent(), '80');
    await page.evaluate(() => gramlot.data.setItem('multiframe.theme', 'dark'));
    await example.locator('html[data-theme="dark"]').waitFor({state:'attached'});
    for (const [i, group] of ['tutorial_gallery', 'chart_gallery', 'documentation_gallery'].entries()) {
        await page.locator('#multiframe-frame_' + (i+1)).click();
        await frame(await frame(page, group + '/index.html'), '00-index/index.html');
    }
    assert.deepEqual(errors, []);
    await page.close();

    const check = async (route, action, wrapper = 'data,gallery') => {
        const {page, errors} = await open(context, address(route) + (wrapper ? '?wrapper=' + wrapper : ''));
        try {
            await action(page);
            assert.deepEqual(errors, [], route);
        } finally { await page.close(); }
    };
    await check(routes.c03, async page => {
        assert.equal(await page.locator('.gramlot-gallery-frame').count(), 0);
        await LOGIC.c03(page, selector => page.locator(selector).textContent());
    }, 'data');
    await check(routes['serverless-02'], async page => {
        assert.equal(await page.locator('.gramlot-gallery-frame').count(), 0);
    }, '');
    await check('pages/04-rpc/02-remote_data/01-remote', async page => {
        await page.locator('#record .toggle').click();
        await page.getByRole('option', {name:'Chair', exact:true}).click();
        await page.waitForFunction(() => document.querySelector('#stock')?.textContent === '12 in stock');
    });
    await check('pages/04-rpc/02-remote_data/01-remote', async page => {
        await page.locator('header').getByRole('button', {name:'Inspector'}).click();
        await page.locator('gramlot-tools-inspector').waitFor({state:'attached'});
        assert.equal(await page.evaluate(() => document.querySelector('gramlot-tools-inspector').gramlot === gramlot), true);
    });
    await check('pages/04-rpc/02-remote_data/02-cached_remote', async page => {
        await page.locator('#product .toggle').click();
        await page.getByRole('option', {name:'Chair', exact:true}).click();
        await page.waitForFunction(() => document.querySelector('#rule')?.textContent.includes('assembly'));
        await page.locator('#product .toggle').click();
        await page.getByRole('option', {name:'Lamp', exact:true}).click();
        await page.waitForFunction(() => document.querySelector('#rule')?.textContent.includes('bulbs'));
    });
    await check('pages/04-rpc/02-remote_data/03-data_remote', async page => {
        await page.locator('#table .toggle').click();
        await page.getByRole('option', {name:'Drinks', exact:true}).click();
        await page.waitForFunction(() => document.querySelector('#menu')?.textContent.includes('Water'));
    });
    await check(routes.upload_queue, async page => {
        const uploader = page.locator('#upload-demo');
        await uploader.locator('input[type=file]').setInputFiles({name:'sample.bin', mimeType:'application/octet-stream', buffer:Buffer.alloc(600000)});
        await uploader.getByRole('button', {name:'Upload', exact:true}).click();
        await page.waitForFunction(() => gramlot.data.getItem('uploadDemo.queue').getNodes()[0].value.getItem('status') === 'completed');
        assert.equal(await page.evaluate(() => gramlot.data.getItem('uploadDemo.queue').getNodes()[0].value.getItem('loaded')), 600000);
    });
    await check('pages/03-controllers/03-events/05-frame_messages', async page => {
        const child = await frame(page, 'wrapper=data#child');
        assert.equal(await child.locator('.gramlot-gallery-frame').count(), 0);
        await page.click('#send-child');
        await child.getByText('Hello', {exact:true}).first().waitFor();
        await child.locator('#reply').click();
        await page.waitForFunction(() => document.querySelector('#received').textContent === 'Hello');
    });
    await check(routes.l08, async page => {
        const child = await frame(page, 'wrapper=data');
        assert.equal(await child.locator('.gramlot-gallery-frame').count(), 0);
    });
    await check('pages/05-containers/08-gallery_tray', async page => {
        await page.selectOption('#tray-example', 'c03');
        await page.click('#tray-add');
        const child = await frame(page, '03-named_logic/index.html?wrapper=data');
        await child.locator('#final').waitFor();
        assert.equal(await child.locator('.gramlot-gallery-frame').count(), 0);
    });
    console.log('PASS indexes, settings, wrappers, remote data, block upload and nested frames');
    // The exported Worker has no database. Check the three PostgreSQL reports
    // are absent and exercise every other catalogue entry, including local reports.
    const hosted = ['sales', 'australian_geography', 'australian_timeline']
        .map(name => 'chart_gallery/85-chart-reports/' + name);
    for (const route of hosted) {
        assert.ok(Object.values(routes).includes(route), route);
        assert.equal(existsSync(join(output, route, 'index.html')), false, route);
    }
    const keys = Object.keys(routes).filter(key => !hosted.includes(routes[key]));
    async function verify(key) {
        const {page, errors} = await open(context, address(routes[key]) + '?wrapper=data,gallery');
        assert.equal(await page.locator('.gramlot-gallery-frame').count(), 1, key);
        assert.ok(await page.evaluate(() => gramlot.data.getItem('_gramlot.gallery.javascript').length > 0), key);
        await page.getByRole('tab', {name:'Description', exact:true}).first().click();
        await page.locator('.example-page:visible').first().waitFor();
        assert.ok((await page.locator('.example-page:visible').first().innerText()).trim(), key);
        await page.getByRole('tab', {name:'Code', exact:true}).first().click();
        await page.locator('gramlot-code-mirror:visible').first().waitFor();
        await page.getByRole('tab', {name:'Example', exact:true}).first().click();
        await LOGIC[key]?.(page, selector => page.locator(selector).textContent());
        const expectedErrors = [];
        if (key === 'html_editor') {
            // The lesson's script must be refused by the sandbox, including from disk.
            expectedErrors.push("Blocked script execution in 'about:srcdoc' because the document's frame is sandboxed and the 'allow-scripts' permission is not set.");
            assert.equal(await page.locator('gramlot-html-preview iframe').getAttribute('sandbox'), '');
            assert.equal(await page.frameLocator('gramlot-html-preview iframe').locator('body').getAttribute('data-executed'), null);
        }
        assert.deepEqual(errors, expectedErrors, key);
        await page.close();
    }
    const queue = [...keys];
    await Promise.all(Array.from({length:4}, async () => {
        while (queue.length) {
            const key = queue.shift();
            try { await verify(key); }
            catch (error) { throw new Error(routes[key], {cause:error}); }
        }
    }));
    assert.deepEqual(external, []);
    console.log(`${engineName} ${browser.version()} PASS gramlot-serverless gallery from disk: gallery page, frame and theme, ` +
        `${keys.length} examples, Logic of b08, c03 and c08, no errors or network requests`);
} finally {
    await browser.close();
    await rm(folder, {recursive: true, force: true});
}
