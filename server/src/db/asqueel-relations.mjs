/** Browse physical columns and qualified foreign keys from an Asqueel SqlSourceBag.
 * The reference is gramlot-rust-server/src/asqueel_relations.rs (`relation_level`) with `relation_tree` of
 * src/tree_store.rs. The Python counterpart is gramlot_py_server/asqueel_relations.py, which also shows
 * virtual columns, composites and column groups: the invoice model has none of them. */
import {Bag, Page, TreeStoreResolver} from '@gramlot/gramlot/page';

// The source is a SqlSourceBag of Asqueel JS: its Bag class can come from another copy of @genrojs/bag.
function isBag(value) {
    return typeof value?.getNodes === 'function';
}

function children(node) {
    const value = node.getValue(true);
    return isBag(value) ? value.getNodes() : [];
}

function members(node, collection) {
    const value = node.getValue(true);
    const child = isBag(value) ? value.getNode(collection) : null;
    return child ? children(child) : [];
}

function text(node, key) {
    const value = node.getAttr(key);
    return typeof value === 'string' ? value : null;
}

function caption(node) {
    return text(node, 'name_long') ?? text(node, 'name_short') ?? node.label;
}

function edges(source, table) {
    const packages = source.getNode('db.packages');
    if (!packages) throw new Error('Missing model packages');
    const result = [];
    for (const pkg of children(packages)) {
        for (const owner of members(pkg, 'tables')) {
            const origin = `${pkg.label}.${owner.label}`;
            for (const column of members(owner, 'columns')) {
                for (const declaration of children(column).filter(node => node.nodeTag === 'relation')) {
                    const one = text(declaration, 'related_column');
                    if (one === null) throw new Error('Missing relation target');
                    if (!one.includes('.')) throw new Error('Invalid relation target');
                    const target = one.slice(0, one.lastIndexOf('.'));
                    const many = `${origin}.${column.label}`;
                    const inverse = text(declaration, 'relation_name') ?? many.replaceAll('.', '_');
                    const joiner = {one_relation: one, many_relation: many,
                        private_relation: text(declaration, 'relation_name') === null,
                        case_insensitive: declaration.getAttr('insensitive') === true};
                    // The source owns referential actions; NO ACTION is absent in Kajenn's inspector.
                    for (const key of ['onUpdate_sql', 'onDelete_sql', 'onUpdate', 'onDelete']) {
                        const value = text(declaration, key);
                        if (value !== null) {
                            const action = value.toLowerCase().replaceAll(' ', '');
                            if (action !== 'noaction') joiner[key] = action;
                        }
                    }
                    if (origin === table) {
                        result.push({
                            label: `@${text(declaration, 'name') ?? column.label}`, destination: target, mode: 'O', column,
                            joiner: {...joiner, mode: 'O', foreignkey: declaration.getAttr('foreign_key') === true,
                                relation_name: inverse, resolver_kwargs: {}},
                        });
                    }
                    if (target === table) {
                        result.push({label: `@${inverse}`, destination: origin, mode: 'M', column,
                            joiner: {...joiner, mode: 'M'}});
                    }
                }
            }
        }
    }
    return result;
}

function tableNode(source, name) {
    if (!name.includes('.')) throw new Error('Expected a qualified table name');
    const [pkg, table] = [name.slice(0, name.indexOf('.')), name.slice(name.indexOf('.') + 1)];
    const node = source.getNode(`db.packages.${pkg}.tables.${table}`);
    if (!node) throw new Error('Unknown model table');
    return node;
}

function columnAttrs(column) {
    const attrs = {...column.getAttr()};
    delete attrs._meta;
    for (const flag of ['unique', 'indexed', 'readOnly', 'unmodifiable']) attrs[flag] ??= false;
    return attrs;
}

class Level {
    constructor({source, rootCaption, path, captions, visited}) {
        Object.assign(this, {source, rootCaption, path, captions, visited});
    }

    item(bag, label, itemCaption, dtype, value, attrs) {
        bag.setItem(label, value, {...attrs, caption: itemCaption,
            fullcaption: [...this.captions, itemCaption].join('.'),
            fieldpath: this.path ? `${this.path}.${label}` : label,
            root_table_caption: this.rootCaption, dtype, badge: dtype});
    }

    relation(bag, edge) {
        const forward = edge.mode === 'O';
        const attrs = forward ? columnAttrs(edge.column) : {};
        Object.assign(attrs, {joiner: edge.joiner, node_kind: 'relation',
            relation_direction: forward ? 'ascending' : 'descending', badge_color: forward ? '#218544' : '#246ed4'});
        if (this.visited.has(edge.destination)) attrs.loop = true;
        this.item(bag, edge.label, caption(tableNode(this.source, edge.destination)), forward ? 'RO' : 'RM',
            new TreeStoreResolver(), attrs);
    }
}

/** Only roots declared by the page and actual relation steps may be explored. */
export function relationLevel(source, roots, request) {
    const root = request.table;
    if (typeof root !== 'string') throw new Error('Expected a table');
    if (!roots.includes(root)) throw new Error('Relation root is not exposed');
    const path = request.path ?? '';
    if (typeof path !== 'string') throw new Error('Expected a relation path');
    const level = new Level({source, path, rootCaption: caption(tableNode(source, root)), captions: [],
        visited: new Set([root])});
    let current = root;
    const tables = [];
    if (path) {
        for (const step of path.split('.')) {
            const edge = edges(source, current).find(item => item.label === step);
            if (!edge) throw new Error('Unknown relation path');
            current = edge.destination;
            tables.push(current.replaceAll('.', '_'));
            level.visited.add(current);
            level.captions.push(caption(tableNode(source, current)));
        }
    }
    const table = tableNode(source, current);
    const [pkg, name] = [current.slice(0, current.indexOf('.')), current.slice(current.indexOf('.') + 1)];
    const namespace = `${pkg}_`;
    const prefix = tables.map(item => item.startsWith(namespace) ? item.slice(namespace.length) : item).join('_');
    const relations = edges(source, current);
    const bag = new Bag();
    for (const column of members(table, 'columns')) {
        const attrs = columnAttrs(column);
        if (prefix) attrs.prfx = prefix;
        Object.assign(attrs, {table: name, pkg, node_kind: 'column'});
        const dtype = text(column, 'dtype');
        if (dtype === null) throw new Error('Missing field type');
        level.item(bag, column.label, caption(column), dtype, null, attrs);
        for (const edge of relations.filter(item => item.mode === 'O' && item.column.label === column.label)) {
            level.relation(bag, edge);
        }
    }
    for (const edge of relations.filter(item => item.mode === 'M')) level.relation(bag, edge);
    return bag;
}

/** Opt in to relation metadata by declaring allowed root tables on the page: `static relationRoots`.
 * The host gives the page `database`, the Asqueel JS model queries whose source the tree browses. */
export class AsqueelRelations extends Page {
    static relationRoots = [];

    relation_tree(request) {
        const roots = this.constructor.relationRoots;
        if (!Array.isArray(roots)) throw new TypeError('relationRoots must be an array');
        return relationLevel(this.database.model.builder.source, roots, request);
    }
}

AsqueelRelations.registerEndpoint('relation_tree');

/** Compose the same native tree, favorites, inspector and internal names as Kajenn. */
export function relationTree(parent, {datapath, table, treeAttributes = {}}) {
    const pane = parent.div({datapath});
    pane.dataSetter({destination_path: '.store', value: new Bag()});
    pane.dataController({func: 'treeStoreMount', storeMethod: 'relation_tree', storeParams: {table}, _onBuilt: true});
    const favoriteKey = `gramlot.relationTree.favorites.v1:${table}`;
    pane.dataSetter({destination_path: '.internalNames', value: false});
    pane.dataSetter({destination_path: '.favorites', value: new Bag()});
    pane.dataController({func: 'treeFavoritesMount', favoriteKey, _onBuilt: true});
    const label = pane.html_label();
    label.input({type: 'checkbox', value: '^.internalNames'});
    label.span('Internal names');
    const tree = pane.tree({...treeAttributes, storepath: '.store', hideValues: true, labelAttribute: 'caption',
        selectedPath: '^.selection', internalNames: '^.internalNames', favorites: '^.favorites',
        favoritesLabel: 'Favorites'});
    const actions = tree.rowActions({position: 'end', actionState: 'treeFavoriteActionState', state: '^.favorites'});
    // The reference writes the glyphs ♡ and ⓘ; the core accepts only icon names or image assets.
    actions.button({rowAction: 'favorite', icon: 'bookmark', title: 'Add favorite'})
        .dataController({func: 'treeFavoriteToggle', favoriteKey});
    actions.button({icon: 'info', title: 'Inspect attributes'}).dataController({func: 'treeInspect'});
    return pane;
}
