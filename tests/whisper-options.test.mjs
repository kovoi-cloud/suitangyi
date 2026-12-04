import test from 'node:test';
import assert from 'node:assert/strict';
import {whisperOptions, cleanWhisperText} from '../web/whisper-options.mjs';

class List extends Array {}
const config = {decoder_start_token_id: 5, lang_to_id: {'<|zh|>': 1, '<|en|>': 2}, task_to_id: {transcribe: 3}, no_timestamps_token_id: 4};
test('audio scores choose Chinese or English, without default-English prompting', () => {
  const options = whisperOptions(config, List);
  assert.deepEqual(options.decoder_input_ids, [[5]]);
  const process = options.logits_processor[0];
  for (const [zh, en, selected] of [[8, 2, 1], [2, 8, 2]]) {
    const data = Float32Array.of(99, zh, en, 99, 99, 99);
    process([[5]], [{data}]);
    assert.equal(data[selected], 0);
    assert.equal(data[0], -Infinity);
    assert.equal(data[selected === 1 ? 2 : 1], -Infinity);
  }
});
test('force transcription rather than translation, then allow normal multilingual text', () => {
  const process = whisperOptions(config, List).logits_processor[0];
  for (const [prefix, token] of [[[5, 1], 3], [[5, 1, 3], 4]]) {
    const data = Float32Array.of(9, 9, 9, 9, 9, 9);
    process([prefix], [{data}]); assert.equal(data[token], 0);
    assert.equal(data.filter(Number.isFinite).length, 1);
  }
  const data = Float32Array.of(1, 2, 3, 4, 5, 6), original = data.slice();
  process([[5, 1, 3, 4]], [{data}]); assert.deepEqual(data, original);
});
test('reject an incompatible model config', () => {
  assert.throws(() => whisperOptions({}, List), /配置不完整/);
});
test('Whisper blank-audio annotations are not presented as lecture speech',()=>{
  assert.equal(cleanWhisperText(' [BLANK_AUDIO] '),'');
  assert.equal(cleanWhisperText('Good morning. [BLANK_AUDIO]'),'Good morning.');
  assert.equal(cleanWhisperText('Today we study audio signals.'),'Today we study audio signals.');
});
test('explicit English and Chinese modes override a wrong language score without constraining text tokens',()=>{
  for(const [language,chosen] of [['en',2],['zh',1]]) {
    const data=Float32Array.of(99,language==='en'?9:1,language==='en'?1:9,99,99,99);
    const process=whisperOptions(config,List,language).logits_processor[0];
    process([[5]],[{data}]);assert.equal(data[chosen],0);assert.equal(data.filter(Number.isFinite).length,1);
    const textScores=Float32Array.of(1,2,3,4,5,6),saved=textScores.slice();
    process([[5,chosen,3,4]],[{data:textScores}]);assert.deepEqual(textScores,saved);
  }
  assert.throws(()=>whisperOptions(config,List,'unsupported'),/未知识别语言/);
});
