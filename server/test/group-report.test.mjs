import test from 'node:test';
import assert from 'node:assert/strict';
import {GroupReport} from '../src/db/group-report.mjs';

const spec={fields:['state','issued','price'],numeric:['price'],decimal:[]};
const plan=[{field:'state',caption:'State',mode:'break'},
    {field:'issued',caption:'Month',mode:'date',pattern:'YYYY-MM'},
    {field:'price',caption:'Amount',mode:'sum',minimum:2}];

test('expansion and detail filters use the same null and date expressions',async()=>{
    const report=new GroupReport(spec,plan,true,true,3);
    const queries=[];
    const cache={query(q){queries.push(q);return {fetch:async()=>[{d0:null,d1:'2022-01',nrows:2,m0:10}]};}};
    await report.read(cache);
    await report.read(cache,'g3_0');
    assert.match(queries[1].where,/\$state IS NULL/);
    assert.match(queries[1].having,/SUM\(\$price\) >= :/);
    const {where,sqlparams}=report.filter(['g3_1']);
    assert.match(where,/TO_CHAR\(\$issued,\s*'YYYY-MM'\) = :/);
    assert.deepEqual(Object.values(sqlparams),['2022-01']);
    assert.throws(()=>report.filter(['stale']));
    assert.throws(()=>new GroupReport(spec,[{...plan[1],pattern:"YYYY'"}],true,true,4));
});

test('scrolling a flat result never runs another grouped query',async()=>{
    let calls=0;
    const cache={query(){calls++;return {fetch:async()=>[{d0:'A'},{d0:'B'}]};}};
    const report=new GroupReport(spec,[plan[0]],false,true,1);
    await report.read(cache,null,0,1);
    await report.read(cache,null,1,1);
    assert.equal(calls,1);
    assert.deepEqual(Object.values(report.filter(['g1_1']).sqlparams),['B']);
});
