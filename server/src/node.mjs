/** Reusable Node HTTP bridge for the Gramlot server protocol (GC-230). */
import {WebSocketServer} from 'ws';
import {authorize, connect, enableChannels} from './store-channel.mjs';
import {createServer} from 'node:http';
import {isIP} from 'node:net';
import {Readable} from 'node:stream';
import {Application, Site, createApplication, createSite, siteApplications} from './application.mjs';

export {Application, Site, createApplication, createSite, siteApplications};

// Only the immediate TCP peer can attest to the external scheme.
// Host and Origin must still be the original browser values.
function upgradeOrigin(request, trustedProxy) {
    let scheme = 'http';
    if (trustedProxy !== undefined && request.socket.remoteAddress === trustedProxy) {
        const values = request.headersDistinct['x-forwarded-proto'];
        if (values !== undefined) {
            if (values.length !== 1 || !['http', 'https'].includes(values[0])) {
                throw new Error('Invalid forwarded protocol');
            }
            scheme = values[0];
        }
    }
    return new URL(scheme + '://' + request.headers.host).origin;
}

/** Serve `handler` (an `Application` or a `Site`) with `node:http`. */
async function listen(handler, {hostname, port, onError}) {
    const trustedProxy = process.env.GRAMLOT_TRUSTED_PROXY;
    if (trustedProxy !== undefined && !isIP(trustedProxy)) {
        throw new TypeError('GRAMLOT_TRUSTED_PROXY must be a single IP address');
    }
    const server = createServer(async (incoming, outgoing) => {
        try {
            const init = {method: incoming.method, headers: incoming.headers};
            if (!['GET', 'HEAD'].includes(incoming.method)) {
                init.body = Readable.toWeb(incoming);
                init.duplex = 'half';
            }
            const request = new Request(new URL(incoming.url, 'http://localhost'), init);
            const response = await handler.fetch(request);
            outgoing.writeHead(response.status, Object.fromEntries(response.headers));
            outgoing.end(incoming.method === 'HEAD' ? undefined : Buffer.from(await response.arrayBuffer()));
        } catch (error) {
            onError(error);
            if (!outgoing.headersSent) outgoing.writeHead(500, {'Content-Type': 'text/plain'});
            outgoing.end('Internal server error');
        }
    });
    enableChannels(handler);
    const sockets = new WebSocketServer({noServer:true});
    const pending = new Set();
    let closing = false;
    server.on('upgrade', async (incoming, socket, head) => {
        socket.on('error', () => socket.destroy());
        if (closing) return socket.destroy();
        pending.add(socket);
        try {
            const origin = upgradeOrigin(incoming, trustedProxy);
            const url = new URL(incoming.url, origin);
            if (url.origin !== origin) throw new Error('Invalid upgrade origin');
            const context = await authorize(handler, new Request(url, {headers:incoming.headers, method:incoming.method}));
            if (closing || socket.destroyed) return;
            sockets.handleUpgrade(incoming, socket, head, client => {
                client.on('error', () => client.terminate());
                try {
                    const channel = connect(client, context, onError);
                    client.on('message', (bytes, binary) => channel.message(binary ? bytes : bytes.toString()));
                    client.once('close', channel.dispose);
                } catch { client.close(1008); }
            });
        } catch {
            socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
        } finally { pending.delete(socket); }
    });
    await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, hostname, () => { server.off('error', reject); resolve(); });
    });
    return {
        server, url: `http://${hostname}:${server.address().port}`,
        async close() {
            closing = true;
            for (const socket of pending) socket.destroy();
            for (const client of sockets.clients) client.terminate();
            await new Promise(resolve => sockets.close(resolve));
            await handler.shutdown();
            await new Promise((resolve, reject) => {
                server.close(error => error ? reject(error) : resolve());
                server.closeAllConnections();
            });
        },
    };
}

/** Serve one application. `appClass` is a subclass of `Application`; the other options are those of
 * `Application`, with `pages`. */
export async function startServer({hostname = '127.0.0.1', port = 0, onError = console.error,
                                   appClass = Application, pages, ...options} = {}) {
    const application = await new appClass(pages, options).initialize();
    return {application, gramlotServer: application.gramlotServer, ...await listen(application, {hostname, port, onError})};
}

/** Serve the site of `applications`: the declarations of `siteApplications`. */
export async function startSite(applications, {hostname = '127.0.0.1', port = 0, onError = console.error} = {}) {
    const site = await createSite(applications);
    return {site, ...await listen(site, {hostname, port, onError})};
}
