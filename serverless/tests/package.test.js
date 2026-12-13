// The .grmltx package (GC-230 §020): buildPackage, buildReader and the startup of mountPackage. The browser
// checks are scripts/verify_package_browser.mjs and scripts/verify_package_gallery_browser.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {Bag} from '@gramlot/gramlot';
import {readAnswer, readGrmltx} from '@gramlot/gramlot/documents';
import {WORKER_PATH, buildPackage, buildReader} from '../src/build-package.js';
import {WorkerTransport} from '../src/worker-transport.js';

const root = fileURLToPath(new URL('../', import.meta.url));
async function folder(t) {
    const path = await mkdtemp(join(root, 'tests/.package-'));
    t.after(() => rm(path, {recursive: true, force: true}));
    return path;
}

test('buildPackage writes the Source of main and the resources of the exported file', async t => {
    const path = await folder(t);
    const page = join(path, 'page.js');
    await writeFile(page, `import {Page as BasePage} from '@gramlot/gramlot/page';
export class Page extends BasePage {
    static css = ['/extra.css'];
    main(root) {
        this.addIcon('logo', 'logo.svg');
        this.addMetaformat('yesno', 'Yes;No');
        root.h1('Packaged');
    }
}`);
    await writeFile(join(path, 'page_aux.js'), 'export class Logic { greet() { return 1; } }\n');
    await writeFile(join(path, 'extra.css'), 'h1 { color: red; }\n');
    await writeFile(join(path, 'page.css'), 'h1 { margin: 0; }\n');
    const output = join(path, 'page.grmltx');
    const info = await buildPackage({page, output});
    const text = await readFile(output, 'utf8');
    assert.equal(info.bytes, Buffer.byteLength(text));
    assert.equal(info.sha256, createHash('sha256').update(text).digest('hex'));
    const {source, data, resources, icons, metaformats} = readGrmltx(text);
    assert.equal(source.getNodes()[0].value, 'Packaged');
    assert.equal(data, null);
    assert.equal(Object.keys(icons).join(), 'logo');
    assert.deepEqual(metaformats, {yesno: 'Yes;No'});
    const byPath = new Map(resources.map(resource => [resource.path, resource]));
    assert.equal(resources[0].path, WORKER_PATH);
    assert.deepEqual(resources.filter(({realm}) => realm === 'worker').map(({path}) => path), [WORKER_PATH]);
    assert.equal(byPath.get('page_aux.js').realm, 'window');
    assert.match(byPath.get('page_aux.js').content, /greet/);
    assert.ok(resources.some(({path, realm}) => path.startsWith('gramlot/collections/') && realm === 'window'));
    // The CSS in the order of the Worker: the theme, the collections, Page.css, then page.css.
    const css = resources.filter(({realm}) => realm === 'asset').map(({path}) => path);
    assert.equal(css[0], 'themes/gramlot-base/theme.css');
    assert.deepEqual(css.slice(-2), ['extra.css', 'page.css']);
    assert.equal(byPath.get('page.css').content, 'h1 { margin: 0; }\n');
    assert.ok(resources.every(({encoding}) => encoding === 'text'));
});

test('buildPackage refuses other inputs and a failed main', async t => {
    const path = await folder(t);
    const page = join(path, 'page.js');
    await writeFile(page, `import {Page as BasePage} from '@gramlot/gramlot/page';
export class Page extends BasePage { main() { throw new Error('no main'); } }`);
    await assert.rejects(buildPackage({page, output: join(path, 'page.html')}), /Output must be a \.grmltx file/);
    await assert.rejects(buildPackage({page: join(path, 'page.mjs'), output: join(path, 'page.grmltx')}),
        /A packaged page must be a \.js file/);
    await assert.rejects(buildPackage({page, output: join(path, 'page.grmltx')}), /main of .*page\.js failed: no main/);
});

test('buildReader writes the offline reader: the file input, the runtime and its hash', async t => {
    const output = join(await folder(t), 'reader.html');
    await buildReader({output});
    const html = await readFile(output, 'utf8');
    assert.match(html, /<input type="file" accept="\.grmltx" id="gramlot-package"/);
    assert.match(html, /id="gramlot-root"/);
    const policy = html.match(/<meta http-equiv="Content-Security-Policy" content="([^"]+)"/)[1];
    assert.ok(policy.split('; ').includes("style-src 'unsafe-inline' blob:"));
    const [script] = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(match => match[1]);
    assert.match(policy, new RegExp(`'sha256-${createHash('sha256').update(script).digest('base64').replace(/[+/]/g, '\\$&')}'`));
    assert.match(script, /mountPackage/);
});

test('WorkerTransport answers the first main call with the packaged blocks, without the Worker', async () => {
    const plain = new WorkerTransport({postMessage() {}, addEventListener() {}, removeEventListener() {}, terminate() {}},
        {main: {source: new Bag(), data: null, icons: null, metaformats: null}});
    const [plainAnswer, plainBlocks] = readAnswer(await plain.call(JSON.stringify({id: 'main', pageId: 'p',
        contentType: 'source', name: 'main', params: {}}), undefined, 'source'));
    assert.deepEqual(plainAnswer, {id: 'main', contentType: 'source'});
    assert.equal(plainBlocks.length, 1);
    const sent = [];
    const worker = {postMessage: message => sent.push(message), addEventListener() {}, removeEventListener() {}, terminate() {}};
    const source = new Bag();
    source.setItem('h1_0', 'Packaged');
    const data = new Bag();
    data.setItem('name', 'marge');
    const icons = {logo: 'logo.svg'};
    const metaformats = {yesno: 'Yes;No'};
    const transport = new WorkerTransport(worker, {main: {source, data, icons, metaformats}});
    const envelope = name => JSON.stringify({id: name, pageId: 'p', contentType: 'source', name, params: {}});
    const [answer, blocks] = readAnswer(await transport.call(envelope('main'), undefined, 'source'));
    assert.deepEqual(answer, {id: 'main', contentType: 'source', icons, metaformats});
    assert.equal(blocks.length, 2);
    assert.equal(blocks[1].getItem('name'), 'marge');
    assert.deepEqual(sent, []);
    transport.call(envelope('main'), undefined, 'source');
    transport.call(envelope('details'), undefined, 'source');
    assert.deepEqual(sent.map(({text}) => JSON.parse(text).name), ['main', 'details']);
});
