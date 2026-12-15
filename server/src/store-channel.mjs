/** Shared Node and Bun WebSocket transport for the Gramlot PageStore protocol. */
import {fromTytx, toTytx} from '@gramlot/gramlot';
import {PageExpired} from '@gramlot/gramlot/server';
import {ENVELOPE_KEY, isAnswer} from '@gramlot/gramlot/documents';
import {Site} from './application.mjs';

const MAX_PENDING = 256;
const requiredText = (value, name) => {
    if (typeof value !== 'string' || !value) throw new TypeError(`Missing ${name}`);
    return value;
};

// A listening host owns upgrades. A standalone fetch handler has no socket.
export function enableChannels(handler) {
    for (const app of handler instanceof Site ? handler.applications : [handler]) {
        app.gramlotServer.websocketUrl = '/gramlot/store';
    }
}

export async function authorize(handler, request) {
    const url = new URL(request.url);
    const app = handler instanceof Site ? handler.applicationOf(url.pathname) : handler;
    const server = app.gramlotServer;
    if (request.method !== 'GET' || request.headers.get('origin') !== url.origin ||
        url.pathname !== app.mountPath + server.websocketUrl || url.searchParams.size !== 1) {
        throw new Error('Invalid store upgrade');
    }
    const primary = requiredText(url.searchParams.get('pageId'), 'page ID');
    const owner = await app._dispatch.ownerOf(request);
    server.pageStore(primary, {owner});
    return {primary, server, owner};
}

// GC-230 §020: routing changes only the envelope. Never decode or rebuild Bag blocks.
export function withPageId(wire, pageId) {
    if (!isAnswer(wire)) return toTytx({...fromTytx(wire), pageId});
    const newline = wire.indexOf('\n');
    const header = JSON.parse(newline < 0 ? wire : wire.slice(0, newline));
    header[ENVELOPE_KEY].pageId = pageId;
    return JSON.stringify(header) + (newline < 0 ? '' : wire.slice(newline));
}

export function connect(socket, {primary, server, owner}, onError) {
    const pages = new Map();
    let pendingCalls = 0;
    const deliver = (pageId, wire) => {
        if (socket.readyState === 1) socket.send(withPageId(wire, pageId));
    };
    const closed = pageId => deliver(pageId, toTytx({op:'closed'}));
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
            for (const binder of binders) Promise.resolve(store.unsubscribe(binder)).catch(onError);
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
        // The core does not interrupt an executing endpoint. Suppress its late reply.
        const call = new AbortController();
        calls.set(id, call);
        pendingCalls++;
        server.call(wire, {owner}).then(answer => {
            if (!call.signal.aborted) deliver(pageId, answer);
        }).catch(() => { if (!call.signal.aborted) socket.close(1008); }).finally(() => {
            pendingCalls--;
            calls.delete(id);
        });
    }
    async function receive(wire) {
        if (typeof wire !== 'string') throw new TypeError('PageStore expects a text message');
        server.pageStore(primary, {owner});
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
            closed(pageId);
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
                try { await dispatch(); } catch (error) { onError(error); }
            }
        } else {
            const id = requiredText(message.binderId, 'binder ID');
            if (message.op === 'subscribe') {
                page.binders.add(id);
                await page.store.subscribe(id, message.path, answer => deliver(pageId, answer));
            } else if (!page.binders.has(id)) {
                throw new Error('Unknown subscription');
            } else if (message.op === 'unsubscribe') {
                page.binders.delete(id);
                await page.store.unsubscribe(id);
            } else if (message.op === 'change') {
                await page.store.change(id, message);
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
                closed(id);
            }
        }
    }, Math.min(2_147_483_647, Math.max(1, server.pageTtl * 500)));
    keepAlive.unref();
    return {
        message(wire) {
            if (socket.readyState !== 1) return;
            receive(wire).catch(() => { if (socket.readyState === 1) socket.close(1008); });
        },
        dispose() {
            clearInterval(keepAlive);
            for (const id of pages.keys()) release(id, true);
        },
    };
}
