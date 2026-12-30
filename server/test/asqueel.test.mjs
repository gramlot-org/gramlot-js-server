import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {SqlBuilder, defineModel} from '@asqueel/asqueel-js';
import {TreeStoreResolver} from '@gramlot/gramlot/page';
import {AsqueelDb, AsqueelPage} from '../src/db/asqueel.mjs';
import {AsqueelRelations, relationLevel} from '../src/db/asqueel-relations.mjs';

const MODEL = fileURLToPath(import.meta.resolve('@gramlot/gramlot-examples/base/invoice_model.tytx'));
const recipe = () => SqlBuilder.fromTytx(readFileSync(MODEL, 'utf8').trim());

test('the root level shows the columns, each foreign key after its column, then the inverse relations', () => {
    const level = relationLevel(recipe().source, ['invc.customer'], {table: 'invc.customer'});
    assert.deepEqual(level.getNodes().map(node => node.label),
        ['id', 'account_name', 'suburb', 'state', '@state', '@invc_invoice_customer_id']);
    const name = level.getNode('account_name');
    assert.deepEqual([name.getAttr('caption'), name.getAttr('fullcaption'), name.getAttr('fieldpath')],
        ['Customer', 'Customer', 'account_name']);
    assert.deepEqual([name.getAttr('node_kind'), name.getAttr('dtype'), name.getAttr('pkg'), name.getAttr('table')],
        ['column', 'T', 'invc', 'customer']);
    assert.equal(name.getAttr('_meta'), null);
    const cell = name.getAttr('fieldcellattr');
    assert.equal(cell.name, 'Customer');
    assert.equal(cell.dtype, 'T');
    assert.ok(Object.keys(cell).every(key=>['name','dtype','format','width'].includes(key)));
    const state = level.getNode('@state');
    assert.ok(state.resolver instanceof TreeStoreResolver);
    assert.deepEqual([state.getAttr('dtype'), state.getAttr('relation_direction'), state.getAttr('caption')],
        ['RO', 'ascending', 'state']);
    assert.deepEqual(state.getAttr('joiner'), {one_relation: 'invc.state.code', many_relation: 'invc.customer.state',
        private_relation: true, case_insensitive: false, onUpdate_sql: 'cascade', mode: 'O', foreignkey: true,
        relation_name: 'invc_customer_state', resolver_kwargs: {}});
    const invoices = level.getNode('@invc_invoice_customer_id');
    assert.deepEqual([invoices.getAttr('dtype'), invoices.getAttr('relation_direction')], ['RM', 'descending']);
});

test('a relation path opens the level of its table and marks a relation back as a loop', () => {
    const level = relationLevel(recipe().source, ['invc.customer'],
        {table: 'invc.customer', path: '@invc_invoice_customer_id'});
    const number = level.getNode('inv_number');
    assert.deepEqual([number.getAttr('fullcaption'), number.getAttr('fieldpath'), number.getAttr('prfx')],
        ['invoice.inv_number', '@invc_invoice_customer_id.inv_number', 'invoice']);
    assert.equal(level.getNode('@customer_id').getAttr('loop'), true);
    assert.equal(level.getNode('@invc_invoice_row_invoice_id').getAttr('loop'), null);
});

test('only the declared roots and real relation steps can be browsed', () => {
    const source = recipe().source;
    assert.throws(() => relationLevel(source, ['invc.customer'], {table: 'invc.invoice'}), /Relation root is not exposed/);
    assert.throws(() => relationLevel(source, ['invc.customer'], {table: 'invc.customer', path: '@nope'}),
        /Unknown relation path/);
    assert.throws(() => relationLevel(source, ['invc.customer'], {table: 'invc.customer', path: 3}),
        /Expected a relation path/);
});

test('AsqueelRelations reads the source of the model queries of the page', () => {
    class Page extends AsqueelRelations {
        static relationRoots = ['invc.customer'];
    }
    const page = Object.create(Page.prototype);
    page.application = {db:new AsqueelDb(recipe().queries())};
    assert.ok(page.relation_tree({table: 'invc.customer', path: '@state'}).getNode('name'));
    Page.relationRoots = 'invc.customer';
    assert.throws(() => page.relation_tree({table: 'invc.customer'}), /relationRoots must be an array/);
});

test('model fields, relations and ordered lookups use bound values', async () => {
    const calls = [];
    const db = new AsqueelDb(recipe().queries({async query(sql, params) {
        calls.push({sql, params});
        return [{id:1, _at_state_name:'Capital'}, {id:2, _at_state_name:null}];
    }}));
    assert.equal(db.pkey('invc.state'), 'code');
    assert.equal(db.capabilities.extended.table, true);
    assert.equal(db.capabilities.extended.migrate, false);
    assert.throws(() => db.migrate(), /unsupported/);
    const query = db.query('invc.customer', ['id','@state.name'],
        [['state','exact','ACT'],['account_name','istartswith',"A'B"]], ['-id'], 3);
    assert.deepEqual(query.columns, [
        {name:'id', dtype:'C', source:'invc.customer.id', name_long:null, name_short:null},
        {name:'_at_state_name', dtype:'A', source:'invc.state.name', name_long:'State', name_short:null},
    ]);
    assert.equal(calls.length, 0);
    const rows = await query.fetch();
    assert.deepEqual(rows, [{id:1, _at_state_name:'Capital'}, {id:2, _at_state_name:null}]);
    assert.match(calls[0].sql,/AS "_at_state_name"/);
    assert.match(calls[0].sql,/ORDER BY .* DESC/);
    assert.match(calls[0].sql,/LIMIT 3/);
    assert.ok(!calls[0].sql.includes("A'B"));
    assert.deepEqual(calls[0].params,['ACT',"A'B"]);
    for (const op of ['contains','icontains','startswith']) {
        await db.query('invc.customer',['id'],[['account_name',op,'A']]).fetch();
    }
    assert.equal(calls.length,4);
});

test('an empty result preserves projection order and metadata before and after fetch', async () => {
    let calls = 0;
    const db = new AsqueelDb(recipe().queries({async query() {
        calls++;
        return [];
    }}));
    const query = db.query('invc.customer', ['@state.name','account_name']);
    const columns = query.columns;
    assert.deepEqual(columns.map(column => column.name), ['_at_state_name','account_name']);
    assert.equal(calls, 0);
    assert.deepEqual(await query.fetch(), []);
    assert.equal(calls, 1);
    assert.deepEqual(query.columns, columns);
});

test('a hidden result name reuses only a preceding relation without fetching it', async () => {
    let calls = 0;
    const db = new AsqueelDb(recipe().queries({async query() {
        calls++;
        return [{_at_state_name:'West', id:1}, {_at_state_name:null, id:2}];
    }}));
    const fields = ['@state.name', 'id', '_at_state_name'];
    const query = db.query('invc.customer', fields, [], ['id']);
    assert.deepEqual(query.columns.map(column => column.name), ['_at_state_name', 'id']);
    assert.equal(query.columns[0].source, 'invc.state.name');
    assert.equal(query.columns[0].name_long, 'State');
    assert.throws(() => db.query('invc.customer', fields.toReversed()), /column/);
    assert.throws(() => db.query('invc.customer', ['@state.name', '_unknown']), /column/);
    assert.equal(calls, 0);
    assert.deepEqual(await query.fetch(), [{_at_state_name:'West', id:1}, {_at_state_name:null, id:2}]);
    assert.equal(calls, 1);
});

test('a physical field cannot share a result name with a relation', () => {
    const model = defineModel(root => {
        const pkg = root.db({name:'demo', implementation:'sqlite'}).packages()
            .package({name:'app', sqlschema:'main', sqlprefix:false});
        const state = pkg.table({name:'state', pkey:'id'});
        state.column({name:'id', dtype:'I'});
        state.column({name:'name', dtype:'T'});
        const city = pkg.table({name:'city', pkey:'id'});
        city.column({name:'id', dtype:'I'});
        city.column({name:'state', dtype:'I'}).relation({related_column:'app.state.id'});
        city.column({name:'_at_state_name', dtype:'T'});
    });
    const db = new AsqueelDb(model.queries());
    assert.equal(db.query('app.city', ['_at_state_name']).columns[0].source, 'app.city._at_state_name');
    assert.throws(() => db.query('app.city', ['@state.name', '_at_state_name']), /Duplicate generated column '_at_state_name'/);
    assert.throws(() => db.query('app.city', ['_at_state_name', '@state.name']), /Duplicate generated column '_at_state_name'/);
});

test('reject invalid fields, ordering and predicates before executing a query', () => {
    const db = new AsqueelDb(recipe().queries());
    assert.throws(() => db.query('invc.customer',['absent']),/column/);
    assert.throws(() => db.query('invc.customer',['@state.name AS label']),/column/);
    assert.throws(() => db.query('invc.customer',['@state.name','@state.name']),/Ambiguous/);
    assert.throws(() => db.query('invc.customer',['id','id']),/Ambiguous/);
    assert.throws(() => db.query('invc.customer',['id'],[],['unknown']),/column/);
    assert.throws(() => db.query('invc.customer',['id'],[['state','other','X']]),/condition/);
    assert.throws(() => db.query('invc.customer',['id'],[],[],0),/limit/);
    assert.deepEqual(AsqueelPage.requires.db,['extended.table']);
});
