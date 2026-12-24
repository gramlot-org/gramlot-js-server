/** Browse physical columns and qualified foreign keys from an Asqueel SqlSourceBag.
 * The reference is gramlot-rust-server/src/asqueel_relations.rs (`relation_level`) with `relation_tree` of
 * src/tree_store.rs. The Python counterpart is gramlot_py_server/asqueel_relations.py, which also shows
 * virtual columns, composites and column groups: the invoice model has none of them. */
import {AsqueelPage} from './asqueel-page.mjs';
import {Bag, TreeStoreResolver} from '@gramlot/gramlot/page';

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
        Object.assign(this, {source, rootCaption, path, captions, visited, many:[]});
    }

    item(bag, label, itemCaption, dtype, value, attrs) {
        bag.setItem(label, value, {...attrs, ...(this.many.length?{many_path:this.many.join('.')} : {}), caption: itemCaption,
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
            if (edge.mode === 'M') level.many.push(step.slice(1));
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
 * The tree reads the model source of the application database. */
export class AsqueelRelations extends AsqueelPage {
    static relationRoots = [];

    fieldsTree(parent, options) {
        if (!this.constructor.relationRoots.includes(options.table)) throw new Error('Relation root is not exposed');
        const pane = relationTree(parent, options);
        pane.setAttr({display:'flex',flex_direction:'column',flex:1,min_height:0});
        pane.dataController({func:'gridFields.pick',selected:'^.selection'});
        return pane;
    }

    relation_tree(request) {
        const roots = this.constructor.relationRoots;
        if (!Array.isArray(roots)) throw new TypeError('relationRoots must be an array');
        return relationLevel(this.db.queries.model.builder.source, roots, request);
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
    const label = pane.html_label({display:'flex', align_items:'center', gap:'5px', padding:'3px 4px', font_size:'11px', font_weight:400});
    label.input({type: 'checkbox', value: '^.internalNames'});
    label.span('Internal names');
    const tree = pane.tree({...treeAttributes, storepath: '.store', hideValues: true, labelAttribute: 'caption',
        selectedPath: '^.selection', internalNames: '^.internalNames', favorites: '^.favorites',
        favoritesLabel: 'Favorites'});
    const actions = tree.rowActions({position: 'end', actionState: 'treeFavoriteActionState', state: '^.favorites'});
    actions.button({rowAction: 'favorite', icon: 'bookmark', title: 'Add favorite'})
        .dataController({func: 'treeFavoriteToggle', favoriteKey});
    actions.button({icon: 'info', title: 'Inspect attributes'}).dataController({func: 'treeInspect'});
    return pane;
}

/** Resolve a server-declared to-one path. Keep the key and project its caption. */
export function fieldcell(source, table, field) {
    if (!/^(?:@[A-Za-z_]\w*\.)*[A-Za-z_]\w*$/.test(field)) throw new TypeError('Invalid field path');
    const steps = field.split('.');
    const leaf = steps.pop();
    let owner = table;
    for (const step of steps) {
        const links = edges(source, owner).filter(e => e.mode === 'O' && e.label === step);
        if (links.length !== 1) throw new Error('Unknown or ambiguous relation');
        owner = links[0].destination;
    }
    const column = members(tableNode(source, owner), 'columns').find(c => c.label === leaf);
    if (!column) throw new Error('Unknown column');
    const alias = field.replace(/[@.]/g, '_');
    const key = steps.length ? field + ' AS ' + alias : '$' + leaf;
    const result = {field:alias, field_getter:alias, name:caption(column), dtype:text(column,'dtype'), sqlcolumn:key};
    const direct = edges(source, owner).filter(e => e.mode === 'O' && e.column.label === leaf);
    if (!direct.length) return result;
    if (direct.length !== 1) throw new Error('Ambiguous relation');
    const link = direct[0];
    result.related_table = link.destination;
    const target = tableNode(source, link.destination);
    const label = text(column, 'caption_field') ?? text(target, 'caption_field');
    if (!label) return result;
    if (!members(target, 'columns').some(c => c.label === label)) throw new Error('Unknown caption column');
    const path = [...steps, link.label, label].join('.');
    const getter = path.replace(/[@.]/g, '_');
    return {...result, caption_field:path, field_getter:getter, sqlcolumn:key + ',' + path + ' AS ' + getter};
}

// Resolve the path on the server. A to-one prefix belongs to the next many scope.
export function measurePath(source, table, field) {
    if (typeof field !== 'string' || !/^(?:@[A-Za-z_]\w*\.)+[A-Za-z_]\w*$/.test(field)) throw Error('Expected a related field');
    const parts = field.split('.');
    const leaf = parts.pop(), scopes = [], path = [];
    for (const step of parts) {
        const links = edges(source, table).filter(e => e.label === step);
        if (links.length !== 1) throw Error('Unknown or ambiguous relation');
        const edge = links[0];
        path.push(step);
        if (edge.mode === 'M') scopes.push(path.splice(0).join('.'));
        table = edge.destination;
    }
    const column = members(tableNode(source, table), 'columns').find(c => c.label === leaf);
    if (!column) throw Error('Unknown aggregate field');
    return {scopes:scopes.reverse(), dtype:text(column,'dtype'), expression:path.length ? [...path,leaf].join('.') : '$'+leaf};
}

export function columnPath(source, table, path) {
    const steps=path.split('.');
    const last=steps.pop();
    if (!last.startsWith('@')) return path;
    for (const step of steps) {
        const edge=edges(source,table).find(e=>e.label===step);
        if (!edge) throw Error('Unknown relation');
        table=edge.destination;
    }
    const links=edges(source,table).filter(e=>e.label===last && e.mode==='O');
    if (links.length!==1) throw Error('Expected a to-one relation');
    return [...steps,links[0].column.label].join('.');
}
