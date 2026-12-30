/** Browse physical columns and qualified foreign keys from an Asqueel SqlSourceBag.
 * The reference is gramlot-rust-server/src/asqueel_relations.rs (`relation_level`) with `relation_tree` of
 * src/tree_store.rs. The Python counterpart is gramlot_py_server/asqueel_relations.py, which also shows
 * virtual columns, composites and column groups: the invoice model has none of them. */
import {AsqueelPage} from './asqueel.mjs';
import {Bag, TreeStoreResolver} from '@gramlot/gramlot/page';

import {members,text,caption,edges,tableNode} from './relation-model.mjs';
export {fieldcell} from './relation-model.mjs';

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
        if (!level.many.length) {
            attrs.fieldcellattr = {name:caption(column), dtype};
            for (const key of ['format','width'])
                if (typeof attrs[key] === 'string') attrs.fieldcellattr[key] = attrs[key];
        }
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
