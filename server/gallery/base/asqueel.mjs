import {readFile} from 'node:fs/promises';
import {SqlBuilder} from '@asqueel/asqueel-js';
import {openNodePostgres} from '@asqueel/asqueel-js/adapters/postgres';
import {AsqueelSelect} from '../../src/db/asqueel.mjs';

export async function openInvoiceSelectors() {
    const source = new URL(import.meta.resolve('@gramlot/gramlot-examples/base/invoice_model.tytx'));
    const model = SqlBuilder.fromTytx((await readFile(source, 'utf8')).trimEnd());
    const adapter = await openNodePostgres({
        host: process.env.PGHOST || '/tmp',
        database: process.env.PGDATABASE || 'gramlot_base_asqueel',
        options: '-c default_transaction_read_only=on -c statement_timeout=120000',
    });
    try {
        const queries = model.queries(adapter);
        const selectors = new AsqueelSelect(queries)
            .register('states', 'invc.state', {identifier: 'code', caption: 'name', order_by: ['name']})
            .register('customers', 'invc.customer', {
                identifier: 'id', caption: 'account_name', columns: ['suburb', 'state'],
                order_by: ['account_name', 'id'], conditions: ['state'],
            });
        return {selectors, queries, close: () => adapter.close()};
    } catch (error) {
        await adapter.close();
        throw error;
    }
}
