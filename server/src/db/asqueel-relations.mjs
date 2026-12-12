/** Expose the declared Asqueel model roots through Gramlot's lazy tree store. */
import {Bag, Page, treeStore, TreeStoreResolver} from '@gramlot/gramlot/page';

const caption = name => name.replace(/^!!(?:\[[^\]]+\])?/, '');
const kinds = {formulaColumn:'formula', aliasColumn:'alias', subQueryColumn:'subquery',
    bagItemColumn:'virtual', pyColumn:'python', compositeColumn:'composite'};

function groupNames(table) {
    const names = new Map();
    for (const [key, name] of Object.entries(table.attributes)) {
        if (key.startsWith('group_')) names.set(key.slice(6), name);
    }
    for (const child of table.values()) {
        if (child.tag === 'colgroup') names.set(child.name, child.name_long);
    }
    return names;
}

function groupPath(group, groups) {
    if (!group) return [];
    const parts = group.replace(/^[*_]+/, '').split('.');
    if (/^\d+$/.test(parts.at(-1))) parts.pop();
    return groups.has(parts[0]) ? parts : [];
}

function relationGroup(joiner) {
    return joiner.mode === 'O' ? joiner.one_group : joiner.many_group;
}

function destination(model, joiner) {
    return model.table(joiner.mode === 'O' ? joiner.one_relation : joiner.many_relation);
}

// Kajenn displays each forward relation next to its key, then the inverse relations.
function* modelFields(table) {
    const entries = table.relations.entries();
    const forward = new Map();
    const inverse = [];
    for (const entry of entries.values()) {
        const joiner = entry.attributes.joiner;
        if (joiner?.mode === 'O') forward.set(joiner.many_relation, entry);
        if (joiner?.mode === 'M') inverse.push(entry);
    }
    for (const column of table.columns.values()) {
        yield entries.get(column.name);
        if (forward.has(column.fullname)) yield forward.get(column.fullname);
    }
    for (const column of [...table.virtual_columns.values(), ...(table.composites?.values() ?? [])]) {
        if (forward.has(column.fullname)) yield forward.get(column.fullname);
    }
    yield* inverse;
}

export class AsqueelRelations extends Page {
    static relationRoots = [];

    relation_tree({table, path = ''}) {
        if (!this.constructor.relationRoots.includes(table)) throw new Error('Relation root is not exposed');
        if (typeof path !== 'string') throw new TypeError('Relation path must be a string');
        const steps = path ? path.split('.') : [];
        if (steps.includes('')) throw new Error('Invalid relation path');
        const model = this.database.model;
        const root = model.table(table);
        let current = root;
        const visited = new Set([root.fullname]);
        const captions = [], relations = [], tablePath = [];
        let groupSteps = [];
        for (const step of steps) {
            if (!step.startsWith('@')) {
                groupSteps.push(step);
                continue;
            }
            const joiner = current.relations.getNode(step)?.attributes.joiner;
            if (!joiner) throw new Error('Unknown relation path');
            if (groupSteps.join('.') !== groupPath(relationGroup(joiner), groupNames(current)).join('.')) {
                throw new Error('Invalid relation path');
            }
            groupSteps = [];
            current = destination(model, joiner);
            visited.add(current.fullname);
            tablePath.push(current.pkg.name + '_' + current.name);
            captions.push(caption(current.name_long));
            relations.push(step);
        }
        if (groupSteps.length) throw new Error('Invalid relation path');

        const namespace = current.pkg.name + '_';
        const prefix = tablePath.map(name => name.startsWith(namespace) ? name.slice(namespace.length) : name).join('_');
        const entries = [];
        for (const node of modelFields(current)) {
            const attributes = {...node.attributes};
            const joiner = attributes.joiner;
            let title;
            if (joiner) {
                const remote = destination(model, joiner);
                title = caption(remote.name_long);
                const ascending = joiner.mode === 'O';
                Object.assign(attributes, {node_kind:'relation', dtype:ascending ? 'RO' : 'RM',
                    relation_direction:ascending ? 'ascending' : 'descending', badge_color:ascending ? '#218544' : '#246ed4'});
                const group = relationGroup(joiner);
                if (group != null) attributes.group = group;
                if (visited.has(remote.fullname)) attributes.loop = true;
            } else {
                title = caption(current.columns.get(node.label).name_long);
                attributes.node_kind = 'column';
                if (prefix) attributes.prfx = prefix;
            }
            entries.push({name:node.label, title, attributes});
        }
        for (const column of [...current.virtual_columns.values(), ...(current.composites?.values() ?? [])]) {
            entries.push({name:column.name, title:caption(column.name_long), attributes:{
                ...column.attributes, dtype:column.dtype, node_kind:'column', column_kind:kinds[column.tag],
            }});
        }
        const result = new Bag();
        const groups = groupNames(current);
        entries.sort((a, b) => {
            const left = a.attributes.group || '', right = b.attributes.group || '';
            return left < right ? -1 : left > right ? 1 : 0;
        });
        for (const {name, title, attributes} of entries) {
            const group = attributes.joiner ? relationGroup(attributes.joiner) : attributes.group;
            const parts = groupPath(group, groups);
            let parent = result;
            for (const [i, part] of parts.entries()) {
                if (!parent.getNode(part)) parent.setItem(part, new Bag(), {
                    caption:caption(groups.get(parts.slice(0, i + 1).join('.')) ?? part), node_kind:'group',
                });
                parent = parent.getNode(part).staticValue;
                if (!(parent instanceof Bag)) throw new Error('Field and group names collide');
            }
            if (parent.getNode(name)) throw new Error('Field and group names collide');
            parent.setItem(name, attributes.joiner ? new TreeStoreResolver() : null, {...attributes, caption:title,
                fullcaption:[...captions, title].join('.'), fieldpath:[...relations, name].join('.'),
                root_table_caption:caption(root.name_long), badge:attributes.dtype});
        }
        return result;
    }
}
AsqueelRelations.registerEndpoint('relation_tree');

export function relationTree(parent, {datapath, table, treeAttributes = {}, ...attributes}) {
    const pane = treeStore(parent, {datapath, method:'relation_tree', params:{table}, ...attributes,
        treeAttributes:{labelAttribute:'caption', selectedPath:'^.selection', ...treeAttributes,
            internalNames:'^.internalNames', favorites:'^.favorites', favoritesLabel:'Favorites'}});
    pane.dataSetter({destination_path:'.internalNames', value:false});
    const label = pane.html_label();
    label.input({type:'checkbox', value:'^.internalNames'});
    label.span('Internal names');
    pane.value.move(pane.value.length - 1, 0);
    const favoriteKey = 'gramlot.relationTree.favorites.v1:' + table;
    pane.dataSetter({destination_path:'.favorites', value:new Bag()});
    pane.dataController({func:'treeFavoritesMount', favoriteKey, _onBuilt:true});
    const tree = pane.builder.wrapSource(pane.value.getNodes().find(node => node.nodeTag === 'tree'));
    const actions = tree.rowActions({position:'end', actionState:'treeFavoriteActionState', state:'^.favorites'});
    actions.button({rowAction:'favorite', icon:'♡', title:'Add favorite'})
        .dataController({func:'treeFavoriteToggle', favoriteKey});
    actions.button({icon:'ⓘ', title:'Inspect attributes'}).dataController({func:'treeInspect'});
    return pane;
}
