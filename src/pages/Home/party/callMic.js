/* global AudioWorkletProcessor, registerProcessor, sampleRate */
// 40 ms of mono PCM per message. Average input samples at the device's
// actual rate so 44.1 and 48 kHz microphones use the same wire format.
class CallMic extends AudioWorkletProcessor {
    constructor() {
        super();
        this.samples = new Int16Array(640);
        this.index = this.phase = this.total = this.count = 0;
    }

    process(inputs) {
        const channel = inputs[0][0];
        if (!channel) return true;
        for (const sample of channel) {
            this.total += sample;
            this.count++;
            this.phase += 16000;
            if (this.phase < sampleRate) continue;
            this.phase -= sampleRate;
            this.samples[this.index++] = Math.max(-1, Math.min(1, this.total / this.count)) * 32767;
            this.total = this.count = 0;
            if (this.index === this.samples.length) {
                this.port.postMessage(this.samples);
                this.index = 0;
            }
        }
        return true;
    }
}

registerProcessor('call-mic', CallMic);
