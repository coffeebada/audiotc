// 저장 위치: src/utils/audioAnalysis.js

const SCALE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];

// Temperley & Krumhansl 혼합 조성 프로파일 (실제 대중음악/연주곡 정확도 최적화)
const MAJOR_PROFILE = [5.0, 2.0, 3.5, 2.0, 4.5, 4.0, 2.0, 4.5, 2.0, 3.5, 1.5, 4.0];
const MINOR_PROFILE = [5.0, 2.0, 3.5, 4.5, 2.0, 4.0, 2.0, 4.5, 3.5, 2.0, 1.5, 4.0];

/**
 * 고해상도 Goertzel + 배음(Harmonics) 보정 HPCP 알고리즘으로
 * 오디오 버퍼 전체의 원곡 조성(Key)을 정밀 추정합니다.
 */
export async function analyzeAudioKey(audioBuffer) {
  if (!audioBuffer) return "C Maj";

  try {
    // 스테레오인 경우 좌우 채널 합산(모노 믹스)하여 센터 멜로디/베이스 선명도 확보
    const ch0 = audioBuffer.getChannelData(0);
    const ch1 = audioBuffer.numberOfChannels > 1 ? audioBuffer.getChannelData(1) : null;
    const totalSamples = ch0.length;
    const sampleRate = audioBuffer.sampleRate;

    // 4096 샘플 프레임으로 저음역대 반음 구분 해상도 2배 향상
    const frameSize = 4096;
    const numFrames = 90;
    // 곡의 앞/뒤 5% 무음 및 페이드 구간 제외
    const startOffset = Math.floor(totalSamples * 0.05);
    const endOffset = Math.floor(totalSamples * 0.95);
    const usableSamples = Math.max(frameSize, endOffset - startOffset);
    const hopSize = Math.max(frameSize, Math.floor((usableSamples - frameSize) / numFrames));

    // 한닝 윈도우(Hann Window) 사전 계산
    const hannWindow = new Float32Array(frameSize);
    for (let i = 0; i < frameSize; i++) {
      hannWindow[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (frameSize - 1)));
    }

    // MIDI 36(C2, ~65Hz) ~ MIDI 84(C6, ~1046Hz) 정밀 주파수 테이블
    const minMidi = 36;
    const maxMidi = 84;
    const noteCount = maxMidi - minMidi + 1;
    const noteConfigs = new Array(noteCount);

    for (let idx = 0; idx < noteCount; idx++) {
      const midi = minMidi + idx;
      const freq = 440 * Math.pow(2, (midi - 69) / 12);
      // 정수 빈 반올림 오차 제거를 위해 정확한 각주파수(omega) 사용
      const omega = (2 * Math.PI * freq) / sampleRate;
      noteConfigs[idx] = {
        midi,
        pitchClass: midi % 12,
        coeff: 2 * Math.cos(omega),
        // 베이스와 핵심 화성 음역대(C3~C5)에 가중치 부여
        weight: midi >= 48 && midi <= 72 ? 1.25 : 0.85,
      };
    }

    const chromaEnergy = new Float64Array(12);
    const frameBuf = new Float32Array(frameSize);

    for (let pos = startOffset; pos + frameSize < endOffset; pos += hopSize) {
      let rms = 0;
      for (let i = 0; i < frameSize; i++) {
        const s = ch1 ? (ch0[pos + i] + ch1[pos + i]) * 0.5 : ch0[pos + i];
        frameBuf[i] = s * hannWindow[i];
        rms += s * s;
      }

      // 에너지가 너무 작은 무음/노이즈 프레임 제외
      if (rms / frameSize < 0.0002) continue;

      const noteMags = new Float64Array(noteCount);
      let maxMag = 0;

      for (let n = 0; n < noteCount; n++) {
        const { coeff, weight } = noteConfigs[n];
        let q0 = 0;
        let q1 = 0;
        let q2 = 0;

        for (let i = 0; i < frameSize; i++) {
          q0 = coeff * q1 - q2 + frameBuf[i];
          q2 = q1;
          q1 = q0;
        }

        const mag = Math.sqrt(Math.max(0, q1 * q1 + q2 * q2 - q1 * q2 * coeff)) * weight;
        noteMags[n] = mag;
        if (mag > maxMag) maxMag = mag;
      }

      if (maxMag <= 0) continue;

      // 배음 억제(Harmonic Suppression) 및 피크 강조(Whitening)
      for (let n = 0; n < noteCount; n++) {
        let m = noteMags[n] / maxMag;
        if (m < 0.25) continue; // 배경 잡음 컷오프

        // 1옥타브(+12반음) 및 완전5도(+19반음) 배음 간섭 감쇄
        if (n >= 12 && noteMags[n - 12] / maxMag > 0.4) {
          m *= 0.55;
        }
        if (n >= 19 && noteMags[n - 19] / maxMag > 0.4) {
          m *= 0.65;
        }

        const pc = noteConfigs[n].pitchClass;
        chromaEnergy[pc] += m * m;
      }
    }

    // 크로마 벡터 정규화
    const maxChroma = Math.max(...chromaEnergy);
    if (maxChroma === 0) return "C Maj";
    const normChroma = Array.from(chromaEnergy).map((v) => v / maxChroma);

    let bestKeyName = "C Maj";
    let maxCorrelation = -Infinity;

    for (let shift = 0; shift < 12; shift++) {
      const rotated = new Array(12);
      for (let i = 0; i < 12; i++) {
        rotated[i] = normChroma[(i + shift) % 12];
      }

      const avgC = rotated.reduce((a, b) => a + b, 0) / 12;
      const avgMaj = MAJOR_PROFILE.reduce((a, b) => a + b, 0) / 12;
      const avgMin = MINOR_PROFILE.reduce((a, b) => a + b, 0) / 12;

      let numMaj = 0, denC = 0, denMaj = 0;
      let numMin = 0, denMin = 0;

      for (let i = 0; i < 12; i++) {
        const dc = rotated[i] - avgC;
        const dmaj = MAJOR_PROFILE[i] - avgMaj;
        const dmin = MINOR_PROFILE[i] - avgMin;

        numMaj += dc * dmaj;
        numMin += dc * dmin;
        denC += dc * dc;
        denMaj += dmaj * dmaj;
        denMin += dmin * dmin;
      }

      // 으뜸음(Tonic, index 0) 및 딸림음(Dominant, index 7) 보너스 가중치로 나란한조 오판 방지
      const tonicBoost = rotated[0] * 0.08 + rotated[7] * 0.04;
      const scoreMaj = numMaj / (Math.sqrt(denC * denMaj) || 1) + tonicBoost;
      const scoreMin = numMin / (Math.sqrt(denC * denMin) || 1) + tonicBoost;

      if (scoreMaj > maxCorrelation) {
        maxCorrelation = scoreMaj;
        bestKeyName = `${SCALE_NAMES[shift]} Maj`;
      }
      if (scoreMin > maxCorrelation) {
        maxCorrelation = scoreMin;
        bestKeyName = `${SCALE_NAMES[shift]}m`;
      }
    }

    return bestKeyName;
  } catch (err) {
    console.error("오디오 조성 분석 오류:", err);
    return "C Maj";
  }
}

/**
 * 원곡 키와 반음(Semitone) 변화량을 받아 현재 변조된 키 문자열을 반환합니다.
 */
export function calculateShiftedKey(originalKey, semitoneOffset) {
  if (!originalKey || originalKey === "Analyzing..." || originalKey === "파일을 로드해주세요") {
    return originalKey;
  }

  const isMinor = originalKey.endsWith("m");
  const cleanOrigName = originalKey.replace("m", "").replace(" Maj", "").trim();

  let origIdx = SCALE_NAMES.indexOf(cleanOrigName);
  if (origIdx === -1) origIdx = 0;

  let shiftedIdx = (origIdx + semitoneOffset) % 12;
  if (shiftedIdx < 0) shiftedIdx += 12;

  return `${SCALE_NAMES[shiftedIdx]}${isMinor ? "m" : " Maj"}`;
}
