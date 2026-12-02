/**
 * The installed command `gramlot <runtime> gallery --mount /js` opened in a real browser:
 * `node test/verify_gallery_browser.mjs node|bun PLAYWRIGHT_ENTRY [ENGINE]`.
 * The gallery page loads its logo, script and theme under the prefix, opens an example in its
 * frame and passes the theme to it; every example route starts without errors or failed
 * requests, and b08, c03 and c08 call methods of the Logic of their page module.
 */
import assert from 'node:assert/strict';
import {galleryRow, galleryRoutes} from '../../scripts/gallery-navigation.mjs';
import {spawn} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {resolve} from 'node:path';
import {createInterface} from 'node:readline';
import {fileURLToPath, pathToFileURL} from 'node:url';

const [runtime, playwrightEntry, engineName = 'chromium'] = process.argv.slice(2);
if (!['node', 'bun'].includes(runtime) || !playwrightEntry) {
    throw new Error('Usage: verify_gallery_browser.mjs node|bun PLAYWRIGHT_ENTRY [ENGINE]');
}
const MOUNT = '/js';
const catalog = createRequire(import.meta.url).resolve('@gramlot/gramlot-examples/catalog.json');
const keys = [catalog].flatMap(file => JSON.parse(readFileSync(file, 'utf8')).families
    .flatMap(family => family.examples.map(({key}) => key)));

// One behaviour per page with named logic, from scripts/verify_pages_browser.mjs of gramlot-examples.
const LOGIC = {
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

/** A tab that collects page errors, console errors and failed requests. */
async function open(browser, url) {
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
    page.on('response', response => {
        if (response.status() >= 400 && !response.url().endsWith('/favicon.ico')) errors.push(`${response.status()} ${response.url()}`);
    });
    await page.goto(url);
    await page.waitForFunction(() => ['started', 'failed'].includes(window.gramlot?.state));
    assert.equal(await page.evaluate(() => window.gramlot.state), 'started', `${url}: ${errors.join('; ')}`);
    return {page, errors};
}

const cli = fileURLToPath(new URL('../src/cli.mjs', import.meta.url));
const child = spawn(runtime, [cli, runtime, 'gallery', '--port', '0', '--mount', MOUNT], {stdio: ['ignore', 'pipe', 'inherit']});
const engine = (await import(pathToFileURL(resolve(playwrightEntry))))[engineName];
let browser;
try {
    const gallery = await new Promise((done, fail) => {
        const timer = setTimeout(() => fail(new Error('startup timeout')), 20000);
        createInterface({input: child.stdout}).once('line', line => { clearTimeout(timer); done(line.match(/(http\S+)/)[1]); });
        child.once('exit', code => { clearTimeout(timer); fail(new Error(`gallery exit ${code}`)); });
    });
    assert.ok(gallery.endsWith(`${MOUNT}/`), gallery);
    browser = await engine.launch({headless: true});

    const {page, errors} = await open(browser, gallery);
    await page.waitForFunction(() => document.querySelector('.gramlot-index-header img')?.complete);
    assert.ok(await page.evaluate(() => document.querySelector('.gramlot-index-header img').naturalWidth > 0), 'logo');
    assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--gramlot-brand-blue').trim()), '#235db2');
    await (await galleryRow(page, 'c03')).click();
    const frame = page.frameLocator('#frame-single');
    await frame.locator('#final').waitFor();
    assert.equal(await page.getAttribute('#frame-single', 'src'), galleryRoutes.c03);
    assert.equal(await page.evaluate(() => document.getElementById('frame-single').contentWindow.location.pathname), `${MOUNT}/${galleryRoutes.c03}`);
    const settings = page.getByRole('button', {name:'Settings', exact:true});
    await settings.click();
    await page.locator('#index-theme input').fill('Dark');
    await page.locator('#index-theme').getByRole('option', {name:'Dark', exact:true}).click();
    await settings.click();
    await page.waitForFunction(() => document.getElementById('frame-single').contentDocument.documentElement.getAttribute('data-theme') === 'dark');
    assert.deepEqual(errors, [], 'gallery page');
    await page.close();

    for (const key of keys) {
        const {page, errors} = await open(browser, `${gallery}${galleryRoutes[key]}`);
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
    console.log(`${engineName} ${browser.version()} PASS gramlot ${runtime} gallery under ${MOUNT}: gallery page, frame and theme, ` +
        `${keys.length} examples, Logic of b08, c03 and c08, no errors or failed requests`);
} finally {
    await browser?.close();
    child.kill();
}
