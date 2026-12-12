/** Explicitly registered database selectors using public Asqueel query APIs.
 * The Python counterpart is gramlot_py_server/db/asqueel.py. */

const FIELD = /^[A-Za-z_][A-Za-z0-9_]*$/;
const REFERENCE = /^(?:[A-Za-z_][A-Za-z0-9_]*|(?:@[A-Za-z_][A-Za-z0-9_]*\.)+[A-Za-z_][A-Za-z0-9_]*)$/;
const INTEGER_DTYPES = new Set(['I', 'L', 'serial', 'serial4', 'serial8']);
const TEXT_DTYPES = new Set(['T', 'A', 'C']);

function names(value) {
    if (typeof value !== 'string') throw new TypeError('Field lists must be comma-separated names');
    return value.split(',').map(part => part.trim()).filter(Boolean);
}

function identity(value, expected) {
    const valid = expected === 'int' ? Number.isSafeInteger(value) : typeof value === 'string' && value !== '';
    if (!valid) throw new TypeError('Selection identity must match the registered string or safe integer key');
}

function unique(values) {
    return [...new Set(values)];
}

function withoutMinus(field) {
    return field.startsWith('-') ? field.slice(1) : field;
}

/** The model column of a field or of a relation path, or null. Python `model_table.column(field)`.
 * A relation step is a column with a relation, or the name of that relation. */
function modelColumn(database, tableName, field) {
    let table = database.resolveTable(tableName, false);
    const steps = field.split('.');
    for (const step of steps.slice(0, -1)) {
        const relation = [...table.columns.values()].flatMap(column => column.children
            .filter(node => node.tag === 'relation')
            .filter(node => '@' + (node.a.name ?? column.a.name) === step))[0];
        if (relation === undefined) return null;
        table = database.resolveTable(relation.a.related_column.split('.').slice(0, -1).join('.'), false);
    }
    const column = table.columns.get(steps.at(-1));
    return column === undefined ? null : {name: column.a.name, dtype: column.a.dtype, attributes: column.a};
}

/** The output name of a projection without an alias: the name of Python `compiled.columns`.
 * Asqueel JS `SelectCompiler.projections` gives `$field` the name `field` and a relation path its text
 * with each non-word character replaced by `_`. */
function projectionName(expression) {
    return expression.startsWith('$') ? expression.slice(1) : expression.replace(/\W/g, '_');
}

function header(column) {
    return column.attributes.name_short || column.attributes.name_long || column.name;
}

/** Adapt configured model fields to the existing Gramlot selector response.
 *
 * The application supplies the model queries of one Asqueel JS database (`ModelQueries`). Registration is
 * trusted application code; requests use declared equality filters and registered ordinary projections.
 * Auxiliary model fields and relation paths are resolved by Asqueel on demand. */
export class AsqueelSelect {
    constructor(database) {
        this.database = database;
        this.tables = new Map();
    }

    register(name, table, {identifier, caption = null, search = null, columns = [], order_by = [], filters = [],
                           where = null, sqlparams = null} = {}) {
        if (this.tables.has(name)) throw new Error(`Selection table already registered: ${name}`);
        const defaultSearch = search === null;
        const defaultOrder = !order_by.length;
        const parameters = {...(sqlparams ?? {})};
        if (Object.keys(parameters).some(key => key.startsWith('selector_'))) {
            throw new Error('selector_ parameters are reserved');
        }
        const modelTable = this.database.resolveTable(table, false);
        if (caption === null) {
            caption = modelTable.a.caption_field ?? null;
            if (caption === null) throw new Error(`Selection '${name}' requires caption or model caption_field`);
        }
        if (typeof caption !== 'string' || !FIELD.test(caption)) {
            throw new Error('Selection caption must be a model field name');
        }
        search = search !== null ? [...search] : [caption];
        columns = unique([identifier, caption, ...columns]);
        const ordering = order_by.length ? [...order_by] : [caption, identifier];
        const fields = [identifier, caption, ...search, ...filters, ...ordering.map(withoutMinus)];
        if (!search.length || fields.some(field => typeof field !== 'string' || !FIELD.test(field))) {
            throw new Error('Register simple key, caption, search, filter and ordering fields');
        }
        if (columns.some(field => typeof field !== 'string' || !REFERENCE.test(field))) {
            throw new Error('Register model fields or relation paths');
        }
        if (!ordering.map(withoutMinus).every(field => columns.includes(field))) {
            throw new Error('Ordering fields must be exposed');
        }
        for (const field of [...fields, ...columns]) {
            if (modelColumn(this.database, table, field) === null) throw new Error(`Unknown registered field: ${field}`);
        }
        const expressions = columns.map(field => field.startsWith('@') ? field : '$' + field);
        this.database.table(table).query({columns: expressions.join(','), limit: 1}).compiled;
        const compiled = expressions.map(projectionName);
        if (new Set(compiled).size !== columns.length) throw new Error('Ambiguous selector projection');
        const projections = Object.fromEntries(compiled.map((output, index) => [output, expressions[index]]));
        const headers = Object.fromEntries(compiled.map((output, index) =>
            [output, header(modelColumn(this.database, table, columns[index]))]));
        const dtype = modelColumn(this.database, table, identifier).dtype;
        if (!INTEGER_DTYPES.has(dtype) && !TEXT_DTYPES.has(dtype)) {
            throw new TypeError('Selection identifiers require a text or integer model field');
        }
        const identityType = INTEGER_DTYPES.has(dtype) ? 'int' : 'str';
        this.tables.set(name, Object.freeze({
            table, identifier, caption, search, columns: compiled, order_by: ordering, filters: [...filters], where,
            sqlparams: parameters, identityType, expressions: projections, headers, defaultSearch, defaultOrder,
        }));
        return this;
    }

    async select({dbtable, _querystring, _id, columns = null, hiddenColumns = null, auxColumns = null, order_by = null,
                  limit = 10, caption_field = null, ignoreCase = true, condition = null, weakCondition = false,
                  ...filters} = {}) {
        if (!this.tables.has(dbtable)) throw new Error('Unknown selection table');
        if ((_querystring === undefined) === (_id === undefined)) {
            throw new Error('Supply exactly one of _querystring or _id');
        }
        if (limit !== null && (!Number.isInteger(limit) || limit < 1)) {
            throw new Error('limit must be a positive integer or None for the complete option list');
        }
        if (typeof ignoreCase !== 'boolean') throw new TypeError('ignoreCase must be boolean');
        const definition = this.tables.get(dbtable);
        const caption = caption_field === null ? definition.caption : caption_field;
        if (typeof caption !== 'string' || !FIELD.test(caption) || !definition.columns.includes(caption)) {
            throw new Error('caption_field must name an exposed selection field');
        }
        const searchFields = definition.defaultSearch ? [caption] : definition.search;
        const defaultOrder = definition.defaultOrder ? [caption, definition.identifier] : definition.order_by;
        const auxiliary = auxColumns !== null
            ? unique(names(auxColumns).map(field => field.startsWith('$') ? field.slice(1) : field)) : [];
        if (auxiliary.some(field => !REFERENCE.test(field))) {
            throw new Error('Auxiliary columns must be model fields or relation paths');
        }
        const ordering = order_by !== null ? names(order_by) : defaultOrder;
        if (!ordering.length || !ordering.map(withoutMinus).every(field => definition.columns.includes(field))) {
            throw new Error('Ordering field is not exposed by this selection');
        }
        if (condition !== null && (typeof condition !== 'string' || !condition.trim())) {
            throw new TypeError('condition must be a nonempty Asqueel expression');
        }
        if (typeof weakCondition !== 'boolean' && (typeof weakCondition !== 'string' || !weakCondition.trim())) {
            throw new TypeError('weakCondition must be boolean or an Asqueel expression');
        }
        // As in legacy dbSelect, a weak condition accompanies an explicit condition.
        if (condition === null) {
            weakCondition = false;
            if (!Object.keys(filters).every(field => definition.filters.includes(field))) {
                throw new Error('Unknown selection filter');
            }
        }
        if (Object.keys(filters).some(field => field.startsWith('selector_') || Object.hasOwn(definition.sqlparams, field))) {
            throw new Error('Selection parameters cannot replace server-owned bindings');
        }
        const predicates = definition.where ? [definition.where] : [];
        const parameters = {...definition.sqlparams};
        for (const [index, [field, value]] of Object.entries(filters).entries()) {
            if (condition !== null) {
                parameters[field] = value;
            } else if (value === null) {
                predicates.push(`$${field} IS NULL`);
            } else {
                const name = `selector_filter_${index}`;
                predicates.push(`$${field} = :${name}`);
                parameters[name] = value;
            }
        }
        if (_id !== undefined) {
            identity(_id, definition.identityType);
            predicates.push(`$${definition.identifier} = :selector_id`);
            parameters.selector_id = _id;
        } else if (typeof _querystring !== 'string') {
            throw new TypeError('_querystring must be text');
        }

        const table = this.database.table(definition.table);
        const projections = {...definition.expressions};
        const headers = {...definition.headers};
        let visible = [];
        if (auxiliary.length) {
            const expressions = auxiliary.map(field => field.startsWith('@') ? field : '$' + field);
            table.query({columns: expressions.join(','), limit: 1}).compiled;
            visible = expressions.map(projectionName);
            if (new Set(visible).size !== visible.length) throw new Error('Ambiguous selector projection');
            for (const [index, name] of visible.entries()) {
                if (Object.hasOwn(projections, name) && projections[name] !== expressions[index]) {
                    throw new Error('Ambiguous selector projection');
                }
                projections[name] = expressions[index];
                headers[name] = header(modelColumn(this.database, definition.table, auxiliary[index]));
            }
        }
        const projected = unique([definition.identifier, caption,
            ...(columns !== null ? names(columns) : []),
            ...(hiddenColumns !== null ? names(hiddenColumns) : []), ...visible]);
        if (!projected.every(field => Object.hasOwn(projections, field))) {
            throw new Error('Requested field is not exposed by this selection');
        }

        const hard = weakCondition !== true ? condition : null;
        const soft = typeof weakCondition === 'string' ? weakCondition : weakCondition === true ? condition : null;
        let errors = null;
        const fetch = async (search = null, {eligibility = []} = {}) => {
            const conditions = [...predicates, ...eligibility.filter(Boolean), ...(search ? [search] : [])];
            const options = {
                columns: projected.map(field => projections[field]).join(','),
                order_by: ordering.map(field => field.startsWith('-') ? `$${field.slice(1)} DESC` : `$${field}`).join(','),
                sqlparams: parameters,
            };
            if (conditions.length) options.where = conditions.map(item => `(${item})`).join(' AND ');
            const rowLimit = _id !== undefined ? 1 : limit;
            if (rowLimit !== null) options.limit = rowLimit;
            const result = await table.query(options).fetch();
            return result.map(row => Object.fromEntries(projected.map(field => [field, row[field]])));
        };

        let rows;
        if (_id !== undefined) {
            rows = await fetch(null, {eligibility: [hard]});
            if (!rows.length && hard) {
                rows = await fetch();
                if (rows.length) errors = 'Current value does not fit condition.';
            }
        } else {
            parameters.selector_query = _querystring;
            const needle = ignoreCase ? 'LOWER(:selector_query)' : ':selector_query';
            let expressions = searchFields.map(field => `COALESCE(CAST($${field} AS TEXT),'')`);
            if (ignoreCase) expressions = expressions.map(expression => `LOWER(${expression})`);
            const prefix = expressions.map(expr => `SUBSTR(${expr},1,LENGTH(${needle})) = ${needle}`).join(' OR ');
            const contains = expressions.map(expr => `REPLACE(${expr},${needle},'') <> ${expr}`).join(' OR ');
            const search = async eligibility => {
                if (_querystring === '') return fetch(null, {eligibility});
                const found = await fetch(prefix, {eligibility});
                return found.length ? found : fetch(contains, {eligibility});
            };
            rows = await search([hard, soft]);
            if (!rows.length && soft) rows = await search([hard]);
        }
        for (const row of rows) {
            identity(row[definition.identifier], definition.identityType);
            if (typeof row[caption] !== 'string') throw new TypeError('Selection caption must be text');
        }
        const result = {rows, identifier: definition.identifier, caption};
        if (errors) result.errors = errors;
        if (auxColumns !== null) {
            const display = unique([caption, ...(columns ? names(columns) : []), ...visible]);
            Object.assign(result, {columns: display, headers: display.map(field => headers[field])});
        }
        return result;
    }
}
