// 저장 위치: src/utils/pitchShifterNode.js

/**
 * WSOLA(Waveform Similarity Overlap-Add) 기반 실시간 고음질 피치 시프터
 * 그레인 연결 시 파형의 위상(Phase)을 자동 정렬하여 음정 깨짐과 떨림 왜곡을 최소화합니다.
 */
export function createPitchShifterNode(audioContext) {
  const bufferSize = 2048;
  const grainSize = 2048;
  const halfGrain = grainSize >> 1; // 1024 (50% 오버랩)
  const searchRadius = 128; // 위상 정렬 탐색 범위
  const bufLen = grainSize * 8;

  const processor = audioContext.createScriptProcessor(bufferSize, 2, 2);

  let pitchRatio = 1.0;

  const ringBufferL = new Float32Array(bufLen);
  const ringBufferR = new Float32Array(bufLen);
  const outAccumL = new Float32Array(bufLen);
  const outAccumR = new Float32Array(bufLen);

  // 이전 그레인의 후반부(오버랩 참조 구간) 저장 버퍼
  const prevTailL = new Float32Array(halfGrain);
  const prevTailR = new Float32Array(halfGrain);

  // 한닝 윈도우(Hann Window)
  const windowTable = new Float32Array(grainSize);
  for (let i = 0; i < grainSize; i++) {
    windowTable[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (grainSize - 1)));
  }

  let writePos = grainSize * 3;
  let readPos = 0;
  let stepCounter = 0;

  // 링 버퍼에서 선형 보간으로 리샘플링된 샘플 읽기
  const readInterpolated = (buf, basePos, offset) => {
    const idxFloat = (basePos + offset + bufLen) % bufLen;
    const idx0 = Math.floor(idxFloat);
    const idx1 = (idx0 + 1) % bufLen;
    const frac = idxFloat - idx0;
    return buf[idx0] * (1 - frac) + buf[idx1] * frac;
  };

  processor.onaudioprocess = (event) => {
    const inputL = event.inputBuffer.getChannelData(0);
    const inputR = event.inputBuffer.numberOfChannels > 1
      ? event.inputBuffer.getChannelData(1)
      : inputL;

    const outputL = event.outputBuffer.getChannelData(0);
    const outputR = event.outputBuffer.getChannelData(1);

    // 피치 변화가 0이면 지연 없이 원음 바이패스
    if (Math.abs(pitchRatio - 1.0) < 0.001) {
      outputL.set(inputL);
      outputR.set(inputR);
      return;
    }

    for (let i = 0; i < bufferSize; i++) {
      ringBufferL[writePos] = inputL[i];
      ringBufferR[writePos] = inputR[i];
      writePos = (writePos + 1) % bufLen;

      stepCounter++;
      if (stepCounter >= halfGrain) {
        stepCounter = 0;

        // 피치 배율에 따른 안전 읽기 기준점 계산
        const requiredSpan = Math.ceil((grainSize + searchRadius) * Math.max(1.0, pitchRatio));
        const baseRead = (writePos - requiredSpan - 32 + bufLen) % bufLen;

        // WSOLA: 이전 그레인 끝부분과 가장 파형이 유사한 최적의 위상 오프셋 탐색
        let bestOffset = 0;
        let maxCorr = -Infinity;

        for (let delta = -searchRadius; delta <= searchRadius; delta += 4) {
          let corr = 0;
          // 연산 효율을 위해 4샘플 간격으로 상호상관(Cross-Correlation) 계산
          for (let k = 0; k < halfGrain; k += 4) {
            const candidate = readInterpolated(ringBufferL, baseRead + delta, k * pitchRatio);
            corr += prevTailL[k] * candidate;
          }
          if (corr > maxCorr) {
            maxCorr = corr;
            bestOffset = delta;
          }
        }

        const alignedRead = (baseRead + bestOffset + bufLen) % bufLen;

        // 정렬된 위치에서 그레인 합성 및 다음 프레임 비교용 tail 저장
        for (let g = 0; g < grainSize; g++) {
          const sampleL = readInterpolated(ringBufferL, alignedRead, g * pitchRatio);
          const sampleR = readInterpolated(ringBufferR, alignedRead, g * pitchRatio);

          if (g >= halfGrain) {
            prevTailL[g - halfGrain] = sampleL;
            prevTailR[g - halfGrain] = sampleR;
          }

          const win = windowTable[g];
          const targetIdx = (readPos + g) % bufLen;
          outAccumL[targetIdx] += sampleL * win;
          outAccumR[targetIdx] += sampleR * win;
        }
      }

      outputL[i] = Math.max(-1, Math.min(1, outAccumL[readPos]));
      outputR[i] = Math.max(-1, Math.min(1, outAccumR[readPos]));

      outAccumL[readPos] = 0;
      outAccumR[readPos] = 0;
      readPos = (readPos + 1) % bufLen;
    }
  };

  return {
    node: processor,
    setPitchSemitone(semitone) {
      pitchRatio = Math.pow(2, semitone / 12);
    },
    disconnect() {
      try {
        processor.disconnect();
      } catch (e) {}
    },
  };
}
