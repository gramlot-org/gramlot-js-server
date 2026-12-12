import assert from 'node:assert/strict';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {buildDirectory} from '../src/build-directory.js';

const [playwrightEntry] = process.argv.slice(2);
if (!playwrightEntry) throw new Error('Expected Playwright module');
const {chromium, webkit} = await import(pathToFileURL(resolve(playwrightEntry)));
const folder = await mkdtemp(join(tmpdir(), 'gramlot-worker-upload-ui-'));
try {
    const site = join(folder, 'site');
    await buildDirectory({pages:{index:resolve('serverless/tests/fixtures/upload/ui.js')}, output:site});
    for (const engine of [chromium, webkit]) {
        const browser = await engine.launch();
        try {
            const page = await browser.newPage();
            const errors = [];
            page.on('pageerror', error => errors.push(error.message));
            await page.goto(pathToFileURL(join(site, 'index.html')).href);
            const uploader = page.locator('#uploader');
            const size = 5 * 1024 * 1024 + 17;
            await uploader.locator('input[type=file]').setInputFiles({name:'sample.bin',
                mimeType:'application/octet-stream', buffer:Buffer.alloc(size, 81)});
            await page.evaluate(() => {
                gramlot.data.getItem('uploads').getNodes()[0].value.getItem('metadata').setItem('description','browser');
            });
            await uploader.getByRole('button', {name:'Upload'}).click();
            await page.waitForFunction(() => gramlot.data.getItem('uploads').getNodes()[0]?.value.getItem('status') === 'completed');
            const row = await page.evaluate(() => {
                const item = gramlot.data.getItem('uploads').getNodes()[0].value;
                return {loaded:item.getItem('loaded'), result:item.getItem('result')};
            });
            assert.deepEqual(row, {loaded:size, result:{size, fields:{description:'browser'}}});
            assert.deepEqual(errors, []);
            console.log(engine.name() + ' completed the file-origin upload of ' + size + ' bytes.');
        } finally { await browser.close(); }
    }
} finally { await rm(folder, {recursive:true, force:true}); }
