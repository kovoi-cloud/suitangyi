import test from 'node:test';
import assert from 'node:assert/strict';
import {prepareSpeech,speechSegments} from '../web/audio-preprocess.mjs';
const rate=16000;
function voice(samples,start,end,volume=.05) {
  for(let i=Math.round(start*rate);i<Math.round(end*rate);i++) samples[i]+=volume*Math.sin(2*Math.PI*220*i/rate);
}
test('quiet input is raised without changing the recorded source or clipping',()=>{
  const input=new Float32Array(rate);voice(input,0,1,.005);const before=input.slice();
  const result=prepareSpeech(input);
  assert.ok(result.gain>1&&result.gain<=80);assert.ok(result.peak<.006);
  assert.ok(Math.max(...result.samples)>.2);assert.deepEqual(input,before);
  assert.ok(result.samples.every(Number.isFinite));
});
test('normal-level speech is not amplified, and an almost-zero signal cannot get unbounded gain',()=>{
  const input=new Float32Array(rate);voice(input,0,1,.8);
  assert.equal(prepareSpeech(input).gain,1);
  const tiny=Float32Array.of(1e-9,-1e-9);assert.ok(prepareSpeech(tiny).gain<=80);
  const zero=prepareSpeech(new Float32Array(100));assert.equal(zero.peak,0);assert.ok(zero.samples.every(x=>x===0));
  assert.throws(()=>prepareSpeech(Float32Array.of(NaN)),/无效/);
});
test('pause boundaries split speech into independent phrases with all voiced samples preserved',()=>{
  const input=new Float32Array(rate*8);voice(input,1,1.7);voice(input,2.2,3.1);voice(input,4.5,5.4);voice(input,6,7);
  const ranges=speechSegments(input);
  assert.equal(ranges.length,4);
  for(let i=0;i<input.length;i++) if(Math.abs(input[i])>.01) assert.ok(ranges.some(r=>i>=r.start&&i<r.end));
  for(let i=1;i<ranges.length;i++) assert.equal(ranges[i-1].end,ranges[i].start);
  assert.ok(ranges[0].start<rate);assert.ok(ranges.at(-1).end>7*rate);
});
test('the number of model passes is capped and continuous or unclear input remains available',()=>{
  const input=new Float32Array(rate*12);
  for(let i=0;i<10;i++) voice(input,.2+i, .6+i);
  assert.ok(speechSegments(input).length<=4);
  const continuous=new Float32Array(rate*2);voice(continuous,0,2);
  assert.equal(speechSegments(continuous).length,1);
  const tiny=Float32Array.of(1e-7,-1e-7);assert.deepEqual(speechSegments(tiny),[{start:0,end:2}]);
  assert.deepEqual(speechSegments(new Float32Array()),[]);
});
test('a short background click after the speech does not create a trailing speech phrase',()=>{
  const input=new Float32Array(rate*10);voice(input,1,2);voice(input,3,4);voice(input,5,6);
  voice(input,9,9.02,.12);
  const ranges=speechSegments(input);
  assert.equal(ranges.length,3);assert.ok(ranges.at(-1).end<7*rate);
});
