import test from 'node:test';
import assert from 'node:assert/strict';
import {on, once} from 'node:events';
import {fromTytx, toTytx} from '@gramlot/gramlot';
import {GramlotServer} from '@gramlot/gramlot/server';
import {Bag, Page, PageStore} from '@gramlot/gramlot/page';
import {WebSocket} from 'ws';
import {withPageId} from '../src/store-channel.mjs';
import {writeAnswer, readAnswer, isAnswer} from '@gramlot/gramlot/documents';
const {startServer, startSite} = await import(globalThis.Bun ? '../src/bun.mjs' : '../src/node.mjs');

class Store extends PageStore {
    main(root) {
        this.data.setItem('quantity', 2);
        root.dataController({func:'setQuantity', subscribe_set_quantity:true});
    }
    setQuantity(node, {value}) { this.data.setItem('quantity', value); }
}
class Order extends Page {
    main(root) { root.h1('Order'); }
    echo({value}) { return value; }
}
Order.registerEndpoint('echo');
class Server extends GramlotServer {
    async resolvePage() { return Order; }
    async resolvePageStore() { return Store; }
    async resolveResources() { return {css:[], js:[]}; }
}
async function open(app, cookie) {
    const response = await fetch(app.url + '/app/', {headers:cookie ? {cookie} : {}});
    const html = await response.text();
    const {config} = JSON.parse(html.match(/new PageBootstrap\((.*)\)\.run\(\)/s)[1]);
    assert.equal(config.websocketUrl, '/app/gramlot/store');
    return {id:config.pageId, cookie:response.headers.get('set-cookie').split(';')[0]};
}
function socketFor(app, page, options = {}) {
    return new WebSocket(app.url.replace('http:', 'ws:') + '/app/gramlot/store?pageId=' + page.id,
        {headers:{Origin:app.url, ...(page.cookie ? {Cookie:page.cookie} : {}), ...options}});
}
test('store upgrades require the origin, owner and mounted route of the page', {timeout:15000}, async t => {
    const server = new Server();
    const app = await startServer({server, mountPath:'/app'});
    t.after(() => app.close());
    const first = await open(app);
    const other = await open(app);
    const denied = [
        () => socketFor(app, first, {Origin:'http://other.invalid'}),
        () => socketFor(app, first, {Origin:app.url.replace('http:', 'https:'), 'X-Forwarded-Proto':'https'}),
        () => socketFor(app, first, {Origin:'https://other.invalid', 'X-Forwarded-Proto':'https',
            'X-Forwarded-Host':'other.invalid', Forwarded:'host=other.invalid;proto=https'}),
        () => socketFor(app, first, {Cookie:other.cookie}),
        () => new WebSocket(app.url.replace('http:', 'ws:') + '/gramlot/store?pageId=' + first.id,
            {headers:{Origin:app.url,Cookie:first.cookie}}),
    ];
    for (const connect of denied) {
        const ws = connect();
        ws.on('error', () => {});
        await assert.rejects(once(ws, 'open'), error => /403|Expected 101 status code/.test(error.message));
    }
    assert(server.pages.has(first.id));
});
test('closing the server releases an attached family authenticated by ownerForRequest', {timeout:15000}, async () => {
    const server = new Server();
    const app = await startServer({server, mountPath:'/app',
        ownerForRequest:request => request.headers.get('x-owner')});
    try {
        async function member() {
            const response = await fetch(app.url + '/app/', {headers:{'x-owner':'alice'}});
            assert.equal(response.headers.get('set-cookie'), null);
            const html = await response.text();
            return JSON.parse(html.match(/new PageBootstrap\((.*)\)\.run\(\)/s)[1]).config.pageId;
        }
        const parent = await member();
        const child = await member();
        const socket = socketFor(app, {id:parent}, {'x-owner':'alice'});
        await once(socket, 'open');
        const answer = once(socket, 'message');
        socket.send(toTytx({op:'attach', pageId:child}));
        socket.send(toTytx({op:'subscribe', pageId:child, binderId:'qty', path:'quantity'}));
        assert.equal(fromTytx((await answer)[0].toString()).value, 2);
    } finally {
        await app.close();
    }
    assert.equal(server.pages.size, 0);
});
test('the store channel multiplexes binders, RPC and owned page publications until detach or close', {timeout:15000}, async t => {
    class TerminalServer extends Server {
        get capabilities() { return []; }
    }
    const server = new TerminalServer();
    const app = await startServer({server, mountPath:'/app'});
    t.after(() => app.close());
    const first = await open(app);
    const second = await open(app, first.cookie);
    const remote = await open(app);
    const socket = socketFor(app, first);
    await once(socket, 'open');
    const messages = on(socket, 'message');
    const receive = async () => {
        const wire = (await messages.next()).value[0].toString();
        return isAnswer(wire) ? readAnswer(wire)[0] : fromTytx(wire);
    };
    const send = (page, message) => socket.send(toTytx({pageId:page.id, ...message}));
    send(second, {op:'attach'});
    send(second, {op:'subscribe', binderId:'one', path:'quantity'});
    assert.equal((await receive()).value, 2);
    send(second, {op:'subscribe', binderId:'two', path:'quantity'});
    assert.equal((await receive()).value, 2);
    send(second, {op:'change', binderId:'one', evt:'upd_value', path:'', value:5, attr:{}});
    const delta = await receive();
    assert.equal(delta.binderId, 'two');
    assert.equal(delta.value, 5);
    send(second, {op:'unsubscribe', binderId:'one'});
    send(first, {id:'echo', contentType:'data', name:'echo', params:{value:'live'}});
    assert.equal((await receive()).value, 'live');
    send(first, {op:'publish', id:'own', targetPageId:second.id, topic:'set_quantity', payload:{value:9}});
    const accepted = await receive();
    assert.equal(accepted.id, 'own');
    assert.equal(accepted.value, 'ok');
    const update = await receive();
    assert.equal(update.pageId, second.id);
    assert.equal(update.value, 9);
    send(first, {op:'publish', id:'foreign', targetPageId:remote.id, topic:'set_quantity', payload:{value:7}});
    assert.ok((await receive()).error);
    const closedPage = await fetch(app.url + '/app/gramlot/close', {
        method:'POST', headers:{cookie:first.cookie, 'content-type':'application/json'},
        body:JSON.stringify({pageId:second.id}),
    });
    assert.equal(closedPage.status, 200);
    send(second, {op:'unsubscribe', binderId:'two'});
    assert.deepEqual(await receive(), {op:'closed', pageId:second.id});
    send(second, {op:'detach'});
    send(first, {id:'done', contentType:'data', name:'echo', params:{value:'done'}});
    assert.equal((await receive()).value, 'done');
    assert(!server.pages.has(second.id));
    const closed = once(socket, 'close');
    socket.close();
    await closed;
    for (let i=0; i<100 && server.pages.has(first.id); i++) await new Promise(resolve => setTimeout(resolve, 10));
    assert(!server.pages.has(first.id));
    assert(server.pages.has(remote.id));
});

test('routing retains typed envelope values and the exact Bag blocks', () => {
    const wire = writeAnswer({id:'r', value:new Date('2026-01-21T10:00:00Z')}, [new Bag({a:'è'}), new Bag({b:2})]);
    const routed = withPageId(wire, 'child');
    assert.equal(routed.slice(routed.indexOf('\n')), wire.slice(wire.indexOf('\n')));
    assert.deepEqual(readAnswer(routed)[0], {...readAnswer(wire)[0], pageId:'child'});
});

test('a mounted site reconnects a store and can reuse its binder ID', {timeout:15000}, async t => {
    const server = new Server();
    const app = await startSite([{code:'app', server}, {code:'root', mount:'', server:new Server()}]);
    t.after(() => app.close());
    const page = await open(app);
    for (let attempt=0; attempt<2; attempt++) {
        const socket = socketFor(app, page);
        await once(socket, 'open');
        const answer = once(socket, 'message');
        socket.send(toTytx({op:'subscribe', pageId:page.id, binderId:'qty', path:'quantity'}));
        assert.equal(fromTytx((await answer)[0].toString()).value, 2);
        const closed = once(socket, 'close');
        socket.close();
        await closed;
        const record = server.pages.get(page.id);
        for (let i=0; i<100 && record.send; i++) await new Promise(resolve => setTimeout(resolve, 10));
        assert.equal(record.send, undefined);
    }
});

test('Node trusts one forwarded scheme only from the configured socket peer',
    {skip:!!globalThis.Bun, timeout:15000}, async t => {
    const previous = process.env.GRAMLOT_TRUSTED_PROXY;
    async function listenWith(proxy) {
        try {
            if (proxy === undefined) delete process.env.GRAMLOT_TRUSTED_PROXY;
            else process.env.GRAMLOT_TRUSTED_PROXY = proxy;
            const app = await startSite([{code:'app', server:new Server()}]);
            t.after(() => app.close());
            return app;
        } finally {
            if (previous === undefined) delete process.env.GRAMLOT_TRUSTED_PROXY;
            else process.env.GRAMLOT_TRUSTED_PROXY = previous;
        }
    }
    for (const proxy of ['localhost', '127.0.0.1,10.0.0.1', '127.0.0.0/8', '']) {
        await assert.rejects(listenWith(proxy), /GRAMLOT_TRUSTED_PROXY/);
    }
    const forwarded = {'X-Forwarded-Proto':'https'};
    async function denied(app, page, headers) {
        const ws = socketFor(app, page, headers);
        await assert.rejects(once(ws, 'open'), /403/);
    }
    for (const proxy of [undefined, '192.0.2.1']) {
        const app = await listenWith(proxy);
        const page = await open(app);
        await denied(app, page, {...forwarded, Origin:app.url.replace('http:', 'https:'),
            'X-Forwarded-For':'192.0.2.1', 'X-Real-IP':'192.0.2.1'});
    }
    const app = await listenWith('127.0.0.1');
    const page = await open(app);
    const Origin = app.url.replace('http:', 'https:');
    await denied(app, page, {Origin});
    await denied(app, page, forwarded); // Old proxy rewrites Origin to HTTP.
    await denied(app, page, {...forwarded, Origin:'https://other.invalid', 'X-Forwarded-Host':'other.invalid'});
    await denied(app, page, {...forwarded, Origin, Cookie:(await open(app)).cookie});
    for (const scheme of ['http', 'https,http', 'wss', ['https','https']]) {
        await denied(app, page, {Origin, 'X-Forwarded-Proto':scheme});
    }
    const socket = socketFor(app, page, {...forwarded, Origin});
    await once(socket, 'open');
    const reply = once(socket, 'message');
    socket.send(toTytx({pageId:page.id, op:'subscribe', binderId:'qty', path:'quantity'}));
    assert.equal(fromTytx((await reply)[0].toString()).value, 2);
    const closed = once(socket, 'close');
    socket.close();
    await closed;
});
