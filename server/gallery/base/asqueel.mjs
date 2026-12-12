/** The invoices database of the Asqueel and Advanced gallery lessons. The Python counterpart is
 * `create_database` and `configure` of public_database.py in gramlot-examples (deploy/galleries).
 *
 * The connection reads the PostgreSQL environment (PGHOST, PGUSER, PGPASSFILE, ...). Without PGDATABASE it
 * opens `gramlot_base_asqueel`, the database of local runs. */
import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {SqlBuilder} from '@asqueel/asqueel-js';
import {openNodePostgres} from '@asqueel/asqueel-js/adapters/postgres';
import {AsqueelSelect} from '../../src/db/asqueel.mjs';

export const LOCAL_DATABASE = 'gramlot_base_asqueel';
const MODEL = import.meta.resolve('@gramlot/gramlot-examples/base/invoice_model.tytx');

/** Open the invoices database read-only. Return `selectors`, the `AsqueelSelect` of the `customers` and
 * `states` selections, `queries`, the model queries of the database, and `close`. */
export async function openInvoiceSelectors() {
    const source = (await readFile(fileURLToPath(MODEL), 'utf8')).trim();
    const adapter = await openNodePostgres({
        database: process.env.PGDATABASE ?? LOCAL_DATABASE, options: '-c statement_timeout=120000',
    });
    try {
        const [session] = await adapter.query('SHOW transaction_read_only');
        if (session.transaction_read_only !== 'on') throw new Error('Read-only connection required');
        const queries = SqlBuilder.fromTytx(source).queries(adapter);
        const selectors = new AsqueelSelect(queries).register('customers', 'invc.customer',
            {identifier: 'id', caption: 'account_name', columns: ['suburb', 'state'], order_by: ['account_name', 'id']});
        selectors.register('states', 'invc.state',
            {identifier: 'code', caption: 'name', columns: ['code'], order_by: ['name']});
        return {selectors, queries, close: () => adapter.close()};
    } catch (error) {
        await adapter.close();
        throw error;
    }
}
