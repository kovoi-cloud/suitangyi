import {pipeline, env, LogitsProcessorList} from './vendor/transformers.min.js';
import {languageRuns, trimOverlap} from './core.mjs';
import {whisperOptions} from './whisper-options.mjs';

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
  const result = await asr(samples, whisperOptions(asr.model.generation_config, LogitsProcessorList));
  return trimOverlap(previous, result.text || '');
}
async function translate(text, target) {
  if (!['zh', 'en'].includes(target)) throw new Error('请选择中文或英文');
  const runs = languageRuns(text);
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
        // This OPUS English→Chinese checkpoint requires its target-language tag.
        const input = target === 'zh' ? `>>cmn_Hans<< ${run.text.trim()}` : run.text.trim();
        const result = await translator(input, {max_new_tokens: 256, num_beams: 1});
        const value = result[0]?.translation_text?.trim();
        if (!value) throw new Error(`翻译模型未返回“${run.text.trim().slice(0, 40)}”的译文，请重试`);
        translated.set(run, value);
      }
    }
    return runs.map(r => translated.get(r) ?? r.text).join(target === 'en' ? ' ' : '');
}

// The caller sends one request at a time; never run multiple sessions concurrently.
self.onmessage = async ({data}) => {
  const {id, action} = data;
  try {
    let value;
    if (action === 'transcribe') value = await transcribe(data.samples, data.previous);
    else if (action === 'translate') {
      // A previously open v1 tab may finish a request while its service worker updates.
      value = data.target ? await translate(data.text, data.target) : {zh: await translate(data.text, 'zh'), en: await translate(data.text, 'en')};
    }
    else throw new Error('未知处理请求');
    self.postMessage({id, value});
  } catch (error) {
    self.postMessage({id, error: error.message || String(error)});
  }
};
