/** The gallery of @gramlot/gramlot-examples as a static directory (GE-010 §025). */
import {copyFile, mkdir, mkdtemp, readFile, rm, symlink, writeFile} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import {createRequire} from 'node:module';
import {tmpdir} from 'node:os';
import {basename, dirname, join} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {buildDirectory} from './build-directory.js';

const require = createRequire(import.meta.url);

/** buildGallery and the gallery folder of @gramlot/gramlot-examples, an optional peer dependency. */
async function examplesPackage() {
    try {
        return {otherSourceVersions: (await import('@gramlot/gramlot-examples/gallery/source-versions.js')).otherSourceVersions,
            resolveSourceFiles: (await import('@gramlot/gramlot-examples')).resolveSourceFiles,
            buildGallery: (await import('@gramlot/gramlot-examples')).buildGallery,
            navigationDirectory: (await import('@gramlot/gramlot-examples')).navigationDirectory,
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

/** Export the gallery to output: the common families, the catalogue of this package and catalogs
 * ([catalog.json, pages folder] pairs). Each example is the route <key>/; index is the gallery. */
export async function buildStaticGallery({output, catalogs = []}) {
    const {buildGallery, navigationDirectory, gallery, otherSourceVersions, resolveSourceFiles} = await examplesPackage();
    const all = [...packageCatalog(), ...catalogs];
    const {families, routes, assets} = buildGallery({catalogs: all});
    const stage = await mkdtemp(join(tmpdir(), 'gramlot-static-gallery-'));
    try {
        await symlink(coreModules(), join(stage, 'node_modules'), 'dir');
        const read = file => readFile(file, 'utf8');
        const content = [];
        for (const {key, title, path, examples, sourceRoot} of families) {
            content.push({key, title, readme: await read(join(path, 'README.md')), examples: await Promise.all(
                examples.map(async ({key, title, description, folder, sourceFiles}) => {
                    const {page, logic, url} = routes[key];
                    const helpers = sourceFiles ? resolveSourceFiles(sourceRoot, sourceFiles) : [];
                    // The page module shows its own Logic; only a companion NN_name_aux.js is shown apart.
                    return {key, title, description, folder, frameUrl: `${url}/index.html`, readme: await read(join(path, `${folder}.md`)),
                        otherSources:otherSourceVersions(join(path, folder), 'JavaScript', helpers),
                        sourceFiles:await Promise.all(helpers.filter(file => file.endsWith('.js')).map(async file => ({
                            name:basename(file), content:await read(file)}))),
                        source: await read(page), logic: logic && logic !== page ? await read(logic) : null};
                }))});
        }
        const directories = {};
        const collect = directory => {
            const bag = navigationDirectory(directory, all);
            for (const node of bag.getNodes()) {
                if (node.attr.url) node.setAttr({url: `${node.attr.url}/index.html`});
                if (node.attr.directory !== undefined) collect(node.attr.directory);
            }
            directories[directory] = bag.toTytx();
        };
        collect('');
        await writeFile(join(stage, 'index_aux.js'), `export {Logic} from ${JSON.stringify(join(gallery, 'dist/gallery.js'))};\n`);
        await writeFile(join(stage, 'index.js'), `import {Bag} from '@gramlot/gramlot';
import {GalleryPage} from ${JSON.stringify(join(gallery, 'gallery-page.js'))};
import {collections} from ${JSON.stringify(join(gallery, 'collections.js'))};
const directories = ${JSON.stringify(directories)};
export class Page extends GalleryPage {
    static gramlots = collections;
    static get navigation() {
        const navigation = Bag.fromTytx(directories['']);
        navigation.setItem('features', null, {title:'Features', key:'features', category:false});
        return navigation;
    }
    navigation_section({directory}) { return Bag.fromTytx(directories[directory]); }
    static logoUrl = 'assets/branding/svg/gramlot-horizontal-primary.svg';
    static introductionUrl = 'pages/00-index/index.html';
    static families = ${JSON.stringify(content)};
}
Page.registerEndpoint('navigation_section');
`);
        const pages = {index: join(stage, 'index.js')};
        for (const [routeKey, {page, data, stylesheet, logic, presentation, url:key}] of Object.entries(routes)) {
            if (routeKey === 'index') continue;
            const relativeRoot = '../'.repeat(key.split('/').length);
            const galleryUrls = Object.fromEntries(Object.keys(routes).filter(route => route !== 'index')
                .map(route => [route, `${relativeRoot}${routes[route].url}/index.html`]));
            await mkdir(dirname(join(stage, `${key}.js`)), {recursive:true});
            await writeFile(join(stage, `${key}.js`), `import {Page as Example} from ${JSON.stringify(page)};
import {collections} from ${JSON.stringify(join(gallery, 'collections.js'))};
export class Page extends Example {
    static gramlots = collections;
    static galleryUrls = ${JSON.stringify(galleryUrls)};
    async main(root, ...args) {
        await super.main(${presentation === 'content' ? "root.main({class: 'example-page stack'})" : 'root'}, ...args);
        root.script({src: ${JSON.stringify(relativeRoot + 'gallery/dist/frame.js')}});
    }
}
`);
            if (data) await copyFile(data, join(stage, `${key}_data.tytx`));
            if (stylesheet) await copyFile(stylesheet, join(stage, `${key}.css`));
            // The window bundles the companion by its Logic export. `export *` would keep the page module and its
            // imports in the bundle, and a page may import names the window core lacks: only a logic module that
            // exports Logic gets a companion (an example without Logic has none).
            if (logic && 'Logic' in await import(pathToFileURL(logic).href)) {
                await writeFile(join(stage, `${key}_aux.js`), `export {Logic} from ${JSON.stringify(logic)};\n`);
            }
            pages[key] = join(stage, `${key}.js`);
        }
        // The theme comes from the core through Page.css; the example sources stay in the gallery page.
        const copied = Object.entries(assets)
            .filter(([url]) => url === '/gallery/gallery.css' || url.startsWith('/gallery/dist/') || url.startsWith('/gramlot/collections/') || url.startsWith('/assets/branding/'))
            .map(([url, {file}]) => ({source: file, target: url.slice(1)}));
        return await buildDirectory({pages, output, assets: copied});
    } finally {
        await rm(stage, {recursive: true, force: true});
    }
}
