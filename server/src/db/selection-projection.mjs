import {createHash} from 'node:crypto';
import {Bag} from '@gramlot/gramlot/page';
import {columnPath,fieldcell,measurePath} from './relation-model.mjs';

const identifier = /^[a-zA-Z_]\w*$/;
const normalize = type => ({A:'T',C:'T',I:'L'}[type] ?? type);

// Keep the Python adapter's saved column IDs, including quoted separators.
function quoted(value) {
    const quote = value.includes("'") && !value.includes('"') ? '"' : "'";
    const escaped = value.replace(/[\\\x00-\x1f\x7f-\x9f]/g,c =>
        ({'\n':'\\n','\t':'\\t','\r':'\\r','\\':'\\\\'}[c] ?? '\\x'+c.charCodeAt(0).toString(16).padStart(2,'0')));
    return quote + escaped.replaceAll(quote,'\\'+quote) + quote;
}

function measure(source, table, field, operations, separator=', ') {
    let {scopes, dtype, expression} = measurePath(source,table,field);
    if (typeof separator !== 'string' || [...separator].length>64 || separator.includes('\0')) throw Error('Invalid separator');
    if (typeof operations !== 'string') throw Error('Invalid aggregate');
    const ops = operations.split(',');
    if (ops.length!==scopes.length) throw Error('Choose an aggregate for each to-many relation');
    if (ops.slice(0,-1).includes('join')) throw Error('Join is only available on the outermost relation');
    const id = '('+[field,operations,ops.includes('join')?separator:''].map(quoted).join(', ')+')';
    const alias = 'agg_'+createHash('sha256').update(id).digest('hex').slice(0,20);
    const params = {};
    let name = expression.replace(/[@$]/g,'');
    for (const [i,scope] of scopes.entries()) {
        const op = ops[i], numeric = ['I','L','N','R'].includes(dtype), text = ['A','C','T'].includes(dtype);
        const label = scope.replaceAll('@','')+'.'+name;
        name = op==='distinct' ? 'count(distinct '+label+')' : op+'('+label+')';
        if (op==='join' && text) {
            params[alias+'_sep']=separator;
            expression=scope+'.aggregate(join('+expression+', :'+alias+'_sep) AS '+alias+')';
            dtype='T';
            continue;
        }
        if (op==='count'||op==='distinct') dtype='L';
        else if (numeric && ['sum','avg'].includes(op)) dtype='N';
        else if (['min','max'].includes(op) && (text||numeric||['D','H','DHZ'].includes(dtype))) dtype=normalize(dtype);
        else throw Error('Invalid aggregate for this field type');
        expression=scope+'.'+(op==='distinct'?'count(DISTINCT ':op+'(')+expression+')';
    }
    if (!ops.includes('join')) expression+=' AS '+alias;
    return {field:alias, name,dtype,expression,params};
}

export function totalsProjection(plan, fields, aggregate=true) {
    if (typeof plan!=='string'||plan.length>32768) throw Error('Invalid totals request');
    const trees=JSON.parse(plan), sqlparams={};
    if (!Array.isArray(trees)||!trees.length||trees.length>64) throw Error('Invalid number of totals');
    let budget=512, index=0;
    function compile(node,depth=0) {
        if (depth>24 || --budget<0 || !node) throw Error('Formula too complex');
        const {kind,value,operator:op}=node;
        if (kind==='name' && fields.has(value) && identifier.test(value)) return '$'+value;
        if (kind==='number' && typeof value==='string' && /^(?:\d{1,18}(?:\.\d{0,16})?|\.\d{1,16})$/.test(value)) {
            const key='grid_literal_'+index++;
            sqlparams[key]=value;
            return 'CAST(:'+key+' AS NUMERIC)';
        }
        if (kind==='unary' && ['+','-'].includes(op)) return '('+op+compile(node.child,depth+1)+')';
        if (kind==='binary' && ['+','-','*','/','%'].includes(op)) {
            let left=compile(node.left,depth+1), right=compile(node.right,depth+1);
            if (op==='/'||op==='%') right='NULLIF('+right+', 0)';
            if (op==='/') left='(1.0 * '+left+')';
            return '('+left+' '+op+' '+right+')';
        }
        throw Error('Unsupported total');
    }
    return {columns:trees.map((tree,i)=>(aggregate?'SUM(':'(')+compile(tree)+') AS grid_sum_'+i).join(', '),sqlparams,size:trees.length};
}

export class Projection {
    constructor(spec,source) {
        this.spec=spec;
        this.source=source;
        this.extra=new Map();
        this.cells=new Map();
        this.paths=new Map();
        for (const part of spec.columns.split(',')) {
            const match=part.trim().match(/^\$?((?:@\w+\.)*\w+)(?:\s+AS\s+(\w+))?$/i);
            if (match) this.paths.set(match[1],match[2]??match[1]);
        }
        this.visible=[...spec.fields];
        for (const field of spec.fields) {
            const path=[...this.paths].find(([,alias])=>alias===field)?.[0];
            const cell=path && fieldcell(source,spec.table,path);
            this.cells.set(field,{field,name:cell?.name??field,dtype:normalize(cell?.dtype??'T')});
        }
    }
    get totalFields(){
        return new Set([...this.cells.values()].filter(c=>['I','L','N','R','F'].includes(c.dtype)).map(c=>c.field));
    }
    get fields(){return [...this.spec.fields,...this.extra.keys()];}
    get query(){
        const parts=[this.spec.columns], sqlparams={};
        for (const item of this.extra.values()) {
            parts.push(item.expression);
            Object.assign(sqlparams,item.params);
        }
        return {columns:parts.join(', '),sqlparams};
    }
    change({field,operations,separator,placement,target}) {
        if (!['remove','toggle','before','after'].includes(placement)||typeof field!=='string') throw Error('Invalid column drop');
        if (target!=null&&!this.visible.includes(target)) throw Error('The destination column is no longer visible.');
        const next=Object.create(Projection.prototype);
        Object.assign(next,this,{cells:new Map(this.cells),extra:new Map(this.extra),paths:new Map(this.paths),visible:[...this.visible]});
        const requested=field;
        if (placement!=='remove') field=columnPath(this.source,this.spec.table,field);
        if (operations!=null && placement!=='remove') {
            const item=measure(this.source,this.spec.table,field,operations,separator);
            field=item.field;
            if (this.spec.fields.includes(field)) throw Error('Duplicate column alias');
            next.extra.set(field,item);
            next.cells.set(field,item);
        } else if (placement!=='remove' && (requested!==field || !next.cells.has(field))) {
            const cell=fieldcell(this.source,this.spec.table,field);
            const add=(path,key,dtype)=>{
                if (next.paths.has(path)) return next.paths.get(path);
                if (next.fields.includes(key)) throw Error('Duplicate column alias');
                next.extra.set(key,{expression:(path.startsWith('@')?'':'$')+path+' AS '+key,dtype});
                next.paths.set(path,key);
                return key;
            };
            field=add(field,cell.field,normalize(cell.dtype));
            const getter=cell.caption_field?add(cell.caption_field,cell.field_getter,'T'):field;
            next.cells.set(field,{field,name:cell.name,dtype:normalize(cell.dtype),field_getter:getter});
        }
        if (field===target) return next;
        next.visible=next.visible.filter(f=>f!==field);
        if (placement!=='remove' && !(placement==='toggle'&&this.visible.includes(field))) {
            const at=target==null?next.visible.length:next.visible.indexOf(target)+Number(placement==='after');
            next.visible.splice(at,0,field);
        }
        return next;
    }
    structure(){
        const cells=new Bag();
        for (const field of this.visible) {
            const {name,dtype,field_getter}=this.cells.get(field);
            cells.setItem(field,null,{tag:'cell',field,name,dtype,width:'145px',...(field_getter?{field_getter}:{})});
        }
        return new Bag({view_0:new Bag({rows_0:cells}),info:new Bag({columnsets:new Bag()})});
    }
}
