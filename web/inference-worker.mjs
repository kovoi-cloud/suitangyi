import {pipeline, env} from './vendor/transformers.min.js';
import {languageRuns, trimOverlap} from './core.mjs';

env.allowRemoteModels = false;
env.allowLocalModels = true;
env.localModelPath = new URL('./models/', import.meta.url).href;
env.useBrowserCache = false; // The service worker owns the explicit, versioned offline cache.
env.useFSCache = false;
env.backends.onnx.wasm.wasmPaths = new URL('./vendor/', import.meta.url).href;
env.backends.onnx.wasm.numThreads = 1; // Safari does not require SharedArrayBuffer or cross-origin isolation.
env.backends.onnx.wasm.proxy = false;

let asr, translator, direction;
const options = {device: 'wasm', dtype: 'q8', local_files_only: true};
async function transcribe(samples, previous = '') {
  asr ??= await pipeline('automatic-speech-recognition', 'Xenova/whisper-base', options);
  // Automatic language detection; never force English or translate audio directly to English.
  const result = await asr(samples, {task: 'transcribe', chunk_length_s: 30, return_timestamps: false});
  return trimOverlap(previous, result.text || '');
}
async function translate(text) {
  const runs = languageRuns(text);
  const output = {zh: [], en: []};
  for (const target of ['zh', 'en']) {
    const source = target === 'zh' ? 'en' : 'zh';
    const needed = runs.filter(r => r.lang === source);
    const translated = new Map();
    if (needed.length) {
      const next = `${source}-${target}`;
      if (direction !== next) {
        if (translator) await translator.dispose();
        translator = null; direction = null;
        translator = await pipeline('translation', `Xenova/opus-mt-${next}`, options);
        direction = next;
      }
      // Serial short requests cap memory and avoid silently truncating a long lecture.
      for (const run of needed) {
        const result = await translator(run.text, {max_new_tokens: 256, num_beams: 1});
        if (!result[0]?.translation_text) throw new Error('翻译模型未返回文字，请重试');
        translated.set(run, result[0].translation_text);
      }
    }
    output[target] = runs.map(r => translated.get(r) ?? r.text).join(target === 'en' ? ' ' : '');
  }
  return {zh: output.zh, en: output.en};
}

// The caller sends one request at a time; never run multiple sessions concurrently.
self.onmessage = async ({data}) => {
  const {id, action} = data;
  try {
    let value;
    if (action === 'transcribe') value = await transcribe(data.samples, data.previous);
    else if (action === 'translate') value = await translate(data.text);
    else if (action === 'benchmark') {
      const begin = performance.now();
      const text = await transcribe(data.samples);
      const recognitionSeconds = (performance.now() - begin) / 1000;
      const mixed = '我们今天学习 neural networks. The input is 输入信号。';
      const translated = await translate(mixed);
      value = {text, ...translated, recognitionSeconds, totalSeconds: (performance.now() - begin) / 1000, audioSeconds: data.samples.length / 16000};
    } else throw new Error('未知处理请求');
    self.postMessage({id, value});
  } catch (error) {
    self.postMessage({id, error: error.message || String(error)});
  }
};
