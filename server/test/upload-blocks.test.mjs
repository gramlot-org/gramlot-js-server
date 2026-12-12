import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {fromTytx, toTytx} from '@genrojs/tytx';
import {GramlotServer, Page, UploadTarget} from '@gramlot/gramlot/server';

const {startServer} = await import(globalThis.Bun ? '../src/bun.mjs' : '../src/node.mjs');
class FilePage extends Page {
    main(root) { root.div('Upload'); }
    save(metadata) {
        const digest = createHash('sha256');
        return new class extends UploadTarget {
            write(bytes) { digest.update(bytes); }
            finish() { return {state:'completed',result:digest.digest('hex')}; }
            status() { return {state:'pending'}; }
            abort() { return {state:'unsaved'}; }
        }({maxBytes:metadata.size});
    }
}
FilePage.registerUpload('save');

test('binary upload resumes from the confirmed offset without duplicating bytes', async () => {
    class Site extends GramlotServer {
        async resolvePage() { return FilePage; }
        async resolveResources() { return {css:[], js:[]}; }
    }
    const app = await startServer({server:new Site({uploadsEnabled:true,uploadUrl:'/gramlot/upload'})});
    try {
        const opened = await fetch(app.url);
        const cookie = opened.headers.get('set-cookie').split(';')[0];
        const {config} = JSON.parse((await opened.text()).match(/await new PageBootstrap\((.+)\)\.run\(\);/)[1]);
        assert.ok(config.capabilities.includes('upload'));
        const rpc = async (name,params) => fromTytx(await (await fetch(app.url+config.rpcUrl, {method:'POST',
            headers:{cookie,'Content-Type':'application/json'},
            body:toTytx({id:'q',pageId:config.pageId,contentType:'upload',name,params})})).text()).value;
        const data=Buffer.alloc((5<<20)+11,78);
        const metadata={name:'example.bin',size:data.length,mediaType:'',fields:{},context:{}};
        const {transferId,authorization}=await rpc('prepare',{operation:'save',metadata});
        const send=(offset,bytes,owner=cookie)=>fetch(app.url+config.uploadUrl,{method:'POST',body:bytes,
            headers:{cookie:owner,'Content-Type':'application/octet-stream','X-Gramlot-Page-Id':config.pageId,
                'X-Gramlot-Transfer-Id':transferId,'X-Gramlot-Upload-Token':authorization,'X-Gramlot-Upload-Offset':String(offset)}});
        const step=256*1024;
        assert.equal((await send(0,data.subarray(0,step),'gramlot_owner=other')).status,403);
        assert.equal((await send(0,data.subarray(0,step+1))).status,413);
        assert.equal((await send(0,data.subarray(0,100))).status,400);
        assert.deepEqual(await rpc('status',{transferId}),{state:'pending',offset:0});
        assert.equal((await send(0,data.subarray(0,step))).status,200);
        const checkpoint=await rpc('status',{transferId});
        assert.equal(checkpoint.offset,step);
        assert.equal((await send(0,data.subarray(0,step))).status,400);
        for(let n=checkpoint.offset;n<data.length;n+=step) {
            const reply=await send(n,data.subarray(n,n+step));
            assert.equal(reply.status,200);
        }
        assert.deepEqual(await rpc('status',{transferId}),{state:'completed',result:createHash('sha256').update(data).digest('hex')});
    } finally { await app.close(); }
});
