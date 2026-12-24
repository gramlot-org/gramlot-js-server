// The source is a SqlSourceBag of Asqueel JS: its Bag class can come from another copy of @genrojs/bag.
function isBag(value) {
    return typeof value?.getNodes === 'function';
}

function children(node) {
    const value = node.getValue(true);
    return isBag(value) ? value.getNodes() : [];
}

export function members(node, collection) {
    const value = node.getValue(true);
    const child = isBag(value) ? value.getNode(collection) : null;
    return child ? children(child) : [];
}

export function text(node, key) {
    const value = node.getAttr(key);
    return typeof value === 'string' ? value : null;
}

export function caption(node) {
    return text(node, 'name_long') ?? text(node, 'name_short') ?? node.label;
}

export function edges(source, table) {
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

export function tableNode(source, name) {
    if (!name.includes('.')) throw new Error('Expected a qualified table name');
    const [pkg, table] = [name.slice(0, name.indexOf('.')), name.slice(name.indexOf('.') + 1)];
    const node = source.getNode(`db.packages.${pkg}.tables.${table}`);
    if (!node) throw new Error('Unknown model table');
    return node;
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
