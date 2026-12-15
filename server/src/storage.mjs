/** The storage of the Node.js and Bun adapter: names for folders of the local file system.
 * The Python counterpart is gramlot_py_server/storage.py. */
import {storageCapabilities} from '@gramlot/gramlot/page';
import {open} from 'node:fs/promises';
import {openSync, closeSync, readSync, writeSync, existsSync, lstatSync, readFileSync, readlinkSync, realpathSync, writeFileSync} from 'node:fs';
import {dirname, isAbsolute, relative, resolve, sep} from 'node:path';

/** The real path of `path`: the links of the part that exists are resolved, as Python `Path.resolve()`.
 * A link to a file that does not exist is a link too: the path of its target is the real path. */
function resolved(path, links = 0) {
    const absolute = resolve(path);
    if (existsSync(absolute)) return realpathSync(absolute);
    const parent = dirname(absolute);
    if (parent === absolute) return absolute;
    const real = resolve(resolved(parent, links), relative(parent, absolute));
    if (!lstatSync(real, {throwIfNoEntry: false})?.isSymbolicLink()) return real;
    if (links === 40) throw new Error(`Too many levels of symbolic links: '${path}'`);
    return resolved(resolve(dirname(real), readlinkSync(real)), links + 1);
}

/**
 * A file or a folder below the folder of a mount. Python `Storage.node` gives a `pathlib.Path`; JavaScript
 * has no such object, so this class has the methods of `Path` that a page uses, with the JavaScript names.
 * `path` is the absolute path. The methods read and write the file at once, as the Python methods do.
 */
export class StorageNode {
    constructor(path) { this.path = path; }
    /** `true` when the file or the folder exists. */
    exists() { return existsSync(this.path); }
    readText() { return readFileSync(this.path, 'utf8'); }
    readBytes() { return readFileSync(this.path); }
    writeText(text) { writeFileSync(this.path, text, 'utf8'); }
    writeBytes(bytes) { writeFileSync(this.path, bytes); }
    open(mode) {
        const fd = openSync(this.path, mode);
        let closed = false;
        function check() { if (closed) throw new Error('Closed file'); }
        return {
            read(size) {
                check();
                const bytes = Buffer.alloc(size);
                return bytes.subarray(0, readSync(fd, bytes, 0, size, null));
            },
            write(data) { check(); return writeSync(fd, data); },
            close() { check(); closed = true; closeSync(fd); },
        };
    }
    async asyncOpen(mode) {
        const file = await open(this.path, mode);
        return {
            async read(size) {
                const bytes = Buffer.alloc(size);
                const {bytesRead} = await file.read(bytes, 0, size, null);
                return bytes.subarray(0, bytesRead);
            },
            async write(data) { return (await file.write(data)).bytesWritten; },
            close() { return file.close(); },
        };
    }
    toString() { return this.path; }
}

/**
 * Names for folders of the local file system.
 *
 * A mount gives a name to a folder. `node('lessons:notes/first.md')` gives the `StorageNode` of the file
 * `notes/first.md` below the folder of the mount `lessons`. The node reads and writes the file: `exists`,
 * `readText`, `readBytes`, `writeText`, `writeBytes`.
 */
export class Storage {
    capabilities = storageCapabilities({base:true, extended:['path']});
    constructor() { this._mounts = new Map(); }

    /** The folder of each mount, by name. */
    get mounts() { return this._mounts; }

    /** Add the mount `config`: its `name`, the `protocol` `'local'` and its `base_path`.
     * A mount with a name that the storage has replaces the old mount. */
    addMount(config) {
        if (config.protocol !== 'local') {
            throw new TypeError(`The storage of this adapter has only local mounts: '${config.protocol}'`);
        }
        this.mounts.set(config.name, resolved(config.base_path));
    }

    /** `true` when the storage has a mount `name`. */
    hasMount(name) { return this.mounts.has(name); }

    /** The `StorageNode` of `path`, written as `<mount>:<path below the folder of the mount>`. */
    node(path) {
        const colon = path.indexOf(':');
        const name = colon < 0 ? path : path.slice(0, colon), below = colon < 0 ? '' : path.slice(colon + 1);
        if (!this.hasMount(name)) throw new RangeError(`The storage has no mount '${name}'`);
        const root = this.mounts.get(name);
        const file = resolved(resolve(root, below));
        const inside = relative(root, file);
        if (inside === '..' || inside.startsWith(`..${sep}`) || isAbsolute(inside)) {
            throw new TypeError(`The path '${below}' is outside the mount '${name}'`);
        }
        return new StorageNode(file);
    }
}
