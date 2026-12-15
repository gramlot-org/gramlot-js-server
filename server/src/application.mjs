/** The application and the site of the Node.js and Bun adapter.
 * The Python counterparts are `Adapter` and `site_applications` of gramlot_py_server/base.py and
 * `Application`, `Site`, `create_application` and `create_site` of gramlot_py_server/uvicorn.py. */
import {UnsupportedDb} from '@gramlot/gramlot/page';
import {GramlotFileServer} from '@gramlot/gramlot/server';
import {createDispatch} from './fetch.mjs';
import {Storage} from './storage.mjs';

/**
 * The server of one pages folder. The HTTP rules are those of `createDispatch`.
 *
 * The application is the `application` of its pages: `page.application` gives the application and
 * `page.storage` gives `storage`. Each application has `code`: the name of the application in its site,
 * or `null` for an application with no site. See `siteApplications`.
 *
 * `options` are those of `createDispatch`: `server`, `ownerForRequest`, `contentSecurityPolicy`, `assets`
 * and the options of `GramlotFileServer`. A subclass adds its own options and removes them before `super`.
 */
export class Application {
    constructor(pages, {db = new UnsupportedDb(), databases = {}, code = null, mountPath = '', server = null, ownerForRequest = null,
                        contentSecurityPolicy = null, assets = {}, ...options} = {}) {
        const trimmed = mountPath.replace(/^\/+|\/+$/g, '');
        this._mountPath = trimmed ? `/${trimmed}` : '';
        this.code = code;
        this.db = db;
        this.databases = new Map(Object.entries(databases));
        this.contentSecurityPolicy = contentSecurityPolicy;
        this.assets = {...assets};
        this.ownerForRequest = ownerForRequest;
        this.gramlotServer = server ?? new GramlotFileServer(pages, options);
        this.gramlotServer.application = this;
        this._storage = null;
        this._dispatch = null;
    }

    get dbCapabilities() { return this.db.capabilities; }
    get asyncDb() { return this.db; }

    getDb(name) {
        if (!this.databases.has(name)) throw new RangeError(`Unknown database: ${name}`);
        return this.databases.get(name);
    }

    getAsyncDb(name) { return this.getDb(name); }

    /** The mount prefix: `/<segments>`, or `''` at the root. */
    get mountPath() { return this._mountPath; }

    /** The storage of the application: local folders with a name, added with `addMount`.
     * A page reaches it as `this.storage`: `this.storage.node('lessons:notes.md').readText()`. */
    get storage() { return this._storage ??= new Storage(); }

    /** Verify the collections and read the runtime files. Python `Adapter.__init__` does this work;
     * JavaScript reads the files with `await`, so `createApplication` calls this method after `new`. */
    async initialize() {
        this._dispatch = await createDispatch({server: this.gramlotServer, mountPath: this.mountPath,
            ownerForRequest: this.ownerForRequest, contentSecurityPolicy: this.contentSecurityPolicy,
            assets: this.assets});
        return this;
    }

    /** Answer `request` with a `Response`. The JavaScript form of Python `Adapter.handle`. */
    fetch(request) { return this._dispatch.fetch(request); }

    /** Forget every registered page: the host calls it when it stops. */
    shutdown() { this.gramlotServer.closeAll(); }
}

/**
 * Several `Application` in one process, each below its `mountPath`.
 *
 * `applications` are in the order of `siteApplications`: the longest mount first. A request goes to the
 * first application whose mount is the start of its path. A path below no mount goes to the last
 * application, which answers 404.
 */
export class Site {
    constructor(applications) { this.applications = [...applications]; }

    /** The application that serves the request path `path`. */
    applicationOf(path) {
        for (const application of this.applications) {
            const mount = application.mountPath;
            if (!mount || path === mount || path.startsWith(`${mount}/`)) return application;
        }
        return this.applications.at(-1);
    }

    fetch(request) { return this.applicationOf(new URL(request.url).pathname).fetch(request); }

    async shutdown() { await Promise.all(this.applications.map(application => application.shutdown())); }
}

/**
 * Build the applications of a site from their declarations; return them, the longest mount first.
 *
 * A site is several applications in one process, each with its pages folder and its mount. A
 * declaration is an object with these keys:
 *
 * - `code`: the name of the application in the site;
 * - `pages`: the pages folder;
 * - `mount`: the prefix of the URLs of the application. `''` is the site root. Without `mount` the
 *   prefix is the `code`;
 * - `appClass`: a subclass of `adapterClass`. Without it the application is an `adapterClass`.
 *
 * Each other key is an option of the application.
 */
export async function siteApplications(applications, adapterClass) {
    const built = [];
    for (const declaration of applications) {
        const {code, mount = null, appClass = adapterClass, pages, ...options} = declaration;
        if (appClass !== adapterClass && !(appClass?.prototype instanceof adapterClass)) {
            throw new TypeError(`The appClass of '${code}' must be a subclass of ${adapterClass.name}`);
        }
        built.push(await new appClass(pages, {code, mountPath: mount ?? code, ...options}).initialize());
    }
    const mounts = built.map(application => application.mountPath);
    for (const mount of mounts) {
        if (mounts.filter(other => other === mount).length > 1) {
            throw new RangeError(`More than one application has the mount '${mount || '/'}'`);
        }
    }
    return built.sort((first, second) => second.mountPath.length - first.mountPath.length);
}

/** Create the application of `pages`; `options` are those of `Application`. */
export function createApplication(pages, options = {}) { return new Application(pages, options).initialize(); }

/** Create the site of `applications`: the declarations of `siteApplications`. `appClass` is a subclass
 * of `Application`. */
export async function createSite(applications) { return new Site(await siteApplications(applications, Application)); }
