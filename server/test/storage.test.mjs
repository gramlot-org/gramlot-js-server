/** The storage of the adapter. Mirror of tests/test_storage.py of gramlot-py-server. */
import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {Storage, StorageNode} from '../src/storage.mjs';

function fixture(t) {
    const folder = realpathSync(mkdtempSync(join(tmpdir(), 'gramlot-storage-')));
    t.after(() => rmSync(folder, {recursive: true, force: true}));
    mkdirSync(join(folder, 'lessons', 'notes'), {recursive: true});
    writeFileSync(join(folder, 'lessons', 'notes', 'first.md'), 'first note');
    writeFileSync(join(folder, 'outside.md'), 'outside');
    const storage = new Storage();
    storage.addMount({name: 'lessons', protocol: 'local', base_path: join(folder, 'lessons')});
    return {storage, folder};
}

test('a mount gives a name to a folder', t => {
    const {storage, folder} = fixture(t);
    assert.ok(storage.hasMount('lessons'));
    assert.ok(!storage.hasMount('notes'));
    assert.deepEqual([...storage.mounts], [['lessons', join(folder, 'lessons')]]);
});

test('node gives the node of a file that reads and writes', t => {
    const {storage, folder} = fixture(t);
    const node = storage.node('lessons:notes/first.md');
    assert.ok(node instanceof StorageNode);
    assert.ok(node.exists());
    assert.equal(node.readText(), 'first note');
    node.writeText('second note');
    assert.equal(readFileSync(join(folder, 'lessons', 'notes', 'first.md'), 'utf8'), 'second note');
    node.writeBytes(Buffer.from('second note!'));
    assert.deepEqual(node.readBytes(), Buffer.from('second note!'));
    assert.ok(!storage.node('lessons:notes/missing.md').exists());
    assert.equal(storage.node('lessons:').path, join(folder, 'lessons'));
});

test('node refuses a path outside the folder of the mount', t => {
    const {storage, folder} = fixture(t);
    symlinkSync(join(folder, 'outside.md'), join(folder, 'lessons', 'link.md'));
    // A link to a file that does not exist, and a link to a folder that does not exist.
    symlinkSync(join(folder, 'new.md'), join(folder, 'lessons', 'new-link.md'));
    symlinkSync(join(folder, 'new-folder'), join(folder, 'lessons', 'folder-link'));
    for (const path of ['../outside.md', 'notes/../../outside.md', join(folder, 'outside.md'), 'link.md',
        'new-link.md', 'folder-link/new.md']) {
        assert.throws(() => storage.node(`lessons:${path}`), {name: 'TypeError', message: /outside the mount 'lessons'/}, path);
    }
    assert.ok(!existsSync(join(folder, 'new.md')));
    // A link to a file that does not exist below the folder of the mount is a path of the mount.
    symlinkSync(join(folder, 'lessons', 'notes', 'later.md'), join(folder, 'lessons', 'later-link.md'));
    storage.node('lessons:later-link.md').writeText('later');
    assert.equal(readFileSync(join(folder, 'lessons', 'notes', 'later.md'), 'utf8'), 'later');
    // Two links that name each other have no real path.
    symlinkSync(join(folder, 'lessons', 'loop-b'), join(folder, 'lessons', 'loop-a'));
    symlinkSync(join(folder, 'lessons', 'loop-a'), join(folder, 'lessons', 'loop-b'));
    assert.throws(() => storage.node('lessons:loop-a'), /Too many levels of symbolic links/);
});

test('node refuses a mount that the storage does not have', t => {
    const {storage} = fixture(t);
    assert.throws(() => storage.node('notes:first.md'), {name: 'RangeError', message: /no mount 'notes'/});
});

test('addMount refuses a protocol that is not local', t => {
    const {storage} = fixture(t);
    assert.throws(() => storage.addMount({name: 'remote', protocol: 's3', base_path: 'bucket'}),
        {name: 'TypeError', message: /only local mounts: 's3'/});
    assert.ok(!storage.hasMount('remote'));
});

test('addMount replaces a mount with the same name', t => {
    const {storage, folder} = fixture(t);
    storage.addMount({name: 'lessons', protocol: 'local', base_path: folder});
    assert.equal(storage.node('lessons:outside.md').readText(), 'outside');
});

test('storage capabilities cover incremental reads and writes in both modes', async t => {
    const {storage} = fixture(t);
    assert.ok(Object.values(storage.capabilities.base).every(Boolean));
    assert.equal(storage.capabilities.extended.path, true);
    assert.equal(storage.capabilities.extended.url, false);
    const node = storage.node('lessons:notes/second.md');
    for (const acquire of [mode => node.open(mode), mode => node.asyncOpen(mode)]) {
        const writer = await acquire('w');
        try {
            assert.equal(await writer.write(Buffer.from('1234')), 4);
            assert.equal(await writer.write('5'), 1);
        } finally { await writer.close(); }
        const reader = await acquire('r');
        try {
            assert.equal((await reader.read(2)).toString(), '12');
            assert.equal((await reader.read(4)).toString(), '345');
            assert.equal((await reader.read(1)).length, 0);
        } finally { await reader.close(); }
    }
});
