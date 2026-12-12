/** The Node WebSocket transport for the Gramlot PageStore protocol. */
import {fromTytx, toTytx} from '@gramlot/gramlot';
import {PageExpired} from '@gramlot/gramlot/server';
import {WebSocket, WebSocketServer} from 'ws';

const MAX_PENDING = 256;
const requiredText = (value, name) => {
    if (typeof value !== 'string' || !value) throw new TypeError(`Missing ${name}`);
    return value;
};

function connect(socket, primary, server, owner, onError) {
    const pages = new Map();
    let pendingWrites = 0;
    let pendingCalls = 0;
    const send = (pageId, message) => {
        if (socket.readyState !== WebSocket.OPEN) return;
        if (pendingWrites >= MAX_PENDING) {
            socket.close(1011);
            return;
        }
        pendingWrites++;
        socket.send(toTytx({...message, pageId}), error => {
            pendingWrites--;
            if (error) socket.terminate();
        });
    };
    const deliver = (pageId, wire) => send(pageId, fromTytx(wire));
    function attach(pageId) {
        const store = server.pageStore(pageId, {owner});
        server.connectPageChannel(pageId, wire => deliver(pageId, wire), {owner});
        pages.set(pageId, {store, binders:new Set(), calls:new Map()});
    }
    function release(pageId, disconnect = false) {
        const {binders, calls, store} = pages.get(pageId);
        pages.delete(pageId);
        for (const call of calls.values()) call.abort();
        if (disconnect && server.capabilities.includes('pageStoreReconnect')) {
            for (const binder of binders) store.unsubscribe(binder);
            server.disconnectPageChannel(pageId, {owner});
        } else {
            server.closePage(pageId, {owner});
        }
    }
    function rpc(pageId, calls, message, wire) {
        const id = requiredText(message.id, 'RPC ID');
        if (message.op === 'cancel') {
            calls.get(id)?.abort();
            return;
        }
        if (Object.hasOwn(message, 'op') || calls.has(id) || pendingCalls >= MAX_PENDING) {
            throw new Error('Invalid or duplicate RPC call');
        }
        const call = new AbortController();
        calls.set(id, call);
        pendingCalls++;
        server.call(wire, {owner, signal:call.signal}).then(answer => {
            if (!call.signal.aborted) deliver(pageId, answer);
        }).catch(() => socket.close(1008)).finally(() => {
            pendingCalls--;
            calls.delete(id);
        });
    }
    function receive(bytes, binary) {
        if (binary) throw new TypeError('PageStore expects a text message');
        server.pageStore(primary, {owner});
        const wire = bytes.toString();
        const message = fromTytx(wire);
        const pageId = requiredText(message?.pageId, 'page ID');
        if (message.op === 'attach') {
            attach(pageId);
            return;
        }
        const page = pages.get(pageId);
        if (!page) throw new Error('Page is not attached to this channel');
        if (message.op === 'detach') {
            if (pageId === primary) throw new Error('Cannot detach the primary page');
            release(pageId);
            return;
        }
        try {
            server.pageStore(pageId, {owner});
        } catch (error) {
            if (!(error instanceof PageExpired) || pageId === primary) throw error;
            // The HTTP close beacon can precede the child's final binder message and detach.
            send(pageId, {op:'closed'});
            return;
        }
        if (message.op === undefined || message.op === 'cancel') {
            rpc(pageId, page.calls, message, wire);
        } else if (message.op === 'publish') {
            const id = requiredText(message.id, 'publication ID');
            if (page.calls.has(id)) throw new Error('Duplicate publication ID');
            const [answer, dispatch] = server.preparePublish(wire, {owner});
            deliver(pageId, answer);
            if (dispatch) {
                try { dispatch(); } catch (error) { onError(error); }
            }
        } else {
            const id = requiredText(message.binderId, 'binder ID');
            if (message.op === 'subscribe') {
                page.store.subscribe(id, message.path, answer => deliver(pageId, answer));
                page.binders.add(id);
            } else if (!page.binders.has(id)) {
                throw new Error('Unknown subscription');
            } else if (message.op === 'unsubscribe') {
                page.store.unsubscribe(id);
                page.binders.delete(id);
            } else if (message.op === 'change') {
                page.store.change(id, message);
            } else {
                throw new Error('Unknown store operation');
            }
        }
    }
    attach(primary);
    const keepAlive = setInterval(() => {
        for (const id of pages.keys()) {
            try { server.pageStore(id, {owner}); } catch {
                if (id === primary) { socket.close(1008); break; }
                send(id, {op:'closed'});
            }
        }
    }, Math.min(2_147_483_647, Math.max(1, server.pageTtl * 500)));
    keepAlive.unref();
    socket.on('message', (bytes, binary) => {
        if (socket.readyState !== WebSocket.OPEN) return;
        try { receive(bytes, binary); } catch { socket.close(1008); }
    });
    socket.on('error', () => socket.terminate());
    socket.once('close', () => {
        clearInterval(keepAlive);
        for (const id of pages.keys()) release(id, true);
    });
}

/** Authorise the HTTP upgrade with the same owner resolver as HTTP RPC and page close. */
export function storeChannel(dispatch, onError) {
    const sockets = new WebSocketServer({noServer:true});
    let closing = false;
    return {
        async upgrade(request, socket, head) {
            socket.on('error', () => socket.destroy());
            try {
                const scheme = request.socket.encrypted ? 'https' : 'http';
                const origin = new URL(`${scheme}://${request.headers.host}`).origin;
                const url = new URL(request.url, origin);
                if (url.origin !== origin || request.headers.origin !== origin ||
                    url.pathname !== dispatch.prefix + dispatch.server.websocketUrl ||
                    url.searchParams.size !== 1) throw new Error('Invalid store upgrade');
                const id = requiredText(url.searchParams.get('pageId'), 'page ID');
                const owner = await dispatch.ownerOf(new Request(url, {headers:request.headers}));
                dispatch.server.pageStore(id, {owner});
                if (closing || socket.destroyed) { socket.destroy(); return; }
                sockets.handleUpgrade(request, socket, head, client => {
                    try { connect(client, id, dispatch.server, owner, onError); }
                    catch { client.close(1008); }
                });
            } catch {
                socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
            }
        },
        close() {
            closing = true;
            for (const socket of sockets.clients) socket.terminate();
            return new Promise(resolve => sockets.close(resolve));
        },
    };
}
