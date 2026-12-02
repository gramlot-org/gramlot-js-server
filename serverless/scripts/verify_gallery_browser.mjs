/**
 * The command `gramlot-serverless gallery` opened from disk in a real browser:
 * `node scripts/verify_gallery_browser.mjs PLAYWRIGHT_ENTRY [ENGINE]`.
 * The gallery page loads its logo, script and theme, opens an example in its frame and passes
 * the theme to it; every example starts without errors or network requests, and b08, c03 and
 * c08 call methods of the Logic of their page module.
 */
import assert from 'node:assert/strict';
import {galleryRow, galleryRoutes} from '../../scripts/gallery-navigation.mjs';
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {mkdtemp, rm} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';

const [playwrightEntry, engineName = 'chromium'] = process.argv.slice(2);
if (!playwrightEntry) throw new Error('Usage: verify_gallery_browser.mjs PLAYWRIGHT_ENTRY [ENGINE]');
const catalog = createRequire(import.meta.url).resolve('@gramlot/gramlot-examples/catalog.json');
const routes = Object.fromEntries([catalog, fileURLToPath(new URL('../gallery/catalog.json', import.meta.url))]
    .flatMap(file => JSON.parse(readFileSync(file, 'utf8')).families.flatMap(family => family.examples.map(item => [item.key, `pages/${family.folder}/${item.folder}`]))));
const keys = Object.keys(routes);

// One behaviour per page with named logic, from scripts/verify_pages_browser.mjs of gramlot-examples.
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
        await page.fill('#price', '120');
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
    page.on('requestfailed', request => console.error('Failed request:', request.url(), request.failure()?.errorText));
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
    const output = join(folder, 'gallery');
    execFileSync(process.execPath, [fileURLToPath(new URL('../src/cli.js', import.meta.url)), 'gallery', output], {stdio: 'inherit'});
    const context = await browser.newContext();
    const external = [];
    await context.route(/^https?:/, route => { external.push(route.request().url()); return route.abort(); });

    const {page, errors} = await open(context, pathToFileURL(join(output, 'index.html')).href);
    assert.equal(await page.locator('link[rel=manifest]').count(), 0, 'file exports do not fetch a web-only manifest');
    await page.waitForFunction(() => document.querySelector('.gramlot-index-header img')?.complete);
    assert.ok(await page.evaluate(() => document.querySelector('.gramlot-index-header img').naturalWidth > 0), 'logo');
    assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--gramlot-brand-blue').trim()), '#235db2');
    await page.locator('#gallery-navigation-tree').getByText('Features', {exact:true}).click();
    await page.locator('#feature-tree').waitFor({state:'visible'});
    assert.equal(await page.locator('#gallery-navigation-tree .node[data-path=features]').evaluate(node => node.nextElementSibling === null), true);
    await (await galleryRow(page, 'c03')).click();
    const frame = page.frameLocator('#frame-single');
    await frame.locator('#final').waitFor();
    assert.equal(await frame.locator('#final').textContent(), '80');
    assert.equal(await page.getAttribute('#frame-single', 'src'), `${galleryRoutes.c03}/index.html`);
    const settings = page.getByRole('button', {name:'Settings', exact:true});
    await settings.click();
    await page.locator('#index-theme input').fill('Dark');
    await page.locator('#index-theme').getByRole('option', {name:'Dark', exact:true}).click();
    await settings.click();
    await frame.locator('html[data-theme="dark"]').waitFor({state: 'attached'});
    assert.deepEqual(errors, [], 'gallery page');
    await page.close();

    for (const key of keys) {
        const {page, errors} = await open(context, pathToFileURL(join(output, routes[key], 'index.html')).href);
        assert.ok(await page.evaluate(() => document.getElementById('gramlot-root').childElementCount > 0), key);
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
    assert.deepEqual(external, []);
    console.log(`${engineName} ${browser.version()} PASS gramlot-serverless gallery from disk: gallery page, frame and theme, ` +
        `${keys.length} examples, Logic of b08, c03 and c08, no errors or network requests`);
} finally {
    await browser.close();
    await rm(folder, {recursive: true, force: true});
}
