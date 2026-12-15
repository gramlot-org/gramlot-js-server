/** Reusable Bun bridge; no Python worker and no Node HTTP server. */
import {authorize, connect, enableChannels} from './store-channel.mjs';
import {Application, Site, createApplication, createSite, siteApplications} from './application.mjs';

export {Application, Site, createApplication, createSite, siteApplications};

/** Serve `handler` (an `Application` or a `Site`) with `Bun.serve`. */
function listen(handler, {hostname, port, onError}) {
    enableChannels(handler);
    const channels = new Set();
    let closing = false;
    const server = Bun.serve({hostname, port,
        async fetch(request, host) {
            if (request.headers.get('upgrade')?.toLowerCase() !== 'websocket') return handler.fetch(request);
            try {
                const context = await authorize(handler, request);
                if (!closing && host.upgrade(request, {data:{context}})) return;
            } catch { /* Deny invalid upgrades without disclosing page ownership. */ }
            return new Response('Forbidden', {status:403});
        },
        websocket: {
            idleTimeout:0,
            closeOnBackpressureLimit:true,
            open(socket) {
                try {
                    socket.data.channel = connect(socket, socket.data.context, onError);
                    channels.add(socket);
                } catch { socket.close(1008); }
            },
            message(socket, message) { socket.data.channel?.message(message); },
            close(socket) {
                if (channels.delete(socket)) socket.data.channel.dispose();
            },
        },
        error(error) { onError(error); return new Response('Internal server error', {status: 500}); },
    });
    return {server, url: `http://${hostname}:${server.port}`,
        async close() {
            closing = true;
            for (const socket of channels) socket.data.channel.dispose();
            channels.clear();
            await handler.shutdown();
            await server.stop(true);
        },
    };
}

/** Serve one application. `appClass` is a subclass of `Application`; the other options are those of
 * `Application`, with `pages`. */
export async function startServer({hostname = '127.0.0.1', port = 0, onError = console.error,
                                   appClass = Application, pages, ...options} = {}) {
    if (!globalThis.Bun?.serve) throw new Error('The Bun host requires Bun');
    const application = await new appClass(pages, options).initialize();
    return {application, gramlotServer: application.gramlotServer, ...listen(application, {hostname, port, onError})};
}

/** Serve the site of `applications`: the declarations of `siteApplications`. */
export async function startSite(applications, {hostname = '127.0.0.1', port = 0, onError = console.error} = {}) {
    if (!globalThis.Bun?.serve) throw new Error('The Bun host requires Bun');
    const site = await createSite(applications);
    return {site, ...listen(site, {hostname, port, onError})};
}
