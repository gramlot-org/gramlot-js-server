/** A Gramlot dbSelect provider backed by a registered, read-only Asqueel model. */
const fieldName = /^[A-Za-z_][A-Za-z_0-9]*$/;
const fieldPath = /^(?:@[A-Za-z_][A-Za-z_0-9]*\.)*[A-Za-z_][A-Za-z_0-9]*$/;
const expression = name => name.startsWith('@') ? name : '$' + name;
const unique = fields => [...new Set(fields)];

function names(list) {
    if (typeof list !== 'string') throw new TypeError('Field lists must be comma-separated names');
    return list.split(',').map(name => name.trim()).filter(Boolean);
}

function literalIdentity(value, dtype) {
    const valid = ['L', 'I', 'serial', 'serial4', 'serial8'].includes(dtype)
        ? Number.isSafeInteger(value) : typeof value === 'string' && value.length > 0;
    if (!valid) throw new TypeError('Selection identity must match the registered string or safe integer key');
}

export class AsqueelSelect {
    constructor(database) {
        this.database = database;
        this.tables = new Map();
    }

    register(name, table, {identifier, caption, columns = [], order_by = [], conditions = []}) {
        if (this.tables.has(name)) throw new Error('Selection table already registered: ' + name);
        const model = this.database.model.table(table);
        const fields = unique([identifier, caption, ...columns]);
        for (const field of fields) {
            if (!fieldName.test(field) || !model.column(field)) throw new Error('Unknown registered field: ' + field);
        }
        for (const field of order_by) {
            if (!fields.includes(field.replace(/^-/, ''))) throw new Error('Ordering field is not exposed');
        }
        // Only declared equality filters can become conditions. Their values are bound query parameters.
        for (const field of conditions) {
            if (!fields.includes(field)) throw new Error('Condition field is not exposed: ' + field);
        }
        const dtype = model.column(identifier).attributes.dtype;
        this.tables.set(name, {table, model, identifier, caption, fields, dtype, order_by, conditions});
        return this;
    }

    async select(parameters) {
        const {
            dbtable, _id, _querystring, columns, hiddenColumns, auxColumns, caption_field,
            order_by, limit = 10, ignoreCase = true, condition, weakCondition = false, ...filters
        } = parameters;
        const table = this.tables.get(dbtable);
        if (!table) throw new Error('Unknown selection table');
        const byId = Object.hasOwn(parameters, '_id');
        if (byId === Object.hasOwn(parameters, '_querystring')) throw new Error('Supply exactly one of _querystring or _id');
        if (byId) literalIdentity(_id, table.dtype);
        else if (typeof _querystring !== 'string') throw new TypeError('_querystring must be text');
        if (limit !== null && (!Number.isSafeInteger(limit) || limit < 1)) throw new TypeError('limit must be a positive integer or null');
        if (typeof ignoreCase !== 'boolean' || typeof weakCondition !== 'boolean') throw new TypeError('Invalid selector flag');

        const caption = caption_field ?? table.caption;
        if (!table.fields.includes(caption)) throw new Error('caption_field must name an exposed selection field');
        const order = order_by == null ? (table.order_by.length ? table.order_by : [caption, table.identifier]) : names(order_by);
        if (!order.length || order.some(field => !table.fields.includes(field.replace(/^-/, '')))) {
            throw new Error('Ordering field is not exposed by this selection');
        }
        const filter = condition == null ? null : table.conditions.find(field => condition === '$' + field + '=:' + field);
        if (condition != null && !filter) throw new Error('Unknown selection condition');
        if (Object.keys(filters).some(name => name !== filter) || (filter && !Object.hasOwn(filters, filter))) {
            throw new Error('Unexpected selection parameters');
        }
        const visible = columns == null ? [] : names(columns);
        const hidden = hiddenColumns == null ? [] : names(hiddenColumns);
        const auxiliary = auxColumns == null ? [] : unique(names(auxColumns).map(field => field.replace(/^\$/, '')));
        const projections = new Map(table.fields.map(field => [field, field]));
        const aliases = auxiliary.map(field => {
            if (!fieldPath.test(field) || !table.model.column(field)) throw new Error('Unknown auxiliary column: ' + field);
            const alias = field.replace(/\W/g, '_');
            if (projections.has(alias) && projections.get(alias) !== field) throw new Error('Ambiguous selector projection');
            projections.set(alias, field);
            return alias;
        });
        const resultFields = unique([table.identifier, caption, ...visible, ...hidden, ...aliases]);
        if (resultFields.some(field => !projections.has(field))) throw new Error('Requested field is not exposed by this selection');
        const selected = resultFields.map(field => {
            const modelField = projections.get(field);
            return modelField.startsWith('@') ? modelField + ' AS ' + field : expression(modelField);
        });
        const ordering = order.map(field => field.startsWith('-') ? '$' + field.slice(1) + ' DESC' : '$' + field);
        const fetch = (conditioned, search = null) => {
            const predicates = [], sqlparams = {};
            if (conditioned && filter) {
                predicates.push(condition);
                sqlparams[filter] = filters[filter];
            }
            if (byId) {
                predicates.push('$' + table.identifier + '=:selector_id');
                sqlparams.selector_id = _id;
            }
            if (search) {
                // Treat %, _ and ! as literal customer input in both prefix and substring search.
                const quoted = _querystring.replace(/[!%_]/g, character => '!' + character);
                sqlparams.selector_query = (search === 'contains' ? '%' : '') + quoted + '%';
                predicates.push(expression(caption) + (ignoreCase ? ' ILIKE ' : ' LIKE ') + ":selector_query ESCAPE '!'");
            }
            const query = {columns: selected.join(','), order_by: ordering.join(','), sqlparams};
            if (predicates.length) query.where = predicates.join(' AND ');
            if (byId || limit !== null) query.limit = byId ? 1 : limit;
            return this.database.table(table.table).query(query).fetch();
        };
        const search = async conditioned => {
            if (!_querystring) return fetch(conditioned);
            const prefix = await fetch(conditioned, 'prefix');
            return prefix.length ? prefix : fetch(conditioned, 'contains');
        };
        let rows, errors;
        if (byId) {
            rows = await fetch(!weakCondition);
            if (!rows.length && filter && !weakCondition) {
                rows = await fetch(false);
                if (rows.length) errors = 'Current value does not fit condition.';
            }
        } else {
            rows = await search(true);
            if (!rows.length && filter && weakCondition) rows = await search(false);
        }
        for (const row of rows) {
            literalIdentity(row[table.identifier], table.dtype);
            if (typeof row[caption] !== 'string') throw new Error('Selection caption must be text');
        }
        const result = {rows, identifier: table.identifier, caption};
        if (errors) result.errors = errors;
        if (auxColumns != null) {
            result.columns = unique([caption, ...visible, ...aliases]);
            result.headers = result.columns.map(field => table.model.column(projections.get(field)).name_short);
        }
        return result;
    }
}
