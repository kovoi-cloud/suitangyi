import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs/promises';

async function serviceWorker() {
  const handlers = {}; const maps = new Map(); let calls = 0;
  const origin = 'https://example.com/translator/';
  const sandbox = {
    self: {location:{href:origin+'sw.js'}, addEventListener:(name,fn)=>handlers[name]=fn},
    URL, Response, caches:{open: async name => {
      if (!maps.has(name)) maps.set(name,new Map()); const map=maps.get(name);
      return {match: async (request,opts) => {
        let key=typeof request==='string'?request:request.url;
        if(opts?.ignoreSearch)key=key.split('?')[0];
        return map.get(key)?.clone();
      }};
    }},
    fetch: async ()=>{calls++;return new Response('network');}
  };
  vm.runInNewContext(await fs.readFile(new URL('../web/sw.js',import.meta.url),'utf8'),sandbox);
  return {
    maps, calls:()=>calls,
    async request(path,{install=false,mode='cors'}={}) {
      let response;
      const request={url:new URL(path,origin).href,method:'GET',mode,headers:new Headers(install?{'X-Offline-Install':'yes'}:{})};
      handlers.fetch({request,respondWith:r=>response=r}); return response;
    }
  };
}
test('missing offline models and inference runtime never fall back to network', async()=>{
  const sw=await serviceWorker();
  for(const file of ['models/Xenova/whisper-base/config.json','models/Xenova/whisper-base/onnx/encoder_model_quantized.onnx','vendor/ort-wasm-simd-threaded.jsep.wasm']) {
    assert.equal((await sw.request(file)).status,file.startsWith('models/')?404:503);
  }
  assert.equal(sw.calls(),0);
});
test('cached models and pages work offline under a subdirectory deployment', async()=>{
  const sw=await serviceWorker();
  await sw.request('models/check');
  sw.maps.get('lecture-v1-models').set('https://example.com/translator/models/check',new Response('local-model'));
  assert.equal(await (await sw.request('models/check')).text(),'local-model');
  await sw.request('missing');
  sw.maps.get('lecture-v2-shell').set('https://example.com/translator/index.html',new Response('local-shell'));
  assert.equal(await (await sw.request('page',{mode:'navigate'})).text(),'local-shell');
  assert.equal(sw.calls(),1); // the unrelated explicit asset request above
});
test('runtime downloads require the explicit preparation header',async()=>{
  const sw=await serviceWorker();
  assert.equal((await sw.request('vendor/transformers.min.js')).status,503);
  assert.equal(sw.calls(),0);
  assert.equal(await (await sw.request('vendor/transformers.min.js',{install:true})).text(),'network');
  assert.equal(sw.calls(),1);
});
test('model manifest uses pinned revisions and includes both directions plus multilingual recognition',async()=>{
  const manifest=JSON.parse(await fs.readFile(new URL('../web/models.json',import.meta.url)));
  for(const model of ['whisper-base','opus-mt-en-zh','opus-mt-zh-en']) {
    const files=manifest.files.filter(f=>f.path.includes(`/${model}/`));
    assert.ok(files.some(f=>f.path.endsWith('/onnx/encoder_model_quantized.onnx')));
    assert.ok(files.some(f=>f.path.endsWith('/onnx/decoder_model_merged_quantized.onnx')));
    assert.ok(files.some(f=>f.path.endsWith('/tokenizer.json')));
    assert.ok(files.every(f=>/\/resolve\/[a-f0-9]{40}\//.test(f.url)&&f.size>0));
  }
  assert.ok(!JSON.stringify(manifest).includes('whisper-base.en'));
});
