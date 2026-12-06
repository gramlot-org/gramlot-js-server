/** Reusable Node HTTP bridge for the Gramlot server protocol (GC-230). */
import {createServer} from 'node:http';
import {Readable} from 'node:stream';
import {Application, Site, createApplication, createSite, siteApplications} from './application.mjs';

export {Application, Site, createApplication, createSite, siteApplications};

/** Serve `handler` (an `Application` or a `Site`) with `node:http`. */
async function listen(handler, {hostname, port, onError}) {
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
    await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, hostname, () => { server.off('error', reject); resolve(); });
    });
    return {
        server, url: `http://${hostname}:${server.address().port}`,
        async close() {
            handler.shutdown();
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
