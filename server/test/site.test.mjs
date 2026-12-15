/** The application, its storage and the site: several applications in one process.
 * Mirror of tests/site_checks.py, tests/storage_checks.py and the site tests of tests/test_base.py of
 * gramlot-py-server. */
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir, mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {toTytx} from '@genrojs/tytx';
import {readAnswer} from '@gramlot/gramlot/documents';
const {Application, Site, createApplication, createSite, siteApplications, startServer, startSite} =
    await import(globalThis.Bun ? '../src/bun.mjs' : '../src/node.mjs');

const PAGE_MODULE = import.meta.resolve('@gramlot/gramlot/page');

const sitePage = title => `import {Page as BasePage} from ${JSON.stringify(PAGE_MODULE)};
export class Page extends BasePage {
    static title = ${JSON.stringify(title)};
    main(root) { root.h1(${JSON.stringify(title)}); }
    application_code() { return this.application.code; }
    note() { return this.storage.node('notes:note.md').readText(); }
}
Page.registerEndpoint('application_code');
Page.registerEndpoint('note');
`;

const STORAGE_PAGE = `import {Page as BasePage} from ${JSON.stringify(PAGE_MODULE)};
export class Page extends BasePage {
    main(root) { root.h1('Storage'); }
    note() { return this.storage.node('lessons:notes/first.md').readText(); }
    save({text = null} = {}) {
        this.storage.node('lessons:notes/first.md').writeText(text);
        return this.storage.node('lessons:notes/first.md').exists();
    }
    is_application() { return this.application.constructor.name; }
}
for (const name of ['note', 'save', 'is_application']) Page.registerEndpoint(name);
`;

// The URLs that the test reads, in order, and the answer to each: the status and the title or the redirect.
const SITE_GETS = [
    ['/', 200, 'start'], ['/other', 200, 'start other'],
    ['/gallery/', 200, 'gallery'], ['/gallery/other', 200, 'gallery other'],
    ['/gallery/tutorial/', 200, 'tutorial'], ['/gallery/tutorial/other', 200, 'tutorial other'],
    ['/gallery', 301, '/gallery/'], ['/gallery/tutorial', 301, '/gallery/tutorial/'],
    ['/missing', 404, null], ['/gallery/missing', 404, null], ['/gallery/tutorial/missing', 404, null],
];
// The index page of each application: the URL and the code of the application.
const SITE_INDEXES = [['/', 'start'], ['/gallery/', 'gallery'], ['/gallery/tutorial/', 'tutorial']];

class Labelled extends Application {
    constructor(pages, {label, ...options}) {
        super(pages, options);
        this.label = label;
    }
}

async function temporary(t) {
    const folder = await mkdtemp(join(tmpdir(), 'gramlot-site-'));
    t.after(() => rm(folder, {recursive: true, force: true}));
    return folder;
}

/** Write the pages of a site of three applications; return their declarations. */
async function siteDeclarations(folder) {
    for (const code of ['start', 'gallery', 'tutorial']) {
        await mkdir(join(folder, code));
        await writeFile(join(folder, code, 'index.js'), sitePage(code));
        await writeFile(join(folder, code, 'other.js'), sitePage(`${code} other`));
    }
    return [
        {code: 'start', mount: '', pages: join(folder, 'start')},
        {code: 'gallery', pages: join(folder, 'gallery')},
        {code: 'tutorial', mount: 'gallery/tutorial', pages: join(folder, 'tutorial'), appClass: Labelled, label: 'first steps'},
    ];
}

const config = html => JSON.parse(html.match(/new PageBootstrap\((.*)\)\.run\(\)/s)[1]).config;

async function call(url, cookie, pageId, name, params = {}) {
    const response = await fetch(url, {method: 'POST', headers: {'content-type': 'application/json', cookie},
        body: toTytx({id: 'r1', pageId, contentType: 'data', name, params})});
    assert.equal(response.status, 200);
    const [envelope, blocks] = readAnswer(await response.text());
    assert.deepEqual(blocks, []);
    return envelope.value;
}

test('siteApplications builds the applications with the longest mount first', async t => {
    const folder = await temporary(t);
    const built = await siteApplications([
        {code: 'start', mount: '', pages: folder, pageTtl: 60},
        {code: 'gallery', pages: folder},
        {code: 'tutorial', mount: '/gallery/tutorial/', pages: folder, appClass: Labelled, label: 'x'},
    ], Application);
    assert.deepEqual(built.map(application => [application.code, application.mountPath]),
        [['tutorial', '/gallery/tutorial'], ['gallery', '/gallery'], ['start', '']]);
    assert.ok(built[0].constructor === Labelled && built[0].label === 'x');
    assert.ok(built[1].constructor === Application && built[2].constructor === Application);
    assert.notEqual(built[0].storage, built[1].storage);
    assert.equal(built[0].storage, built[0].storage);
    assert.equal(built[0].gramlotServer.application, built[0]);
});

test('siteApplications refuses a mount of two applications and a class that is not an application', async t => {
    const folder = await temporary(t);
    await assert.rejects(siteApplications([{code: 'gallery', pages: folder},
        {code: 'other', mount: 'gallery', pages: folder}], Application),
        {name: 'RangeError', message: "More than one application has the mount '/gallery'"});
    await assert.rejects(siteApplications([{code: 'a', mount: '', pages: folder},
        {code: 'b', mount: '/', pages: folder}], Application),
        {name: 'RangeError', message: "More than one application has the mount '/'"});
    await assert.rejects(siteApplications([{code: 'gallery', pages: folder, appClass: Site}], Application),
        {name: 'TypeError', message: "The appClass of 'gallery' must be a subclass of Application"});
});

test('a site serves each application below its mount; a page reads the code and the storage of its application', async t => {
    const folder = await temporary(t);
    const app = await startSite(await siteDeclarations(folder));
    t.after(() => app.close());
    const applications = app.site.applications;
    assert.deepEqual(applications.map(application => [application.code, application.mountPath]),
        [['tutorial', '/gallery/tutorial'], ['gallery', '/gallery'], ['start', '']]);
    assert.ok(applications.every(application => application instanceof Application));
    assert.ok(applications[0].label === 'first steps' && applications[1].constructor === Application);
    for (const application of applications) {
        const notes = join(folder, `notes-${application.code}`);
        await mkdir(notes);
        await writeFile(join(notes, 'note.md'), `note of ${application.code}`);
        application.storage.addMount({name: 'notes', protocol: 'local', base_path: notes});
    }
    const pages = new Map();
    for (const [url, status, expected] of SITE_GETS) {
        const response = await fetch(app.url + url, {redirect: 'manual'});
        const text = await response.text();
        assert.equal(response.status, status, url);
        if (status === 200) {
            assert.equal(text.match(/<title>(.*?)<\/title>/)[1], expected, url);
            pages.set(url, {text, cookie: response.headers.getSetCookie()[0].split(';')[0]});
        }
        if (status === 301) assert.equal(response.headers.get('location'), expected, url);
    }
    for (const [url, code] of SITE_INDEXES) {
        const {text, cookie} = pages.get(url);
        const {pageId, rpcUrl} = config(text);
        assert.equal(rpcUrl, `${url}gramlot/rpc`);
        assert.equal(await call(app.url + rpcUrl, cookie, pageId, 'application_code'), code);
        assert.equal(await call(app.url + rpcUrl, cookie, pageId, 'note'), `note of ${code}`);
    }
    assert.equal(app.site.applicationOf('/gallery/tutorial/x'), applications[0]);
    assert.equal(app.site.applicationOf('/gallery'), applications[1]);
    assert.equal(app.site.applicationOf('/other'), applications[2]);
});

test('a page reads and writes a file with the storage of its application', async t => {
    const folder = await temporary(t);
    const pages = join(folder, 'pages'), lessons = join(folder, 'lessons');
    await mkdir(join(lessons, 'notes'), {recursive: true});
    await mkdir(pages);
    await writeFile(join(pages, 'index.js'), STORAGE_PAGE);
    await writeFile(join(lessons, 'notes', 'first.md'), 'first note');
    const app = await startServer({pages});
    t.after(() => app.close());
    assert.ok(app.application instanceof Application && app.application.code === null);
    assert.equal(app.gramlotServer, app.application.gramlotServer);
    app.application.storage.addMount({name: 'lessons', protocol: 'local', base_path: lessons});
    const opened = await fetch(app.url + '/');
    const cookie = opened.headers.getSetCookie()[0].split(';')[0];
    const {pageId, rpcUrl} = config(await opened.text());
    const values = [];
    for (const [name, params] of [['is_application', {}], ['note', {}], ['save', {text: 'second note'}], ['note', {}]]) {
        values.push(await call(app.url + rpcUrl, cookie, pageId, name, params));
    }
    assert.deepEqual(values, ['Application', 'first note', true, 'second note']);
    assert.equal(await readFile(join(lessons, 'notes', 'first.md'), 'utf8'), 'second note');
});

test('startServer takes a subclass of Application; createApplication and createSite give objects with fetch', async t => {
    const folder = await temporary(t);
    await writeFile(join(folder, 'index.js'), sitePage('start'));
    const app = await startServer({pages: folder, appClass: Labelled, label: 'one', code: 'start'});
    t.after(() => app.close());
    assert.ok(app.application.constructor === Labelled && app.application.label === 'one' && app.application.code === 'start');
    const application = await createApplication(folder, {mountPath: 'app'});
    assert.equal((await application.fetch(new Request('http://localhost/app'))).status, 301);
    assert.equal((await application.fetch(new Request('http://localhost/app/'))).status, 200);
    application.shutdown();
    const site = await createSite([{code: 'app', pages: folder}]);
    assert.ok(site instanceof Site);
    assert.equal((await site.fetch(new Request('http://localhost/app/'))).status, 200);
    assert.equal((await site.fetch(new Request('http://localhost/elsewhere'))).status, 404);
    site.shutdown();
});

test('the inspector of the core is served beside the runtime', async t => {
    const folder = await temporary(t);
    await writeFile(join(folder, 'index.js'), sitePage('start'));
    const app = await startServer({pages: folder});
    t.after(() => app.close());
    const url = app.url + app.gramlotServer.inspectorUrl;
    const first = await fetch(url);
    assert.equal(first.status, 200);
    assert.match(first.headers.get('content-type'), /javascript/);
    assert.equal(first.headers.get('cache-control'), 'no-cache');
    assert.ok((await first.text()).length > 1000);
    const again = await fetch(url, {headers: {'if-none-match': first.headers.get('etag')}});
    assert.equal(again.status, 304);
    assert.equal((await fetch(url, {method: 'POST'})).status, 405);
});

test('each application checks the requirements of a page against its own services', async t => {
    const {DbPage} = await import('@gramlot/gramlot/db');
    const {AsqueelDb, AsqueelPage} = await import('../src/db/asqueel.mjs');
    const db = new AsqueelDb({});
    const stopped = [];
    class Service extends Application {
        async shutdown() {
            await super.shutdown();
            await new Promise(resolve => setTimeout(resolve, 5));
            stopped.push(this.code);
        }
    }
    const folder = await mkdtemp(join(tmpdir(), 'gramlot-services-'));
    t.after(() => rm(folder, {recursive:true, force:true}));
    const site = await createSite([
        {code:'public', pages:folder},
        {code:'invoices', pages:folder, appClass:Service, db, databases:{reports:db}},
    ]);
    const first = site.applicationOf('/public/');
    const second = site.applicationOf('/invoices/');
    try {
        for (const Page of [DbPage, AsqueelPage]) {
            assert.equal(first.gramlotServer.supportsPage(Page), false);
            assert.equal(second.gramlotServer.supportsPage(Page), true);
        }
        assert.equal(second.asyncDb, db);
        assert.equal(second.getDb('reports'), db);
        assert.equal(second.getAsyncDb('reports'), db);
        assert.throws(() => first.getDb('reports'), /Unknown database/);
        assert.throws(() => first.db.pkey('invc.state'), /unsupported/);
    } finally {
        await site.shutdown();
    }
    assert.deepEqual(stopped, ['invoices']);
});
