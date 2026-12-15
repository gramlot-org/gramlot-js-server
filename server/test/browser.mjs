import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import {pathToFileURL,fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
const [runtime,playwright,executablePath]=process.argv.slice(2);
if(!executablePath)throw Error('Usage: node test/browser.mjs RUNTIME PLAYWRIGHT_ENTRY CHROMIUM');
const {chromium}=await import(pathToFileURL(playwright));
const child=spawn(runtime,[fileURLToPath(new URL('./browser-host.mjs',import.meta.url))],{stdio:['ignore','pipe','inherit']});
let browser;
try {
 const {plain:url,strict,permissive}=JSON.parse(await new Promise((res,rej)=>{const timer=setTimeout(()=>rej(Error('startup timeout')),10000);createInterface({input:child.stdout}).once('line',line=>{clearTimeout(timer);res(line);});child.once('exit',code=>{clearTimeout(timer);rej(Error(`exit ${code}`));});}));
 browser=await chromium.launch({headless:true,executablePath});
 const page=await browser.newPage(), errors=[];page.on('pageerror',e=>errors.push(String(e)));
 const sockets=[], frames=[], http=[];
 page.on('websocket', socket=>{
  sockets.push(socket.url());
  socket.on('framesent', ({payload})=>frames.push(JSON.parse(payload)));
 });
 page.on('request', request=>{
  if(new URL(request.url()).pathname==='/gramlot/rpc') http.push(request.postDataJSON().contentType);
 });
 await page.goto(url+'/family');
 await page.waitForFunction(()=>window.gramlot?._pageStore?.routes.size===1);
 const member=page.frames().find(frame=>frame.url()===url+'/child');
 assert.equal(await member.evaluate(()=>window.gramlot.rpc.call('data','echo',{value:'child',delay:0})),'child');
 const calls=await page.evaluate(async()=>{
  const {rpc,_pageStore}=window.gramlot, order=[];
  const echo=(value,delay,options)=>rpc.call('data','echo',{value,delay},options);
  const slow=echo('slow',120).then(value=>order.push(value));
  const fast=echo('fast',0).then(value=>order.push(value));
  const abort=new AbortController();
  const late=echo('late',50,{signal:abort.signal}).catch(error=>error.message);
  abort.abort(new Error('Cancelled by caller'));
  await Promise.all([slow,fast]);
  return {order, cancelled:await late, pending:_pageStore.calls.size};
 });
 assert.deepEqual(calls,{order:['fast','slow'],cancelled:'Cancelled by caller',pending:0});
 assert.equal(sockets.length,1);
 assert.ok(frames.some(message=>message.op==='cancel'));
 assert.equal(frames.filter(message=>message.name==='echo').length,4);
 assert.deepEqual(http,['source','source']);
 const disconnected=await page.evaluate(async()=>{
  const {rpc,_pageStore}=window.gramlot;
  const call=rpc.call('data','echo',{value:'late',delay:500}).catch(error=>error.message);
  _pageStore.socket.close();
  return await call;
 });
 assert.match(disconnected,/disconnected/i);
 assert.deepEqual(errors,[]);
 console.log('PASS family, HTTP Source, concurrent socket RPC, cancel and disconnect '+runtime);
 await page.goto(url);await page.waitForFunction(()=>window.gramlot?.state==='started');
 assert.equal(await page.locator('h1').textContent(),'Hello World');
 const result=await page.evaluate(async()=>{
  const app=window.gramlot, source=app.src.source.getItem('main');
  source.getNodes()[0].setValue('Updated');const updated=document.querySelector('h1').textContent;
  const child=app.src.builder.wrapSource(source).p('Added');const inserted=document.querySelector('p').textContent;
  source.popNode(child.label);const deleted=document.querySelector('p')===null;
  await app.src.remoteSource(source.getNodes()[1],'details');const remote=document.getElementById('slot').textContent;
  app.dispose();return {updated,inserted,deleted,remote,records:app.src.renderer.records.size,dom:document.getElementById('gramlot-root').childNodes.length};
 });
 assert.deepEqual(result,{updated:'Updated',inserted:'Added',deleted:true,remote:'Remote HTML',records:0,dom:0});
 await page.waitForFunction(async pageId => (await (await fetch('/gramlot/rpc', {
  method:'POST',headers:{'content-type':'application/json'},
  body:JSON.stringify({id:'check',pageId,contentType:'source',name:'main',params:{}})
 })).json()).__envelope.error?.code==='page_expired', await page.evaluate(()=>window.gramlot.pageId));
 await page.goto(url);await page.waitForFunction(()=>window.gramlot?.state==='started');
 const pageId=await page.evaluate(()=>window.gramlot.pageId);
 const cookie=(await page.context().cookies()).map(({name,value})=>`${name}=${value}`).join('; ');
 await page.goto('about:blank');
 let closed=false;
 for(let attempt=0;attempt<40;attempt++){
  const response=await fetch(url+'/gramlot/rpc',{
   method:'POST',headers:{'content-type':'application/json',cookie},
   body:JSON.stringify({id:'check',pageId,contentType:'source',name:'main',params:{}})
  });
  // An error answer is one envelope line (GC-230 §020).
  if((await response.json()).__envelope.error?.code==='page_expired'){closed=true;break;}
  await new Promise(resolve=>setTimeout(resolve,50));
 }
 assert.equal(closed,true,'pagehide beacon closes the server page');
 assert.deepEqual(errors,[]);
 // Mount prefix /app served by the adapter; the page module's Logic; the application CSP in both profiles.
 const open=async address=>{const response=await page.goto(address);await page.waitForFunction(()=>window.gramlot?.state==='started');return response;};
 for(const base of [strict,permissive]){
  const response=await open(base+'/avvio');
  assert.match(response.headers()['content-security-policy'],/script-src 'nonce-[\w-]+'/);
  assert.deepEqual(await page.evaluate(()=>({state:window.gramlot.state,pronto:document.getElementById('pronto').textContent,
   sentinel:globalThis.gramlotSentinel,logic:performance.getEntriesByType('resource').some(e=>new URL(e.name).pathname==='/app/avvio_aux.js')})),
   {state:'started',pronto:'ok: init',sentinel:1,logic:true});
 }
 assert.deepEqual(errors,[]);
 await open(permissive+'/inline');
 assert.deepEqual(await page.evaluate(()=>[window.gramlot.state,document.getElementById('inline').textContent]),['started','42']);
 assert.deepEqual(errors,[]);
 // A failed bootstrap disposes the application and removes the global before rejecting.
 await Promise.all([page.waitForEvent('pageerror'),page.goto(strict+'/inline')]);
 assert.deepEqual(await page.evaluate(()=>({released:!('gramlot' in window),
   children:document.getElementById('gramlot-root').childElementCount})),{released:true,children:0});
 assert.equal(errors.length,1);
 assert.match(errors[0],/div '.*' node value: inline code blocked by the Content Security Policy/);console.log('PASS installed host, mount prefix and strict/permissive CSP '+runtime);
}finally{await browser?.close();child.kill();await new Promise(r=>child.exitCode!==null?r():child.once('exit',r));}
