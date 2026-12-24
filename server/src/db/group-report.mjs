import {Bag} from '@gramlot/gramlot/page';

const formats=new Set('YYYY YY MM Q TMMonth TMMon DD TMDay TMDy D ID W WW IW HH HH12 HH24 MI'.split(' '));
const aggregates=new Set(['sum','avg','min','max','distinct']);

// Fields are aliases from the server declaration. The client never supplies SQL.
function projection(spec,plan) {
    if(!Array.isArray(plan)||!plan.length||plan.length>16)throw Error('Invalid grouping plan');
    const levels=[], measures=[], having=[], sqlparams={}, seen=new Set();
    for(const item of plan){
        const {field,mode,caption}=item;
        if(!spec.fields.includes(field)||!/^[a-zA-Z_]\w*$/.test(field)||typeof caption!=='string'||!caption.trim()||caption.length>80)
            throw Error('Invalid report field');
        let expr='$'+field;
        if(aggregates.has(mode)){
            if(mode!=='distinct'&&!spec.numeric.includes(field)&&!spec.decimal.includes(field))throw Error('Expected a numeric measure');
            expr=mode==='distinct'?'COUNT(DISTINCT '+expr+')':mode.toUpperCase()+'('+expr+')';
            const alias='m'+measures.length;
            measures.push({item,alias,expr});
            if(item.nonzero)having.push(expr+' <> 0');
            for(const [key,op] of [['minimum','>='],['maximum','<=']]){
                if(item[key]==null||item[key]==='')continue;
                if(!Number.isFinite(Number(item[key])))throw Error('Invalid bound');
                sqlparams[alias+key]=Number(item[key]);
                having.push(expr+' '+op+' :'+alias+key);
            }
            continue;
        }
        if(mode==='date'){
            const tokens=item.pattern.split('-');
            if(tokens.length>8||tokens.some(t=>!formats.has(t)))throw Error('Invalid date format');
            expr="TO_CHAR("+expr+", '"+item.pattern+"')";
        }else if(!['break','join'].includes(mode))throw Error('Invalid operation');
        if(mode!=='join'&&!item.noBreak)levels.push([]);
        if(!levels.length||seen.has(expr))throw Error('Duplicate or missing level');
        levels.at(-1).push({item,expr,alias:'d'+seen.size});
        seen.add(expr);
    }
    if(!levels.length)throw Error('Keep one grouping level');
    return {levels,measures,having:having.join(' AND '),sqlparams};
}

function predicate(branches) {
    const sqlparams={};
    const where=branches.map((terms,i)=>'('+terms.map(([expr,value],j)=>{
        if(value==null)return expr+' IS NULL';
        const key='v'+i+'_'+j;
        sqlparams[key]=value;
        return expr+' = :'+key;
    }).join(' AND ')+')').join(' OR ');
    return {where,sqlparams};
}

export class GroupReport {
    constructor(spec,plan,tree,counter,revision){
        if(typeof tree!=='boolean'||typeof counter!=='boolean')throw Error('Invalid group options');
        Object.assign(this,projection(spec,plan),{tree,counter,plan,revision});
        this.paths=new Map();
        this.branches=new Map();
        this.selected=[];
        this.rows=new Bag();
        this.meta=new Bag();
    }
    filter(keys){
        if(!Array.isArray(keys)||keys.length>200||keys.some(k=>!this.branches.has(k)))throw Error('Invalid group');
        return predicate(keys.map(k=>this.branches.get(k)));
    }
    structure(){
        const cells=new Bag();
        function cell(field,name,dtype,width,extra={}){
            cells.setItem(field,null,{tag:'cell',field,name,dtype,width,...extra});
        }
        if(this.tree)cell('path','Group','T','62%',{hierarchical:'/'});
        else for(const {alias,item} of this.levels.flat())cell(alias,item.caption,'T','145px');
        for(const {alias,item} of this.measures)cell(alias,item.caption,item.mode==='distinct'?'L':'N','114px');
        if(this.counter)cell('nrows','Count','L','72px');
        return new Bag({view_0:new Bag({rows_0:cells}),info:new Bag({columnsets:new Bag()})});
    }
    async read(cache,path=null,start=0,count=200){
        if(!Number.isSafeInteger(start)||start<0||!Number.isSafeInteger(count)||count<1||count>1000)throw Error('Invalid viewport');
        const parent=this.paths.get(path);
        if(path&&(!parent||parent.loaded||parent.depth+1>=this.levels.length))return;
        const depth=this.tree?(parent?parent.depth+1:0):this.levels.length-1;
        const dims=this.levels.slice(0,depth+1).flat();
        const criteria=parent?this.filter([parent.key]):{sqlparams:{}};
        const group_by=dims.map(d=>d.expr).join(', ');
        const query={columns:[...dims,...this.measures].map(d=>d.expr+' AS '+d.alias).concat('COUNT(*) AS nrows').join(', '),
            group_by,order_by:group_by,sqlparams:{...this.sqlparams,...criteria.sqlparams}};
        if(criteria.where)query.where=criteria.where;
        if(this.having)query.having=this.having;
        if(!this.tree&&!this.flat)this.flat=await cache.query(query).fetch();
        const records=this.tree?await cache.query(query).fetch():this.flat.slice(start,start+count);
        if(!this.tree){
            this.rows=new Bag();
            this.window=new Bag({start,total:this.flat.length,revision:this.revision,sortedBy:''});
        }
        records.forEach((row,i)=>{
            const key='g'+this.revision+'_'+(this.tree?this.branches.size:start+i);
            this.branches.set(key,dims.map(({alias,expr})=>[expr,row[alias]]));
            const attrs={nrows:Number(row.nrows)};
            const label=({item,alias})=>row[alias]==null?(item.empty||'—'):String(row[alias]);
            if(this.tree){
                const p=path?path+'/'+key:key;
                attrs.path=p;
                this.paths.set(p,{depth,key});
                this.meta.setItem(p,new Bag({caption:this.levels[depth].map(label).join(' · '),hasChildren:depth+1<this.levels.length}));
            }else for(const d of dims)attrs[d.alias]=label(d);
            for(const {item,alias} of this.measures){
                if(!this.tree||depth+1===this.levels.length||item.totalize!==false)attrs[alias]=row[alias];
            }
            this.rows.setItem(key,null,attrs);
        });
        if(parent)parent.loaded=true;
    }
    write(data){
        data.setItem('selection_groups',new Bag());
        if(this.tree)data.setItem('selection_group_window',null);
        data.setItem('selection_group_structure',this.structure());
        if(!this.tree)data.setItem('selection_group_window',this.window);
        data.setItem('selection_group_metadata',this.meta.deepcopy());
        data.setItem('selection_groups',this.rows.deepcopy());
        data.setItem('selection_group_state',new Bag({plan:JSON.stringify(this.plan),revision:this.revision,tree:this.tree,counter:this.counter}));
    }
}
