/** The base query contract and Asqueel table access (GC-000 §§11.157, 11.165). */
import {DbPage} from '@gramlot/gramlot/db';
import {UnsupportedDb, dbCapabilities} from '@gramlot/gramlot/page';

export class AsqueelPage extends DbPage {
    static requires = {db:['extended.table']};
}

const FIELD = /^[A-Za-z_][A-Za-z0-9_]*$/;
const TABLE = /^[A-Za-z_][A-Za-z0-9_]*\.[A-Za-z_][A-Za-z0-9_]*$/;

function fieldOf(model, field) {
    if (typeof field !== 'string' || !FIELD.test(field) || !model.columns.has(field)) {
        throw new TypeError('Expected a column of the selected table');
    }
    return '$' + field;
}

// Pass relation paths unchanged so Asqueel owns the result names.
function projections(model, source, fields) {
    const seen = new Set();
    const expressions = [];
    let hasRelation = false;
    for (const field of fields) {
        if (seen.has(field)) throw new TypeError('Ambiguous query column');
        seen.add(field);
        if (typeof field === 'string' && /^(?:@[A-Za-z_][A-Za-z0-9_]*\.)+[A-Za-z_][A-Za-z0-9_]*$/.test(field)) {
            expressions.push(field);
            hasRelation = true;
            continue;
        }
        // A hidden name may already be exposed by a preceding relation. Physical
        // fields still enter the projection so result name collisions are rejected.
        if (hasRelation && typeof field === 'string' && FIELD.test(field) && !model.columns.has(field)) {
            const previous = source.query({columns:expressions.join(','), limit:1});
            if (previous.columns.some(column => column.name === field)) continue;
        }
        expressions.push(fieldOf(model, field));
    }
    return expressions;
}

// Only field names from the model enter the expression. Values are bound separately.
function predicate(model, clause, index, bindings) {
    if (!Array.isArray(clause) || clause.length !== 3) throw new TypeError('Invalid query condition');
    const [field, operator, value] = clause;
    const column = fieldOf(model, field);
    if (operator === 'exact' && value === null) return column + ' IS NULL';
    const name = 'value_' + index;
    bindings[name] = value;
    if (operator === 'exact') return column + ' = :' + name;
    if (!['startswith','istartswith','contains','icontains'].includes(operator) || typeof value !== 'string') {
        throw new TypeError('Invalid text query condition');
    }
    const compare = expression => operator.startsWith('i') ? 'LOWER(' + expression + ')' : expression;
    const text = compare('CAST(' + column + ' AS TEXT)');
    const term = compare(':' + name);
    if (operator.endsWith('startswith')) return `SUBSTR(${text},1,LENGTH(${term})) = ${term}`;
    return value === '' ? column + ' IS NOT NULL' : `REPLACE(${text},${term},'') <> ${text}`;
}

/** One application supplies model queries. The caller owns the database connection. */
export class AsqueelDb extends UnsupportedDb {
    capabilities = dbCapabilities({base:true, extended:['table']});

    constructor(queries) {
        super();
        this.queries = queries;
    }

    modelTable(table) {
        if (typeof table !== 'string' || !TABLE.test(table)) throw new TypeError('Expected a qualified table name');
        return this.queries.resolveTable(table, false);
    }

    pkey(table) { return this.modelTable(table).a.pkey; }
    captionField(table) { return this.modelTable(table).a.caption_field; }
    table(name) { return this.queries.table(name); }

    query(table, columns, where = [], orderBy = [], limit = null) {
        const model = this.modelTable(table);
        if (!Array.isArray(columns) || !columns.length || !Array.isArray(where) || !Array.isArray(orderBy)) {
            throw new TypeError('Expected columns, conditions and ordering as lists');
        }
        const source = this.table(table);
        const expressions = projections(model, source, columns);
        const options = {columns:expressions.join(',')};
        if (where.length) {
            options.sqlparams = {};
            options.where = where.map((clause, index) => predicate(model, clause, index, options.sqlparams)).join(' AND ');
        }
        if (orderBy.length) {
            options.order_by = orderBy.map(field => field.startsWith('-')
                ? fieldOf(model, field.slice(1)) + ' DESC' : fieldOf(model, field)).join(',');
        }
        if (limit !== null) {
            if (!Number.isSafeInteger(limit) || limit < 1) throw new RangeError('Expected a positive limit');
            options.limit = limit;
        }
        const query = source.query(options);
        const names = query.columns.map(column => column.name);
        if (names.length !== expressions.length || new Set(names).size !== names.length) {
            throw new TypeError('Ambiguous query column');
        }
        return query;
    }
}

export {VirtualSelectionStore} from './virtual-selection.mjs';
