import test from 'node:test';
import assert from 'node:assert/strict';
import worker, {handleRequest} from '../server/worker.mjs';
import {CloudInference, gatewayURL} from '../web/cloud-client.mjs';
import {wavHeader} from '../web/core.mjs';
const origin = 'https://kovoi-cloud.github.io';
const env = {ALLOWED_ORIGIN:origin, ACCESS_TOKEN:'personal-code-for-testing', AI:{run:async()=>{throw Error('must not call')}}};
test('a stuck connection check has a bounded deadline, aborts its request and can be retried manually',async()=>{
  let calls=0, firstSignal;
  const cloud=new CloudInference({url:'https://gateway.example',accessCode:env.ACCESS_TOKEN,checkTimeoutMs:10,
    fetchImpl:async(_url,options)=>{calls++;if(calls===1){firstSignal=options.signal;return new Promise(()=>{});}return Response.json({ready:true});}});
  await assert.rejects(cloud.check(),e=>e.code==='timeout' && /连接检查超时/.test(e.message));
  assert.equal(firstSignal.aborted,true);assert.equal(calls,1); // No automatic retries.
  assert.equal((await cloud.check()).ready,true);assert.equal(calls,2);
});
test('Safari interruption and user cancellation have actionable messages and never retry inference',async()=>{
  let calls=0;
  const cloud=new CloudInference({url:'https://gateway.example',accessCode:env.ACCESS_TOKEN,
    fetchImpl:async()=>{calls++;throw new DOMException('Fetch is aborted','AbortError');}});
  await assert.rejects(cloud.check(),e=>e.code==='interrupted' && /保持页面在前台/.test(e.message));
  await assert.rejects(cloud.translate('Hello'),e=>e.code==='interrupted');assert.equal(calls,2);
  const cancel=new AbortController();let signal;
  const waiting=new CloudInference({url:'https://gateway.example',accessCode:env.ACCESS_TOKEN,
    fetchImpl:async(_url,options)=>{signal=options.signal;return new Promise(()=>{});}});
  const result=waiting.check({signal:cancel.signal});cancel.abort();
  await assert.rejects(result,e=>e.code==='cancelled');assert.equal(signal.aborted,true);
});
test('configuration checks reject unrelated JSON and time out while the response body is stalled',async()=>{
  const wrong=new CloudInference({url:'https://gateway.example',accessCode:env.ACCESS_TOKEN,fetchImpl:async()=>Response.json({message:'hello'})});
  await assert.rejects(wrong.check(),/没有返回半拍服务/);
  const body=new CloudInference({url:'https://gateway.example',accessCode:env.ACCESS_TOKEN,checkTimeoutMs:10,
    fetchImpl:async()=>({ok:true,json:()=>new Promise(()=>{})})});
  await assert.rejects(body.check(),e=>e.code==='timeout');
});
test('browser transport keeps the Window receiver for configuration, recognition and translation', async t => {
  const paths = [];
  t.mock.method(globalThis, 'fetch', async function(url, options) {
    if (this !== globalThis) throw new TypeError('Can only call Window.fetch on instances of Window');
    paths.push(new URL(url).pathname);
    assert.equal(options.method, 'POST');
    assert.equal(options.headers.Authorization, `Bearer ${env.ACCESS_TOKEN}`);
    const result = url.endsWith('/check') ? {ready:true} : url.endsWith('/transcribe') ? {original:'你好，good morning'} : {zh:'你好，早上好',en:'Hello, good morning'};
    return Response.json(result);
  });
  const cloud = new CloudInference({url:'https://gateway.example', accessCode:env.ACCESS_TOKEN});
  assert.equal((await cloud.check()).ready, true);
  assert.equal((await cloud.transcribe(new Blob(['test']), 'mixed')).original, '你好，good morning');
  assert.equal((await cloud.translate('你好，good morning')).en, 'Hello, good morning');
  assert.deepEqual(paths, ['/check', '/transcribe', '/translate']);
});
function request(path, body='{}', extra={}) {
  return new Request(`https://gateway.example/${path}`, {method:'POST',headers:{Origin:origin, Authorization:`Bearer ${env.ACCESS_TOKEN}`, ...extra},body});
}
test('provider calls are blocked without configured secrets, allowed origin and access code',async()=>{
  let calls = 0; const noFetch=async()=>{calls++;throw Error('must not call');};
  assert.equal((await handleRequest(request('check'),{},noFetch)).status,503);
  assert.equal((await handleRequest(request('check'),{ALLOWED_ORIGIN:origin},noFetch)).status,503);
  assert.equal((await handleRequest(request('check','{}',{Authorization:'Bearer wrong'}),env,noFetch)).status,401);
  assert.equal((await handleRequest(request('check','{}',{Origin:'https://other.example'}),env,noFetch)).status,403);
  assert.equal(calls,0);
  const preflight=await handleRequest(new Request('https://gateway.example/transcribe',{method:'OPTIONS',headers:{Origin:origin}}),env,noFetch);
  assert.equal(preflight.status,204); assert.equal(preflight.headers.get('Access-Control-Allow-Origin'),origin);
});
test('Worker default fetch handler does not mistake execution context for fetch',async()=>{
  const r = await worker.fetch(request('check'),env,{waitUntil(){}});
  assert.equal(r.status,200); assert.equal((await r.json()).ready,true);
});
test('cloud client and gateway preserve mixed original speech and both complete translations',async()=>{
  let calls=0;
  const run=async(model,input)=>{
    calls++;
    if(model === '@cf/openai/whisper-large-v3-turbo') {
      assert.equal('language' in input,false); // mixed speech must not be forced into Chinese
      assert.equal(input.task,'transcribe');
      assert.equal(input.audio.contentType,'audio/wav');
      const audio = await new Response(input.audio.body).arrayBuffer();
      assert.equal(audio.byteLength,32044);
      return {text:'你好，good morning，nice to meet you。'};
    }
    assert.equal(model,'@cf/qwen/qwen3.8-27b');
    const payload=input;
    assert.equal(payload.chat_template_kwargs.enable_thinking,false);
    assert.equal('reasoning_effort' in payload,false);
    assert.equal(payload.max_completion_tokens,2048); // Keep room for both complete translations.
    assert.equal(payload.messages[1].content,'你好，good morning，nice to meet you。');
    return {choices:[{finish_reason:'stop',message:{content:JSON.stringify({zh:'你好，早上好，很高兴认识你。',en:'Hello, good morning, nice to meet you.'})}}]};
  };
  const transport=async(url,options)=>{
    return handleRequest(new Request(url,{...options,headers:{...options.headers,Origin:origin}}),{...env,AI:{run}});
  };
  const cloud=new CloudInference({url:'https://gateway.example/',accessCode:env.ACCESS_TOKEN,fetchImpl:transport});
  const wav=new Blob([wavHeader(16000),new ArrayBuffer(32000)]);
  const original=await cloud.transcribe(wav,'mixed');
  assert.match(original.original,/good morning/);
  const translated=await cloud.translate(original.original);
  assert.match(translated.zh,/很高兴认识你/); assert.match(translated.en,/nice to meet you/); assert.equal(calls,2);
  assert.ok(original.timing.modelMs >= 0); assert.ok(translated.timing.modelMs >= 0);
});
test('quota exhaustion returns a recoverable error and makes no automatic retries',async()=>{
  let calls=0;
  const cloud=new CloudInference({url:'https://gateway.example',accessCode:env.ACCESS_TOKEN,fetchImpl:async()=>{calls++;return new Response('',{status:429});}});
  await assert.rejects(cloud.translate('hello'),/额度或速率/); assert.equal(calls,1);
  const r=await handleRequest(request('translate',JSON.stringify({text:'hello'})),{...env,AI:{run:async()=>{throw Error('429: quota exhausted, upstream private detail')}}});
  assert.equal(r.status,429); assert.ok(!(await r.text()).includes('private detail'));
});
test('missing, malformed and truncated translations never mark a chunk complete',async()=>{
  for (const result of [{choices:[{finish_reason:'length',message:{content:'{"zh":"你好","en":"hello"}'}}]}, {choices:[{finish_reason:'stop',message:{content:'{"zh":"你好"}'}}]}]) {
    const r=await handleRequest(request('translate',JSON.stringify({text:'hello'})),{...env,AI:{run:async()=>result}});
    assert.equal(r.status,502);
  }
});
test('body limits reject oversized audio and malformed WAV before provider calls',async()=>{
  let calls=0;const noFetch=async()=>{calls++;throw Error('must not call');};
  assert.equal((await handleRequest(request('transcribe',new Uint8Array(1024*1024+1)),env,noFetch)).status,413);
  assert.equal((await handleRequest(request('transcribe','not a wav'),env,noFetch)).status,400);
  assert.equal(calls,0);
});
test('gateway URLs and client authorization forbid accidental insecure transport',()=>{
  assert.equal(gatewayURL('https://gateway.example/'),'https://gateway.example');
  for(const value of ['http://example.com','https://user:secret@example.com','https://example.com?token=secret']) assert.throws(()=>gatewayURL(value));
  assert.throws(()=>new CloudInference({url:'https://gateway.example',accessCode:'short'}));
});

test('public deployment status discloses configuration flags but never calls a model or returns secrets',async()=>{
  let calls=0;
  const r=await worker.fetch(new Request('https://gateway.example/'),{...env, AI:{run:async()=>{calls++;}}});
  const data=await r.json();
  assert.equal(r.status,200); assert.equal(data.version,'0.7.4'); assert.equal(data.aiBinding,true);
  assert.equal(data.translationMode,'direct');
  assert.equal(data.accessCodeConfigured,true); assert.ok(!JSON.stringify(data).includes(env.ACCESS_TOKEN)); assert.equal(calls,0);
});
test('missing AI binding fails closed rather than falling back to another paid provider',async()=>{
  const r=await handleRequest(request('transcribe','data'),{ACCESS_TOKEN:env.ACCESS_TOKEN});
  assert.equal(r.status,503);
});
