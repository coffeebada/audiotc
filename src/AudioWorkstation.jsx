// 저장 위치: src/AudioWorkstation.jsx
import React, { useEffect, useRef, useState } from "react";
import WaveSurfer from "wavesurfer.js";
import RegionsPlugin from "wavesurfer.js/dist/plugins/regions.js";
import Minimap from "wavesurfer.js/dist/plugins/minimap.js";
import { Repeat, XCircle, Settings, Check, Download } from "lucide-react";

import { analyzeAudioKey, calculateShiftedKey } from "./utils/audioAnalysis";
import { createPitchShifterNode } from "./utils/pitchShifterNode";
import { exportAudioToMp3 } from "./utils/mp3Exporter";

export default function AudioWorkstation() {
  const containerRef = useRef(null);
  const minimapRef = useRef(null);
  const wavesurferRef = useRef(null);
  const regionsPluginRef = useRef(null);

  // Web Audio API 및 원본 버퍼 참조
  const audioContextRef = useRef(null);
  const mediaSourceRef = useRef(null);
  const pitchShifterRef = useRef(null);
  const gainNodeRef = useRef(null);
  const decodedBufferRef = useRef(null);

  // 핵심 미디어 인디케이터 상태 관리 리스트
  const [isPlaying, setIsPlaying] = useState(false);
  const [loopEnabled, setLoopEnabled] = useState(true);
  const [markers, setMarkers] = useState([]);
  const [loopPoints, setLoopPoints] = useState({ start: null, end: null });

  // 믹서 기본 조작 수치 상태
  const [playbackRate, setPlaybackRate] = useState(1.0);
  const [volume, setVolume] = useState(0.4);
  const [gainDb, setGainDb] = useState(0.0);
  const [pitchSemitone, setPitchSemitone] = useState(0);

  // 원곡의 추정 키 상태 변수
  const [detectedOriginalKey, setDetectedOriginalKey] = useState("파일을 로드해주세요");
  const [currentShiftedKey, setCurrentShiftedKey] = useState("파일을 로드해주세요");

  // "속도 조정 학습" 엔진 상태 변수
  const [isLearnMode, setIsLearnMode] = useState(false);
  const [showLearnModal, setShowLearnModal] = useState(false);
  const [learnLoopCount, setLearnLoopCount] = useState(2);
  const [learnSpeedStep, setLearnLoopStep] = useState(5);
  const [learnMinSpeed, setLearnMinSpeed] = useState(0.40);
  const [learnTargetSpeed, setLearnTargetSpeed] = useState(1.00);

  // 파일 내보내기(MP3) 모달 팝업 상태 변수
  const [showSaveModal, setShowSaveModal] = useState(false);
  const [saveFileName, setSaveFileName] = useState("");
  const [saveRange, setSaveRange] = useState("all");
  const [saveAudioType, setSaveAudioType] = useState("modified");
  const [isExporting, setIsExporting] = useState(false);

  const [isMobile, setIsMobile] = useState(window.innerWidth < 640);
  // 파형 확대(줌) 및 가로 스크롤 위치 실시간 동기화 상태
  const [viewState, setViewState] = useState({ scrollLeft: 0, pxPerSec: 30, containerWidth: 800 });
  const prevTimeRef = useRef(0);


  // WaveSurfer 이벤트 내부에서 최신 상태를 참조하기 위한 Ref
  const learnCurrentSpeedRef = useRef(0.40);
  const learnPlayCountRef = useRef(0);
  const isLearnModeRef = useRef(isLearnMode);
  const loopEnabledRef = useRef(loopEnabled);
  const learnLoopCountRef = useRef(learnLoopCount);
  const learnSpeedStepRef = useRef(learnSpeedStep);
  const learnTargetSpeedRef = useRef(learnTargetSpeed);

  useEffect(() => { loopEnabledRef.current = loopEnabled; }, [loopEnabled]);
  useEffect(() => { isLearnModeRef.current = isLearnMode; }, [isLearnMode]);
  useEffect(() => { learnLoopCountRef.current = learnLoopCount; }, [learnLoopCount]);
  useEffect(() => { learnSpeedStepRef.current = learnSpeedStep; }, [learnSpeedStep]);
  useEffect(() => { learnTargetSpeedRef.current = learnTargetSpeed; }, [learnTargetSpeed]);

  // 피치 조작 시 SONG KEY 텍스트 업데이트 및 속도 고정 실시간 피치 변조 적용
  useEffect(() => {
    const shifted = calculateShiftedKey(detectedOriginalKey, pitchSemitone);
    setCurrentShiftedKey(shifted);

    if (pitchShifterRef.current) {
      pitchShifterRef.current.setPitchSemitone(pitchSemitone);
    }

    // 재생 속도는 피치와 무관하게 고정 유지
    if (wavesurferRef.current) {
      const audioEl = wavesurferRef.current.getMediaElement?.() || containerRef.current?.querySelector("audio");
      if (audioEl) {
        audioEl.preservesPitch = true;
        audioEl.mozPreservesPitch = true;
        audioEl.webkitPreservesPitch = true;
      }
      wavesurferRef.current.setPlaybackRate(playbackRate, true);
    }
  }, [detectedOriginalKey, pitchSemitone, playbackRate]);

  // WaveSurfer 초기화 및 Web Audio API(Pitch + Gain) 라우팅 연결 (마운트 시 1회 실행)
  useEffect(() => {
    if (!containerRef.current || !minimapRef.current) return;

    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    const ctx = new AudioCtx();
    audioContextRef.current = ctx;

    const pitchShifter = createPitchShifterNode(ctx);
    pitchShifterRef.current = pitchShifter;

    const gainNode = ctx.createGain();
    gainNode.gain.value = 1.0;
    gainNodeRef.current = gainNode;

    const ws = WaveSurfer.create({
      container: containerRef.current,
      backend: "MediaElement",
      waveColor: "#2563eb",
      progressColor: "#3b82f6",
      cursorColor: "#facc15",
      cursorWidth: 3,
      height: window.innerWidth < 640 ? 180 : 380,
      minPxPerSec: 30,
      scrollbar: false,
      fillParent: true,
    });

        const syncViewport = () => {
      try {
        const wrapper = ws.getWrapper?.();
        const scrollEl = wrapper?.parentElement;
        const dur = ws.getDuration() || 1;
        const totalWidth = wrapper?.scrollWidth || containerRef.current?.clientWidth || 800;
        setViewState({
          scrollLeft: scrollEl?.scrollLeft || 0,
          pxPerSec: totalWidth / dur,
          containerWidth: containerRef.current?.clientWidth || 800,
        });
      } catch (e) {}
    };

    ws.on("ready", () => {
      try {
        ws.setVolume(volume);
        const audioEl = ws.getMediaElement ? ws.getMediaElement() : containerRef.current?.querySelector("audio");
        if (audioEl) {
          audioEl.preservesPitch = true;
          audioEl.mozPreservesPitch = true;
          audioEl.webkitPreservesPitch = true;

          if (!mediaSourceRef.current) {
            const source = ctx.createMediaElementSource(audioEl);
            mediaSourceRef.current = source;
            source.connect(pitchShifter.node);
            pitchShifter.node.connect(gainNode);
            gainNode.connect(ctx.destination);
          }
        }
        syncViewport();
      } catch (e) {
        console.error("오디오 노드 라우팅 바인딩 오류:", e);
      }
    });

    ws.on("scroll", syncViewport);
    ws.on("zoom", syncViewport);
    ws.on("redraw", syncViewport);

    ws.on("play", () => {
      if (ctx.state === "suspended") ctx.resume();
      setIsPlaying(true);
    });

    ws.on("pause", () => setIsPlaying(false));
    ws.on("finish", () => setIsPlaying(false));

    ws.registerPlugin(
      Minimap.create({
        container: minimapRef.current,
        waveColor: "#1e293b",
        progressColor: "#2563eb",
        height: window.innerWidth < 640 ? 30 : 45,
        overlayColor: "rgba(56, 189, 248, 0.05)",
      })
    );

    const regionsPlugin = ws.registerPlugin(RegionsPlugin.create());
    regionsPluginRef.current = regionsPlugin;

    regionsPlugin.on("region-updated", (region) => {
      if (region.id.startsWith("marker-")) {
        setMarkers((prev) =>
          prev
            .map((m) => (m.id === region.id ? { ...m, time: region.start } : m))
            .sort((a, b) => a.time - b.time)
        );
      }
    });

    ws.on("timeupdate", (currentTime) => {
      const prevTime = prevTimeRef.current;
      prevTimeRef.current = currentTime;

      try {
        const allRegions = regionsPlugin.getRegions();
        const activeLoop = allRegions.find((r) => r.id === "ab-loop");
        if (!activeLoop) return;

        // 재생 중 바늘이 B 지점을 정방향으로 통과할 때만 루프 실행 (구간 밖 마커 점프는 방해하지 않음)
        const crossedEnd = prevTime <= activeLoop.end + 0.05 && currentTime >= activeLoop.end && currentTime <= activeLoop.end + 0.5;

        if (crossedEnd) {
          if (isLearnModeRef.current) {
            learnPlayCountRef.current += 1;

            if (learnPlayCountRef.current >= learnLoopCountRef.current) {
              learnPlayCountRef.current = 0;

              const speedIncrement = learnSpeedStepRef.current / 100;
              let nextSpeed = parseFloat((learnCurrentSpeedRef.current + speedIncrement).toFixed(2));

              if (nextSpeed >= learnTargetSpeedRef.current) {
                nextSpeed = learnTargetSpeedRef.current;
              }

              learnCurrentSpeedRef.current = nextSpeed;
              setPlaybackRate(nextSpeed);
              ws.setPlaybackRate(nextSpeed, true);
            }
            prevTimeRef.current = activeLoop.start;
            ws.setTime(activeLoop.start);
          } else if (loopEnabledRef.current) {
            prevTimeRef.current = activeLoop.start;
            ws.setTime(activeLoop.start);
          }
        }
      } catch (e) {
        console.warn("루프 동기화 트래커 방어 처리:", e);
      }
    });

    const handleResize = () => {
      setIsMobile(window.innerWidth < 640);
    };
    window.addEventListener("resize", handleResize);

    wavesurferRef.current = ws;

    return () => {
      window.removeEventListener("resize", handleResize);
      pitchShifter.disconnect();
      ws.destroy();
      if (ctx.state !== "closed") ctx.close();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

    const handleFileUpload = async (e) => {
    const files = e.target.files;
    if (!files || files.length === 0 || !wavesurferRef.current) return;

    const targetFile = files[0];
    const fullName = targetFile.name || "audio_track";
    const dotIndex = fullName.lastIndexOf(".");
    const cleanName = dotIndex !== -1 ? fullName.substring(0, dotIndex) : fullName;

    setSaveFileName(`${cleanName}_수정`);
    setDetectedOriginalKey("Analyzing...");
    setCurrentShiftedKey("Analyzing...");

    if (audioContextRef.current && audioContextRef.current.state === "suspended") {
      await audioContextRef.current.resume();
    }
    if (regionsPluginRef.current) {
      regionsPluginRef.current.clearRegions();
    }

    setLoopPoints({ start: null, end: null });
    setMarkers([]);
    setIsPlaying(false);

    // 원본 오디오 디코딩 및 저장 (조성 분석 + MP3 내보내기용)
    const fileReader = new FileReader();
    fileReader.onload = async (event) => {
      try {
        const arrayBuffer = event.target.result;
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        const tempCtx = new AudioCtx();
        const audioBuffer = await tempCtx.decodeAudioData(arrayBuffer);

        decodedBufferRef.current = audioBuffer;
        const detectedKey = await analyzeAudioKey(audioBuffer);
        setDetectedOriginalKey(detectedKey);
        tempCtx.close();
      } catch (err) {
        console.error("PCM 디코딩 및 조성 분석 오류:", err);
        setDetectedOriginalKey("C Maj");
      }
    };
    fileReader.readAsArrayBuffer(targetFile);

    const url = URL.createObjectURL(targetFile);
    wavesurferRef.current.load(url);
  };

  const updateLoopRegion = (start, end) => {
    if (!regionsPluginRef.current || !wavesurferRef.current) return;

    const existing = regionsPluginRef.current.getRegions().find((r) => r.id === "ab-loop");
    if (existing) {
      existing.remove();
    }

    const duration = wavesurferRef.current.getDuration() || 9999;
    const minPoint = start === null ? 0 : start;
    const maxPoint = end === null ? duration : end;

    const isOnlyA = start !== null && end === null;
    const isOnlyB = start === null && end !== null;

    const region = regionsPluginRef.current.addRegion({
      id: "ab-loop",
      start: minPoint,
      end: maxPoint,
      color: isOnlyA || isOnlyB ? "rgba(37, 99, 235, 0.35)" : "rgba(34, 197, 94, 0.28)",
      drag: true,
      resize: true,
    });

    // 구간을 마우스로 드래그하거나 크기 조절할 때도 A/B 글자 위치 실시간 동기화
    if (region) {
      region.on("update", () => {
        setLoopPoints({ start: region.start, end: region.end });
      });
    }
  };

  const setPointA = () => {
    if (!wavesurferRef.current) return;
    const time = wavesurferRef.current.getCurrentTime();
    const nextEnd = loopPoints.end;
    setLoopPoints({ start: time, end: nextEnd });
    updateLoopRegion(time, nextEnd);
  };

  const setPointB = () => {
    if (!wavesurferRef.current) return;
    const time = wavesurferRef.current.getCurrentTime();
    const nextStart = loopPoints.start;
    setLoopPoints({ start: nextStart, end: time });
    updateLoopRegion(nextStart, time);
  };


  const clearLoopRegion = () => {
    if (!regionsPluginRef.current) return;
    try {
      const existing = regionsPluginRef.current.getRegions().find((r) => r.id === "ab-loop");
      if (existing) existing.remove();
    } catch (e) {}
    setLoopPoints({ start: null, end: null });
  };

  const toggleLoopAndPlay = () => {
    if (!wavesurferRef.current) return;
    const nextState = !loopEnabled;
    setLoopEnabled(nextState);
    if (nextState && !wavesurferRef.current.isPlaying()) {
      wavesurferRef.current.play();
    }
  };
  const handlePlayTrigger = () => {
    if (!wavesurferRef.current) return;
    if (wavesurferRef.current.isPlaying()) {
      wavesurferRef.current.pause();
    } else {
      if (isLearnMode) {
        learnCurrentSpeedRef.current = learnMinSpeed;
        learnPlayCountRef.current = 0;
        setPlaybackRate(learnMinSpeed);
        wavesurferRef.current.setPlaybackRate(learnMinSpeed, true);
      }
      wavesurferRef.current.play();
    }
  };

  const handleStopTrigger = () => {
    if (!wavesurferRef.current) return;
    wavesurferRef.current.pause();
    const targetResetTime = loopPoints.start !== null ? loopPoints.start : 0;
    wavesurferRef.current.setTime(targetResetTime);
  };

  const handleJumpBackward5Sec = () => {
    if (!wavesurferRef.current) return;
    const currentTime = wavesurferRef.current.getCurrentTime() || 0;
    wavesurferRef.current.setTime(Math.max(0, currentTime - 5));
  };

  const handleJumpForward5Sec = () => {
    if (!wavesurferRef.current) return;
    const currentTime = wavesurferRef.current.getCurrentTime() || 0;
    const duration = wavesurferRef.current.getDuration() || 9999;
    wavesurferRef.current.setTime(Math.min(duration, currentTime + 5));
  };

  const changeSpeed = (amount) => {
    if (!wavesurferRef.current || isLearnMode) return;
    const newRate = Math.max(0.2, Math.min(2.0, parseFloat((playbackRate + amount).toFixed(2))));
    setPlaybackRate(newRate);
    wavesurferRef.current.setPlaybackRate(newRate, true);
  };

  const handleVolumeChange = (val) => {
    const nextVol = parseFloat(val);
    setVolume(nextVol);
    if (wavesurferRef.current) wavesurferRef.current.setVolume(nextVol);
  };

  const changeGainDb = (amount) => {
    const newGain = Math.max(-6.0, Math.min(6.0, parseFloat((gainDb + amount).toFixed(1))));
    setGainDb(newGain);
    if (gainNodeRef.current && audioContextRef.current) {
      const linearGain = Math.pow(10, newGain / 20);
      gainNodeRef.current.gain.setValueAtTime(linearGain, audioContextRef.current.currentTime);
    }
  };

  const changePitch = (amount) => {
    setPitchSemitone((prevPitch) => Math.max(-7, Math.min(7, prevPitch + amount)));
  };
  const addMarkerIn = () => {
    if (!wavesurferRef.current || !regionsPluginRef.current) return;
    const time = wavesurferRef.current.getCurrentTime();
    const id = `marker-${Date.now()}`;
    const markerNumber = markers.length + 1;

    const customContent = document.createElement("div");
    customContent.style.position = "absolute";
    customContent.style.top = "0";
    customContent.style.left = "0";
    customContent.style.width = "1px";
    customContent.style.height = "100%";
    customContent.style.overflow = "visible";

    const verticalLine = document.createElement("div");
    verticalLine.style.position = "absolute";
    verticalLine.style.top = "0px";
    verticalLine.style.left = "0px";
    verticalLine.style.width = "1px";
    verticalLine.style.height = "1000px";
    verticalLine.style.borderLeft = "1px dotted #ef4444";
    verticalLine.style.pointerEvents = "none";
    customContent.appendChild(verticalLine);

    const triangleNode = document.createElement("div");
    triangleNode.style.position = "absolute";
    triangleNode.style.top = "0px";
    triangleNode.style.left = "-15px";
    triangleNode.style.width = "0";
    triangleNode.style.height = "0";
    triangleNode.style.borderLeft = "15px solid transparent";
    triangleNode.style.borderRight = "15px solid transparent";
    triangleNode.style.borderTop = "24px solid #ef4444";
    triangleNode.style.cursor = "ew-resize";
    customContent.appendChild(triangleNode);

    const label = document.createElement("span");
    label.innerText = `M${markerNumber}`;
    label.style.position = "absolute";
    label.style.top = "28px";
    label.style.left = "-12px";
    label.style.fontSize = "13px";
    label.style.fontWeight = "900";
    label.style.color = "#ffffff";
    label.style.backgroundColor = "#ef4444";
    label.style.padding = "1px 5px";
    label.style.borderRadius = "4px";
    label.style.whiteSpace = "nowrap";
    customContent.appendChild(label);

    regionsPluginRef.current.addRegion({
      id,
      start: time,
      end: time + 0.001,
      color: "transparent",
      resize: false,
      drag: true,
      content: customContent,
    });

    setMarkers((prev) => [...prev, { id, time, number: markerNumber }].sort((a, b) => a.time - b.time));
  };

  const clearAllMarkersTrigger = () => {
    if (markers.length === 0) return;
    if (window.confirm("배치된 모든 마커를 일괄 삭제하시겠습니까?")) {
      if (regionsPluginRef.current) {
        regionsPluginRef.current.getRegions().forEach((r) => {
          if (r.id.startsWith("marker-")) r.remove();
        });
      }
      setMarkers([]);
    }
  };

  const deleteCurrentMarker = () => {
    if (!wavesurferRef.current || !regionsPluginRef.current || markers.length === 0) return;
    const currentTime = wavesurferRef.current.getCurrentTime();
    const closest = markers.reduce((prev, curr) =>
      Math.abs(prev.time - currentTime) < Math.abs(curr.time - currentTime) ? prev : curr
    );
    if (Math.abs(closest.time - currentTime) < 1.5) {
      try {
        const targetRegion = regionsPluginRef.current.getRegions().find((r) => r.id === closest.id);
        if (targetRegion) targetRegion.remove();
      } catch (e) {}
      setMarkers((prev) => prev.filter((m) => m.id !== closest.id));
    }
  };

  const jumpToPrevMarker = () => {
    if (!wavesurferRef.current || markers.length === 0) return;
    const currentTime = wavesurferRef.current.getCurrentTime();
    const sorted = [...markers].sort((a, b) => a.time - b.time);
    const prevs = sorted.filter((m) => m.time < currentTime - 0.15);
    if (prevs.length > 0) {
      const targetTime = prevs[prevs.length - 1].time;
      prevTimeRef.current = targetTime;
      wavesurferRef.current.setTime(targetTime);
    }
  };

  const jumpToNextMarker = () => {
    if (!wavesurferRef.current || markers.length === 0) return;
    const currentTime = wavesurferRef.current.getCurrentTime();
    const sorted = [...markers].sort((a, b) => a.time - b.time);
    const nexts = sorted.filter((m) => m.time > currentTime + 0.15);
    if (nexts.length > 0) {
      const targetTime = nexts[0].time;
      prevTimeRef.current = targetTime;
      wavesurferRef.current.setTime(targetTime);
    }
  };

  const handleExecuteSave = async () => {
    if (!decodedBufferRef.current) {
      alert("먼저 오디오 파일을 로드해주세요.");
      return;
    }

    try {
      setIsExporting(true);
      await exportAudioToMp3({
        audioBuffer: decodedBufferRef.current,
        fileName: saveFileName,
        saveRange,
        loopPoints,
        saveAudioType,
        playbackRate,
        pitchSemitone,
        gainDb,
      });
      setShowSaveModal(false);
    } catch (err) {
      alert(`MP3 변환 오류: ${err.message}`);
    } finally {
      setIsExporting(false);
    }
  };

  return (
    <div style={{ width: "100%", minHeight: "100vh", backgroundColor: "#070b12", color: "#f8fafc", padding: isMobile ? "12px" : "24px", boxSizing: "border-box", display: "flex", flexDirection: "column", gap: "16px", fontFamily: "sans-serif", position: "relative" }}>
            <style>{`
        .wavesurfer-region { min-width: 0px !important; box-sizing: border-box !important; }
        .wavesurfer-region[data-id="ab-loop"] { top: 0px !important; height: 100% !important; z-index: 15 !important; }
        .wavesurfer-region[data-id^="marker-"] { top: 0px !important; height: 100% !important; z-index: 25 !important; }
        .main-waveform-container [part="cursor"] { z-index: 50 !important; background-color: #facc15 !important; box-shadow: 0 0 10px #facc15; }
        .main-waveform-container::-webkit-scrollbar { height: 6px !important; }
        .main-waveform-container::-webkit-scrollbar-track { background: #11161d !important; }
        .main-waveform-container::-webkit-scrollbar-thumb { background: #2563eb !important; border-radius: 3px !important; }
        .mixer-range-slider { -webkit-appearance: none; width: 100%; background: transparent; }
        .mixer-range-slider::-webkit-slider-runnable-track { width: 100%; height: 6px; background: #ffffff; border-radius: 3px; }
        .mixer-range-slider::-webkit-slider-thumb { -webkit-appearance: none; height: 20px; width: 20px; border-radius: 50%; background: #2563eb; cursor: pointer; margin-top: -7px; box-shadow: 0 0 12px rgba(37, 99, 235, 0.7); }
        .responsive-action-flex { display: flex; flex-wrap: wrap; gap: 12px; width: 100%; justify-content: flex-start; align-items: center; }
        .compact-control-card { background-color: #111927; border: 1px solid #1d283a; border-radius: 12px; padding: 10px 14px; min-height: 64px; box-sizing: border-box; display: flex; align-items: center; gap: 8px; flex-shrink: 0; }
      `}</style>


      {/* 1. 마스터 대시보드 헤더 */}
      <div style={{ backgroundColor: "#111927", padding: "12px 16px", borderRadius: "12px 12px 0 0", display: "flex", justifyContent: "space-between", alignItems: "center", border: "1px solid #1d283a", flexWrap: "wrap", gap: "10px" }}>
        <label style={{ fontSize: "11px", backgroundColor: "#162235", color: "#38bdf8", padding: "8px 14px", borderRadius: "8px", border: "1px solid #24354f", cursor: "pointer", fontWeight: "bold", display: "flex", alignItems: "center", gap: "6px" }}>
          📂 LOAD FILE
          <input type="file" accept="audio/*, video/*" onChange={handleFileUpload} style={{ display: "none" }} />
        </label>

        <div style={{ display: "flex", alignItems: "center", gap: "12px", marginLeft: "auto", flexWrap: "wrap" }}>
          <div style={{ display: "flex", alignItems: "center", gap: "10px", backgroundColor: "#090d16", border: "1px solid #1e293b", padding: "6px 12px", borderRadius: "8px", fontFamily: "monospace" }}>
            <span style={{ fontSize: "11px", color: "#94a3b8", fontWeight: "bold" }}>SONG KEY: <span style={{ color: "#facc15", marginLeft: "4px", fontWeight: "900" }}>{currentShiftedKey}</span></span>
            <div style={{ width: "1px", height: "12px", backgroundColor: "#1d283a" }} />
            <span style={{ fontSize: "11px", color: "#94a3b8", fontWeight: "bold" }}>SPEED: <span style={{ color: "#38bdf8", marginLeft: "4px", fontWeight: "900" }}>{Math.round(playbackRate * 100)}%</span></span>
          </div>

          <button onClick={() => setShowSaveModal(true)} style={{ fontSize: "11px", backgroundColor: "#2563eb", color: "#ffffff", padding: "8px 14px", borderRadius: "8px", border: "none", cursor: "pointer", fontWeight: "bold", display: "flex", alignItems: "center", gap: "6px", boxShadow: "0 4px 12px rgba(37,99,235,0.2)" }}>
            <Download size={12} /> SAVE MP3
          </button>
        </div>
      </div>

            {/* 2. 파형 영역 */}
            {/* 2. 파형 영역 */}
      <div style={{ backgroundColor: "#0b1320", padding: "12px", display: "flex", flexDirection: "column", gap: "12px", borderLeft: "1px solid #1e293b", borderRight: "1px solid #1e293b", borderBottom: "1px solid #1e293b", borderRadius: "0 0 12px 12px", boxShadow: "0 15px 30px rgba(0,0,0,0.5)" }}>
        <div style={{ backgroundColor: "#090d16", borderRadius: "12px", padding: "0px", overflow: "hidden", border: "2px solid rgba(30, 41, 59, 0.7)", height: isMobile ? "180px" : "380px", position: "relative" }}>
          <div ref={containerRef} className="main-waveform-container" style={{ width: "100%", height: "100%", overflowX: "auto", overflowY: "hidden" }} />

          {/* 전용 오버레이 레이어 (스크롤/줌 픽셀 좌표 정밀 동기화) */}
          {(loopPoints.start !== null || loopPoints.end !== null) && (() => {
            const { scrollLeft, pxPerSec } = viewState;
            const leftPxA = loopPoints.start !== null ? loopPoints.start * pxPerSec - scrollLeft : null;
            const leftPxB = loopPoints.end !== null ? loopPoints.end * pxPerSec - scrollLeft : null;

            return (
              <div
                style={{
                  position: "absolute",
                  inset: 0,
                  width: "100%",
                  height: "100%",
                  overflow: "hidden",
                  pointerEvents: "none",
                  zIndex: 40,
                }}
              >
                {leftPxA !== null && (
                  <span
                    style={{
                      position: "absolute",
                      top: "50%",
                      left: `${leftPxA}px`,
                      transform: "translate(14px, -50%)",
                      fontSize: isMobile ? "64px" : "96px",
                      fontWeight: "900",
                      lineHeight: 1,
                      color: "#22c55e",
                      textShadow: "0 0 25px rgba(34,197,94,0.9), 3px 3px 8px #000",
                    }}
                  >
                    A
                  </span>
                )}

                {leftPxB !== null && (
                  <span
                    style={{
                      position: "absolute",
                      top: "50%",
                      left: `${leftPxB}px`,
                      transform: "translate(calc(-100% - 14px), -50%)",
                      fontSize: isMobile ? "64px" : "96px",
                      fontWeight: "900",
                      lineHeight: 1,
                      color: "#ef4444",
                      textShadow: "0 0 25px rgba(239,68,68,0.9), 3px 3px 8px #000",
                    }}
                  >
                    B
                  </span>
                )}
              </div>
            );
          })()}
        </div>

        <div style={{ backgroundColor: "#090d16", borderRadius: "12px", border: "2px solid rgba(30, 41, 59, 0.7)", height: isMobile ? "45px" : "70px", display: "flex", alignItems: "center", justifyContent: "center", padding: "0 12px" }}>
          <div ref={minimapRef} style={{ width: "100%" }} />
        </div>
      </div>

      {/* 3. 하단 컨트롤 콘솔 */}
      <div style={{ marginTop: "4px", display: "flex", flexDirection: "column", gap: "12px", width: "100%" }}>
        <div className="responsive-action-flex">
          {/* A 그룹: DECK */}
          <div className="compact-control-card">
            <span style={{ fontSize: "11px", fontWeight: "900", color: "#64748b", marginRight: "2px", letterSpacing: "0.05em" }}>DECK</span>
            <button onClick={handleJumpBackward5Sec} style={{ padding: "0 10px", height: "32px", borderRadius: "6px", border: "1px solid #334155", backgroundColor: "#1e293b", color: "#cbd5e1", fontWeight: "bold", fontSize: "11px", cursor: "pointer" }} title="뒤로 5초 이동">◀ 뒤로 이동</button>
            <button onClick={handlePlayTrigger} style={{ width: "42px", height: "32px", borderRadius: "6px", border: isPlaying ? "1px solid #b45309" : "1px solid #047857", backgroundColor: isPlaying ? "#78350f" : "#10b981", color: "#ffffff", fontWeight: "900", fontSize: "12px", cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center" }} title={isPlaying ? "일시정지" : "재생"}>{isPlaying ? "⏸" : "▶"}</button>
            <button onClick={handleStopTrigger} style={{ padding: "0 10px", height: "32px", borderRadius: "6px", border: "1px solid #1e293b", backgroundColor: "#1e293b", color: "#ef4444", fontWeight: "900", fontSize: "11px", cursor: "pointer" }} title="정지">■ 정지</button>
            <button onClick={handleJumpForward5Sec} style={{ padding: "0 10px", height: "32px", borderRadius: "6px", border: "1px solid #334155", backgroundColor: "#1e293b", color: "#cbd5e1", fontWeight: "bold", fontSize: "11px", cursor: "pointer" }} title="앞으로 5초 이동">앞으로 이동 ▶</button>
          </div>

          {/* B 그룹: VOL / GAIN */}
          <div className="compact-control-card" style={{ flexGrow: 1, minWidth: "240px" }}>
            <div onDoubleClick={() => handleVolumeChange(0.4)} style={{ display: "flex", alignItems: "center", gap: "6px", flex: 1, cursor: "pointer" }}>
              <span style={{ fontSize: "12px", fontWeight: "900", color: "#94a3b8" }}>VOL</span>
              <input type="range" min="0" max="1" step="0.01" value={volume} onChange={(e) => handleVolumeChange(e.target.value)} className="mixer-range-slider" />
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: "4px", width: "95px", justifyContent: "flex-end" }}>
              <span style={{ fontSize: "12px", fontWeight: "900", color: "#a855f7" }}>GAIN</span>
              <button onClick={() => changeGainDb(-0.5)} style={{ width: "20px", height: "24px", backgroundColor: "#1c2637", border: "1px solid #2d3d56", borderRadius: "4px", color: "#cbd5e1", fontWeight: "bold", fontSize: "11px", cursor: "pointer" }}>-</button>
              <span style={{ fontSize: "10px", fontFamily: "monospace", fontWeight: "bold", color: "#a855f7", width: "26px", textAlign: "center" }}>{gainDb > 0 ? `+${gainDb.toFixed(1)}` : gainDb.toFixed(1)}</span>
              <button onClick={() => changeGainDb(0.5)} style={{ width: "20px", height: "24px", backgroundColor: "#1c2637", border: "1px solid #2d3d56", borderRadius: "4px", color: "#cbd5e1", fontWeight: "bold", fontSize: "11px", cursor: "pointer" }}>+</button>
            </div>
          </div>

          {/* C 그룹: SPEED */}
          <div className="compact-control-card" style={{ width: "160px", justifyContent: "space-between", opacity: isLearnMode ? 0.3 : 1 }}>
            <span style={{ fontSize: "12px", fontWeight: "900", color: "#94a3b8", letterSpacing: "0.05em" }}>SPEED</span>
            <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
              <button disabled={isLearnMode} onClick={() => changeSpeed(-0.05)} style={{ width: "24px", height: "24px", backgroundColor: "#1c2637", border: "1px solid #2d3d56", borderRadius: "6px", color: "#cbd5e1", fontWeight: "bold", fontSize: "12px", cursor: "pointer" }}>-</button>
              <span style={{ fontSize: "11px", fontFamily: "monospace", fontWeight: "900", color: "#3b82f6", width: "38px", textAlign: "center" }}>{playbackRate.toFixed(2)}x</span>
              <button disabled={isLearnMode} onClick={() => changeSpeed(0.05)} style={{ width: "24px", height: "24px", backgroundColor: "#1c2637", border: "1px solid #2d3d56", borderRadius: "6px", color: "#cbd5e1", fontWeight: "bold", fontSize: "12px", cursor: "pointer" }}>+</button>
            </div>
          </div>

          {/* D 그룹:  KEY (속도 고정 반음 조절) */}
          <div className="compact-control-card" style={{ width: "160px", justifyContent: "space-between" }}>
            <span style={{ fontSize: "12px", fontWeight: "900", color: "#94a3b8", letterSpacing: "0.05em" }}>KEY</span>
            <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
              <button onClick={() => changePitch(-1)} style={{ width: "24px", height: "24px", backgroundColor: "#1c2637", border: "1px solid #2d3d56", borderRadius: "6px", color: "#cbd5e1", fontWeight: "bold", fontSize: "12px", cursor: "pointer" }}>-</button>
              <span style={{ fontSize: "11px", fontFamily: "monospace", fontWeight: "900", color: "#10b981", width: "32px", textAlign: "center" }}>{pitchSemitone > 0 ? `+${pitchSemitone}` : pitchSemitone}</span>
              <button onClick={() => changePitch(1)} style={{ width: "24px", height: "24px", backgroundColor: "#1c2637", border: "1px solid #2d3d56", borderRadius: "6px", color: "#cbd5e1", fontWeight: "bold", fontSize: "12px", cursor: "pointer" }}>+</button>
            </div>
          </div>
          {/* E 그룹: 구간 반복 */}
          <div className="compact-control-card" style={{ flexGrow: 1, minWidth: "260px" }}>
            <button onClick={setPointA} style={{ flex: 1, height: "32px", backgroundColor: "#16202e", border: "1px solid #2d3748", color: "#cbd5e1", fontSize: "11px", fontWeight: "900", borderRadius: "6px", cursor: "pointer" }}>지정 A</button>
            <button onClick={setPointB} style={{ flex: 1, height: "32px", backgroundColor: "#16202e", border: "1px solid #2d3748", color: "#cbd5e1", fontSize: "11px", fontWeight: "900", borderRadius: "6px", cursor: "pointer" }}>지정 B</button>
            <button onClick={clearLoopRegion} style={{ flex: 1.2, height: "32px", backgroundColor: "#2d1616", border: "1px solid rgba(239, 68, 68, 0.3)", color: "#f87171", fontSize: "10px", fontWeight: "900", borderRadius: "6px", display: "flex", alignItems: "center", justifyContent: "center", gap: "2px", cursor: "pointer" }}><XCircle size={10} />구간해제</button>
            <button onClick={toggleLoopAndPlay} style={{ width: "34px", height: "32px", border: "1px solid #2d3748", borderRadius: "6px", backgroundColor: loopEnabled ? "#064e3b" : "#16202e", color: loopEnabled ? "#34d399" : "#64748b", fontWeight: "bold", fontSize: "12px", display: "flex", alignItems: "center", justifyContent: "center", cursor: "pointer" }}><Repeat size={12} /></button>
          </div>

          {/* F 그룹: 마커 컨트롤 */}
          <div className="compact-control-card" style={{ flexGrow: 1, minWidth: "250px" }}>
            <button onClick={addMarkerIn} style={{ flex: 1, height: "32px", backgroundColor: "#16202e", border: "1px solid rgba(180, 83, 9, 0.4)", color: "#f59e0b", fontSize: "11px", fontWeight: "900", borderRadius: "6px", display: "flex", alignItems: "center", justifyContent: "center", gap: "2px", cursor: "pointer" }}>📂 마커 인</button>
            <button onClick={deleteCurrentMarker} style={{ flex: 1, height: "32px", backgroundColor: "#16202e", border: "1px solid #2d3748", color: "#cbd5e1", fontSize: "11px", fontWeight: "900", borderRadius: "6px", display: "flex", alignItems: "center", justifyContent: "center", gap: "2px", cursor: "pointer" }}>🗑️ 마커 삭제</button>
            <button onClick={clearAllMarkersTrigger} style={{ flex: 1.4, height: "32px", backgroundColor: "#3f1c1c", border: "1px solid #ef4444", color: "#f87171", fontSize: "11px", fontWeight: "900", borderRadius: "6px", display: "flex", alignItems: "center", justifyContent: "center", gap: "2px", cursor: "pointer" }} title="모든 마커 원클릭 청산">🔥 마커 전체 삭제</button>
            <button onClick={jumpToPrevMarker} style={{ flex: 1, height: "32px", border: "1px solid #2d3748", borderRadius: "6px", backgroundColor: "#16202e", color: "#cbd5e1", fontSize: "11px", fontWeight: "900", display: "flex", alignItems: "center", justifyContent: "center", cursor: "pointer" }}>◀ 이전 마커</button>
            <button onClick={jumpToNextMarker} style={{ flex: 1, height: "32px", border: "1px solid #2d3748", borderRadius: "6px", backgroundColor: "#16202e", color: "#cbd5e1", fontSize: "11px", fontWeight: "900", display: "flex", alignItems: "center", justifyContent: "center", cursor: "pointer" }}>▶ 이후 마커</button>
          </div>

          {/* G 그룹: 속도 조정 학습 스위치 */}
          <div className="compact-control-card" style={{ flexGrow: 1, minWidth: "220px", justifyContent: "space-between" }}>
            <div style={{ display: "flex", flexDirection: "column", gap: "1px" }}>
              <span style={{ fontSize: "12px", fontWeight: "900", color: "#e2e8f0" }}>속도 조정 학습</span>
              <span style={{ fontSize: "10px", fontFamily: "monospace", color: isLearnMode ? "#38bdf8" : "#64748b", fontWeight: "bold" }}>{isLearnMode ? `진행: ${playbackRate.toFixed(2)}x` : "이용 정지"}</span>
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
              <button onClick={() => { const nextState = !isLearnMode; setIsLearnMode(nextState); if (!nextState && wavesurferRef.current) { setPlaybackRate(1.0); wavesurferRef.current.setPlaybackRate(1.0, true); } }} style={{ width: "46px", height: "32px", border: "none", borderRadius: "8px", backgroundColor: isLearnMode ? "#2563eb" : "#334155", color: "#ffffff", fontSize: "11px", fontWeight: "900", cursor: "pointer" }}>{isLearnMode ? "ON" : "OFF"}</button>
              <button onClick={() => setShowLearnModal(true)} style={{ width: "32px", height: "32px", border: "1px solid #2d3748", borderRadius: "8px", backgroundColor: "#16202e", color: "#38bdf8", display: "flex", alignItems: "center", justifyContent: "center", cursor: "pointer" }}><Settings size={14} /></button>
            </div>
          </div>
        </div>
      </div>
      {/* 속도 조정 학습 정밀 설정 모달 */}
      {showLearnModal && (
        <div style={{ position: "fixed", top: 0, left: 0, width: "100vw", height: "100vh", backgroundColor: "rgba(3, 7, 18, 0.85)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 9999, padding: "16px", boxSizing: "border-box" }}>
          <div style={{ width: "100%", maxWidth: "420px", backgroundColor: "#0f172a", border: "2px solid #2563eb", borderRadius: "16px", padding: "16px", boxSizing: "border-box", display: "flex", flexDirection: "column", gap: "12px" }}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", borderBottom: "1px solid #1e293b", paddingBottom: "8px" }}>
              <div style={{ display: "flex", alignItems: "center", gap: "6px" }}><span>🎛️</span><span style={{ fontSize: "14px", fontWeight: "900", color: "#f8fafc" }}>속도 조정 학습 정밀 설정</span></div>
              <span style={{ fontSize: "10px", fontFamily: "monospace", color: "#38bdf8", fontWeight: "bold", backgroundColor: "#1e293b", padding: "2px 6px", borderRadius: "4px" }}>LIVE: {playbackRate.toFixed(2)}x</span>
            </div>

            <div style={{ width: "100%", backgroundColor: "#020617", borderRadius: "8px", padding: "8px", textAlign: "center", border: "1px solid #1e293b" }}>
              <span style={{ fontSize: "10px", fontWeight: "bold", color: "#64748b" }}>LIVE ACCELERATION MONITOR</span>
              <div style={{ fontSize: "26px", fontWeight: "900", color: "#38bdf8", fontFamily: "monospace", marginTop: "2px" }}>{playbackRate.toFixed(2)}x</div>
            </div>

            <div style={{ display: "grid", gridTemplateColumns: "1fr", gap: "10px" }}>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", backgroundColor: "#1e293b", padding: "8px 12px", borderRadius: "8px", height: "44px" }}>
                <span style={{ fontSize: "12px", fontWeight: "bold", color: "#cbd5e1" }}>반복회수</span>
                <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                  <button onClick={() => setLearnLoopCount(Math.max(1, learnLoopCount - 1))} style={{ width: "24px", height: "24px", backgroundColor: "#0f172a", border: "1px solid #334155", color: "#f8fafc", borderRadius: "4px", fontWeight: "bold", cursor: "pointer" }}>-</button>
                  <span style={{ fontSize: "12px", fontFamily: "monospace", fontWeight: "900", color: "#38bdf8", width: "32px", textAlign: "center" }}>{learnLoopCount}회</span>
                  <button onClick={() => setLearnLoopCount(learnLoopCount + 1)} style={{ width: "24px", height: "24px", backgroundColor: "#0f172a", border: "1px solid #334155", color: "#f8fafc", borderRadius: "4px", fontWeight: "bold", cursor: "pointer" }}>+</button>
                </div>
              </div>

              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", backgroundColor: "#1e293b", padding: "8px 12px", borderRadius: "8px", height: "44px" }}>
                <span style={{ fontSize: "12px", fontWeight: "bold", color: "#cbd5e1" }}>속도증가</span>
                <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                  <button onClick={() => setLearnLoopStep(Math.max(1, learnSpeedStep - 1))} style={{ width: "24px", height: "24px", backgroundColor: "#0f172a", border: "1px solid #334155", color: "#f8fafc", borderRadius: "4px", fontWeight: "bold", cursor: "pointer" }}>-</button>
                  <span style={{ fontSize: "12px", fontFamily: "monospace", fontWeight: "900", color: "#38bdf8", width: "32px", textAlign: "center" }}>{learnSpeedStep}%</span>
                  <button onClick={() => setLearnLoopStep(learnSpeedStep + 1)} style={{ width: "24px", height: "24px", backgroundColor: "#0f172a", border: "1px solid #334155", color: "#f8fafc", borderRadius: "4px", fontWeight: "bold", cursor: "pointer" }}>+</button>
                </div>
              </div>

              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", backgroundColor: "#1e293b", padding: "8px 12px", borderRadius: "8px", height: "44px" }}>
                <span style={{ fontSize: "12px", fontWeight: "bold", color: "#cbd5e1" }}>최저속도</span>
                <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                  <button onClick={() => setLearnMinSpeed(parseFloat(Math.max(0.20, learnMinSpeed - 0.05).toFixed(2)))} style={{ width: "24px", height: "24px", backgroundColor: "#0f172a", border: "1px solid #334155", color: "#f8fafc", borderRadius: "4px", fontWeight: "bold", cursor: "pointer" }}>-</button>
                  <span style={{ fontSize: "12px", fontFamily: "monospace", fontWeight: "900", color: "#38bdf8", width: "42px", textAlign: "center" }}>{learnMinSpeed.toFixed(2)}x</span>
                  <button onClick={() => setLearnMinSpeed(parseFloat(Math.min(learnTargetSpeed, learnMinSpeed + 0.05).toFixed(2)))} style={{ width: "24px", height: "24px", backgroundColor: "#0f172a", border: "1px solid #334155", color: "#f8fafc", borderRadius: "4px", fontWeight: "bold", cursor: "pointer" }}>+</button>
                </div>
              </div>

              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", backgroundColor: "#1e293b", padding: "8px 12px", borderRadius: "8px", height: "44px" }}>
                <span style={{ fontSize: "12px", fontWeight: "bold", color: "#cbd5e1" }}>목표속도</span>
                <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                  <button onClick={() => setLearnTargetSpeed(parseFloat(Math.max(learnMinSpeed, learnTargetSpeed - 0.05).toFixed(2)))} style={{ width: "24px", height: "24px", backgroundColor: "#0f172a", border: "1px solid #334155", color: "#f8fafc", borderRadius: "4px", fontWeight: "bold", cursor: "pointer" }}>-</button>
                  <span style={{ fontSize: "12px", fontFamily: "monospace", fontWeight: "900", color: "#38bdf8", width: "42px", textAlign: "center" }}>{learnTargetSpeed.toFixed(2)}x</span>
                  <button onClick={() => setLearnTargetSpeed(parseFloat(Math.min(2.00, learnTargetSpeed + 0.05).toFixed(2)))} style={{ width: "24px", height: "24px", backgroundColor: "#0f172a", border: "1px solid #334155", color: "#f8fafc", borderRadius: "4px", fontWeight: "bold", cursor: "pointer" }}>+</button>
                </div>
              </div>
            </div>

            <button onClick={() => { setShowLearnModal(false); if (isLearnMode) { learnCurrentSpeedRef.current = learnMinSpeed; setPlaybackRate(learnMinSpeed); if (wavesurferRef.current) wavesurferRef.current.setPlaybackRate(learnMinSpeed, true); } }} style={{ width: "100%", height: "38px", border: "none", borderRadius: "8px", backgroundColor: "#2563eb", color: "#ffffff", fontSize: "13px", fontWeight: "900", display: "flex", alignItems: "center", justifyContent: "center", gap: "4px", marginTop: "2px", cursor: "pointer" }}><Check size={13} /> 설정 저장 및 닫기</button>
          </div>
        </div>
      )}
      {/* MP3 파일 내보내기 설정 모달 */}
      {showSaveModal && (
        <div style={{ position: "fixed", top: 0, left: 0, width: "100vw", height: "100vh", backgroundColor: "rgba(3, 7, 18, 0.85)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 9999, padding: "16px", boxSizing: "border-box" }}>
          <div style={{ width: "100%", maxWidth: "440px", backgroundColor: "#0f172a", border: "2px solid #10b981", borderRadius: "16px", padding: "20px", boxSizing: "border-box", boxShadow: "0 25px 50px -12px rgba(0,0,0,0.8)", display: "flex", flexDirection: "column", gap: "14px" }}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", borderBottom: "1px solid #1e293b", paddingBottom: "10px" }}>
              <div style={{ display: "flex", alignItems: "center", gap: "6px" }}><span>💾</span><span style={{ fontSize: "14px", fontWeight: "900", color: "#f8fafc" }}>정밀 MP3 파일 내보내기 설정</span></div>
              <button onClick={() => setShowSaveModal(false)} disabled={isExporting} style={{ background: "none", border: "none", color: "#94a3b8", fontSize: "16px", cursor: "pointer", fontWeight: "bold" }}>×</button>
            </div>

            <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
              <label style={{ fontSize: "11px", fontWeight: "bold", color: "#94a3b8" }}>출력 파일명 설정</label>
              <div style={{ display: "flex", alignItems: "center", backgroundColor: "#1e293b", borderRadius: "8px", border: "1px solid #334155", padding: "2px 10px", height: "40px" }}>
                <input type="text" value={saveFileName} onChange={(e) => setSaveFileName(e.target.value)} style={{ width: "100%", background: "none", border: "none", color: "#f8fafc", fontSize: "13px", outline: "none", fontFamily: "sans-serif" }} />
                <span style={{ fontSize: "12px", color: "#64748b", fontFamily: "monospace", fontWeight: "bold", marginLeft: "4px" }}>.mp3</span>
              </div>
            </div>

            <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
              <label style={{ fontSize: "11px", fontWeight: "bold", color: "#94a3b8" }}>1. 오디오 출력 구간 범위 지정</label>
              <div style={{ display: "flex", gap: "8px", width: "100%" }}>
                <button onClick={() => setSaveRange("all")} style={{ flex: 1, height: "36px", border: "1px solid #334155", borderRadius: "8px", fontSize: "11px", fontWeight: "bold", backgroundColor: saveRange === "all" ? "#10b981" : "#16202e", color: "#ffffff", cursor: "pointer" }}>전체 오디오 출력</button>
                <button onClick={() => setSaveRange("ab")} style={{ flex: 1, height: "36px", border: "1px solid #334155", borderRadius: "8px", fontSize: "11px", fontWeight: "bold", backgroundColor: saveRange === "ab" ? "#10b981" : "#16202e", color: "#ffffff", cursor: "pointer" }}>선택구간 (A-B) 출력</button>
              </div>
            </div>

            <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
              <label style={{ fontSize: "11px", fontWeight: "bold", color: "#94a3b8" }}>2. 오디오 음향 변조값 필터 반영</label>
              <div style={{ display: "flex", gap: "8px", width: "100%" }}>
                <button onClick={() => setSaveAudioType("original")} style={{ flex: 1, height: "36px", border: "1px solid #334155", borderRadius: "8px", fontSize: "11px", fontWeight: "bold", backgroundColor: saveAudioType === "original" ? "#10b981" : "#16202e", color: "#ffffff", cursor: "pointer" }}>오리지널 원음 출력</button>
                <button onClick={() => setSaveAudioType("modified")} style={{ flex: 1, height: "36px", border: "1px solid #334155", borderRadius: "8px", fontSize: "11px", fontWeight: "bold", backgroundColor: saveAudioType === "modified" ? "#10b981" : "#16202e", color: "#ffffff", cursor: "pointer" }}>수정된 오디오 정보 반영</button>
              </div>
              {saveAudioType === "modified" && (
                <span style={{ fontSize: "10px", color: "#34d399", paddingLeft: "2px" }}>
                  ✓ 현재 설정된 속도({Math.round(playbackRate * 100)}%), 피치({pitchSemitone > 0 ? `+${pitchSemitone}` : pitchSemitone} Key), 게인({gainDb}dB)이 MP3로 렌더링됩니다.
                </span>
              )}
            </div>

            <div style={{ display: "flex", gap: "8px", width: "100%", marginTop: "6px" }}>
              <button onClick={() => setShowSaveModal(false)} disabled={isExporting} style={{ flex: 1, height: "40px", backgroundColor: "#334155", border: "none", color: "#cbd5e1", borderRadius: "8px", fontSize: "12px", fontWeight: "bold", cursor: "pointer" }}>취소</button>
              <button onClick={handleExecuteSave} disabled={isExporting} style={{ flex: 1.5, height: "40px", backgroundColor: isExporting ? "#059669" : "#10b981", border: "none", color: "#ffffff", borderRadius: "8px", fontSize: "12px", fontWeight: "900", display: "flex", alignItems: "center", justifyContent: "center", gap: "4px", boxShadow: "0 4px 12px rgba(16,185,129,0.2)", cursor: isExporting ? "wait" : "pointer" }}>
                {isExporting ? "⏳ MP3 인코딩 중..." : "🚀 MP3 렌더링 및 저장"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}


