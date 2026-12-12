/** Read the two real Invoice tables in the same read-only mode as the gallery. */
import assert from 'node:assert/strict';
import test from 'node:test';

test('Asqueel selectors search, resolve identities, project relations and distinguish hard and weak conditions',
    {skip: process.env.GRAMLOT_TEST_INVOICE_DB !== '1'}, async t => {
        const {openInvoiceSelectors} = await import('../gallery/base/asqueel.mjs');
        const {selectors, close} = await openInvoiceSelectors();
        t.after(close);
        const states = await selectors.select({dbtable: 'states', _querystring: '', limit: 4});
        assert.equal(states.rows.length, 4);
        const state = states.rows[0].code;
        const customer = {
            dbtable: 'customers', condition: '$state=:state', state,
            hiddenColumns: 'suburb,state', auxColumns: '@state.name',
        };
        const choices = await selectors.select({...customer, _querystring: ''});
        assert(choices.rows.length > 0);
        assert(choices.rows.every(row => row.state === state));
        assert.deepEqual(choices.columns, ['account_name', '_state_name']);
        assert.deepEqual(choices.headers, ['Customer', 'State']);
        const id = choices.rows[0].id;
        const invalid = await selectors.select({...customer, _id: id, state: 'none'});
        assert.equal(invalid.rows[0].id, id);
        assert.equal(invalid.errors, 'Current value does not fit condition.');
        const weak = await selectors.select({...customer, _id: id, state: 'none', weakCondition: true});
        assert.equal(weak.rows[0].id, id);
        assert.equal(weak.errors, undefined);
        assert((await selectors.select({...customer, state: 'none', weakCondition: true, _querystring: ''})).rows.length);
        assert.deepEqual((await selectors.select({...customer, _querystring: '%_%_!'})).rows, []);
        assert.deepEqual((await selectors.select({dbtable: 'states', _id: state, caption_field: 'code'})).rows,
            [{code: state}]);
        await assert.rejects(selectors.select({...customer, _id: id, _querystring: ''}));
        await assert.rejects(selectors.select({...customer, _querystring: '', hiddenColumns: 'unknown'}));
        await assert.rejects(selectors.select({...customer, _querystring: '', where: '$id=:id'}));
    });

test('relation metadata follows the allowed root, ordered forward keys and lazy reverse branches', async () => {
    const {readFile} = await import('node:fs/promises');
    const {SqlBuilder} = await import('@asqueel/asqueel-js');
    const {TreeStoreResolver} = await import('@gramlot/gramlot/page');
    const {AsqueelRelations} = await import('../src/db/asqueel-relations.mjs');
    const file = new URL(import.meta.resolve('@gramlot/gramlot-examples/base/invoice_model.tytx'));
    const model = SqlBuilder.fromTytx((await readFile(file, 'utf8')).trimEnd()).resolve();
    class CustomerPage extends AsqueelRelations { static relationRoots = ['invc.customer']; }
    const page = new CustomerPage();
    page.database = {model};
    const table = 'invc.customer';
    const inverse = '@invc_invoice_customer_id';
    const invoice = page.relation_tree({table, path:inverse});
    assert.deepEqual(invoice.getNodes().map(node => node.label),
        ['id', 'inv_number', 'customer_id', '@customer_id', 'date', 'total', '@invc_invoice_row_invoice_id']);
    assert.equal(invoice.getNode('inv_number').attr.dtype, 'C');
    assert.equal(invoice.getNode('inv_number').attr.prfx, 'invoice');
    assert.equal(invoice.getNode('@customer_id').attr.loop, true);
    const lines = invoice.getNode('@invc_invoice_row_invoice_id');
    assert.equal(lines.attr.badge, 'RM');
    assert.ok(lines.resolver instanceof TreeStoreResolver);
    const product = page.relation_tree({table, path:inverse + '.' + lines.label + '.@product_id'});
    assert.equal(product.getNode('code').attr.prfx, 'invoice_invoice_row_product');
    assert.equal(product.getNode('code').attr.fieldpath, inverse + '.' + lines.label + '.@product_id.code');
    assert.throws(() => page.relation_tree({table:'invc.product'}), /root/);
    assert.throws(() => page.relation_tree({table, path:'id'}), /path/);
    assert.throws(() => page.relation_tree({table, path:'@invented'}), /path/);
});
