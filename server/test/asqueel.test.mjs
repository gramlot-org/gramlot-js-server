import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {SqlBuilder} from '@asqueel/asqueel-js';
import {TreeStoreResolver} from '@gramlot/gramlot/page';
import {AsqueelSelect} from '../src/db/asqueel.mjs';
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
    page.database = recipe().queries();
    assert.ok(page.relation_tree({table: 'invc.customer', path: '@state'}).getNode('name'));
    Page.relationRoots = 'invc.customer';
    assert.throws(() => page.relation_tree({table: 'invc.customer'}), /relationRoots must be an array/);
});

test('AsqueelSelect registers model fields and relation paths, and refuses the others', () => {
    const selectors = new AsqueelSelect(recipe().queries()).register('customers', 'invc.customer',
        {identifier: 'id', caption: 'account_name', columns: ['suburb', '@state.name'], order_by: ['account_name', 'id']});
    const customers = selectors.tables.get('customers');
    assert.deepEqual(customers.columns, ['id', 'account_name', 'suburb', '_state_name']);
    assert.deepEqual(customers.headers, {id: 'id', account_name: 'Customer', suburb: 'suburb', _state_name: 'State'});
    assert.equal(customers.identityType, 'str');
    assert.throws(() => selectors.register('customers', 'invc.customer', {identifier: 'id', caption: 'account_name'}),
        /already registered/);
    assert.throws(() => selectors.register('other', 'invc.customer', {identifier: 'id', caption: 'nope'}),
        /Unknown registered field: nope/);
    assert.throws(() => selectors.register('other', 'invc.customer', {identifier: 'id', caption: 'account_name',
        columns: ['@state.nope']}), /Unknown registered field: @state.nope/);
    assert.throws(() => selectors.register('other', 'invc.customer', {identifier: 'id', caption: 'account_name',
        order_by: ['suburb']}), /Ordering fields must be exposed/);
    assert.throws(() => selectors.register('other', 'invc.customer', {identifier: 'id', caption: 'account_name',
        sqlparams: {selector_x: 1}}), /selector_ parameters are reserved/);
});

test('AsqueelSelect checks a request before it reads the database', async () => {
    const selectors = new AsqueelSelect(recipe().queries()).register('states', 'invc.state',
        {identifier: 'code', caption: 'name', columns: ['code'], order_by: ['name']});
    await assert.rejects(selectors.select({dbtable: 'nope', _querystring: ''}), /Unknown selection table/);
    await assert.rejects(selectors.select({dbtable: 'states'}), /exactly one of _querystring or _id/);
    await assert.rejects(selectors.select({dbtable: 'states', _querystring: '', limit: 0}), /limit must be/);
    await assert.rejects(selectors.select({dbtable: 'states', _querystring: '', caption_field: 'nope'}),
        /caption_field must name/);
    await assert.rejects(selectors.select({dbtable: 'states', _querystring: '', state: 'VIC'}),
        /Unknown selection filter/);
    await assert.rejects(selectors.select({dbtable: 'states', _id: 7}), /Selection identity/);
});
