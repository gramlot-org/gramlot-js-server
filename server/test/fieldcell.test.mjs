import assert from 'node:assert/strict';
import test from 'node:test';
import {defineModel} from '@asqueel/asqueel-js';
import {fieldcell} from '../src/db/asqueel-relations.mjs';

test('fieldcell projects the key and caption through authorized to-one paths', () => {
    const model = defineModel(root => {
        const pkg = root.db({name:'demo', implementation:'postgres'}).packages()
            .package({name:'invc', sqlschema:'invc', sqlprefix:false});
        const customer = pkg.table({name:'customer', pkey:'id', caption_field:'account_name'});
        customer.column({name:'id',dtype:'I'});
        customer.column({name:'account_name',dtype:'T'});
        const invoice = pkg.table({name:'invoice',pkey:'id'});
        invoice.column({name:'id',dtype:'I'});
        invoice.column({name:'customer_id',dtype:'I'}).relation({related_column:'invc.customer.id'});
        const row = pkg.table({name:'invoice_row',pkey:'id'});
        row.column({name:'id',dtype:'I'});
        row.column({name:'invoice_id',dtype:'I'}).relation({related_column:'invc.invoice.id'});
    });
    const spec = fieldcell(model.source,'invc.invoice_row','@invoice_id.customer_id');
    assert.equal(spec.field,'_invoice_id_customer_id');
    assert.equal(spec.field_getter,'_invoice_id__customer_id_account_name');
    assert.equal(spec.caption_field,'@invoice_id.@customer_id.account_name');
    assert.equal(fieldcell(model.source,'invc.invoice','customer_id').sqlcolumn,
        '$customer_id,@customer_id.account_name AS _customer_id_account_name');
    assert.equal(fieldcell(model.source,'invc.invoice_row','invoice_id').field_getter,'invoice_id');
    assert.throws(()=>fieldcell(model.source,'invc.invoice_row','@missing.id'));
});
