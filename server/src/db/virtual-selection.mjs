import {Bag,createDecimal,PageStore as BasePageStore} from '@gramlot/gramlot/page';
export class VirtualSelectionStore extends BasePageStore {
    static threshold=100;
    static numeric=[];
    static decimal=[];

    main(root) {
        this.owner='grid_'+crypto.randomUUID().replaceAll('-','');this.limit=null;this.revision=0;this.seed='';this.sort='';this.threshold=this.constructor.threshold;
        const {groupBy,fields}=this.constructor;
        if(groupBy && (!fields.includes(groupBy)||!/^[a-zA-Z_][a-zA-Z_0-9]*$/.test(groupBy))) throw new Error('Invalid grouping column');
        this.data.setItem('selection_groups',new Bag());
        this.pending=Promise.resolve();this.data.setItem('selection_ready',true);this.data.setItem('selection_window',new Bag());
        root.dataController({func:'selection_request',subscribe_selection_request:true});
    }
    selection_request(node,request) {
        this.pending=this.pending.then(async()=>{
            if(this.closed)return;
            try{const result=await this.window(request);if(!this.closed)this.data.setItem('selection_window',result);}
            catch(error){if(!this.closed)this.data.setItem('selection_window',new Bag({request_id:request.request_id,error:error.message}));}
        });
    }
    async connect() {
        if(this.cachedQueries)return;
        const {adapter,queries}=await this.application[this.constructor.database].openCachedSelection();
        this.adapter=adapter;
        this.cachedQueries=queries;
        this.table=queries.table(this.constructor.table);
    }
    async window({request_id,limit,seed,sorted_by,start,count,refresh=false}) {
        const {limits,fields,columns,orderBy,groupBy,numeric,decimal}=this.constructor;
        if(!limits.includes(limit)||!Number.isSafeInteger(start)||start<0||!Number.isSafeInteger(count)||count<1||count>1000||typeof refresh!=='boolean'||typeof seed!=='string'||typeof sorted_by!=='string')throw new Error('Invalid selection request');
        const seen=new Set(),criteria=sorted_by?sorted_by.split(',').map(p=>{const [field,direction,...rest]=p.split(':');if(rest.length||!fields.includes(field)||!['a','d'].includes(direction)||seen.has(field))throw new Error('Invalid sort column');seen.add(field);return [field,direction];}):[];
        await this.connect();const changed=refresh||limit!==this.limit;
        if(changed){let tick=performance.now();const selected=Math.min(Number(limit),await this.table.query().count());this.timings={count_ms:performance.now()-tick,materialize_ms:0,search_ms:0,sort_ms:0};
            const query=this.table.query({columns,order_by:orderBy,limit:Number(limit)});tick=performance.now();
            if(selected>this.threshold){this.total=await query.fetch({destinationName:this.owner+':rows',cacheAdapter:this.adapter});this.timings.materialize_ms=performance.now()-tick;this.cached=true;this.records=null;}
            else {if(this.cached)await this.cachedQueries.cleanupCachedTables(this.owner,this.adapter);this.cached=false;this.records=await query.fetch();this.total=this.records.length;}
            this.limit=limit;this.revision++;
        }
        const criteriaChanged=changed||seed!==this.seed||sorted_by!==this.sort;let records,window_ms=0;
        if(this.cached){const cache=this.table.cached(this.owner+':rows',this.adapter);
            if(changed||sorted_by!==this.sort){const tick=performance.now();await cache.sort(criteria.map(([f,d])=>'"'+f+'" '+(d==='a'?'ASC':'DESC')).join(', ')||null);this.timings.sort_ms=performance.now()-tick;}
            if(changed||seed!==this.seed){const tick=performance.now();this.total=await cache.search(seed.trim()||null);this.timings.search_ms=performance.now()-tick;}
            start=criteriaChanged?0:Math.min(start,Math.max(0,this.total-count));const tick=performance.now();records=await cache.fetch({start,count});window_ms=performance.now()-tick;
        }else{
            if(criteriaChanged){let tick=performance.now();const tokens=seed.toLocaleLowerCase().trim().split(/\s+/).filter(Boolean);this.resident=this.records.filter(row=>{const text=Object.values(row).filter(v=>typeof v==='string').join(' ').toLocaleLowerCase();return tokens.every(t=>text.includes(t));});this.timings.search_ms=performance.now()-tick;tick=performance.now();
                this.resident.sort((a,b)=>{for(const [field,d] of criteria){let x=a[field],y=b[field];if(numeric.includes(field)){x=x===null?null:Number(x);y=y===null?null:Number(y);}const cmp=x===y?0:x===null?1:y===null?-1:x<y?-1:1;if(cmp)return d==='a'?cmp:-cmp;}return 0;});this.timings.sort_ms=performance.now()-tick;this.total=this.resident.length;}
            records=this.resident;start=0;
        }
        if(groupBy && (changed || seed!==this.seed)){
            const groups=new Bag();
            let result;
            if(this.cached){
                const cached=this.table.cached(this.owner+':rows',this.adapter);
                const field='$'+groupBy;
                result=await cached.query({columns:field+' AS dimension, COUNT(*) AS nrows',group_by:field,order_by:field}).fetch();
            }else{
                const counts=new Map();
                for(const row of this.resident)counts.set(row[groupBy],(counts.get(row[groupBy])??0)+1);
                result=Array.from(counts,([dimension,nrows])=>({dimension,nrows}));
            }
            result.forEach(({dimension,nrows},index)=>groups.setItem('g'+index,null,{dimension,nrows:Number(nrows)}));
            if(!this.closed)this.data.setItem('selection_groups',groups);
        }
        if(criteriaChanged&&!changed)this.revision++;this.seed=seed;this.sort=sorted_by;
        const rows=new Bag();records.forEach((record,i)=>{const attrs=Object.fromEntries(fields.map(f=>[f,record[f]]));for(const f of numeric)if(attrs[f]!==null&&!decimal.includes(f))attrs[f]=Number(attrs[f]);for(const f of decimal)if(attrs[f]!==null)attrs[f]=createDecimal(String(attrs[f]));rows.setItem('r'+(start+i),null,attrs);});
        return new Bag({request_id,rows,window:{start,total:this.total,revision:this.revision,sortedBy:sorted_by},mode:this.cached?'cachedFetch':'resident',threshold:this.threshold,window_ms,...this.timings});
    }
    close() {
        if(this.closed)return;
        super.close();
        this.pending=this.pending.finally(async()=>{if(this.adapter){try{if(this.cached)await this.cachedQueries.cleanupCachedTables(this.owner,this.adapter);}finally{await this.adapter.close();}}});
        this.pending.catch(error=>console.error('Cache cleanup failed',error));
    }
}
