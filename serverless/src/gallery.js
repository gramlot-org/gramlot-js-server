/** The gallery of @gramlot/gramlot-examples as a static directory (GE-010 §025). */
import {copyFile, mkdir, mkdtemp, rm, symlink, writeFile} from 'node:fs/promises';
import {existsSync, readdirSync, readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {tmpdir} from 'node:os';
import {dirname, join, posix, sep} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {buildDirectory, checkRoute} from './build-directory.js';
import {Bag} from '@gramlot/gramlot';
import {GramlotServer} from '@gramlot/gramlot/gramlot-server';
import {MultiFramePage} from '@gramlot/gramlot/page';

const require = createRequire(import.meta.url);

/** buildGallery and the gallery folder of @gramlot/gramlot-examples, an optional peer dependency. */
async function examplesPackage() {
    try {
        const {buildGallery, galleryCatalogs} = await import('@gramlot/gramlot-examples');
        return {buildGallery, galleryCatalogs,
            gallery: dirname(fileURLToPath(import.meta.resolve('@gramlot/gramlot-examples/gallery/gallery-page.js')))};
    } catch (error) {
        if (error.code === 'ERR_MODULE_NOT_FOUND' && error.message.includes('@gramlot/gramlot-examples')) {
            throw new Error('The gallery needs @gramlot/gramlot-examples: npm install @gramlot/gramlot-examples');
        }
        throw error;
    }
}

/** The catalogue of this package, as a [catalog.json, pages folder] pair, when it exists. */
function packageCatalog() {
    const folder = fileURLToPath(new URL('../gallery/', import.meta.url));
    const catalog = join(folder, 'catalog.json');
    return existsSync(catalog) ? [[catalog, join(folder, 'pages')]] : [];
}

/** The node_modules folder that holds the @gramlot/gramlot of this package. A staged page links
 * it, so the page resolves the same core installation as the exporter. */
function coreModules() {
    const folder = require.resolve.paths('@gramlot/gramlot').find(path => existsSync(join(path, '@gramlot/gramlot')));
    if (!folder) throw new Error('@gramlot/gramlot is not installed');
    return folder;
}

const quote = JSON.stringify;
const read = file => readFileSync(file, 'utf8');
const optional = file => existsSync(file) ? read(file) : null;
const moduleAt = path => import(pathToFileURL(path).href);
const fileUrl = url => url.replace(/^[^?#]+/, '$&/index.html');

/** Navigation URLs, Markdown links and the initial selection use the same relative addresses. */
function localNavigation(bag) {
    for (const node of bag.traverse()) {
        if (node.attr.url) node.setAttr({url: fileUrl(node.attr.url)});
    }
    return bag;
}

async function stageGallery({gallery, stage, pages, route, catalogs, model, title}) {
    const {catalogNavigation, lessonLinks, lessonUrl} = await moduleAt(join(gallery, 'catalog-navigation.js'));
    const {GalleryPage} = await moduleAt(join(gallery, 'gallery-page.js'));
    const url = path => fileUrl(lessonUrl(path));
    const navigation = new Bag();
    const overviews = new Bag();
    const paths = new Set();
    const cards = new Map();
    for (const family of model.families) {
        for (const example of family.examples) cards.set(example.key, example);
    }
    // Match the Worker host before generating either a link or its downloadable bundle.
    const host = new GramlotServer({uploadsEnabled:true});
    const routes = {};
    for (const [key, route] of Object.entries(model.routes)) {
        const {url: address, page} = route;
        if (!address || address === 'pages/index') continue;
        const {Page} = await moduleAt(page);
        if (!host.supportsPage(Page)) continue;
        routes[key] = route;
        paths.add(address.slice('pages/'.length) + '.js');
    }
    const available = [...paths].map(path => path.slice(0, -3));
    const markdown = new Map();
    for (const [catalog, folder] of catalogs) {
        const branch = localNavigation(catalogNavigation(catalog, available, folder));
        for (const node of branch.getNodes()) navigation.setItem(node.label, node.value, {...node.attr});
        for (const file of readdirSync(folder, {recursive:true})) {
            const key = file.split(sep).join('/');
            if (key.endsWith('/00-index.md')) markdown.set(key, join(folder, file));
        }
    }
    const links = (key, text) => lessonLinks(key, text, name => paths.has(name) || markdown.has(name), url);
    for (const [file, source] of markdown) {
        const key = file.slice(0, -3);
        overviews.setItem(key, links(key, read(source)));
    }
    const index = join(stage, route + '.js');
    pages[route] = index;
    await writeFile(index, `import {Bag} from '@gramlot/gramlot/page';
import {GalleryIndexPage} from ${quote(join(gallery, 'gallery-index-page.js'))};
export class Page extends GalleryIndexPage {
    static css = ['/gallery/tree-inset.css', ...GalleryIndexPage.css];
    static title = ${quote(title)};
    static navigation = Bag.fromTytx(${quote(navigation.toTytx())});
    static indexUrl = ${quote(url('00-index'))};
}
`);
    await writeFile(join(stage, route + '_aux.js'), `import ${quote(join(gallery, 'gallery_index_page.js'))};
export {IndexLogic as Logic} from '@gramlot/gramlot/page';\n`);
    for (const [key, {page, url: address}] of Object.entries(routes)) {
        if (!address || address === 'pages/index') continue;
        const path = address.slice('pages/'.length);
        const target = route + '/' + path;
        checkRoute(target);
        if (Object.hasOwn(pages, target)) throw new Error(`Duplicate gallery route: ${target}`);
        const stem = page.slice(0, -3);
        const resources = {path, data:optional(stem + '_data.tytx')};
        if (path === '00-index') resources.overviews = overviews.toTytx();
        else if (!path.endsWith('/00-index')) {
            const card = optional(stem + '.json');
            resources.card = card === null ? cards.get(key) : JSON.parse(card);
            const texts = new Bag();
            const explanation = optional(stem + '.md');
            if (explanation !== null) texts.setItem('explanation', links(path, explanation));
            for (const [caption, suffix] of GalleryPage.codeFiles) {
                const text = optional(stem + suffix);
                if (text !== null) texts.setItem(caption.toLowerCase(), text);
            }
            resources.texts = texts.toTytx();
        }
        const {Page} = await moduleAt(page);
        const plain = !(Page.prototype instanceof GalleryPage);
        const urls = Page.galleryUrls && Object.fromEntries(Object.keys(Page.galleryUrls).map(id =>
            [id, posix.relative(target, route + '/' + routes[id].url.slice('pages/'.length) + '/index.html')]));
        const out = join(stage, target);
        await mkdir(dirname(out), {recursive:true});
        await writeFile(out + '.js', `import {Page as Example} from ${quote(page)};
${plain ? 'import {embeddedLesson} from ' + quote(join(gallery, 'gallery-worker.js')) + ';' : ''}
export class Page extends ${plain ? 'embeddedLesson(Example)' : 'Example'} {
    static lesson = ${quote(resources)};
    ${Page.galleryTarget ? 'static galleryHref = ' + quote(posix.relative(target,
        (Page.galleryTarget === 'gallery' ? 'pages' : Page.galleryTarget) + '/index.html')) + ';' : ''}
    static css = ['/gallery/tree-inset.css', '/gallery/gallery.css', ...Example.css];
    ${urls ? 'static galleryUrls = ' + quote(urls) + ';' : ''}
}
`);
        const aux = stem + '_aux.js';
        const companion = existsSync(aux) ? `export * from ${quote(aux)};` : '';
        await writeFile(out + '_aux.js', `import ${quote(join(gallery, 'gallery_page.js'))};\n${companion}\n`);
        if (existsSync(stem + '.css')) await copyFile(stem + '.css', out + '.css');
        pages[target] = out + '.js';
    }
}

/** One directory with shared runtime assets, one index per catalogue and one Worker per lesson. */
export async function buildStaticGallery({output, catalogs = []}) {
    const {buildGallery, galleryCatalogs, gallery} = await examplesPackage();
    const root = dirname(gallery);
    const stage = await mkdtemp(join(tmpdir(), 'gramlot-static-gallery-'));
    try {
        await symlink(coreModules(), join(stage, 'node_modules'), 'dir');
        const all = [...packageCatalog(), ...catalogs];
        const [common, extra] = galleryCatalogs(all);
        const base = buildGallery({catalogs: all});
        const pages = {index: join(stage, 'index.js')};
        const entries = [];
        const groups = [['pages','Base','home',[common, ...extra],base]];
        if (common[0] === join(root, 'catalog.json')) {
            for (const [route, title, icon] of [['tutorial_gallery','Tutorial','play'], ['chart_gallery','Chart','chart'],
                ['documentation_gallery','Documentation','book']]) {
                const pair = [join(root, route, 'catalog.json'), join(root, route, 'pages')];
                groups.push([route, title, icon, [pair], buildGallery({catalogs:[pair]})]);
            }
        }
        for (const [route, title, icon, dirs, model] of groups) {
            await stageGallery({gallery, stage, pages, route, catalogs:dirs, model, title});
            entries.push({caption:title, icon, url:route + '/index.html'});
        }
        await writeFile(pages.index, `import {GalleryStart} from ${quote(join(gallery,'gallery-start.js'))};
export class Page extends GalleryStart {
    static galleries = ${quote(entries)};
    static installable = true;
    static appIcon = 'assets/branding/app-icon.png';
}
`);
        const frame = dirname(fileURLToPath(MultiFramePage.module_url));
        await writeFile(join(stage, 'index_aux.js'), `import ${quote(join(frame,'multi_frame_page.js'))};\n`);
        await copyFile(join(frame, 'multi_frame_page.css'), join(stage, 'index.css'));
        const assets = Object.entries(base.assets)
            .filter(([url]) => url.startsWith('/gramlot/collections/') || url.startsWith('/assets/branding/'))
            .map(([url, {file}]) => ({source:file, target:url.slice(1)}));
        for (const name of ['gallery.css', 'tree-inset.css']) {
            assets.push({source:join(gallery, name), target:'gallery/' + name});
        }
        return await buildDirectory({pages, output, assets, collections:base.collections});
    } finally {
        await rm(stage, {recursive:true, force:true});
    }
}
