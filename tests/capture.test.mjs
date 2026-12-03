import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs/promises';
test('audio worklet preserves every sample, downmixes stereo, and flushes the last partial block',async()=>{
  const messages=[];let Processor;
  class Base {constructor(){this.port={postMessage:m=>messages.push(m)};}}
  const sandbox={AudioWorkletProcessor:Base,Float32Array,registerProcessor:(_name,type)=>Processor=type};
  vm.runInNewContext(await fs.readFile(new URL('../web/capture-worklet.js',import.meta.url),'utf8'),sandbox);
  const p=new Processor();const length=44100*3+57;
  for(let at=0;at<length;at+=128){
    const n=Math.min(128,length-at);
    assert.equal(p.process([[new Float32Array(n).fill(0.2),new Float32Array(n).fill(0.6)]]),true);
  }
  p.port.onmessage({data:'flush'});
  assert.equal(messages.pop(),'flushed');
  assert.equal(messages.reduce((n,m)=>n+m.length,0),length);
  for(const block of messages)for(const sample of block)assert.ok(Math.abs(sample-0.4)<1e-6);
  assert.equal(p.process([]),false);
});
