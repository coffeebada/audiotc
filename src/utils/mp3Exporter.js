// 저장 위치: src/utils/mp3Exporter.js

/**
 * CDN에서 lamejs MP3 인코더를 동적으로 로드합니다 (추가 npm 설치 불필요).
 */
function loadLameJs() {
  return new Promise((resolve, reject) => {
    if (window.lamejs) {
      resolve(window.lamejs);
      return;
    }

    const existingScript = document.getElementById("lamejs-cdn-script");
    if (existingScript) {
      existingScript.addEventListener("load", () => resolve(window.lamejs));
      existingScript.addEventListener("error", reject);
      return;
    }

    const script = document.createElement("script");
    script.id = "lamejs-cdn-script";
    script.src = "https://jsdelivr.net";
    script.async = true;
    script.onload = () => {
      if (window.lamejs) resolve(window.lamejs);
      else reject(new Error("lamejs 객체를 찾을 수 없습니다."));
    };
    script.onerror = () => reject(new Error("MP3 인코더(lamejs) 로드 실패 - 인터넷 연결을 확인해주세요."));
    document.head.appendChild(script);
  });
}

/**
 * 오프라인 OLA 알고리즘으로 속도는 유지한 채 피치만 변조한 AudioBuffer를 생성합니다.
 */
function applyOfflinePitchShift(audioBuffer, semitone) {
  if (semitone === 0) return audioBuffer;

  const pitchRatio = Math.pow(2, semitone / 12);
  const numChannels = audioBuffer.numberOfChannels;
  const sampleRate = audioBuffer.sampleRate;
  const length = audioBuffer.length;

  const grainSize = 2048;
  const stepSize = 1024;
  const windowTable = new Float32Array(grainSize);
  for (let i = 0; i < grainSize; i++) {
    windowTable[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (grainSize - 1)));
  }

  const outCtx = new OfflineAudioContext(numChannels, length, sampleRate);
  const outBuffer = outCtx.createBuffer(numChannels, length, sampleRate);

  for (let ch = 0; ch < numChannels; ch++) {
    const input = audioBuffer.getChannelData(ch);
    const output = outBuffer.getChannelData(ch);

    for (let pos = 0; pos < length; pos += stepSize) {
      for (let g = 0; g < grainSize; g++) {
        const outIdx = pos + g;
        if (outIdx >= length) break;

        const inIdxFloat = pos + g * pitchRatio;
        const idx0 = Math.floor(inIdxFloat);
        if (idx0 >= length - 1) break;

        const frac = inIdxFloat - idx0;
        const sample = input[idx0] * (1 - frac) + input[idx0 + 1] * frac;
        output[outIdx] += sample * windowTable[g];
      }
    }
  }

  return outBuffer;
}

/**
 * Float32Array(-1.0 ~ 1.0)를 16-bit PCM Int16Array로 변환합니다.
 */
function floatTo16BitPCM(float32Array) {
  const int16 = new Int16Array(float32Array.length);
  for (let i = 0; i < float32Array.length; i++) {
    const s = Math.max(-1, Math.min(1, float32Array[i]));
    int16[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  return int16;
}

/**
 * 원본 AudioBuffer를 설정된 구간/속도/피치/게인으로 렌더링하여 MP3 파일로 다운로드합니다.
 */
export async function exportAudioToMp3({
  audioBuffer,
  fileName = "exported_audio",
  saveRange = "all",
  loopPoints = { start: null, end: null },
  saveAudioType = "modified",
  playbackRate = 1.0,
  pitchSemitone = 0,
  gainDb = 0.0,
}) {
  if (!audioBuffer) {
    throw new Error("먼저 오디오 파일을 로드해주세요.");
  }

  const lamejs = await loadLameJs();

  const sampleRate = audioBuffer.sampleRate;
  const numChannels = Math.min(2, audioBuffer.numberOfChannels);
  const totalDuration = audioBuffer.duration;

  // 1. 출력 구간 계산
  let startSec = 0;
  let endSec = totalDuration;

  if (saveRange === "ab") {
    startSec = loopPoints.start !== null ? Math.max(0, loopPoints.start) : 0;
    endSec = loopPoints.end !== null ? Math.min(totalDuration, loopPoints.end) : totalDuration;
    if (endSec <= startSec) {
      throw new Error("A-B 구간 설정이 올바르지 않습니다. (B 지점이 A 지점보다 뒤에 있어야 합니다)");
    }
  }

  const startSample = Math.floor(startSec * sampleRate);
  const endSample = Math.floor(endSec * sampleRate);
  const sliceLength = Math.max(1, endSample - startSample);

  // 구간 자르기
  const tempCtx = new OfflineAudioContext(numChannels, sliceLength, sampleRate);
  const slicedBuffer = tempCtx.createBuffer(numChannels, sliceLength, sampleRate);
  for (let ch = 0; ch < numChannels; ch++) {
    const srcData = audioBuffer.getChannelData(ch);
    const dstData = slicedBuffer.getChannelData(ch);
    dstData.set(srcData.subarray(startSample, endSample));
  }

  let processedBuffer = slicedBuffer;

  // 2. 변조 옵션 적용 (속도 고정 피치 변조 -> 재생 속도 및 Gain 적용)
  if (saveAudioType === "modified") {
    if (pitchSemitone !== 0) {
      processedBuffer = applyOfflinePitchShift(processedBuffer, pitchSemitone);
    }

    const finalLength = Math.max(1, Math.ceil(processedBuffer.length / playbackRate));
    const offlineCtx = new OfflineAudioContext(numChannels, finalLength, sampleRate);

    const source = offlineCtx.createBufferSource();
    source.buffer = processedBuffer;
    source.playbackRate.value = playbackRate;

    const gainNode = offlineCtx.createGain();
    gainNode.gain.value = Math.pow(10, gainDb / 20);

    source.connect(gainNode);
    gainNode.connect(offlineCtx.destination);
    source.start(0);

    processedBuffer = await offlineCtx.startRendering();
  }

  // 3. MP3 인코딩 (192kbps 스테레오/모노)
  const mp3Encoder = new lamejs.Mp3Encoder(numChannels, sampleRate, 192);
  const mp3Data = [];

  const leftPCM = floatTo16BitPCM(processedBuffer.getChannelData(0));
  const rightPCM = numChannels > 1 ? floatTo16BitPCM(processedBuffer.getChannelData(1)) : leftPCM;

  const sampleBlockSize = 1152;
  for (let i = 0; i < leftPCM.length; i += sampleBlockSize) {
    const leftChunk = leftPCM.subarray(i, i + sampleBlockSize);
    const rightChunk = rightPCM.subarray(i, i + sampleBlockSize);
    const mp3buf = numChannels > 1
      ? mp3Encoder.encodeBuffer(leftChunk, rightChunk)
      : mp3Encoder.encodeBuffer(leftChunk);

    if (mp3buf.length > 0) {
      mp3Data.push(mp3buf);
    }
  }

  const endBuf = mp3Encoder.flush();
  if (endBuf.length > 0) {
    mp3Data.push(endBuf);
  }

  // 4. 파일 다운로드 트리거
  const cleanFileName = fileName.replace(/\.mp3$/i, "").trim() || "audio_export";
  const blob = new Blob(mp3Data, { type: "audio/mp3" });
  const url = URL.createObjectURL(blob);

  const link = document.createElement("a");
  link.href = url;
  link.download = `${cleanFileName}.mp3`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
