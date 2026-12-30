import {Projection,totalsProjection} from './selection-projection.mjs';
import {GroupReport} from './group-report.mjs';
import {Bag,createDecimal,PageStore as BasePageStore} from '@gramlot/gramlot/page';

function initialGroupStructure(){
    const cells=new Bag();
    cells.setItem('dimension',null,{tag:'cell',field:'dimension',name:'Group',dtype:'T',width:'70%'});
    cells.setItem('nrows',null,{tag:'cell',field:'nrows',name:'Count',dtype:'L',width:'30%'});
    return new Bag({view_0:new Bag({rows_0:cells}),info:new Bag({columnsets:new Bag()})});
}

export class VirtualSelectionStore extends BasePageStore {
    static threshold=100;
    static groupBy=null;
    static numeric=[];
    static decimal=[];

    main(root) {
        this.owner='grid_'+crypto.randomUUID().replaceAll('-','');this.limit=null;this.revision=0;this.seed='';this.sort='';this.threshold=this.constructor.threshold;
        const {groupBy,fields}=this.constructor;
        if(groupBy && (!fields.includes(groupBy)||!/^[a-zA-Z_][a-zA-Z_0-9]*$/.test(groupBy))) throw new Error('Invalid grouping column');
        this.data.setItem('selection_group_structure',initialGroupStructure());
        this.data.setItem('selection_groups',new Bag());
        this.pending=Promise.resolve();this.data.setItem('selection_ready',true);this.data.setItem('selection_window',new Bag());
        if(groupBy)root.dataController({func:'selection_branch',subscribe_selection_branch:true});
        for(const func of ['selection_column','selection_totals']) root.dataController({func,['subscribe_'+func]:true});
        root.dataController({func:'selection_request',subscribe_selection_request:true});
    }
    selection_request(node,request) {
        this.pending=this.pending.then(async()=>{
            if(this.closed)return;
            try{const result=await this.window(request);if(!this.closed)this.data.setItem('selection_window',result);}
            catch(error){if(!this.closed)this.data.setItem('selection_window',new Bag({request_id:request.request_id,error:error.message}));}
        });
    }
    selection_branch(node,request) {
        this.pending=this.pending.then(async()=>{
            const current=this.report;
            if(this.closed||!current||request.revision!=null&&current.revision!==request.revision)return;
            const cache=this.table.cached(this.owner+':rows',this.adapter);
            try {
                let clear=false;
                if(request.plan!=null){
                    if(typeof request.plan!=='string'||request.plan.length>32768)throw Error('Invalid plan');
                    const next=new GroupReport(this.constructor,JSON.parse(request.plan),request.tree,request.counter,current.revision+1);
                    await next.read(cache);
                    clear=current.selected.length>0;
                    this.report=next;
                    next.write(this.data);
                }else if(request.keys!=null){
                    current.filter(request.keys);
                    if(JSON.stringify(request.keys)===JSON.stringify(current.selected))return;
                    current.selected=request.keys;
                    current.branchTotal=null;
                    clear=true;
                }else if(request.path&&current.tree){
                    await current.read(cache,request.path);
                    this.data.setItem('selection_group_metadata',current.meta.deepcopy());
                    this.data.setItem('selection_groups',current.rows.deepcopy());
                }else if(request.start!=null&&!current.tree){
                    await current.read(cache,null,request.start,request.count);
                    this.data.setItem('selection_groups',current.rows.deepcopy());
                    this.data.setItem('selection_group_window',current.window);
                }
                if(clear)this.data.setItem('selection_window',new Bag({branch_revision:++this.revision}));
            }catch(error){
                this.data.setItem('selection_group_error',error.message);
            }
        });
    }
    selection_column(node,request) {
        this.pending=this.pending.then(async()=>{
            if(this.closed)return;
            let next;
            try {
                next=this.projection.change(request);
                if(next.extra.size!==this.projection.extra.size) {
                    const query=this.table.query({...next.query,order_by:this.constructor.orderBy,limit:Number(this.limit)});
                    if(this.cached) {
                        await query.fetch({destinationName:this.owner+':rows',cacheAdapter:this.adapter});
                        this.reprojected=true;
                        if(this.report)this.report.branchTotal=null;
                    } else {
                        this.records=await query.fetch();
                        this.resident=null;
                    }
                    if(this.closed)return;
                    this.data.setItem('selection_window',new Bag({branch_revision:++this.revision}));
                }
                if(this.closed)return;
                this.projection=next;
                this.data.setItem('selection_structure',next.structure());
            } catch(error) {
                if(this.closed)return;
                await this.publish('selection_column_error',{field:request.caption??request.field,
                    reason:next?'The database could not compute this field for the current selection.':error.message},
                    {pageId:request._subscription_metadata.pageId});
            }
        });
    }
    async closures(cache,filter,plan,fields,start,count) {
        const numeric=this.projection.totalFields;
        if(!Array.isArray(fields)||!fields.length||fields.length>64||new Set(fields).size!==fields.length||
            fields.some(f=>!this.projection.fields.includes(f)||numeric.has(f))||
            !Number.isSafeInteger(start)||start<0||!Number.isSafeInteger(count)||count<1||count>1000||start+count>this.total)
            throw Error('Invalid subtotal window');
        const {columns,sqlparams,size}=totalsProjection(plan,numeric,false);
        const dimensions=fields.map((f,i)=>'$'+(this.projection.cells.get(f).field_getter??f)+' AS dimension_'+i);
        const result={}, runs=new Map(), end=start+count;
        let stop=Math.min(end+1,this.total);
        while(stop){
            const offset=Math.max(0,stop-2048);
            const records=await cache.query({...filter,columns:[columns,...dimensions].join(', '),
                sqlparams:{...filter.sqlparams,...sqlparams},order_by:this.totalOrder,offset,limit:stop-offset}).fetch();
            if(records.length!==stop-offset)throw Error('Selection changed');
            for(let pos=stop-1;pos>=offset;pos--){
                const row=records[pos-offset];
                for(const [i,field] of fields.entries()){
                    const value=row['dimension_'+i]?.valueOf();
                    if(!runs.has(field)||runs.get(field).value!==value){
                        const values=Array.from({length:size},()=>createDecimal('0'));
                        runs.set(field,{value,values,pos});
                        if(pos>=start&&pos<end)(result[pos]??=[]).push({field,values});
                    }
                    const {values}=runs.get(field);
                    for(let j=0;j<size;j++)values[j]=values[j].plus(String(row['grid_sum_'+j]??0));
                }
                if(pos<start&&[...runs.values()].every(r=>r.pos<start||r.pos>=end))return result;
            }
            stop=offset;
        }
        return result;
    }

    selection_totals(node,{request,revision,plan,subtotal,start,count,_subscription_metadata}) {
        this.pending=this.pending.then(async()=>{
            if(this.closed)return;
            const result={request};
            try {
                if(!this.cached||revision!==this.revision||this.reprojected)throw Error('Selection changed');
                const {columns,sqlparams,size}=totalsProjection(plan,this.projection.totalFields);
                const filter=this.report?.selected.length?this.report.filter(this.report.selected):{};
                const cache=this.table.cached(this.owner+':rows',this.adapter);
                const [row]=await cache.query({...filter,columns,sqlparams:{...filter.sqlparams,...sqlparams}}).fetch();
                if(subtotal!==undefined)result.subtotals=await this.closures(cache,filter,plan,subtotal,start,count);
                result.values=Array.from({length:size},(_,i)=>{
                    const value=row['grid_sum_'+i];
                    return value==null?null:createDecimal(String(value));
                });
            } catch { result.error='Cannot compute totals on this selection.'; }
            if(!this.closed)await this.publish('selection_totals_result',result,{pageId:_subscription_metadata.pageId});
        });
    }
    async connect() {
        if(this.cachedQueries)return;
        const {adapter,queries}=await this.application[this.constructor.database].openCachedSelection();
        this.adapter=adapter;
        this.cachedQueries=queries;
        this.table=queries.table(this.constructor.table);
        this.projection=new Projection(this.constructor,queries.model.builder.source);
        this.data.setItem('selection_structure',this.projection.structure());
    }
    async window({request_id,limit,seed,sorted_by,start,count,refresh=false}) {
        const {limits,orderBy,groupBy}=this.constructor;
        if(!limits.includes(limit)||!Number.isSafeInteger(start)||start<0||!Number.isSafeInteger(count)||count<1||count>1000||typeof refresh!=='boolean'||typeof seed!=='string'||typeof sorted_by!=='string')throw new Error('Invalid selection request');
        await this.connect();
        const {fields,extra,cells}=this.projection;
        const numeric=[...this.constructor.numeric], decimal=[...this.constructor.decimal];
        for(const [key,item] of extra){
            if(['L','N','R'].includes(item.dtype))numeric.push(key);
            if(item.dtype==='N')decimal.push(key);
        }
        const seen=new Set(),criteria=sorted_by?sorted_by.split(',').map(p=>{const [field,direction,...rest]=p.split(':');if(rest.length||!fields.includes(field)||!['a','d'].includes(direction)||seen.has(field))throw new Error('Invalid sort column');seen.add(field);return [cells.get(field)?.field_getter??field,direction];}):[];
        const changed=refresh||limit!==this.limit;
        if(changed){let tick=performance.now();const selected=Math.min(Number(limit),await this.table.query().count());this.timings={count_ms:performance.now()-tick,materialize_ms:0,search_ms:0,sort_ms:0};
            const query=this.table.query({...this.projection.query,order_by:orderBy,limit:Number(limit)});tick=performance.now();
            if(selected>this.threshold){this.total=await query.fetch({destinationName:this.owner+':rows',cacheAdapter:this.adapter});this.timings.materialize_ms=performance.now()-tick;this.cached=true;this.records=null;}
            else {if(this.cached)await this.cachedQueries.cleanupCachedTables(this.owner,this.adapter);this.cached=false;this.records=await query.fetch();this.total=this.records.length;}
            this.limit=limit;this.revision++;
        }
        const rebuild=changed||this.reprojected;
        const criteriaChanged=changed||!this.cached&&!this.resident||seed!==this.seed||sorted_by!==this.sort;let records,window_ms=0;
        if(this.cached){const cache=this.table.cached(this.owner+':rows',this.adapter);
            if(rebuild||sorted_by!==this.sort){const tick=performance.now();await cache.sort(criteria.map(([f,d])=>'"'+f+'" '+(d==='a'?'ASC':'DESC')).join(', ')||null);this.timings.sort_ms=performance.now()-tick;}
            if(rebuild||seed!==this.seed){const tick=performance.now();this.total=this.baseTotal=await cache.search(seed.trim()||null);this.timings.search_ms=performance.now()-tick;}
            if(groupBy&&(changed||seed!==this.seed)){
                const old=this.report;
                const plan=old?.plan??[{field:groupBy,mode:'break',caption:groupBy}];
                this.report=new GroupReport(this.constructor,plan,old?.tree??true,old?.counter??true,(old?.revision??0)+1);
                await this.report.read(cache);
                this.report.write(this.data);
            }
            this.total=this.baseTotal;
            const tick=performance.now();
            if(this.report?.selected.length){
                const filter=this.report.filter(this.report.selected);
                this.report.branchTotal ??= await cache.query(filter).count();
                this.total=this.report.branchTotal;
                start=criteriaChanged?0:Math.min(start,Math.max(0,this.total-count));
                const order=criteria.map(([field,d])=>'$'+field+(d==='a'?' ASC':' DESC'));
                const order_by=[...order,...fields.filter(f=>!seen.has(f)).map(f=>'$'+f)].join(', ');
                this.totalOrder=order_by;
                records=await cache.query({...filter,columns:fields.map(f=>'$'+f).join(', '),order_by,limit:count,offset:start}).fetch();
            }else{
                start=criteriaChanged?0:Math.min(start,Math.max(0,this.total-count));
                this.totalOrder=[...criteria.map(([f,d])=>'$'+f+(d==='a'?' ASC':' DESC')),'$_rowidx'].join(', ');
                records=await cache.fetch({start,count});
            }
            window_ms=performance.now()-tick;
        }else{
            if(criteriaChanged){let tick=performance.now();const tokens=seed.toLocaleLowerCase().trim().split(/\s+/).filter(Boolean);this.resident=this.records.filter(row=>{const text=Object.values(row).filter(v=>typeof v==='string').join(' ').toLocaleLowerCase();return tokens.every(t=>text.includes(t));});this.timings.search_ms=performance.now()-tick;tick=performance.now();
                this.resident.sort((a,b)=>{for(const [field,d] of criteria){let x=a[field],y=b[field];if(numeric.includes(field)){x=x===null?null:Number(x);y=y===null?null:Number(y);}const cmp=x===y?0:x===null?1:y===null?-1:x<y?-1:1;if(cmp)return d==='a'?cmp:-cmp;}return 0;});this.timings.sort_ms=performance.now()-tick;this.total=this.resident.length;}
            records=this.resident;start=0;
        }
        if(groupBy && !this.cached && (changed || seed!==this.seed)){
            this.report=null;
            for(const name of ['window','metadata','state'])this.data.setItem('selection_group_'+name,null);
            this.data.setItem('selection_group_structure',initialGroupStructure());
            const groups=new Bag();
                const counts=new Map();
                for(const row of this.resident)counts.set(row[groupBy],(counts.get(row[groupBy])??0)+1);
            const result=Array.from(counts,([dimension,nrows])=>({dimension,nrows}));
            result.forEach(({dimension,nrows},index)=>groups.setItem('g'+index,null,{dimension,nrows:Number(nrows)}));
            if(!this.closed)this.data.setItem('selection_groups',groups);
        }
        this.reprojected=false;
        if(criteriaChanged&&!changed)this.revision++;this.seed=seed;this.sort=sorted_by;
        const rows=new Bag();records.forEach((record,i)=>{const attrs=Object.fromEntries(fields.map(f=>[f,record[f]]));for(const f of numeric)if(attrs[f]!==null&&!decimal.includes(f))attrs[f]=Number(attrs[f]);for(const f of decimal)if(attrs[f]!==null)attrs[f]=createDecimal(String(attrs[f]));rows.setItem('r'+(start+i),null,attrs);});
        return new Bag({request_id,rows,window:{start,total:this.total,revision:this.revision,sortedBy:sorted_by,sum_columns:this.cached},mode:this.cached?'cachedFetch':'resident',threshold:this.threshold,window_ms,...this.timings});
    }
    close() {
        if(this.closed)return;
        super.close();
        this.pending=this.pending.finally(async()=>{if(this.adapter){try{if(this.cached)await this.cachedQueries.cleanupCachedTables(this.owner,this.adapter);}finally{await this.adapter.close();}}});
        this.pending.catch(error=>console.error('Cache cleanup failed',error));
    }
}
