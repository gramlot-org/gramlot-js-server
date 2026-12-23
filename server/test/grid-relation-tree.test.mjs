import test from 'node:test';
import assert from 'node:assert/strict';
import {GramlotBuilder, bundledCollections} from '@gramlot/gramlot';
import {AsqueelRelations} from '../src/db/asqueel-relations.mjs';

test('a configured table delegates field discovery to the native relation tree', () => {
    class Page extends AsqueelRelations {
        static relationRoots = ['invc.invoice_row'];
    }
    const page = Object.create(Page.prototype);
    const builder = new GramlotBuilder(null, {page, collections:bundledCollections});
    const options = {datapath:'invoice', storepath:'.rows', rowMode:'attributes',
        table:'invc.invoice_row', configurable:true, structpath:'.view'};
    builder.root.frameGrid(options);
    const wire = builder.toTytx();
    for (const token of ['treeStoreMount', 'relation_tree', 'treeInspect', 'treeFavoriteToggle', 'gridFields.field']) {
        assert.ok(wire.includes(token), token);
    }
    assert.throws(() => builder.root.frameGrid({...options,table:'private.order'}), /not exposed/);
});
