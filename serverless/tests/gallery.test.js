import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtemp, readFile, rm, stat} from 'node:fs/promises';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {buildGallery} from '@gramlot/gramlot-examples';
import {buildStaticGallery} from '../src/gallery.js';

const root = fileURLToPath(new URL('../', import.meta.url));

test('each offline lesson owns its data and code, while the index contains only navigation', async t => {
    const folder = await mkdtemp(join(root, 'tests/.build-'));
    t.after(() => rm(folder, {recursive:true, force:true}));
    const output = join(folder, 'gallery');
    const fixtures = join(root, 'tests/fixtures/gallery');
    const {routes} = await buildStaticGallery({output, catalogs:[[join(fixtures, 'catalog.json'), join(fixtures, 'pages')]]});
    const worker = route => readFile(join(output, 'assets/workers', route + '.js'), 'utf8');
    const reports = 'chart_gallery/85-chart-reports/';
    assert.ok(routes.includes(reports + 'attributes'));
    assert.ok(!routes.includes(reports + 'sales'));
    assert.ok(!(await worker('chart_gallery')).includes('85-chart-reports/sales/index.html'));
    const common = buildGallery().routes;
    for (const {url} of Object.values(common)) {
        if (url && url !== 'pages/index') assert.ok(routes.includes(url), url);
    }
    for (const route of ['pages','chart_gallery','tutorial_gallery','documentation_gallery']) {
        assert.ok(routes.includes(route));
        const index = await worker(route);
        assert.ok(index.includes('00-index/index.html?wrapper=data,gallery'));
        assert.ok(index.includes('gallery_index'));
        assert.ok(!index.includes('countChange'));
    }
    const index = await worker('pages');
    assert.ok(index.includes('03-controllers/01-logic/03-named_logic/index.html?wrapper=data,gallery'));
    assert.ok(index.includes('modules/02_with_logic/index.html?wrapper=data,gallery'));
    const lesson = await worker(common.c03.url);
    assert.ok(lesson.includes('countChange'));
    assert.ok(lesson.includes('gramlot-gallery-frame'));
    assert.ok(!lesson.includes('gallery/dist/frame.js'));
    const stack = await worker(common.l08.url);
    assert.ok(stack.includes('../02-tabs/index.html'));
    assert.ok((await worker('pages/modules/02_with_logic')).includes('twice'));
    const plain = await worker('pages/modules/01_without_logic');
    assert.ok(plain.includes('createDecimal'));
    assert.ok(!plain.includes('kwargs.base'));
    assert.ok((await readFile(join(output, 'assets/collections.js'), 'utf8')).includes('@gramlot/gramlot/tools/inspector'));
    const manifest = JSON.parse(await readFile(join(output, 'app.webmanifest'), 'utf8'));
    assert.equal(manifest.start_url, './');
    assert.equal(manifest.icons[0].src, './assets/branding/app-icon.png');
    for (const path of ['index.html','assets/branding/app-icon.png','gallery/gallery.css','gallery/tree-inset.css',
        'themes/gramlot-base/theme.css','pages/serverless_pages/02_registration/index.html',
        'assets/styles/pages/serverless_pages/02_registration.css','pages/00-html_svg/06-nested/01-child/index.html']) {
        assert.ok((await stat(join(output, path))).isFile(), path);
    }
    assert.doesNotMatch(await readFile(join(output, 'index.html'), 'utf8'), /rel="manifest"/);
    await assert.rejects(stat(join(output, 'gallery/page.js')), {code:'ENOENT'});
});

test('the command: gallery needs one output; --catalog needs two values', () => {
    const cli = join(root, 'src/cli.js');
    for (const [args, message] of [[['gallery'], /Usage/], [['gallery', 'out', '-o', 'x'], /Usage/],
        [['gallery', 'out', '--catalog', 'catalog.json'], /--catalog needs a catalog\.json and a pages folder/],
        [['build', 'page.js', '-o', 'x.html', '--catalog', 'a', 'b'], /Usage/]]) {
        const run = spawnSync(process.execPath, [cli, ...args], {encoding: 'utf8'});
        assert.equal(run.status, 1, args.join(' '));
        assert.match(run.stderr, message);
    }
});

test('the registration example remains the page template', async () => {
    const pages = join(root, 'gallery/pages/serverless_pages');
    for (const [page, source] of [['02_registration.js', '../create/templates/page/pages/index.js'], ['02_registration_aux.js', '../create/templates/page/pages/index_aux.js'], ['02_registration.css', '../create/templates/page/pages/index.css']]) {
        assert.equal(await readFile(join(pages, page), 'utf8'), await readFile(join(root, source), 'utf8'), page);
    }
});
