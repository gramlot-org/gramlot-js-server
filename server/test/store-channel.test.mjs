import test from 'node:test';
import assert from 'node:assert/strict';
import {on, once} from 'node:events';
import {fromTytx, toTytx} from '@gramlot/gramlot';
import {GramlotServer} from '@gramlot/gramlot/server';
import {Page, PageStore} from '@gramlot/gramlot/page';
import {WebSocket} from 'ws';
import {startServer} from '../src/node.mjs';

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
        {origin: app.url, headers: {Cookie:page.cookie}, ...options});
}
test('Node store upgrades require the origin, owner and mounted route of the page', {timeout:15000}, async t => {
    const server = new Server();
    const app = await startServer({server, websocket:true, mountPath:'/app'});
    t.after(() => app.close());
    const first = await open(app);
    const other = await open(app);
    const denied = [
        () => socketFor(app, first, {origin:'http://other.invalid'}),
        () => socketFor(app, first, {headers:{Cookie:other.cookie}}),
        () => new WebSocket(app.url.replace('http:', 'ws:') + '/gramlot/store?pageId=' + first.id,
            {origin:app.url, headers:{Cookie:first.cookie}}),
    ];
    for (const connect of denied) {
        const ws = connect();
        const [error] = await once(ws, 'error');
        assert.match(error.message, /403/);
    }
    assert(server.pages.has(first.id));
});
test('closing the Node server releases an attached family authenticated by ownerForRequest', {timeout:15000}, async () => {
    const server = new Server();
    const app = await startServer({server, websocket:true, mountPath:'/app',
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
        const socket = socketFor(app, {id:parent}, {headers:{'x-owner':'alice'}});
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
test('the Node store channel multiplexes binders, RPC and owned page publications until detach or close', {timeout:15000}, async t => {
    const server = new Server();
    const app = await startServer({server, websocket:true, mountPath:'/app'});
    t.after(() => app.close());
    const first = await open(app);
    const second = await open(app, first.cookie);
    const remote = await open(app);
    const acceptedConnection = once(app.server, 'connection');
    const socket = socketFor(app, first);
    await once(socket, 'open');
    const [connection] = await acceptedConnection;
    const messages = on(socket, 'message');
    const receive = async () => fromTytx((await messages.next()).value[0].toString());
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
    const closed = once(connection, 'close');
    socket.close();
    await closed;
    assert(!server.pages.has(first.id));
    assert(server.pages.has(remote.id));
});
