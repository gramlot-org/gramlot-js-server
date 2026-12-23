/** The README quick start: the page in test/fixtures/quickstart served by this adapter. */
import test from 'node:test';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {toTytx} from '@genrojs/tytx';
import {readAnswer} from '@gramlot/gramlot/documents';
import {GramlotServer} from '@gramlot/gramlot/server';
const {startServer} = await import(globalThis.Bun ? '../src/bun.mjs' : '../src/node.mjs');

const pages = fileURLToPath(new URL('./fixtures/quickstart/', import.meta.url));

test('quick start: the Hello page opens, its Source binds the field and the formula, the file index_aux.js is served', async () => {
    const app = await startServer({pages});
    try {
        const opened = await fetch(app.url + '/');
        assert.equal(opened.status, 200);
        const html = await opened.text();
        assert.match(html, /<title>Hello<\/title>/);
        const {config, resources} = JSON.parse(html.match(/new PageBootstrap\((.*)\)\.run\(\)/s)[1]);
        assert.ok(resources.collections.some(item=>item.name==='audio'));
        for (const collection of resources.collections) {
            const response = await fetch(app.url + collection.url);
            assert.equal(response.status,200,collection.name);
        }
        assert.deepEqual({...resources,collections:[]}, {collections: [], css: ['/themes/gramlot-base/theme.css',
            ...new GramlotServer().collections.flatMap(({css}) => css ?? []), '/index.css'], js: [{url: '/index_aux.js?v=9d7a6fe8cf8b31bd', group: null}]});
        const cookie = opened.headers.getSetCookie()[0].split(';')[0];
        const main = await fetch(app.url + config.rpcUrl, {method: 'POST', headers: {'content-type': 'application/json', cookie},
            body: toTytx({id: 'r1', pageId: config.pageId, contentType: 'source', name: 'main', params: {}})});
        assert.equal(main.status, 200);
        // GC-230 §020: the envelope line, then the Source block; its rows are the lines between the block
        // header and the line __totalrows.
        const text = await main.text();
        assert.equal(readAnswer(text)[1].length, 1);
        const rows = text.split('\n').slice(2, -2).map(line => JSON.parse(line));
        const byTag = Object.fromEntries(rows.map(([, , tag, value, attributes]) => [tag, {value, attributes}]));
        assert.equal(byTag.div.attributes.datapath, 'person');
        assert.equal(byTag.label.value, 'Name');
        assert.equal(byTag.input.attributes.value, '^.name');
        assert.equal(byTag.input.attributes.live, true);
        assert.equal(byTag.p.value, '^.greeting');
        assert.equal(byTag.dataFormula.attributes.func, 'greeting');
        assert.equal(byTag.dataFormula.attributes.name, '^.name');
        assert.equal(byTag.dataSetter.attributes.value, 'Ada');
        const logic = await fetch(app.url + '/index_aux.js');
        assert.equal(logic.status, 200);
        assert.match(await logic.text(), /export class Logic/);
        assert.equal((await fetch(app.url + '/index.css')).status, 200);
    } finally { await app.close(); }
});
