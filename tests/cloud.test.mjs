import test from 'node:test';
import assert from 'node:assert/strict';
import worker, {handleRequest} from '../server/worker.mjs';
import {CloudInference, gatewayURL} from '../web/cloud-client.mjs';
import {wavHeader} from '../web/core.mjs';
const origin = 'https://kovoi-cloud.github.io';
const env = {ALLOWED_ORIGIN:origin, ACCESS_TOKEN:'personal-code-for-testing', GROQ_API_KEY:'provider-secret-for-testing'};
function request(path, body='{}', extra={}) {
  return new Request(`https://gateway.example/${path}`, {method:'POST',headers:{Origin:origin, Authorization:`Bearer ${env.ACCESS_TOKEN}`, ...extra},body});
}
test('provider calls are blocked without configured secrets, allowed origin and access code',async()=>{
  let calls = 0; const noFetch=async()=>{calls++;throw Error('must not call');};
  assert.equal((await handleRequest(request('check'),{},noFetch)).status,403);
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
  const upstream=async(url,options)=>{
    calls++; assert.equal(options.headers.Authorization,`Bearer ${env.GROQ_API_KEY}`);
    if(url.endsWith('/audio/transcriptions')) {
      assert.equal(options.body.get('model'),'whisper-large-v3');
      assert.equal(options.body.has('language'),false); // mixed speech must not be forced into Chinese
      assert.match(options.body.get('prompt'),/English/);
      return Response.json({text:'你好，good morning，nice to meet you。'});
    }
    const payload=JSON.parse(options.body);
    assert.equal(payload.messages[1].content,'你好，good morning，nice to meet you。');
    return Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify({zh:'你好，早上好，很高兴认识你。',en:'Hello, good morning, nice to meet you.'})}}]});
  };
  const transport=async(url,options)=>{
    assert.ok(!JSON.stringify(options).includes(env.GROQ_API_KEY));
    return handleRequest(new Request(url,{...options,headers:{...options.headers,Origin:origin}}),env,upstream);
  };
  const cloud=new CloudInference({url:'https://gateway.example/',accessCode:env.ACCESS_TOKEN,fetchImpl:transport});
  const wav=new Blob([wavHeader(16000),new ArrayBuffer(32000)]);
  const original=await cloud.transcribe(wav,'mixed');
  assert.match(original.original,/good morning/);
  const translated=await cloud.translate(original.original);
  assert.match(translated.zh,/很高兴认识你/); assert.match(translated.en,/nice to meet you/); assert.equal(calls,2);
});
test('quota exhaustion returns a recoverable error and makes no automatic retries',async()=>{
  let calls=0;
  const cloud=new CloudInference({url:'https://gateway.example',accessCode:env.ACCESS_TOKEN,fetchImpl:async()=>{calls++;return new Response('',{status:429});}});
  await assert.rejects(cloud.translate('hello'),/额度或速率/); assert.equal(calls,1);
  const r=await handleRequest(request('translate',JSON.stringify({text:'hello'})),env,async()=>new Response('upstream private detail',{status:429}));
  assert.equal(r.status,429); assert.ok(!(await r.text()).includes('private detail'));
});
test('missing, malformed and truncated translations never mark a chunk complete',async()=>{
  for (const result of [{choices:[{finish_reason:'length',message:{content:'{"zh":"你好","en":"hello"}'}}]}, {choices:[{finish_reason:'stop',message:{content:'{"zh":"你好"}'}}]}]) {
    const r=await handleRequest(request('translate',JSON.stringify({text:'hello'})),env,async()=>Response.json(result));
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
