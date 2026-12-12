import {Worker} from 'node:worker_threads';
import test from 'node:test';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import {mkdir, mkdtemp, writeFile, readFile, rm, stat} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import {createRequire} from 'node:module';
import {join, dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {buildDirectory, folderPages} from '../src/build-directory.js';
import {HOSTED_ICON_WEIGHTS, collectionBuildId} from '@gramlot/gramlot';
import {GramlotServer} from '@gramlot/gramlot/server';
const standard = new GramlotServer().collections;
// The inspector and libraries load on demand after the route has started.
const lazyModules = ['@gramlot/gramlot/tools/inspector', ...Object.values(new GramlotServer().libraryModules(standard))];

const root = fileURLToPath(new URL('../', import.meta.url));

async function fixture(t) {
    const folder = await mkdtemp(join(root, 'tests/.directory-'));
    t.after(() => rm(folder, {recursive: true, force: true}));
    const page = join(folder, 'page.js');
    await writeFile(page, `import {Page as BasePage} from '@gramlot/gramlot/page';
export class Page extends BasePage {
    main(root) { if (typeof WorkerGlobalScope === 'undefined') throw new Error('main runs only in the Worker'); root.h1('Directory page'); }
}`);
    return {folder, page, output: join(folder, 'dist')};
}

test('exports two static routes, one runtime, Worker bundles, and only listed assets', async t => {
    const {folder, page, output} = await fixture(t);
    const asset = join(folder, 'theme.css');
    await writeFile(asset, 'body { color: navy; }');
    await writeFile(join(folder, 'unlisted.css'), 'not copied');
    const result = await buildDirectory({
        pages: {index: page, e01: page}, output,
        assets: [{source: asset, target: 'themes/base/theme.css'}],
    });
    assert.equal(result.output, output);
    assert.deepEqual(result.routes, ['e01', 'index']);
    for (const [route, path, prefix] of [['index', join(output, 'index.html'), './'], ['e01', join(output, 'e01/index.html'), '../']]) {
        const html = await readFile(path, 'utf8');
        assert.match(html, /<!doctype html><html/);
        assert.match(html, /id="gramlot-root"/);
        assert.doesNotMatch(html, /http-equiv="Content-Security-Policy"/);
        assert.ok(html.includes(`src="${prefix}assets/standalone.js"`));
        assert.ok(html.includes(`src="${prefix}assets/workers/${route}.js"`));
        assert.doesNotMatch(html, /workerUrl:/);
        const worker = await readFile(join(output, 'assets/workers', `${route}.js`), 'utf8');
        assert.match(worker, /Directory page/);
        assert.match(worker, /URL.createObjectURL\(new Blob/);
        assert.match(worker, /URL.revokeObjectURL\(url\)/);
        assert.match(worker, /GramlotStandalone.mount\(\{workerUrl, modules, assetRoot: /);
        assert.ok(worker.includes(`assetRoot: new URL("${route === 'index' ? './' : '../'}", document.baseURI).href`));
    }
    assert.ok((await stat(join(output, 'assets/standalone.js'))).size > 0);
    assert.ok((await stat(join(output, 'assets/runtime-notices.json'))).size > 0);
    assert.equal(await readFile(join(output, 'themes/base/theme.css'), 'utf8'), 'body { color: navy; }');
    await assert.rejects(stat(join(output, 'unlisted.css')), {code: 'ENOENT'});
    // The base theme of the page, which the Worker names as its first CSS URL, is copied beside the pages.
    const base = createRequire(import.meta.url).resolve('@gramlot/gramlot/themes/gramlot-base/theme.css');
    assert.equal(await readFile(join(output, 'themes/gramlot-base/theme.css'), 'utf8'), await readFile(base, 'utf8'));
});

test('every hosted icon and its weights reach setHostedIconAssets as data: URLs before the page mounts', async t => {
    const {page, output} = await fixture(t);
    await buildDirectory({pages: {index: page}, output});
    const html = await readFile(join(output, 'index.html'), 'utf8');
    const order = ['assets/standalone.js', 'assets/icon-assets.js', 'assets/workers/index.js'].map(file => html.indexOf(`src="./${file}"`));
    assert.ok(order.every(index => index > 0) && order[0] < order[1] && order[1] < order[2], order.join());
    const script = await readFile(join(output, 'assets/icon-assets.js'), 'utf8');
    const given = [];
    vm.runInNewContext(script, {document: 'the document', GramlotStandalone: {setHostedIconAssets: (...args) => given.push(args)}});
    assert.equal(given.length, 1);
    const [document, assets] = given[0];
    assert.equal(document, 'the document');
    const folder = dirname(createRequire(import.meta.url).resolve('@gramlot/gramlot/themes/gramlot-index/phosphor/names.json'));
    const names = Object.keys(JSON.parse(await readFile(join(folder, 'names.json'), 'utf8')));
    assert.deepEqual(Object.keys(assets), names);
    for (const name of names) {
        assert.deepEqual(Object.keys(assets[name]), HOSTED_ICON_WEIGHTS, name);
        for (const weight of HOSTED_ICON_WEIGHTS) {
            const file = weight === 'regular' ? join(folder, `${name}.svg`) : join(folder, 'weights', `${name}-${weight}.svg`);
            assert.equal(assets[name][weight], 'data:image/svg+xml;base64,' + (await readFile(file)).toString('base64'), `${name} ${weight}`);
        }
    }
});

test('the theme of each page reaches the directory: the base theme, a css_theme, none; an asset keeps its path', async t => {
    const {folder, output} = await fixture(t);
    const themed = async (name, body) => {
        const file = join(folder, `${name}.js`);
        await writeFile(file, `import {Page as BasePage} from '@gramlot/gramlot/page';
export class Page extends BasePage { ${body} main(root) { root.h1('${name}'); } }`);
        return file;
    };
    const resolve = name => createRequire(import.meta.url).resolve(`@gramlot/gramlot/themes/${name}/theme.css`);
    const pages = {index: await themed('index', "static css_theme = 'gramlot-compact';"), bare: await themed('bare', 'static css_theme = false;')};
    await buildDirectory({pages, output});
    assert.equal(await readFile(join(output, 'themes/gramlot-compact/theme.css'), 'utf8'), await readFile(resolve('gramlot-compact'), 'utf8'));
    await assert.rejects(stat(join(output, 'themes/gramlot-base')), {code: 'ENOENT'});
    const own = join(folder, 'own.css');
    await writeFile(own, 'body { margin: 1px; }');
    await buildDirectory({pages: {index: await themed('plain', '')}, output,
        assets: [{source: own, target: 'themes/gramlot-base/theme.css'}]});
    assert.equal(await readFile(join(output, 'themes/gramlot-base/theme.css'), 'utf8'), 'body { margin: 1px; }');
    await assert.rejects(buildDirectory({pages: {index: await themed('wrong', "static css_theme = '../x';")}, output}),
        {name: 'InvalidResourceName'});
});

test('rejects invalid routes, asset traversal and collisions before creating output', async t => {
    const {folder, page, output} = await fixture(t);
    const asset = join(folder, 'file.css');
    await writeFile(asset, 'x');
    await assert.rejects(buildDirectory({pages: {index: page, '../escape': page}, output}), /Invalid route/);
    await assert.rejects(buildDirectory({pages: {e01: page}, output}), /index route/);
    await assert.rejects(buildDirectory({pages: {index: 'page.js'}, output}), /absolute/);
    for (const target of ['../outside.css', '/absolute.css', 'assets/standalone.js', 'assets/workers/e01.js',
        'assets/styles/index.css']) {
        await assert.rejects(buildDirectory({pages: {index: page, e01: page}, output,
            assets: [{source: asset, target}]}), /Invalid asset target|conflicts/);
    }
    await assert.rejects(stat(output), {code: 'ENOENT'});
});

test('failed bundling leaves output absent and existing output is refused', async t => {
    const {folder, output} = await fixture(t);
    const bad = join(folder, 'bad.js');
    await writeFile(bad, 'import fs from "node:fs"; export const Page = fs;');
    await assert.rejects(buildDirectory({pages: {index: bad}, output}));
    await assert.rejects(stat(output), {code: 'ENOENT'});
    await writeFile(output, 'existing');
    await assert.rejects(buildDirectory({pages: {index: bad}, output}), /already exists/);
    assert.equal(await readFile(output, 'utf8'), 'existing');
});

test('a previous export is replaced; any other directory at the output is refused', async t => {
    const {folder, page, output} = await fixture(t);
    await buildDirectory({pages: {index: page, e01: page}, output});
    await buildDirectory({pages: {index: page}, output});
    await assert.rejects(stat(join(output, 'e01')), {code: 'ENOENT'});
    assert.ok((await stat(join(output, 'index.html'))).isFile());
    const other = join(folder, 'other');
    await mkdir(other);
    await writeFile(join(other, 'keep.txt'), 'keep');
    await assert.rejects(buildDirectory({pages: {index: page}, output: other}), /not a previous export/);
    assert.equal(await readFile(join(other, 'keep.txt'), 'utf8'), 'keep');
});

test('a companion beside the page reaches the window bootstrap; a *_aux page is refused', async t => {
    const {folder, output} = await fixture(t);
    const page = join(root, 'tests/fixtures/companion/page.js');
    await buildDirectory({pages: {index: page}, output});
    const bootstrap = await readFile(join(output, 'assets/workers/index.js'), 'utf8');
    assert.ok(bootstrap.includes('"/page_aux.js":'));
    assert.match(bootstrap, /gramlotSentinel/);
    await assert.rejects(buildDirectory({pages: {index: join(root, 'tests/fixtures/companion/page_aux.js')},
        output: join(folder, 'aux')}), /page companion, not a page/);
});

test('the logic of foo_aux.js, foo.css and a core theme reach the directory', async t => {
    const {output} = await fixture(t);
    await buildDirectory({pages: {index: join(root, 'tests/fixtures/page-module/page.js')}, output});
    const bootstrap = await readFile(join(output, 'assets/workers/index.js'), 'utf8');
    assert.ok(bootstrap.includes('"/page_aux.js":'));
    assert.match(bootstrap, /gramlotModuleSentinel/);
    assert.ok(bootstrap.includes('\\"stylesheet\\": \\"/assets/styles/index.css\\"'));
    assert.equal(await readFile(join(output, 'assets/styles/index.css'), 'utf8'), '#pronto { font-weight: 700; }\n');
    const theme = createRequire(import.meta.url).resolve('@gramlot/gramlot/themes/gramlot-base/theme.css');
    assert.equal(await readFile(join(output, 'themes/gramlot-base/theme.css'), 'utf8'), await readFile(theme, 'utf8'));
    // local.css is not an asset of this call: buildDirectory copies only the listed assets.
    await assert.rejects(stat(join(output, 'local.css')), {code: 'ENOENT'});
});

test('a folder: first-level modules are pages, other files are assets, a bad name or a module without Page fails', async t => {
    const {folder} = await fixture(t);
    const site = join(folder, 'site');
    await mkdir(join(site, 'lib'), {recursive: true});
    await mkdir(join(site, 'img'), {recursive: true});
    const page = text => `import {Page as BasePage} from '@gramlot/gramlot/page';
import {label} from './lib/label.js';
export class Page extends BasePage { main(root) { root.h1(label(${JSON.stringify(text)})); } }`;
    await writeFile(join(site, 'index.js'), page('Home'));
    await writeFile(join(site, 'about.js'), page('About'));
    await writeFile(join(site, 'about.css'), 'h1 { color: navy; }');
    await writeFile(join(site, 'lib', 'label.js'), 'export const label = text => text.toUpperCase();');
    await writeFile(join(site, 'img', 'logo.svg'), '<svg/>');
    await writeFile(join(site, '.DS_Store'), 'x');
    const {pages, assets} = await folderPages(site);
    assert.deepEqual(pages, {about: join(site, 'about.js'), index: join(site, 'index.js')});
    assert.deepEqual(assets.map(({target}) => target).sort(), ['about.css', 'img/logo.svg']);
    const output = join(folder, 'dist');
    const stdout = execFileSync(process.execPath, [join(root, 'src/cli.js'), 'build', site, '-o', output], {encoding: 'utf8'});
    assert.match(stdout, /Built .*dist: 2 pages \(about, index\)/);
    assert.match(await readFile(join(output, 'assets/workers/about.js'), 'utf8'), /toUpperCase/);
    assert.equal(await readFile(join(output, 'assets/styles/about.css'), 'utf8'), 'h1 { color: navy; }');
    assert.equal(await readFile(join(output, 'img/logo.svg'), 'utf8'), '<svg/>');
    await assert.rejects(stat(join(output, '.DS_Store')), {code: 'ENOENT'});
    await assert.rejects(stat(join(output, 'lib/label.js')), {code: 'ENOENT'});

    await writeFile(join(site, 'helper.js'), 'export const value = 1;');
    assert.throws(() => execFileSync(process.execPath, [join(root, 'src/cli.js'), 'build', site, '-o', join(folder, 'dist2')],
        {stdio: 'pipe'}), error => /The module exports no class Page: .*helper\.js/.test(error.stderr));
    await rm(join(site, 'helper.js'));
    await writeFile(join(site, 'Chi siamo.js'), page('x'));
    await assert.rejects(folderPages(site), /Page file Chi siamo\.js: a page name starts with a lowercase letter/);
});


test('collection code is shared once across routes and its generated asset is reserved', async t => {
    const {folder,page,output}=await fixture(t);
    const packageRoot=join(folder,'example');
    const files=new Map([
        ['grammar.jsonl',Buffer.from('{}\n')], ['commands.json',Buffer.from('{}')],
        ['assets/index.js',Buffer.from('')],
        ['assets/collection.js',Buffer.from('export default {sentinel:"sharedCompilerBytes"};')],
    ]);
    const metadata={name:'example',grammar:'grammar.jsonl',commands:'commands.json',
        module:'assets/index.js',css:[],dependencies:[],files:[...files.keys()]};
    const buildId=await collectionBuildId(metadata,files);
    files.set('assets/index.js',Buffer.from(`export {default} from "./collection.js";\nexport * from "./collection.js";\nexport const buildId = "${buildId}";\n`));
    await mkdir(join(packageRoot,'assets'),{recursive:true});
    for(const [name,bytes] of files)await writeFile(join(packageRoot,name),bytes);
    const asset=join(packageRoot,'assets/index.js');
    await buildDirectory({pages:{index:page,second:page},output,
        assets:[...files.keys()].map(name=>({source:join(packageRoot,name),target:'components/example/'+name})),
        collections:[{name:'example',grammar:{abstracts:{},elements:{}},module:'/components/example/assets/index.js',buildId,css:[],dependencies:[]}]});
    const shared=await readFile(join(output,'assets/collections.js'),'utf8');
    assert.match(shared,/sharedCompilerBytes/);
    let mounted;
    const context=vm.createContext({URL,Blob,console,document:{baseURI:'https://example.test/'},
        GramlotStandalone:{async mount(config){
            mounted=await Promise.all(Object.entries(config.modules).map(async([key,url])=>[key,await (await fetch(url)).text()]));
            return {};
        }}});
    vm.runInContext(shared,context);
    vm.runInContext(await readFile(join(output,'assets/workers/index.js'),'utf8'),context);
    await new Promise(resolve=>setTimeout(resolve,0));
    assert.deepEqual(mounted.map(([key]) => key), [...standard.map(item=>item.module), '/components/example/assets/index.js', ...lazyModules]);
    const exported = await import('data:text/javascript;base64,' + Buffer.from(mounted.find(([key])=>key==='/components/example/assets/index.js')[1]).toString('base64'));
    assert.deepEqual(exported.default, {sentinel:'sharedCompilerBytes'});

    for(const route of ['index','second']){
        const worker=await readFile(join(output,`assets/workers/${route}.js`),'utf8');
        assert.doesNotMatch(worker,/sharedCompilerBytes/);assert.match(worker,/gramlotCollectionModules/);
        const html=await readFile(join(output,route==='index'?'index.html':'second/index.html'),'utf8');
        assert.ok(html.indexOf('assets/collections.js')<html.indexOf(`assets/workers/${route}.js`));
    }
    await assert.rejects(buildDirectory({pages:{index:page},output,assets:[{source:asset,target:'assets/collections.js'}]}),/conflict|reserved/i);
});

/** Execute the emitted bootstrap and its real Worker, without a DOM or HTTP. */
async function openExport(output, route, baseURI = 'file:///gallery/') {
    let accept;
    const mounted = new Promise(resolve => { accept = resolve; });
    const links = [];
    const context = vm.createContext({URL, Blob, console, document: {baseURI,
        createElement(tag) { assert.equal(tag, 'link'); return {}; }, head: {append(link) { links.push(link); }}},
        GramlotStandalone: {async mount({workerUrl, modules}) {
            const worker = await (await fetch(workerUrl)).text();
            accept({worker, modules: Object.keys(modules)});
            return {};
        }}});
    vm.runInContext(await readFile(join(output, 'assets/collections.js'), 'utf8'), context);
    vm.runInContext(await readFile(join(output, `assets/workers/${route}.js`), 'utf8'), context);
    const {worker, modules} = await mounted;
    const instance = new Worker(`const {parentPort} = require('node:worker_threads');
globalThis.self = {
    addEventListener(name, handler) { parentPort.on('message', data => handler({data})); },
    postMessage(message) { parentPort.postMessage(message); }
};
globalThis.WorkerGlobalScope = class {};
${worker}`, {eval:true});
    let result;
    try {
        result = await new Promise((resolve, reject) => {
            instance.once('error', reject);
            instance.once('message', resolve);
            instance.postMessage({id:'open', open:true});
        });
    } finally { await instance.terminate(); }
    assert.equal(result.error, undefined, JSON.stringify(result.error));
    return {modules, resources: result.open.resources, links};
}

test('directory discovers Page.gramlots and activates only each route dependency graph', async t => {
    const {folder, page, output} = await fixture(t);
    const descriptors = [];
    const assets = [];
    for (const [name, dependencies] of [['foundation', []], ['widget', ['foundation']]]) {
        const files = new Map([
            ['grammar.jsonl', Buffer.from('{}\n')], ['commands.json', Buffer.from('{}')],
            ['assets/index.js', Buffer.from('')], ['assets/collection.js', Buffer.from('export default {};')],
            ['assets/theme.css', Buffer.from(`/* ${name} */`)],
        ]);
        const metadata = {name, grammar:'grammar.jsonl', commands:'commands.json', module:'assets/index.js',
            css:['assets/theme.css'], dependencies, files:[...files.keys()]};
        const buildId = await collectionBuildId(metadata, files);
        files.set('assets/index.js', Buffer.from(`export {default} from "./collection.js";\nexport * from "./collection.js";\nexport const buildId = "${buildId}";\n`));
        const prefix = `collections/${name}`;
        await mkdir(join(folder, prefix, 'assets'), {recursive:true});
        for (const [name, bytes] of files) {
            const source = join(folder, prefix, name);
            await writeFile(source, bytes);
            assets.push({source, target:`${prefix}/${name}`});
        }
        descriptors.push({name, grammar:{abstracts:{},elements:{}}, module:`/${prefix}/assets/index.js`, buildId,
            css:[`/${prefix}/assets/theme.css`], dependencies});
    }
    const selected = join(folder, 'selected.js');
    await writeFile(selected, `import {Page as BasePage} from '@gramlot/gramlot/page';
class Parent extends BasePage { static gramlots = [${JSON.stringify(descriptors[0])}]; }
export class Page extends Parent { static gramlots = [${JSON.stringify(descriptors[1])}]; }`);
    await buildDirectory({pages:{index:page, selected}, output, assets});
    const plain = await openExport(output, 'index');
    assert.deepEqual(plain.modules, [...standard.map(item=>item.module), ...lazyModules]);
    assert.deepEqual(Array.from(plain.resources.collections,item=>item.name), standard.map(item=>item.name));
    const rich = await openExport(output, 'selected');
    assert.deepEqual(rich.modules, [...[...standard, ...descriptors].map(item => item.module), ...lazyModules]);
    assert.deepEqual(Array.from(rich.resources.collections, item => item.name), [...standard.map(item=>item.name), 'foundation', 'widget']);
    assert.deepEqual(Array.from(rich.resources.css), ['/themes/gramlot-base/theme.css',
        ...standard.flatMap(item => item.css ?? []), ...descriptors.flatMap(item => item.css)]);
    await assert.rejects(buildDirectory({pages:{index: selected}, output:join(folder,'missing'), assets:[]}), /Collection module asset not provided/);
});


test('installable directory keeps its manifest but links it only when hosted on the web', async t => {
    const {page, output} = await fixture(t);
    await writeFile(page, (await readFile(page, 'utf8')).replace('main(root)', "static installable = true; static appIcon = 'icon.png'; main(root)"));
    await buildDirectory({pages:{index:page, child:page}, output});
    const manifest = JSON.parse(await readFile(join(output, 'app.webmanifest'), 'utf8'));
    assert.equal(manifest.start_url, './');
    assert.deepEqual((await openExport(output, 'index')).links, []);
    for (const baseURI of ['https://example.test/demo/index.html', 'http://localhost/demo/index.html']) {
        assert.deepEqual((await openExport(output, 'index', baseURI)).links,
            [{rel:'manifest', href:new URL('./app.webmanifest', baseURI).href}]);
        assert.deepEqual((await openExport(output, 'child', baseURI)).links, []);
    }
});
