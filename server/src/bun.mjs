/** Reusable Bun bridge; no Python worker and no Node HTTP server. */
import {Application, Site, createApplication, createSite, siteApplications} from './application.mjs';

export {Application, Site, createApplication, createSite, siteApplications};

/** Serve `handler` (an `Application` or a `Site`) with `Bun.serve`. */
function listen(handler, {hostname, port, onError}) {
    const server = Bun.serve({hostname, port, fetch: request => handler.fetch(request),
        error(error) { onError(error); return new Response('Internal server error', {status: 500}); },
    });
    return {server, url: `http://${hostname}:${server.port}`,
        async close() { handler.shutdown(); await server.stop(true); },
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
