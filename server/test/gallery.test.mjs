/** Serve the installed lessons directly, as the gramlot-gallery command does. */
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import {toTytx} from '@gramlot/gramlot';
import {readAnswer} from '@gramlot/gramlot/documents';
import {galleryApplicationClass} from '@gramlot/gramlot-examples/gallery/gallery-application.js';

const {Application, startSite} = await import(globalThis.Bun ? '../src/bun.mjs' : '../src/node.mjs');
const pages = fileURLToPath(new URL('./pages/', import.meta.resolve('@gramlot/gramlot-examples')));
const lesson = '00-html_svg/01-html_basics/01-hello_world';

test('a gallery uses the installed folder for both execution and the Code view', async t => {
    const source = await readFile(join(pages, lesson+'.js'), 'utf8');
    const app = await startSite([{code:'gallery', pages, appClass:galleryApplicationClass(Application)}]);
    t.after(() => app.close());
    const gallery = app.site.applicationOf('/gallery/');
    assert.equal(gallery.storage.node('gallery:'+lesson+'.js').readText(), source);
    assert.equal((await fetch(app.url+'/gallery/')).status, 200);
    const opened = await fetch(app.url+'/gallery/'+lesson);
    assert.equal(opened.status, 200);
    const cookie = opened.headers.get('set-cookie').split(';')[0];
    const {config, resources} = JSON.parse((await opened.text()).match(/new PageBootstrap\((.*)\)\.run\(\)/s)[1]);
    assert.equal(config.rpcUrl, '/gallery/gramlot/rpc');
    assert.equal(config.websocketUrl, '/gallery/gramlot/store');
    for (const {url} of resources.collections) {
        const response = await fetch(app.url+url);
        assert.equal(response.status, 200, url);
        assert.match(response.headers.get('cache-control'), /immutable/);
        await response.arrayBuffer();
    }
    const result = await fetch(app.url+config.rpcUrl, {method:'POST', headers:{cookie,'content-type':'application/json'},
        body:toTytx({id:'open', pageId:config.pageId, contentType:'source', name:'main', params:{}})});
    const wire = await result.text();
    assert.equal(readAnswer(wire)[0].error, undefined);
    assert.match(wire,/Hello, Gramlot!/);
    assert.equal(await readFile(join(pages, lesson+'.js'), 'utf8'), source);
});

test('the gallery serves real companions and no generated wrapper', async t => {
    const app = await startSite([{code:'gallery', pages, appClass:galleryApplicationClass(Application)}]);
    t.after(() => app.close());
    const path = '03-controllers/01-logic/03-named_logic_aux.js';
    const response = await fetch(app.url+'/gallery/'+path);
    assert.match(response.headers.get('content-type'), /javascript/);
    assert.equal(await response.text(), await readFile(join(pages,path),'utf8'));
    assert.equal((await fetch(app.url+'/gallery/'+lesson+'_aux.js')).status,404);
    assert.equal((await fetch(app.url+'/gallery/02-binding/02-editing/03-forms.css')).status,200);
});
