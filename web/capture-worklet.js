class Capture extends AudioWorkletProcessor {
  constructor() {
    super(); this.block = new Float32Array(4096); this.offset = 0; this.stopped = false;
    this.port.onmessage = e => {
      if (e.data === 'flush') {
        if (this.offset) this.port.postMessage(this.block.slice(0, this.offset));
        this.offset = 0; this.stopped = true; this.port.postMessage('flushed');
      }
    };
  }
  process(inputs) {
    if (this.stopped) return false;
    const channels = inputs[0]; if (!channels?.length) return true;
    for (let i = 0; i < channels[0].length; i++) {
      let sample = 0; for (const channel of channels) sample += channel[i];
      this.block[this.offset++] = sample / channels.length;
      if (this.offset === this.block.length) {
        this.port.postMessage(this.block, [this.block.buffer]);
        this.block = new Float32Array(4096); this.offset = 0;
      }
    }
    return true;
  }
}
registerProcessor('lecture-capture', Capture);
