// 저장 위치: public/wsola-worklet.js

class WsolaPitchProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.grainSize = 4096;
    this.halfGrain = this.grainSize >> 1;
    this.searchRadius = 256;
    this.bufLen = this.grainSize * 6;
    this.pitchRatio = 1.0;

    this.ringBufferL = new Float32Array(this.bufLen);
    this.ringBufferR = new Float32Array(this.bufLen);
    this.outAccumL = new Float32Array(this.bufLen);
    this.outAccumR = new Float32Array(this.bufLen);
    this.prevTailMono = new Float32Array(this.halfGrain);

    this.windowTable = new Float32Array(this.grainSize);
    for (let i = 0; i < this.grainSize; i++) {
      this.windowTable[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / this.grainSize));
    }

    this.writePos = this.grainSize * 3;
    this.readPos = 0;
    this.stepCounter = 0;

    this.port.onmessage = (e) => {
      if (e.data && typeof e.data.pitchRatio === "number") {
        this.pitchRatio = e.data.pitchRatio;
      }
    };
  }

  readCubic(buf, basePos, offset) {
    const bufLen = this.bufLen;
    const idxFloat = (basePos + offset + bufLen) % bufLen;
    const idx1 = Math.floor(idxFloat);
    const t = idxFloat - idx1;

    const idx0 = (idx1 - 1 + bufLen) % bufLen;
    const idx2 = (idx1 + 1) % bufLen;
    const idx3 = (idx1 + 2) % bufLen;

    const y0 = buf[idx0];
    const y1 = buf[idx1];
    const y2 = buf[idx2];
    const y3 = buf[idx3];

    const c0 = y1;
    const c1 = 0.5 * (y2 - y0);
    const c2 = y0 - 2.5 * y1 + 2 * y2 - 0.5 * y3;
    const c3 = 0.5 * (y3 - y0) + 1.5 * (y1 - y2);

    return ((c3 * t + c2) * t + c1) * t + c0;
  }

  process(inputs, outputs) {
    const input = inputs[0];
    const output = outputs[0];
    if (!input || !input[0] || !output || !output[0]) return true;

    const inputL = input[0];
    const inputR = input.length > 1 ? input[1] : inputL;
    const outputL = output[0];
    const outputR = output.length > 1 ? output[1] : outputL;
    const blockLen = inputL.length;
    const bufLen = this.bufLen;

    if (Math.abs(this.pitchRatio - 1.0) < 0.001) {
      for (let i = 0; i < blockLen; i++) {
        this.ringBufferL[this.writePos] = inputL[i];
        this.ringBufferR[this.writePos] = inputR[i];
        this.writePos = (this.writePos + 1) % bufLen;
        this.readPos = (this.readPos + 1) % bufLen;
      }
      outputL.set(inputL);
      if (output.length > 1) outputR.set(inputR);
      return true;
    }

    for (let i = 0; i < blockLen; i++) {
      this.ringBufferL[this.writePos] = inputL[i];
      this.ringBufferR[this.writePos] = inputR[i];
      this.writePos = (this.writePos + 1) % bufLen;

      this.stepCounter++;
      if (this.stepCounter >= this.halfGrain) {
        this.stepCounter = 0;

        const requiredSpan = Math.ceil((this.grainSize + this.searchRadius) * Math.max(1.0, this.pitchRatio));
        const baseRead = (this.writePos - requiredSpan - 16 + bufLen) % bufLen;

        let bestOffset = 0;
        let maxCorr = -Infinity;

        for (let delta = -this.searchRadius; delta <= this.searchRadius; delta += 4) {
          let corr = 0;
          for (let k = 0; k < this.halfGrain; k += 8) {
            const pos = (baseRead + delta + Math.floor(k * this.pitchRatio) + bufLen) % bufLen;
            const candMono = 0.5 * (this.ringBufferL[pos] + this.ringBufferR[pos]);
            corr += this.prevTailMono[k] * candMono;
          }
          if (corr > maxCorr) {
            maxCorr = corr;
            bestOffset = delta;
          }
        }

        const fineStart = Math.max(-this.searchRadius, bestOffset - 4);
        const fineEnd = Math.min(this.searchRadius, bestOffset + 4);
        for (let delta = fineStart; delta <= fineEnd; delta++) {
          let corr = 0;
          for (let k = 0; k < this.halfGrain; k += 4) {
            const pos = (baseRead + delta + Math.floor(k * this.pitchRatio) + bufLen) % bufLen;
            const candMono = 0.5 * (this.ringBufferL[pos] + this.ringBufferR[pos]);
            corr += this.prevTailMono[k] * candMono;
          }
          if (corr > maxCorr) {
            maxCorr = corr;
            bestOffset = delta;
          }
        }

        const alignedRead = (baseRead + bestOffset + bufLen) % bufLen;

        for (let g = 0; g < this.grainSize; g++) {
          const offset = g * this.pitchRatio;
          const sampleL = this.readCubic(this.ringBufferL, alignedRead, offset);
          const sampleR = this.readCubic(this.ringBufferR, alignedRead, offset);

          if (g >= this.halfGrain) {
            this.prevTailMono[g - this.halfGrain] = 0.5 * (sampleL + sampleR);
          }

          const win = this.windowTable[g];
          const targetIdx = (this.readPos + g) % bufLen;
          this.outAccumL[targetIdx] += sampleL * win;
          this.outAccumR[targetIdx] += sampleR * win;
        }
      }

      outputL[i] = Math.max(-1, Math.min(1, this.outAccumL[this.readPos]));
      if (output.length > 1) {
        outputR[i] = Math.max(-1, Math.min(1, this.outAccumR[this.readPos]));
      }

      this.outAccumL[this.readPos] = 0;
      this.outAccumR[this.readPos] = 0;
      this.readPos = (this.readPos + 1) % bufLen;
    }

    return true;
  }
}

registerProcessor("wsola-pitch-processor", WsolaPitchProcessor);