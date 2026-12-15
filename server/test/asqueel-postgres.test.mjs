/** The invoices database of the gallery on a real PostgreSQL server. CI has no PostgreSQL: run it by hand,
 * with the PostgreSQL environment of the server (for example PGHOST=/tmp):
 *
 *     node --test test/asqueel-postgres.test.mjs
 *
 * Without PGDATABASE the test opens gramlot_base_asqueel. */
import {DbPage} from '@gramlot/gramlot/db';
import test from 'node:test';
import assert from 'node:assert/strict';
import {openInvoiceDatabase} from '../gallery/base/asqueel.mjs';

test('the invoices database serves the selectors and the joined queries of the lessons', async () => {
    const db = await openInvoiceDatabase();
    const page = new DbPage();
    page.application = {db};
    try {
        const states = await page.dbSelect({table: 'invc.state', caption_field: 'name', select_qs: '', limit: null});
        assert.ok(states.rows.length > 1);
        assert.deepEqual(Object.keys(states.rows[0]), ['code', 'name']);
        assert.deepEqual(states.rows.map(row => row.name), states.rows.map(row => row.name).toSorted());

        const victoria = await page.dbSelect({table: 'invc.state', caption_field: 'name', select_id: 'VIC'});
        assert.deepEqual(victoria, {rows: [{code: 'VIC', name: victoria.rows[0].name}], identifier: 'code', caption: 'name'});

        const customers = await page.dbSelect({table: 'invc.customer', caption_field: 'account_name', select_qs: 'a', auxColumns: '@state.name',
            hiddenColumns: '_state_name',
            condition: '$state=:state', state: 'VIC', limit: 5});
        assert.ok(customers.rows.length > 0 && customers.rows.length <= 5);
        assert.deepEqual(customers.columns, ['account_name', '_state_name']);
        assert.deepEqual(customers.headers, ['Customer', 'State']);
        assert.ok(customers.rows.every(row => row._state_name === victoria.rows[0].name));

        const [first] = customers.rows;
        const other = await page.dbSelect({table: 'invc.customer', caption_field: 'account_name', select_id: first.id, condition: '$state=:state', state: 'NSW'});
        assert.deepEqual([other.rows[0].id, other.errors], [first.id, 'Current value does not fit condition.']);

        const rows = await db.table('invc.invoice_row').query({
            columns: '@invoice_id.@customer_id.account_name AS customer_name, @product_id.code AS product_code',
            limit: 1,
        }).fetch();
        assert.ok(rows[0].customer_name && rows[0].product_code);
    } finally {
        await db.close();
    }
});
