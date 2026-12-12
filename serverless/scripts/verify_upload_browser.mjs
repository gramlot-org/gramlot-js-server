import assert from 'node:assert/strict';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {build} from '../src/build.js';
const [playwrightEntry] = process.argv.slice(2);
if (!playwrightEntry) throw new Error('Expected Playwright module');
const {chromium} = await import(pathToFileURL(resolve(playwrightEntry)));
const folder = await mkdtemp(join(tmpdir(), 'gramlot-worker-upload-'));
let browser;
try {
    const file = join(folder, 'upload.html');
    await build({page:resolve('serverless/tests/fixtures/upload/page.js'), output:file});
    browser = await chromium.launch({headless:true});
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(pathToFileURL(file).href);
    await page.waitForFunction(() => globalThis.gramlot?.state === 'started');
    const actual = await page.evaluate(async () => {
        const app = globalThis.gramlot;
        const metadata = {name:'sample.bin', size:5242887, mediaType:'application/octet-stream', context:{}, fields:{description:'browser'}};
        const {transferId, authorization} = await app.rpc.call('upload', 'prepare', {operation:'receive', metadata});
        const progress = [];
        const file = new File([new Uint8Array(metadata.size)], metadata.name, {type:metadata.mediaType});
        let outcome;
        for (let offset = 0; offset < file.size; offset += 262144) {
            const block = new Uint8Array(await file.slice(offset, offset + 262144).arrayBuffer());
            outcome = await app.rpc.transport.upload({pageId:app.pageId, transferId, authorization, offset, block});
            progress.push(outcome.state === 'completed' ? metadata.size : outcome.offset);
        }
        const status = await app.rpc.call('upload', 'status', {transferId});
        return {outcome, status, progress};
    });
    assert.deepEqual(actual, {outcome:{state:'completed',result:{size:5242887,fields:{description:'browser'}}},
        status:{state:'completed',result:{size:5242887,fields:{description:'browser'}}}, progress:Array.from({length:21},(_,i)=>Math.min((i+1)*262144,5242887))});
    assert.deepEqual(errors, []);
    console.log('PASS: file uploaded to Worker in bounded chunks; progress, metadata and outcome verified.');
} finally { await browser?.close(); await rm(folder, {recursive:true, force:true}); }
