/** Read-only invoice database for the Asqueel gallery. */
import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {SqlBuilder} from '@asqueel/asqueel-js';
import {openNodePostgres} from '@asqueel/asqueel-js/adapters/postgres';
import {AsqueelDb} from '../../src/db/asqueel.mjs';

export const LOCAL_DATABASE = 'gramlot_base_asqueel';
const MODEL = import.meta.resolve('@gramlot/gramlot-examples/base/invoice_model.tytx');

class InvoiceDatabase extends AsqueelDb {
    constructor(queries, adapter) {
        super(queries);
        this.adapter = adapter;
    }
    close() { return this.adapter.close(); }
}

/** Open the model with the PostgreSQL settings of the process. */
export async function openInvoiceDatabase() {
    const source = (await readFile(fileURLToPath(MODEL), 'utf8')).trim();
    const adapter = await openNodePostgres({
        database: process.env.PGDATABASE ?? LOCAL_DATABASE, options: '-c statement_timeout=120000',
    });
    try {
        const [session] = await adapter.query('SHOW transaction_read_only');
        if (session.transaction_read_only !== 'on') throw new Error('Read-only connection required');
        const queries = SqlBuilder.fromTytx(source).queries(adapter);
        return new InvoiceDatabase(queries, adapter);
    } catch (error) {
        await adapter.close();
        throw error;
    }
}
