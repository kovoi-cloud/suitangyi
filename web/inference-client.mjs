// A worker is retained only while its model family is unchanged. Terminating it
// between ASR and each translation direction releases the entire WASM heap on iOS.
export class LocalInference {
  constructor({createWorker = () => new Worker('./inference-worker.mjs', {type: 'module'}), timeoutMs = 240000} = {}) {
    this.createWorker = createWorker; this.timeoutMs = timeoutMs;
    this.worker = null; this.phase = null; this.pending = null; this.sequence = 0;
  }
  release() {
    if (this.pending) throw new Error('当前片段仍在处理中');
    this.worker?.terminate(); this.worker = null; this.phase = null;
  }
  run(action, data) {
    if (this.pending) return Promise.reject(new Error('已有本地模型正在处理，请稍候'));
    const phase = action === 'transcribe' ? 'asr' : `translate-${data.target}`;
    if (phase !== this.phase) this.release();
    if (!this.worker) {
      try { this.worker = this.createWorker(); this.phase = phase; }
      catch (e) { return Promise.reject(e); }
    }
    return new Promise((resolve, reject) => {
      const id = ++this.sequence; const active = this.worker;
      const finish = (error, value) => {
        if (this.pending?.id !== id) return;
        clearTimeout(this.pending.timer); this.pending = null;
        if (error) { this.release(); reject(error); } else resolve(value);
      };
      const timer = setTimeout(() => finish(new Error('本机模型处理超时，录音已保留。可以停止录音后重试。')), this.timeoutMs);
      this.pending = {id, timer};
      active.onmessage = ({data: response}) => {
        if (response.id === id) finish(response.error ? new Error(response.error) : null, response.value);
      };
      active.onerror = event => finish(new Error(`本机模型无法运行，请重试或导出录音。${event.message || ''}`));
      active.onmessageerror = () => finish(new Error('本机处理结果读取失败，录音已保留'));
      try { active.postMessage({id, action, ...data}, data.samples ? [data.samples.buffer] : []); }
      catch (e) { finish(e); }
    });
  }
}
