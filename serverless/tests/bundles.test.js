import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, rm, writeFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {build as bundle} from 'esbuild';
import {absentPackagePlugin, libraryPlugin} from '@gramlot/gramlot/build-plugins';
import {collectionStylesheets, inlineStylesheets, loadPage, logicBundle, logicModule, pageNames, workerBundle} from '../src/bundles.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const page = join(root, 'tests/fixtures/companion/page.js');
const pageModule = join(root, 'tests/fixtures/page-module/page.js');
const typedLiterals = join(root, 'tests/fixtures/typed-literals/page.js');
const aux = page => page.replace(/\.js$/, '_aux.js');
const options = {bundle: true, platform: 'browser', format: 'iife', write: false};

async function folder(t) {
    const path = await mkdtemp(join(root, 'tests/.bundles-'));
    t.after(() => rm(path, {recursive: true, force: true}));
    return path;
}

test('the Worker bundle names the companion but never contains it', async () => {
    const logic = await logicModule(page, await loadPage(page));
    assert.deepEqual(logic, {file: join(root, 'tests/fixtures/companion/page_aux.js'), url: '/page_aux.js'});
    const worker = await workerBundle(page, options, {logic: logic.url});
    assert.match(worker.text, /"logic": "\/page_aux\.js"/);
    assert.doesNotMatch(worker.text, /gramlotSentinel/);
    assert.ok(!Object.keys(worker.metafile.inputs).some(path => path.endsWith('page_aux.js')));
    const module = await logicBundle(logic, options);
    assert.match(module, /gramlotSentinel/);
    assert.match(module, /export \{\s*Logic\s*\}/);
    const hello = join(root, 'examples/hello-world/page.js');
    assert.equal(await logicModule(hello, await loadPage(hello)), null);
});

test('the file foo_aux.js of the page is the logic; its bundle has no copy of the core', async () => {
    const logic = await logicModule(pageModule, await loadPage(pageModule));
    assert.deepEqual(logic, {file: aux(pageModule), url: '/page_aux.js'});
    const module = await logicBundle(logic, options);
    assert.match(module, /gramlotModuleSentinel/);
    assert.match(module, /export \{\s*Logic\s*\}/);
    // No second core: the Source builder of the core is not in the module.
    assert.doesNotMatch(module, /class GramlotBuilder/);
    assert.ok(module.length < 20000, `${module.length} bytes`);
});

test('the window core module exports every name of the core page entry, so a Logic imports Bag and createDecimal', async () => {
    // The names are read from the core entry; the window runtime (standalone.js) exports each of them.
    assert.deepEqual(pageNames, Object.keys(await import('@gramlot/gramlot/page')));
    for (const name of ['Page', 'IndexPage', 'IndexLogic', 'mountIndexPage', 'Bag', 'BagNode', 'createDecimal', 'ServerAdapter', 'FramePage', 'MultiFramePage', 'SettingsPane']) {
        assert.ok(pageNames.includes(name), name);
    }
    const {metafile} = await bundle({...options, format: 'esm', metafile: true, entryPoints: [join(root, 'src/standalone.js')],
        plugins: [absentPackagePlugin, libraryPlugin]});
    const [{exports}] = Object.values(metafile.outputs);
    assert.deepEqual(pageNames.filter(name => !exports.includes(name)), []);
    const logic = await logicModule(typedLiterals, await loadPage(typedLiterals));
    assert.deepEqual(logic, {file: aux(typedLiterals), url: '/page_aux.js'});
    const module = await logicBundle(logic, options);
    assert.match(module, /globalThis\.GramlotStandalone/);
    assert.doesNotMatch(module, /class GramlotBuilder/);
});

test('Logic imports the page layout collection without bundling a second copy', async t => {
    const path = await folder(t);
    const file = join(path, 'layout-logic.js');
    await writeFile(file, "import layout from '@gramlot/collections/layout'; import tree from '@gramlot/collections/tree'; export class Logic { getCollections() { return [layout, tree]; } }");
    const module = await logicBundle({file, url:'/layout-logic.js'}, options);
    assert.match(module, /from [\"']@gramlot\/collections\/layout[\"']/);
    assert.match(module, /from [\"']@gramlot\/collections\/tree[\"']/);
    assert.doesNotMatch(module, /class ComponentCollection/);
});

test('a Logic with typed literals runs against the core of the window', async t => {
    globalThis.GramlotStandalone = await import('../src/standalone.js');
    t.after(() => { delete globalThis.GramlotStandalone; });
    const module = await logicBundle({file: aux(typedLiterals), url: '/page_aux.js'}, options);
    const {Logic} = await import(`data:text/javascript,${encodeURIComponent(module)}`);
    assert.equal(new Logic().sum(), '0.3');
});

test('Page.js_auto_requires names the logic module; a Logic of the page file is not the logic; a module without Page is refused', async t => {
    const path = await folder(t);
    const write = async (name, fields = '') => {
        const file = join(path, `${name}.js`);
        await writeFile(file, `import {Page as BasePage} from '@gramlot/gramlot/page';
export class Page extends BasePage { ${fields} main(root) { root.h1('Both'); } }
export class Logic {}`);
        return file;
    };
    const both = await write('both');
    assert.equal(await logicModule(both, await loadPage(both)), null);
    await writeFile(join(path, 'both_aux.js'), 'export class Logic {}');
    assert.deepEqual(await logicModule(both, await loadPage(both)), {file: join(path, 'both_aux.js'), url: '/both_aux.js'});
    await writeFile(join(path, 'none_aux.js'), 'export class Logic {}');
    const none = await write('none', "static js_auto_requires = '';");
    assert.equal(await logicModule(none, await loadPage(none)), null);
    await writeFile(join(path, 'named_browser.js'), 'export class Logic {}');
    const named = await write('named', "static js_auto_requires = '{page}_browser';");
    assert.deepEqual(await logicModule(named, await loadPage(named)), {file: join(path, 'named_browser.js'), url: '/named_browser.js'});
    const two = await write('two', "static js_auto_requires = '{page}_aux,{page}';");
    await assert.rejects(async () => logicModule(two, await loadPage(two)), {name: 'InvalidResourceName', message: 'Page.js_auto_requires names one file'});
    const list = await write('list', "static js_auto_requires = ['{page}_aux'];");
    await assert.rejects(async () => logicModule(list, await loadPage(list)), {name: 'InvalidResourceName', message: 'Page.js_auto_requires must be a string'});
    const helper = join(path, 'helper.js');
    await writeFile(helper, 'export const value = 1;');
    await assert.rejects(loadPage(helper), /The module exports no class Page: .*helper\.js/);
});

test('one file inlines /themes/ from the core package, other URLs from the page folder, then foo.css', async t => {
    const files = await inlineStylesheets(pageModule, (await loadPage(pageModule)).Page);
    const theme = createRequire(import.meta.url).resolve('@gramlot/gramlot/themes/gramlot-base/theme.css');
    const collections = collectionStylesheets(class {}).map(({file}) => file);
    // Page.css lists the base theme, so it stays once, in its last position, after the CSS of the collections.
    assert.deepEqual(files, [...collections, theme, join(root, 'tests/fixtures/page-module/local.css'),
        join(root, 'tests/fixtures/page-module/page.css')]);
    const path = await folder(t);
    const styled = css => class { static css = css; };
    for (const [css, message] of [[['https://cdn.example/x.css'], /only local files/], [['//cdn.example/x.css'], /only local files/],
        [['/../outside.css'], /segment/], [['/missing.css'], /not a file in the folder/], [['x.css', 1], /array of strings/]]) {
        await assert.rejects(inlineStylesheets(join(path, 'page.js'), styled(css)), message);
    }
    await writeFile(join(path, 'a.css'), 'a');
    assert.deepEqual(await inlineStylesheets(join(path, 'page.js'), styled(['/a.css', 'a.css'])), [theme, ...collections, join(path, 'a.css')]);
});

test('the theme of the page comes first: the base theme, css_theme, none, and the base theme listed in Page.css once', async t => {
    const require = createRequire(import.meta.url);
    const theme = name => require.resolve(`@gramlot/gramlot/themes/${name}/theme.css`);
    const path = await folder(t);
    await writeFile(join(path, 'a.css'), 'a');
    const file = join(path, 'page.js');
    const themed = (css, css_theme) => class { static css = css; static css_theme = css_theme; };
    const collections = collectionStylesheets(class {}).map(({file}) => file);
    assert.deepEqual(await inlineStylesheets(file, themed(['/a.css'])), [theme('gramlot-base'), ...collections, join(path, 'a.css')]);
    assert.deepEqual(await inlineStylesheets(file, themed(['/a.css'], 'gramlot-index')), [theme('gramlot-index'), ...collections, join(path, 'a.css')]);
    assert.deepEqual(await inlineStylesheets(file, themed(['/a.css'], false)), [...collections, join(path, 'a.css')]);
    assert.deepEqual(await inlineStylesheets(file, themed(['/themes/gramlot-base/theme.css', '/a.css'])),
        [...collections, theme('gramlot-base'), join(path, 'a.css')]);
    assert.deepEqual(await inlineStylesheets(file, themed(['/a.css', '/themes/gramlot-base/theme.css'])),
        [...collections, join(path, 'a.css'), theme('gramlot-base')]);
    await assert.rejects(inlineStylesheets(file, themed([], '../x')), {name: 'InvalidResourceName'});
});

test('inline.js is not reachable from the GramlotWorkerServer bundle', async () => {
    const {metafile} = await workerBundle(page, options, {logic: '/page_aux.js'});
    const inputs = Object.keys(metafile.inputs);
    // The core GramlotServer entry proves the graph was read from the linked core.
    assert.ok(inputs.some(path => path.endsWith('src/server/gramlot-server.js')));
    assert.ok(inputs.some(path => path.endsWith('src/gramlot-worker-server.js')));
    assert.deepEqual(inputs.filter(path => /binding\/inline\.js$/.test(path)), []);
});


test('Logic uses the shared CodeMirror options composition from the window core',async t=>{
    const path=await folder(t),file=join(path,'editor.js');
    await writeFile(file,`import {codeMirrorWithOptions} from '@gramlot/gramlot/page';
export class Logic { editor(node){return codeMirrorWithOptions(node,{datapath:'document',value:'^.content'});} }`);
    const bundle=await logicBundle({file,url:'/editor.js'},options);
    assert.match(bundle,/GramlotStandalone/);assert.match(bundle,/codeMirrorWithOptions/);
    assert.doesNotMatch(bundle,/class GramlotBuilder/);
});


test('the Worker does not embed a data file beside the page', async t => {
    const dir = await folder(t), entry = join(dir,'foo.js');
    await writeFile(entry, "import {Page as BasePage} from '@gramlot/gramlot/page'; export class Page extends BasePage {main(root){root.p('^name');}}");
    await writeFile(join(dir,'foo_data.tytx'),'{"rows":[[[],"name",null,"Companion sentinel",{}]]}::X');
    const result=await workerBundle(entry,options);
    assert.doesNotMatch(result.text,/Companion sentinel/);
});

test('IndexPage re-exports the window Logic and mount function without another runtime', async t => {
    const fixture = join(root, 'tests/fixtures/index-preview.mjs');
    const previous = globalThis.GramlotStandalone;
    globalThis.GramlotStandalone = await import('../src/standalone.js');
    t.after(() => { globalThis.GramlotStandalone = previous; });
    const logic = await logicModule(fixture, await loadPage(fixture));
    const code = await logicBundle(logic, options);
    const module = await import(`data:text/javascript,${encodeURIComponent(code)}`);
    assert.equal(typeof module.Logic, 'function');
    assert.equal(module.Logic, globalThis.GramlotStandalone.IndexLogic);
    assert.equal(typeof module.mountIndexPage, 'function');
    assert.equal(module.mountIndexPage, globalThis.GramlotStandalone.mountIndexPage);
    assert.match(code, /globalThis\.GramlotStandalone/);
    assert.doesNotMatch(code, /class IndexLogic|function mountIndexPage|class GramlotBuilder/);
});
