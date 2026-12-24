import test from 'node:test';
import assert from 'node:assert/strict';
import {defineModel} from '@asqueel/asqueel-js';
import {relationLevel} from '../src/db/asqueel-relations.mjs';
import {Projection, totalsProjection} from '../src/db/selection-projection.mjs';
import {VirtualSelectionStore} from '../src/db/virtual-selection.mjs';

const {source}=defineModel(root=>{
    const pkg=root.db({name:'demo',implementation:'postgres'}).packages()
        .package({name:'invc',sqlschema:'invc',sqlprefix:false});
    const invoice=pkg.table({name:'invoice',pkey:'id',caption_field:'label'});
    invoice.column({name:'id',dtype:'I'});
    invoice.column({name:'label',dtype:'T'});
    const row=pkg.table({name:'invoice_row',pkey:'id'});
    row.column({name:'id',dtype:'I'});
    row.column({name:'quantity',dtype:'I'});
    row.column({name:'invoice_id',dtype:'I'}).relation({related_column:'invc.invoice.id'});
    const tax=pkg.table({name:'tax',pkey:'id'});
    tax.column({name:'id',dtype:'I'});
    tax.column({name:'amount',dtype:'N'});
    tax.column({name:'note',dtype:'T'});
    tax.column({name:'row_id',dtype:'I'}).relation({related_column:'invc.invoice_row.id',relation_name:'taxes'});
});
const spec={table:'invc.invoice_row',columns:'$id,@invoice_id.label AS title',fields:['id','title']};
const add=(field,operations)=>({field,operations,placement:'after'});
const path='@invoice_id.@invc_invoice_row_invoice_id.';

test('key reuses its existing caption and removed fields stay projected',()=>{
    const p=new Projection(spec,source).change(add('@invoice_id'));
    assert.equal(p.cells.get('invoice_id').field_getter,'title');
    assert.equal(p.extra.size,1);
    const q=p.change({field:'invoice_id',placement:'remove'}).change(add('@invoice_id'));
    assert.deepEqual(q.query,p.query);
    assert.deepEqual(q.visible,p.visible);
});
test('many scopes compile inside out with stable aliases and bound separators',()=>{
    const p=new Projection(spec,source).change(add(path+'quantity','sum'));
    assert.equal(p.visible.at(-1),'agg_48c0a8e6d47149ee6b75');
    const nested=p.change(add(path+'@taxes.amount','sum,avg'));
    assert.ok(nested.query.columns.includes(path+'avg(@taxes.sum($amount))'));
    const j=p.change({...add('@taxes.note','join'),separator:"a'b"});
    assert.deepEqual(Object.values(j.query.sqlparams),["a'b"]);
    assert.ok(!j.query.columns.includes("a'b"));
    for(const request of [add('@taxes.note','avg'),add('@taxes.amount','join'),add(path+'@taxes.amount','sum'),add(path+'@taxes.note','join,count'),add('@missing.amount','sum')])
        assert.throws(()=>p.change(request));
});
test('formula bounds, zero divisors and names are validated on the server',()=>{
    const compile=tree=>totalsProjection(JSON.stringify([tree]),new Set(['id']));
    const name={kind:'name',value:'id'};
    const plan=compile({kind:'binary',operator:'/',left:name,right:{kind:'number',value:'0'}});
    assert.match(plan.columns,/NULLIF/);
    assert.equal(plan.sqlparams.grid_literal_0,'0');
    let deep=name;
    for(let i=0;i<26;i++)deep={kind:'unary',operator:'-',child:deep};
    for(const bad of [deep,{kind:'name',value:'label'},{kind:'number',value:'1);'},{kind:'binary',operator:'=',left:name,right:name}])
        assert.throws(()=>compile(bad));
});
test('only a new expression replaces the cache and a failed fetch retains the working view',async()=>{
    class Store extends VirtualSelectionStore {}
    Object.assign(Store,spec);
    const s=new Store();
    s.main({dataController(){}});
    s.projection=new Projection(spec,source);
    s.limit='500';s.cached=true;
    let fetches=0;
    s.table={query:()=>({fetch:async()=>{if(++fetches===2)throw Error('Rejected');}})};
    const replies=[];
    s.publish=(topic,result,{pageId})=>replies.push({topic,result,pageId});
    async function drop(change){
        s.selection_column(null,{...change,_subscription_metadata:{pageId:'page'}});
        await s.pending;
    }
    await drop(add('quantity'));
    await drop({field:'quantity',placement:'remove'});
    await drop(add('quantity'));
    assert.equal(fetches,1);
    const view=s.projection;
    await drop(add(path+'quantity','sum'));
    assert.equal(fetches,2);
    assert.equal(s.projection,view);
    assert.equal(replies[0].pageId,'page');
    assert.equal(replies[0].topic,'selection_column_error');
    s.close();
});

test('the resolver supplies each inverse edge to the Grid aggregate prompt',()=>{
    const rows=relationLevel(source,[spec.table],{table:spec.table,path:path+'@taxes'});
    assert.equal(rows.getNode('note').attr.many_path,'invc_invoice_row_invoice_id.taxes');
});

test('dragging a relation whose numeric key is cached adds only the text caption',()=>{
    const initial=new Projection({...spec,columns:'$id,$invoice_id',fields:['id','invoice_id']},source);
    const p=initial.change(add('@invoice_id'));
    assert.equal(p.extra.size,1);
    const caption=p.cells.get('invoice_id').field_getter;
    assert.equal(caption,'_invoice_id_label');
    assert.equal(p.extra.get(caption).dtype,'T');
    assert.ok(!p.totalFields.has(caption));
    assert.deepEqual(p.change(add('@invoice_id')).query,p.query);
});
