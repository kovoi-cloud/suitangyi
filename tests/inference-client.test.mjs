import test from 'node:test';
import assert from 'node:assert/strict';
import {LocalInference} from '../web/inference-client.mjs';

function setup({mode = 'warm', onProgress} = {}) {
  const created=[];
  const client=new LocalInference({createWorker:()=>{
    const worker={terminated:false,terminate(){this.terminated=true;},postMessage(message){this.message=message;}};
    created.push(worker);return worker;
  },timeoutMs:1000,mode,onProgress});
  const finish=value=>{const w=created.at(-1);w.onmessage({data:{id:w.message.id,value}});};
  return {client,created,finish};
}
test('switching ASR and translation directions terminates each previous WASM worker before creating another',async()=>{
  const {client,created,finish}=setup({mode:'compact'});
  let next=client.run('transcribe',{samples:new Float32Array(8)});finish('Hello 世界');assert.equal(await next,'Hello 世界');
  next=client.run('translate',{text:'Hello 世界',target:'zh'});assert.equal(created[0].terminated,true);finish('你好世界');await next;
  next=client.run('translate',{text:'Hello 世界',target:'en'});assert.equal(created[1].terminated,true);finish('Hello world');await next;
  assert.equal(created.filter(w=>!w.terminated).length,1);
  client.release();assert.equal(created.every(w=>w.terminated),true);
});
test('warm mode retains one worker across consecutive recognition and translation phases',async()=>{
  const {client,created,finish}=setup();
  for (const [action,data,result] of [
    ['transcribe',{samples:new Float32Array(8)},'Hello 世界'],
    ['translate',{text:'Hello 世界',target:'zh'},'你好世界'],
    ['translate',{text:'Hello 世界',target:'en'},'Hello world'],
    ['transcribe',{samples:new Float32Array(8)},'Next sentence'],
    ['translate',{text:'Next sentence',target:'zh'},'下一句']
  ]) {const request=client.run(action,data);finish(result);assert.equal(await request,result);}
  assert.equal(created.length,1);assert.equal(created[0].terminated,false);
  client.release();assert.equal(created[0].terminated,true);
});
test('an already English or Chinese version is copied without creating or discarding any worker',async()=>{
  const {client,created,finish}=setup({mode:'compact'});
  const first=client.run('translate',{text:'Hello',target:'zh'});finish('你好');await first;
  assert.equal(await client.run('translate',{text:'A full English sentence.',target:'en'}),'A full English sentence.');
  assert.equal(await client.run('translate',{text:'纯中文句子。',target:'zh'}),'纯中文句子。');
  assert.equal(created.length,1);assert.equal(created[0].terminated,false);assert.equal(client.lastMetrics.skipped,true);client.release();
});
test('loading progress does not resolve the request before the result arrives',async()=>{
  const progress=[];const {client,created,finish}=setup({onProgress:p=>progress.push(p)});
  const request=client.run('transcribe',{samples:new Float32Array(8)}), worker=created[0];
  worker.onmessage({data:{id:worker.message.id,progress:{stage:'loading',text:'loading'}}});
  assert.ok(client.pending);assert.equal(progress.length,1);
  finish('actual result');assert.equal(await request,'actual result');client.release();
});
test('same model direction is reused, overlapping requests are rejected without losing the active one',async()=>{
  const {client,created,finish}=setup();
  const next=client.run('transcribe',{samples:new Float32Array(8)});
  await assert.rejects(client.run('translate',{text:'hi',target:'zh'}),/正在处理/);
  finish('hello');await next;
  const second=client.run('transcribe',{samples:new Float32Array(8)});assert.equal(created.length,1);finish('world');await second;client.release();
});
test('model failures reject the request, release memory and permit an explicit retry',async()=>{
  const {client,created,finish}=setup();
  const next=client.run('translate',{text:'hello',target:'zh'});
  const first=created[0];first.onmessage({data:{id:first.message.id,error:'missing local model'}});
  await assert.rejects(next,/missing local model/);assert.equal(first.terminated,true);
  const retry=client.run('translate',{text:'hello',target:'zh'});finish('你好');assert.equal(await retry,'你好');client.release();
});
