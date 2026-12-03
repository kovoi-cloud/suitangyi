// Development-only check of the actual production inference worker with real WASM.
// No browser or microphone. All network access is rejected.
// node scripts/smoke_models.mjs /path/to/model-root asr|zh|en [16k-mono-pcm16.wav] [expected-regex]
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {performance} from 'node:perf_hooks';
import {floats} from '../web/core.mjs';

const modelRoot = process.argv[2], phase = process.argv[3];
if (!modelRoot || !['asr','zh','en'].includes(phase)) throw new Error('Provide local model root and asr|zh|en');
const originalProcess = globalThis.process;
globalThis.WorkerGlobalScope = Object; globalThis.self = globalThis;
globalThis.process = undefined;
const {env} = await import('../web/vendor/transformers.min.js');
globalThis.process = originalProcess;
env.useFS = false; env.useFSCache = false; env.useBrowserCache = false;
let modelReads = 0, reply;
globalThis.fetch = async input => {
  const url = new URL(typeof input === 'string' ? input : input.url);
  let filename;
  const modelsBase = new URL('../web/models/', import.meta.url).href;
  if (url.href.startsWith(modelsBase)) {
    filename = path.join(modelRoot, 'models', decodeURIComponent(url.href.slice(modelsBase.length))); modelReads++;
  } else if (url.protocol === 'file:' && url.pathname.includes('/web/vendor/')) filename = fileURLToPath(url);
  else throw new Error(`Network prohibited in offline inference check: ${url.origin}`);
  try {return new Response(await fs.readFile(filename), {headers:{'Content-Type':filename.endsWith('.wasm')?'application/wasm':'application/octet-stream'}});}
  catch (e) {if (e.code === 'ENOENT') return new Response('',{status:404}); throw e;}
};
globalThis.postMessage = message => {reply = message;};
await import('../web/inference-worker.mjs');

try {
  const begin = performance.now();
  let data;
  if (phase === 'asr') {
    const file = await fs.readFile(process.argv[4] || new URL('../web/benchmark.wav',import.meta.url));
    if (file.readUInt16LE(20)!==1 || file.readUInt16LE(22)!==1 || file.readUInt32LE(24)!==16000 || file.readUInt16LE(34)!==16) throw new Error('Expected mono 16 kHz PCM16 WAV');
    let dataAt = 12, bytes;
    while (dataAt + 8 <= file.length) {
      const size = file.readUInt32LE(dataAt+4);
      if (file.toString('ascii',dataAt,dataAt+4)==='data') {bytes=file.subarray(dataAt+8,dataAt+8+size);break;}
      dataAt += 8+size+(size%2);
    }
    if (!bytes) throw new Error('Missing WAV data');
    data = {action:'transcribe',samples:floats(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength))};
  } else data = {action:'translate',target:phase,text:'今天我们学习机器人和 neural networks. The input is 输入信号。'};
  await self.onmessage({data:{id:1,...data}});
  if (reply?.error) throw new Error(reply.error);
  const result = reply?.value;
  const expected = process.argv[5] || (phase==='asr'?'country':phase==='zh'?'神经|网络':'robot');
  if (typeof result !== 'string' || !new RegExp(expected,'iu').test(result)) throw new Error(`Unexpected output: ${result}`);
  if (phase !== 'asr' && !/输入|input/i.test(result)) throw new Error('Mixed input lost its final clause');
  console.log(JSON.stringify({phase,result,seconds:(performance.now()-begin)/1000,modelReads,network:'prohibited'}));
} catch (error) {console.error('Real model check failed:',error.message); originalProcess.exitCode = 1;}
