/** Reusable Node HTTP bridge for the Gramlot server protocol (GC-230). */
import {createServer} from 'node:http';
import {Readable} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import {createDispatch} from './fetch.mjs';
import {storeChannel} from './store-channel.mjs';

export async function startServer({hostname = '127.0.0.1', port = 0, websocket = false, onError = console.error, ...options} = {}) {
    const dispatch = await createDispatch(options);
    if (websocket) dispatch.server.websocketUrl = '/gramlot/store';
    const channel = websocket ? storeChannel(dispatch, onError) : null;
    const server = createServer(async (incoming, outgoing) => {
        try {
            const init = {method: incoming.method, headers: incoming.headers};
            if (!['GET', 'HEAD'].includes(incoming.method)) {
                init.body = Readable.toWeb(incoming);
                init.duplex = 'half';
            }
            const request = new Request(new URL(incoming.url, 'http://localhost'), init);
            const response = await dispatch.fetch(request);
            // An early refusal can leave request bytes queued on this socket.
            if (init.body && !incoming.readableEnded) outgoing.shouldKeepAlive = false;
            outgoing.writeHead(response.status, Object.fromEntries(response.headers));
            if (incoming.method === 'HEAD' || !response.body) outgoing.end();
            else await pipeline(Readable.fromWeb(response.body), outgoing);
        } catch (error) {
            onError(error);
            if (outgoing.headersSent) outgoing.destroy();
            else { outgoing.writeHead(500, {'Content-Type':'text/plain'}); outgoing.end('Internal server error'); }
        }
    });
    if (channel) server.on('upgrade', channel.upgrade);
    await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, hostname, () => { server.off('error', reject); resolve(); });
    });
    return {
        gramlotServer: dispatch.server, server, url: `http://${hostname}:${server.address().port}`,
        async close() {
            if (channel) await channel.close();
            dispatch.server.closeAll();
            await new Promise((resolve, reject) => {
                server.close(error => error ? reject(error) : resolve());
                server.closeAllConnections();
            });
        },
    };
}
