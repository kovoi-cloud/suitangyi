import test from 'node:test';
import assert from 'node:assert/strict';
import {Downsampler, wavHeader, pcm16, floats, languageRuns, trimOverlap, clock, formatTranslatedRun} from '../web/core.mjs';

test('streaming 44.1/48 kHz conversion keeps exact 16 kHz duration over arbitrary microphone blocks', () => {
  for (const rate of [44100, 48000, 96000]) {
    const sampler = new Downsampler(rate); let count = 0;
    for (let at = 0; at < rate * 11; at += 4096) {
      const a = new Float32Array(Math.min(4096, rate * 11 - at)).fill(0.25);
      const out = sampler.process(a); count += out.length;
      for (const v of out) assert.equal(v, 0.25);
    }
    assert.equal(count, 16000 * 11);
  }
});
test('WAV header and PCM are playable mono 16-bit with clipping and little-endian samples', () => {
  const input = Float32Array.from([-2, -1, -0.5, 0, 0.5, 1, 2]);
  const b = pcm16(input); const v = new DataView(b);
  assert.equal(v.getInt16(0, true), -32768); assert.equal(v.getInt16(12, true), 32767);
  const h = new DataView(wavHeader(input.length));
  assert.equal(h.getUint32(24,true),16000); assert.equal(h.getUint16(22,true),1);
  assert.equal(h.getUint32(40,true),b.byteLength); assert.equal(h.getUint32(4,true),36+b.byteLength);
  const output = floats(b);
  input.forEach((x,i) => assert.ok(Math.abs(Math.max(-1,Math.min(1,x))-output[i]) < 1/16000));
});
test('mixed Chinese/English runs preserve original order, punctuation, numbers and every character', () => {
  for (const input of ['今天研究 neural networks，公式是 y = 2x + 1。Next, 看这个例子。', '2026: Hello 世界!', '纯中文测试。', 'Only English, 12.5 volts.', '123。!']) {
    const runs = languageRuns(input);
    assert.equal(runs.map(r=>r.text).join(''),input);
    for (const run of runs) {
      if (run.lang === 'zh') assert.ok(!/\p{Script=Latin}/u.test(run.text));
      if (run.lang === 'en') assert.ok(!/\p{Script=Han}/u.test(run.text));
    }
  }
});
test('long content is split rather than truncated before translation', () => {
  const input = '中文术语'.repeat(150) + ' technical concepts and robotics. '.repeat(100);
  const runs = languageRuns(input);
  assert.equal(runs.map(r=>r.text).join(''),input);
  assert.ok(runs.every(r=>r.text.length <= (r.lang==='zh'?64:220)));
});
test('overlap removes only a substantial exact prefix; short repeated words remain', () => {
  assert.equal(trimOverlap('This is a neural network', 'a neural network is useful.'),'is useful.');
  assert.equal(trimOverlap('yes yes','yes yes, now continue'),'yes yes, now continue');
  assert.equal(trimOverlap('世界你好','你好，今天'),'你好，今天');
});
test('long lecture clocks do not wrap after an hour', () => {
  assert.equal(clock(7384), '02:03:04'); assert.equal(clock(-1), '00:00:00');
});
test('translated phrases retain explicit sentence boundaries beside untranslated speech',()=>{
  assert.equal(formatTranslatedRun('Nice to meet you. ','很高兴认识你','zh')+'今天是星期五','很高兴认识你。 今天是星期五');
  assert.equal(formatTranslatedRun('neural networks','神经网络','zh'),'神经网络');
  assert.equal(formatTranslatedRun('Good morning.','早上好。','zh'),'早上好。');
  assert.equal(formatTranslatedRun('今天是星期五。','Today is Friday','en'),'Today is Friday.');
});
