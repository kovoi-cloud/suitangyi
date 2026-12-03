import test from 'node:test';
import assert from 'node:assert/strict';
import {LocalInference} from '../web/inference-client.mjs';

function setup() {
  const created=[];
  const client=new LocalInference({createWorker:()=>{
    const worker={terminated:false,terminate(){this.terminated=true;},postMessage(message){this.message=message;}};
    created.push(worker);return worker;
  },timeoutMs:1000});
  const finish=value=>{const w=created.at(-1);w.onmessage({data:{id:w.message.id,value}});};
  return {client,created,finish};
}
test('switching ASR and translation directions terminates each previous WASM worker before creating another',async()=>{
  const {client,created,finish}=setup();
  let next=client.run('transcribe',{samples:new Float32Array(8)});finish('Hello 世界');assert.equal(await next,'Hello 世界');
  next=client.run('translate',{text:'Hello 世界',target:'zh'});assert.equal(created[0].terminated,true);finish('你好世界');await next;
  next=client.run('translate',{text:'Hello 世界',target:'en'});assert.equal(created[1].terminated,true);finish('Hello world');await next;
  assert.equal(created.filter(w=>!w.terminated).length,1);
  client.release();assert.equal(created.every(w=>w.terminated),true);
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
