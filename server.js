// server.ts
import express from "express";
import fs3 from "fs";
import path3 from "path";
import os2 from "os";
import crypto2 from "crypto";
import { execFile, spawnSync as spawnSync2 } from "child_process";
import { promisify } from "util";
import { GoogleGenAI } from "@google/genai";

// src/video/theme.ts
var VIDEO_SPEC = {
  width: 1080,
  height: 2352,
  fps: 30,
  totalFrames: 668,
  durationSec: 668 / 30,
  // 22.267s
  bpm: 129.2,
  breathPauseStartSec: 2,
  breathPauseEndSec: 3
};

// src/video/timeline.ts
var HARD_CUT_FRAMES = [97, 166, 213, 272, 342, 440, 496, 556, 609];
function clamp(val, min, max) {
  return Math.max(min, Math.min(max, val));
}
function lerp(a, b, t) {
  return a + (b - a) * clamp(t, 0, 1);
}
function easeOutCubic(t) {
  const x = clamp(t, 0, 1);
  return 1 - Math.pow(1 - x, 3);
}

// src/video/audio/synthAudio.ts
function synthesizeTrackPcm(sampleRate = 44100, durationSec = VIDEO_SPEC.durationSec) {
  const totalSamples = Math.floor(sampleRate * durationSec);
  const left = new Float32Array(totalSamples);
  const right = new Float32Array(totalSamples);
  const bpm = VIDEO_SPEC.bpm;
  const beatDur = 60 / bpm;
  const sixteenthDur = beatDur / 4;
  const bassNotes = [110, 110, 130.81, 146.83, 98, 98, 130.81, 164.81];
  const arpNotes = [440, 523.25, 659.25, 783.99, 659.25, 523.25, 587.33, 659.25];
  const cutTimesSec = HARD_CUT_FRAMES.map((f) => f / VIDEO_SPEC.fps);
  let lfsr = 305419896;
  const nextNoise = () => {
    lfsr ^= lfsr << 13;
    lfsr ^= lfsr >>> 17;
    lfsr ^= lfsr << 5;
    return (lfsr >>> 0) / 4294967296 * 2 - 1;
  };
  let whooshLP = 0;
  for (let i = 0; i < totalSamples; i++) {
    const t = i / sampleRate;
    let grooveGain = 1;
    if (t >= 1.95 && t <= 3.05) {
      if (t < 2.05) {
        grooveGain = 1 - (t - 1.95) / 0.1;
      } else if (t > 2.95) {
        grooveGain = (t - 2.95) / 0.1;
      } else {
        grooveGain = 0.04;
      }
    }
    let masterEnv = 1;
    if (t < 0.04) masterEnv = t / 0.04;
    if (t > durationSec - 0.35) {
      masterEnv = Math.max(0, (durationSec - t) / 0.35);
    }
    const beatIndex = Math.floor(t / beatDur);
    const beatPhase = t - beatIndex * beatDur;
    let kick = 0;
    if (beatPhase < 0.18) {
      const kEnv = Math.exp(-beatPhase * 28);
      const pitch = 48 + 115 * Math.exp(-beatPhase * 42);
      kick = Math.sin(2 * Math.PI * pitch * beatPhase) * kEnv * 0.58;
    }
    const stepIndex = Math.floor(t / sixteenthDur);
    const stepPhase = t - stepIndex * sixteenthDur;
    const n = nextNoise();
    let hat = 0;
    if (stepIndex % 2 === 1 && stepPhase < 0.055) {
      const accent = stepIndex % 4 === 2 ? 0.22 : 0.11;
      hat = n * Math.exp(-stepPhase * 75) * accent;
    }
    const eighthIndex = Math.floor(t / (beatDur / 2));
    const eighthPhase = t - eighthIndex * (beatDur / 2);
    const bassFreq = bassNotes[Math.floor(beatIndex / 2) % bassNotes.length];
    const bassEnv = Math.exp(-eighthPhase * 8.5);
    const bassWave = 2 / Math.PI * Math.atan(Math.sin(2 * Math.PI * bassFreq * t) * 2.2);
    const bass = bassWave * bassEnv * 0.28;
    const arpFreq = arpNotes[stepIndex % arpNotes.length];
    const arpBoost = t >= 3 ? 1 : 0.45;
    const arpEnv = Math.exp(-stepPhase * 18);
    const arp = (Math.sin(2 * Math.PI * arpFreq * t) * 0.6 + Math.sin(4 * Math.PI * arpFreq * t) * 0.25) * arpEnv * 0.16 * arpBoost;
    const padFreq = bassFreq * 2;
    const padL = Math.sin(2 * Math.PI * padFreq * t) * 0.06;
    const padR = Math.sin(2 * Math.PI * (padFreq * 1.003) * t) * 0.06;
    let whoosh = 0;
    for (let c = 0; c < cutTimesSec.length; c++) {
      const dt = t - cutTimesSec[c];
      if (dt >= -0.14 && dt <= 0.18) {
        const wEnv = dt < 0 ? (dt + 0.14) / 0.14 : Math.exp(-dt * 16);
        whooshLP = whooshLP * 0.65 + n * 0.35;
        whoosh += (n - whooshLP) * wEnv * 0.38;
      }
    }
    const dryL = (kick + bass + hat * 0.8 + arp * 0.85 + padL) * grooveGain + whoosh * 0.9;
    const dryR = (kick + bass + hat * 1.1 + arp * 1.15 + padR) * grooveGain + whoosh * 1.1;
    left[i] = Math.tanh(dryL * masterEnv * 0.92);
    right[i] = Math.tanh(dryR * masterEnv * 0.92);
  }
  return { sampleRate, left, right };
}
function encodeStereoWav(pcm) {
  const numSamples = pcm.left.length;
  const numChannels = 2;
  const bitsPerSample = 16;
  const blockAlign = numChannels * bitsPerSample / 8;
  const byteRate = pcm.sampleRate * blockAlign;
  const dataSize = numSamples * blockAlign;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);
  const writeStr = (offset2, str) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset2 + i, str.charCodeAt(i));
    }
  };
  writeStr(0, "RIFF");
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, numChannels, true);
  view.setUint32(24, pcm.sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitsPerSample, true);
  writeStr(36, "data");
  view.setUint32(40, dataSize, true);
  let offset = 44;
  for (let i = 0; i < numSamples; i++) {
    const l = Math.max(-1, Math.min(1, pcm.left[i]));
    const r = Math.max(-1, Math.min(1, pcm.right[i]));
    view.setInt16(offset, l < 0 ? l * 32768 : l * 32767, true);
    view.setInt16(offset + 2, r < 0 ? r * 32768 : r * 32767, true);
    offset += 4;
  }
  return new Uint8Array(buffer);
}

// src/video/intel/intelData.ts
var INTEL_VIDEO_SPEC = {
  width: 1080,
  height: 1920,
  fps: 30,
  totalFrames: 900,
  durationSec: 30,
  bpm: 108
};

// src/video/intel/intelTimeline.ts
var INTEL_CUT_FRAMES = [100, 260, 410, 560, 720];

// src/video/intel/synthIntelAudio.ts
function synthesizeIntelTrackPcm(sampleRate = 44100, durationSec = INTEL_VIDEO_SPEC.durationSec) {
  const totalSamples = Math.floor(sampleRate * durationSec);
  const left = new Float32Array(totalSamples);
  const right = new Float32Array(totalSamples);
  const bpm = INTEL_VIDEO_SPEC.bpm;
  const beatDur = 60 / bpm;
  const chords = [
    [220, 261.63, 329.63, 493.88],
    [174.61, 220, 261.63, 329.63],
    [261.63, 329.63, 392, 493.88],
    [196, 246.94, 293.66, 392]
  ];
  const bassRoots = [55, 43.65, 65.41, 49];
  const cutTimes = INTEL_CUT_FRAMES.map((f) => f / INTEL_VIDEO_SPEC.fps);
  const freezeSlamSec = 18 / 30;
  const stampImpactSec = (410 + 68) / 30;
  const bubblePopTimes = [(560 + 26) / 30, (560 + 66) / 30];
  let lfsr = 1369939251;
  const nextNoise = () => {
    lfsr ^= lfsr << 13;
    lfsr ^= lfsr >>> 17;
    lfsr ^= lfsr << 5;
    return (lfsr >>> 0) / 4294967296 * 2 - 1;
  };
  let lpState = 0;
  for (let i = 0; i < totalSamples; i++) {
    const t = i / sampleRate;
    let masterEnv = 1;
    if (t < 0.05) masterEnv = t / 0.05;
    if (t > durationSec - 0.65) masterEnv = Math.max(0, (durationSec - t) / 0.65);
    const beatFloat = t / beatDur;
    const beatIndex = Math.floor(beatFloat);
    const beatPhase = (beatFloat - beatIndex) * beatDur;
    const barIndex = Math.floor(beatIndex / 4);
    const barPhase = (beatFloat / 4 - barIndex) * (beatDur * 4);
    const eighthFloat = beatFloat * 2;
    const eighthIndex = Math.floor(eighthFloat);
    const eighthPhase = (eighthFloat - eighthIndex) * (beatDur * 0.5);
    const n = nextNoise();
    lpState = lpState * 0.72 + n * 0.28;
    const inMemeTensionGap = t >= 0.45 && t < freezeSlamSec;
    let kick = 0;
    if (!inMemeTensionGap && beatPhase < 0.14) {
      const kEnv = Math.exp(-beatPhase * 26);
      const kFreq = 52 + 88 * Math.exp(-beatPhase * 40);
      kick = Math.sin(2 * Math.PI * kFreq * beatPhase) * kEnv * 0.4;
    }
    let hat = 0;
    if (!inMemeTensionGap && t >= 3.33 && eighthIndex % 2 === 1 && eighthPhase < 0.045) {
      hat = (n - lpState) * Math.exp(-eighthPhase * 90) * 0.085;
    }
    const chord = chords[barIndex % chords.length];
    let keysL = 0;
    let keysR = 0;
    const note = chord[eighthIndex % chord.length];
    const pluckEnv = Math.exp(-eighthPhase * (t < 8.67 ? 9.5 : 5.5));
    const pluckWave = Math.sin(2 * Math.PI * note * t) * 0.68 + Math.sin(4 * Math.PI * note * t) * 0.18;
    const pan = (eighthIndex % 4 - 1.5) * 0.22;
    const pluckGain = t < 3.33 ? 0.14 : 0.2;
    keysL += pluckWave * pluckEnv * pluckGain * (1 - pan);
    keysR += pluckWave * pluckEnv * pluckGain * (1 + pan);
    if (t >= 8.67) {
      for (let c = 0; c < chord.length; c++) {
        const padEnv = Math.exp(-barPhase * 0.45) * 0.065;
        const padSig = Math.sin(2 * Math.PI * chord[c] * 0.5 * t) * padEnv;
        keysL += padSig;
        keysR += padSig;
      }
    }
    const bassFreq = bassRoots[barIndex % bassRoots.length];
    const bassEnv = Math.exp(-beatPhase * 4.5);
    const bass = Math.sin(2 * Math.PI * bassFreq * t) * bassEnv * (inMemeTensionGap ? 0.05 : 0.28);
    let sfx = 0;
    const df = t - freezeSlamSec;
    if (df >= 0 && df < 0.28) {
      const slamEnv = Math.exp(-df * 18);
      const dropFreq = 160 * Math.exp(-df * 10) + 42;
      sfx += (Math.sin(2 * Math.PI * dropFreq * df) * 0.6 + lpState * 0.35) * slamEnv;
    }
    const ds = t - stampImpactSec;
    if (ds >= 0 && ds < 0.22) {
      const stEnv = Math.exp(-ds * 24);
      sfx += (Math.sin(2 * Math.PI * 82 * ds) * 0.55 + lpState * 0.4) * stEnv;
    }
    for (let b = 0; b < bubblePopTimes.length; b++) {
      const db = t - bubblePopTimes[b];
      if (db >= 0 && db < 0.11) {
        const popFreq = 460 + db * 2800;
        sfx += Math.sin(2 * Math.PI * popFreq * db) * Math.exp(-db * 32) * 0.24;
      }
    }
    for (let c = 0; c < cutTimes.length; c++) {
      const dt = t - cutTimes[c];
      if (dt >= -0.05 && dt <= 0.26) {
        const env = dt < 0 ? (dt + 0.05) / 0.05 : Math.exp(-dt * 11);
        sfx += (lpState * 0.22 + Math.sin(2 * Math.PI * (340 - dt * 500) * Math.max(0, dt)) * 0.06) * env;
      }
    }
    const mixL = (kick + hat + keysL + bass + sfx) * masterEnv;
    const mixR = (kick + hat + keysR + bass + sfx) * masterEnv;
    left[i] = Math.tanh(mixL * 0.9);
    right[i] = Math.tanh(mixR * 0.9);
  }
  return { sampleRate, left, right };
}

// src/video/intelV2/intelV2Data.ts
var INTEL_V2_SPEC = {
  width: 1080,
  height: 1920,
  fps: 30,
  totalFrames: 1188,
  durationSec: 39.6,
  bpm: 112
};
var SHOT2_PART_TIMING = {
  usStart: 0,
  usHeadlineFrame: 16,
  usTypeStart: 26,
  usTypeEnd: 86,
  /** Full 1.0s (30 frames) reading pause after US typewriter finishes before Asia enters */
  asiaStart: 116,
  asiaTypeStart: 134,
  asiaTypeEnd: 188,
  commodityStart: 214,
  commodityTypeStart: 232,
  commodityTypeEnd: 284,
  a50Start: 302,
  a50NoteStart: 332,
  a50NoteEnd: 364
};
var NASDAQ_FULL_DAY_48 = [
  -1.44,
  -1.29,
  -0.82,
  -0.44,
  -0.74,
  -1.35,
  -1.96,
  -1.97,
  -2.04,
  -2.13,
  -2.27,
  -2.64,
  -2.16,
  -2.54,
  -2.77,
  -2.97,
  -3.2,
  -3.16,
  -3.5,
  -3.36,
  -3.51,
  -3.53,
  -3.5,
  -3.64,
  -3.68,
  -3.56,
  -3.62,
  -3.45,
  -3.46,
  -3.36,
  -3.59,
  -3.43,
  -3.38,
  -3.62,
  -4.03,
  -4.2,
  -4.63,
  -4.18,
  -4.33,
  -4.39,
  -4.63,
  -4.78,
  -4.71,
  -5.01,
  -5.01,
  -4.8,
  -5.16,
  -5.28
];
var NASDAQ_REAL_VOLUMES_48 = [
  0.12,
  0.86,
  0.7,
  0.63,
  0.61,
  0.57,
  0.63,
  0.61,
  0.64,
  0.62,
  0.51,
  0.44,
  0.47,
  0.4,
  0.39,
  0.41,
  0.42,
  0.38,
  0.43,
  0.43,
  0.36,
  0.33,
  0.33,
  0.34,
  0.33,
  0.33,
  0.3,
  0.3,
  0.35,
  0.3,
  0.3,
  0.29,
  0.34,
  0.29,
  0.33,
  0.35,
  0.45,
  0.48,
  0.35,
  0.42,
  0.36,
  0.43,
  0.47,
  0.46,
  0.62,
  0.63,
  0.85,
  0.5
];
var SOX_FULL_DAY_48 = [
  -4.14,
  -4.23,
  -3.17,
  -2.71,
  -3.66,
  -4.84,
  -6.21,
  -6.28,
  -6.63,
  -6.71,
  -6.73,
  -7.3,
  -6.5,
  -7.22,
  -7.58,
  -7.95,
  -8.29,
  -8.28,
  -9.08,
  -8.69,
  -8.82,
  -8.87,
  -8.64,
  -8.71,
  -8.97,
  -8.8,
  -8.87,
  -8.44,
  -8.39,
  -8.31,
  -8.47,
  -8.14,
  -7.98,
  -8.41,
  -9.01,
  -9.15,
  -9.89,
  -9.34,
  -9.46,
  -9.45,
  -9.91,
  -10.3,
  -10.12,
  -10.42,
  -10.3,
  -10.12,
  -10.56,
  -10.73
];
var KOSPI_FULL_DAY_48 = [
  -3.55,
  -3.61,
  -3.46,
  -3.54,
  -3.76,
  -4.09,
  -4.71,
  -4.36,
  -3.87,
  -3.71,
  -3.54,
  -3.84,
  -4.15,
  -4.37,
  -4.45,
  -4.43,
  -4.34,
  -4.1,
  -4.32,
  -4.58,
  -4.48,
  -4.62,
  -4.76,
  -4.83,
  -5.12,
  -4.97,
  -4.79,
  -4.83,
  -4.88,
  -4.47,
  -4.36,
  -4.45,
  -4.78,
  -4.91,
  -5.02,
  -5.18,
  -5.17,
  -5.15,
  -5.18,
  -5.35,
  -5.47,
  -5.61,
  -5.74,
  -5.92,
  -5.81,
  -5.72,
  -5.54,
  -5.21
];
var KOSPI_REAL_VOLUMES_48 = [
  1,
  0.56,
  0.36,
  0.34,
  0.41,
  0.41,
  0.45,
  0.35,
  0.27,
  0.3,
  0.23,
  0.2,
  0.23,
  0.21,
  0.21,
  0.18,
  0.16,
  0.22,
  0.18,
  0.2,
  0.16,
  0.17,
  0.16,
  0.17,
  0.2,
  0.16,
  0.14,
  0.13,
  0.13,
  0.12,
  0.14,
  0.16,
  0.15,
  0.15,
  0.17,
  0.21,
  0.21,
  0.16,
  0.18,
  0.18,
  0.25,
  0.26,
  0.27,
  0.24,
  0.27,
  0.27,
  0.27,
  0.12
];
var NIKKEI_FULL_DAY_48 = [
  -2.14,
  -2.94,
  -3.07,
  -3.34,
  -3.81,
  -4.37,
  -4.66,
  -4.66,
  -4.04,
  -3.7,
  -3.84,
  -3.94,
  -3.96,
  -4.24,
  -4.29,
  -4.43,
  -4.42,
  -4.34,
  -4.14,
  -4.3,
  -4.47,
  -4.49,
  -4.58,
  -4.28,
  -4.09,
  -4.12,
  -4.27,
  -4.55,
  -4.64,
  -4.73,
  -4.76,
  -4.83,
  -4.74,
  -4.75,
  -4.89,
  -4.9,
  -4.83,
  -4.88,
  -4.81,
  -4.88,
  -4.97,
  -4.81,
  -4.71,
  -4.71,
  -4.77,
  -4.84,
  -4.83,
  -5.06
];
var GOLD_FULL_DAY_48 = [
  -1.39,
  -1.67,
  -2.01,
  -1.98,
  -2.42,
  -2.94,
  -3.4,
  -4.14,
  -3.72,
  -4.37,
  -3.63,
  -4.16,
  -4.12,
  -4.4,
  -3.59,
  -3.44,
  -3.41,
  -3.62,
  -3.12,
  -2.92,
  -2.74,
  -2.8,
  -3.04,
  -2.88,
  -2.52,
  -2.65,
  -2.78,
  -2.99,
  -3.1,
  -3.1,
  -3.46,
  -2.83,
  -3.16,
  -3.37,
  -3.49,
  -3.58,
  -3.74,
  -3.99,
  -4.26,
  -4.3,
  -4.6,
  -4.37,
  -4.39,
  -4.55,
  -4.78,
  -4.36,
  -4.36,
  -4.62
];
var GOLD_REAL_VOLUMES_48 = [
  0.23,
  0.49,
  0.26,
  0.43,
  0.77,
  0.62,
  1,
  0.78,
  0.51,
  0.5,
  0.27,
  0.32,
  0.3,
  0.49,
  0.67,
  0.44,
  0.25,
  0.26,
  0.51,
  0.37,
  0.24,
  0.45,
  0.19,
  0.21,
  0.29,
  0.14,
  0.15,
  0.32,
  0.28,
  0.56,
  0.73,
  0.76,
  0.64,
  1,
  1,
  0.72,
  0.45,
  0.45,
  0.41,
  0.42,
  0.88,
  0.55,
  0.31,
  0.37,
  0.25,
  0.42,
  0.15,
  0.14
];
var NG_FULL_DAY_48 = [
  0.14,
  0.14,
  0.1,
  0.08,
  0.02,
  -0.07,
  -0.16,
  -0.16,
  0.02,
  -0.03,
  0.31,
  -0.12,
  -0.25,
  -0.22,
  -0.33,
  -0.46,
  -1.13,
  -1.61,
  -1.6,
  -2.04,
  -2.46,
  -2.27,
  -2.44,
  -2.16,
  -2.16,
  -2.59,
  -2.62,
  -2.7,
  -2.27,
  -1.77,
  0.26,
  -0.5,
  -1.25,
  -0.99,
  -0.91,
  -0.76,
  0.23,
  0.05,
  -0.24,
  -0.34,
  -0.34,
  1.48,
  2.16,
  2.35,
  2.78,
  2.94,
  3.18,
  3.44
];
var A50_FULL_DAY_48 = [
  -1.51,
  -1.53,
  -1.41,
  -1.59,
  -1.9,
  -2.22,
  -2,
  -1.8,
  -1.9,
  -1.99,
  -1.81,
  -1.74,
  -1.68,
  -1.33,
  -0.49,
  -0.47,
  -0.41,
  -0.35,
  -0.37,
  -0.56,
  -0.67,
  -0.59,
  -0.33,
  -0.53,
  -0.59,
  -0.62,
  -0.61,
  -0.59,
  -0.63,
  -0.63,
  -0.43,
  -0.39,
  -0.25,
  -0.72,
  -0.69,
  -0.66,
  -0.84,
  -0.97,
  -1,
  -1.01,
  -1,
  -1.05,
  -1.07,
  -1.25,
  -1.19,
  -1.29,
  -1.36,
  -1.35
];
var A50_REAL_VOLUMES_48 = [
  0.25,
  1,
  0.49,
  0.47,
  0.4,
  0.61,
  0.14,
  0.14,
  0.14,
  0.19,
  0.51,
  0.32,
  0.39,
  0.65,
  1,
  0.23,
  0.22,
  0.17,
  0.14,
  0.14,
  0.14,
  0.14,
  0.14,
  0.14,
  0.14,
  0.14,
  0.14,
  0.14,
  0.14,
  0.14,
  0.14,
  0.14,
  0.16,
  0.14,
  0.14,
  0.14,
  0.14,
  0.14,
  0.14,
  0.14,
  0.14,
  0.14,
  0.14,
  0.14,
  0.14,
  0.14,
  0.14,
  1
];
function buildRealisticVolumes(points, seedOffset, flatMidStart = -1, flatMidEnd = -1) {
  return points.map((p, i) => {
    const u = i / Math.max(1, points.length - 1);
    const uShape = 0.34 + 0.56 * Math.pow(2 * u - 1, 2);
    const prev = points[i - 1] ?? p;
    const shockBoost = Math.min(0.45, Math.abs(p - prev) * 0.55);
    const wave = 0.08 * Math.sin(i * 1.37 + seedOffset);
    let val = Math.max(0.12, Math.min(1, uShape * 0.68 + shockBoost + wave));
    if (flatMidStart >= 0 && i >= flatMidStart && i <= flatMidEnd) {
      val *= 0.22;
    }
    return Number(val.toFixed(2));
  });
}
var INTEL_V2_DATA = {
  seriesTitle: "11.20 \u76D8\u524D\u98CE\u5411 \xB7 \u52A8\u6001\u7814\u5224\u7248",
  keyDayVideo: {
    memeTitle: "\u4ECA\u5929\u5F88\u5173\u952E",
    danmakuItems: [
      {
        text: "\u5468\u4E00\u558A\u5173\u952E \xB7 \u4ECA\u5929\u771F\u51B3\u6218!",
        color: "#FBBF24",
        y: 128,
        fontSize: 52,
        speed: 4.8,
        offset: 120,
        delay: 0
      },
      {
        text: "\u26A0\uFE0F \u7EB3\u6307 -5.28% \xB7 \u8D39\u534A -10.73%",
        color: "#F87171",
        y: 806,
        fontSize: 52,
        speed: 5.2,
        offset: 160,
        delay: 2
      },
      {
        text: "\u{1F4A5} \u9EC4\u91D1 -4.62% \xB7 \u5929\u7136\u6C14 +3.44%",
        color: "#38BDF8",
        y: 892,
        fontSize: 52,
        speed: 5,
        offset: 95,
        delay: 3
      },
      {
        text: "\u{1F30F} \u65E5\u7ECF -5.06% \xB7 \u97E9\u80A1 -5.21%",
        color: "#34D399",
        y: 978,
        fontSize: 52,
        speed: 4.6,
        offset: 195,
        delay: 4
      },
      {
        text: "\u{1F4CA} A50 \u6025\u63A2 -2.3% \u540E\u9707\u7A33 -1.35%",
        color: "#FEF3C7",
        y: 1802,
        fontSize: 54,
        speed: 5.1,
        offset: 88,
        delay: 5
      }
    ]
  },
  indicesBoard: {
    sectionLabel: "GLOBAL MARKETS \xB7 \u5B9E\u76D8\u65E5K\u4E0E\u5168\u5929\u771F\u5B9E\u5206\u65F6\u6838\u5BF9",
    usHeadline: "\u9694\u591C\u7EB3\u65AF\u8FBE\u514B\u4E0E\u8D39\u534A\u96C6\u4F53\u91CD\u632B",
    usReason: "\u65B0\u4E0A\u5E02 AI \u6982\u5FF5\u75B2\u8F6F\u53E0\u52A0\u9E70\u6D3E\u52A0\u606F\u9884\u671F\u5347\u6E29\uFF0C\u9AD8\u4F4D\u7B97\u529B\u82AF\u7247\u629B\u538B\u96C6\u4E2D\u91CA\u653E\u3002",
    usIndices: [
      {
        id: "nasdaq",
        name: "\u7EB3\u65AF\u8FBE\u514B IXIC",
        changePct: -5.28,
        color: "#38BDF8",
        dailyCandles: [
          { open: 24853.35, high: 24882.04, low: 24460.28, close: 24509.76 },
          { open: 24528.06, high: 24547.66, low: 23989.09, close: 24328.38 },
          { open: 24486.18, high: 24538.78, low: 24225.3, close: 24429.88 },
          { open: 24809.05, high: 24939.62, low: 23870.7, close: 23879.2 },
          { open: 23592.67, high: 23837.76, low: 22513.01, close: 22617.73 }
        ],
        points: NASDAQ_FULL_DAY_48,
        volumes: NASDAQ_REAL_VOLUMES_48
      },
      {
        id: "sox",
        name: "\u8D39\u57CE\u534A\u5BFC\u4F53 SOX",
        changePct: -10.73,
        color: "#2DD4BF",
        dailyCandles: [
          { open: 9685.03, high: 9818.76, low: 9587.11, close: 9610.65 },
          { open: 9698.26, high: 9745.95, low: 9295.02, close: 9642.88 },
          { open: 9788.63, high: 9828.19, low: 9493.93, close: 9652.8 },
          { open: 9938.33, high: 10109.88, low: 9412.19, close: 9419.72 },
          { open: 9160.8, high: 9204.42, low: 8342.21, close: 8408.59 }
        ],
        points: SOX_FULL_DAY_48,
        volumes: buildRealisticVolumes(SOX_FULL_DAY_48, 2.3)
      }
    ],
    asiaHeadline: "\u4E9A\u592A\u79D1\u6280\u6743\u91CD\u540C\u6B65\u4F4E\u5F00\u5355\u8FB9\u4E0B\u63A2",
    asiaReason: "\u53D7\u9694\u591C\u7F8E\u80A1\u534A\u5BFC\u4F53\u91CD\u632B\u4F20\u5BFC\uFF0C\u4E09\u661F\u3001SK\u6D77\u529B\u58EB\u53CA\u65E5\u672C\u79D1\u6280\u6743\u91CD\u4F4E\u5F00\u8D70\u4F4E\u3002",
    asiaIndices: [
      {
        id: "kospi",
        name: "\u97E9\u56FD KOSPI",
        changePct: -5.21,
        color: "#34D399",
        dailyCandles: [
          { open: 5305.4, high: 5327.99, low: 5069.83, close: 5100.5 },
          { open: 5008.09, high: 5084.06, low: 4957, close: 4968.48 },
          { open: 5098.82, high: 5133.14, low: 4943.17, close: 5067.44 },
          { open: 5090.04, high: 5137.89, low: 4963.61, close: 5137.89 },
          { open: 4928.51, high: 4971.31, low: 4831.69, close: 4869.96 }
        ],
        points: KOSPI_FULL_DAY_48,
        volumes: KOSPI_REAL_VOLUMES_48
      },
      {
        id: "nikkei",
        name: "\u65E5\u7ECF 225",
        changePct: -5.06,
        color: "#A78BFA",
        dailyCandles: [
          { open: 61348.21, high: 61389.35, low: 59630.51, close: 59662.02 },
          { open: 59295.8, high: 59369.14, low: 58691.11, close: 58860.43 },
          { open: 59007.4, high: 59630.95, low: 58279.26, close: 59024.28 },
          { open: 59025.19, high: 59660.61, low: 58750.53, close: 59444.21 },
          { open: 58551.56, high: 58707.48, low: 56436.65, close: 56436.65 }
        ],
        points: NIKKEI_FULL_DAY_48,
        volumes: buildRealisticVolumes(NIKKEI_FULL_DAY_48, 4.9, 19, 25)
      }
    ],
    commodityHeadline: "\u5927\u5B97\u5546\u54C1\u663E\u8457\u5F02\u52A8\uFF08WTI\u539F\u6CB9\u5E73\u76D8\u5DF2\u8FC7\u6EE4\uFF09",
    commodityReason: "\u7F8E\u80A1\u66B4\u8DCC\u5F15\u53D1\u9EC4\u91D1\u4FDD\u8BC1\u91D1\u629B\u538B\u6025\u8DCC -4.62%\uFF0C\u7EBD\u7EA6\u5929\u7136\u6C14\u5C3E\u76D8\u62C9\u5347 +3.44%\u3002",
    commodityCharts: {
      gold: {
        id: "gold",
        name: "COMEX \u9EC4\u91D1 GOLD",
        changePct: -4.62,
        color: "#34D399",
        dailyCandles: [
          { open: 3869.7, high: 3904.3, low: 3835.2, close: 3853 },
          { open: 3859.5, high: 3894, low: 3839.2, close: 3864.2 },
          { open: 3855.2, high: 3859.3, low: 3721.8, close: 3741.9 },
          { open: 3730.3, high: 3759.5, low: 3620.6, close: 3685.5 },
          { open: 3633.8, high: 3638.1, low: 3502.9, close: 3515.4 }
        ],
        points: GOLD_FULL_DAY_48,
        volumes: GOLD_REAL_VOLUMES_48
      },
      "nat-gas": {
        id: "nat-gas",
        name: "\u7EBD\u7EA6\u5929\u7136\u6C14 NG",
        changePct: 3.44,
        color: "#F87171",
        dailyCandles: [
          { open: 3.572, high: 3.572, low: 3.484, close: 3.498 },
          { open: 3.498, high: 3.636, low: 3.452, close: 3.579 },
          { open: 3.579, high: 3.803, low: 3.531, close: 3.776 },
          { open: 3.776, high: 3.808, low: 3.659, close: 3.664 },
          { open: 3.664, high: 3.793, low: 3.559, close: 3.79 }
        ],
        points: NG_FULL_DAY_48,
        volumes: buildRealisticVolumes(NG_FULL_DAY_48, 6.8)
      }
    },
    a50Hero: {
      id: "a50",
      name: "\u5BCC\u65F6\u4E2D\u56FD A50",
      changePct: -1.35,
      color: "#FBBF24",
      intradayShapeNote: "\u5206\u65F6\u72B6\u6001\uFF1A\u65E9\u76D8\u6025\u63A2 -2.30% \u89E6\u5E95\uFF0C\u968F\u540E\u7A84\u5E45\u9707\u8361\u56DE\u5347\u4F01\u7A33",
      dailyCandles: [
        { open: 12829, high: 12871, low: 12696, close: 12742 },
        { open: 12746, high: 12785, low: 12611, close: 12662 },
        { open: 12668, high: 12747, low: 12605, close: 12717 },
        { open: 12723, high: 12741, low: 12523, close: 12686 },
        { open: 12697, high: 12710, low: 12394, close: 12515.3 }
      ],
      points: A50_FULL_DAY_48,
      volumes: A50_REAL_VOLUMES_48
    }
  },
  markets: {
    headline: "\u5168\u7403\u5B9E\u76D8\u300C\u65E5K\u4E0E\u771F\u5B9E\u5206\u65F6\u5BF9\u7167\u300D",
    subline: "\u7F8E\u65E5\u97E9\u540C\u6B65\u8DCC\u8D85 5% \xB7 \u5BCC\u65F6 A50 \u6025\u63A2 -2.3% \u540E\u9707\u8361\u6536 -1.35%",
    sparklines: [
      {
        id: "sox",
        name: "\u8D39\u57CE\u534A\u5BFC\u4F53 SOX",
        shortCode: "\u9694\u591C\u6536\u76D8",
        priceText: "8,408",
        changePct: -10.73,
        color: "#2DD4BF",
        points: SOX_FULL_DAY_48,
        tag: "\u82AF\u7247\u91CD\u632B"
      },
      {
        id: "nasdaq",
        name: "\u7EB3\u65AF\u8FBE\u514B IXIC",
        shortCode: "\u9694\u591C\u6536\u76D8",
        priceText: "22,617",
        changePct: -5.28,
        color: "#38BDF8",
        points: NASDAQ_FULL_DAY_48,
        tag: "\u79D1\u6280\u629B\u552E"
      },
      {
        id: "kospi",
        name: "\u97E9\u56FD KOSPI",
        shortCode: "\u6536\u76D8",
        priceText: "4,869",
        changePct: -5.21,
        color: "#34D399",
        points: KOSPI_FULL_DAY_48,
        tag: "\u82AF\u7247\u62D6\u7D2F"
      },
      {
        id: "nikkei",
        name: "\u65E5\u7ECF 225",
        shortCode: "\u6536\u76D8",
        priceText: "56,436",
        changePct: -5.06,
        color: "#A78BFA",
        points: NIKKEI_FULL_DAY_48,
        tag: "\u8DCC\u903E3000\u70B9"
      },
      {
        id: "a50",
        name: "\u5BCC\u65F6\u4E2D\u56FD A50",
        shortCode: "\u671F\u8D27\u5168\u5929",
        priceText: "12,515",
        changePct: -1.35,
        color: "#FBBF24",
        highlight: true,
        points: A50_FULL_DAY_48,
        tag: "\u6025\u63A2\u540E\u4F01\u7A33"
      }
    ],
    a50Callout: "\u65E9\u76D8\u6025\u63A2 -2.30% \u540E\u7A84\u5E45\u9707\u8361\u56DE\u5347 \xB7 \u6536\u4E8E -1.35%",
    commodityWatchlist: [
      {
        id: "gold",
        region: "commodity",
        name: "COMEX \u9EC4\u91D1",
        code: "$3,515/oz",
        priceText: "$3,515",
        changePct: -4.62,
        note: "\u4FDD\u8BC1\u91D1\u6D41\u52A8\u6027\u53D8\u73B0\u629B\u538B \xB7 \u8DCC\u7834 $3,600"
      },
      {
        id: "nat-gas",
        region: "commodity",
        name: "\u7EBD\u7EA6\u5929\u7136\u6C14 NG",
        code: "$3.790/MMBtu",
        priceText: "$3.79",
        changePct: 3.44,
        note: "\u5148\u6291\u540E\u626C \xB7 \u5C3E\u76D8\u9006\u52BF\u62C9\u5347\u8D70\u5F3A"
      },
      {
        id: "crude-oil",
        region: "commodity",
        name: "WTI \u539F\u6CB9",
        code: "$83.41/bbl",
        priceText: "$83.41",
        changePct: 0.24,
        note: "\u5E73\u76D8\u65E0\u5F02\u52A8"
      }
    ]
  },
  event1Flow: {
    kicker: "01 \xB7 \u8D44\u91D1\u4E3A\u4EC0\u4E48\u7A81\u7136\u96C6\u4F53\u627F\u538B\uFF1F",
    bigHeadline: "\u72EC\u89D2\u517D\u62BD\u5E72\u6D41\u52A8\u6027",
    subTag: "Anthropic \u4E0A\u5E02\u8679\u5438 \xD7 \u9AD8\u4F30\u503C\u91CD\u5B9A\u4EF7\u538B\u529B",
    flows: [
      { from: "\u7F8E\u80A1\u9AD8\u4F4D\u79D1\u6280", pct: "-5.28% ~ -10.73%" },
      { from: "\u9AD8\u6D41\u52A8\u9EC4\u91D1\u76D8", pct: "-4.62% \u53D8\u73B0" },
      { from: "A \u80A1\u573A\u5916\u8D44\u91D1", pct: "1.31 \u4E07\u4EBF\u7F29\u91CF" }
    ],
    funnelLabel: "Anthropic IPO\n\u8D85\u7EA7\u5438\u91D1\u6F0F\u6597",
    ashareContext: "\u53E0\u52A0\u6628\u65E5 A \u80A1 68 \u5BB6\u8DCC\u505C\u4F59\u9707\uFF08\u4EC5 23 \u5BB6\u6DA8\u505C\uFF09",
    actionRule: "\u6D41\u52A8\u6027\u8679\u5438\u9636\u6BB5\u5B9C\u5148\u89C2\u5BDF\u524D 30 \u5206\u949F\u8D44\u91D1\u627F\u63A5 \xB7 \u504F\u9632\u5B88\u3001\u5FCC\u76F2\u76EE\u6284\u5E95"
  },
  event2Split: {
    kicker: "02 \xB7 \u79D1\u6280\u786C\u4EF6\u677F\u5757\u5982\u4F55\u5BA2\u89C2\u533A\u5206\uFF1F",
    headline: "\u4E2D\u671F\u7D27\u7F3A\u903B\u8F91 vs \u672A\u91CF\u4EA7\u6982\u5FF5\u98CE\u9669",
    leftFocus: {
      bigNumber: "2028 \u5E74\u4E2D",
      title: "\u5168\u7403 PCB \u786C\u77ED\u7F3A\u9884\u8B66",
      bullets: ["\u82F1\u4F1F\u8FBE Vera Rubin \u8FDB\u9A7B Azure", "\u524D\u671F AI \u786C\u4EF6\u83B7\u8D44\u91D1\u5173\u6CE8\uFF08\u5EB7\u76DB / \u4E2D\u4EAC\uFF09"]
    },
    rightFocus: {
      target: "\u4EAC\u84DD\u79D1\u6280\uFF082T2B\uFF09",
      warning: "\u516C\u544A\u9776\u6750\u5C1A\u672A\u91CF\u4EA7\n\u826F\u7387\u4E0E\u5151\u73B0\u5C1A\u5B58\u4E0D\u786E\u5B9A\u6027",
      stamp: "\u672A\u91CF\u4EA7 \xB7 \u9700\u5BA1\u614E"
    },
    objectiveTakeaway: "\u89C4\u5F8B\u603B\u7ED3\uFF1APCB \u7D27\u7F3A\u5177\u5907\u4E2D\u671F\u666F\u6C14\u652F\u6491\u53EF\u4FDD\u6301\u5173\u6CE8\uFF0C\u4F46\u5728\u5927\u76D8\u79D1\u6280\u627F\u538B\u73AF\u5883\u4E0B\u4E0D\u5B9C\u8FFD\u9AD8"
  },
  event3Portrait: {
    kicker: "03 \xB7 \u673A\u5668\u4EBA\u4EA7\u4E1A\u50AC\u5316\u65F6\u95F4\u8F74\u68B3\u7406",
    headline: "\u884C\u4E1A\u8282\u70B9\u5BC6\u96C6\uFF0C\u4F46\u7F29\u91CF\u671F\u5FCC\u8FFD\u4E00\u81F4",
    milestones: [
      { num: "1\u20132\u6708", desc: "Optimus\u300C\u8DB3\u591F\u771F\u5B9E\u300D\u6F14\u793A + \u8BBF\u6CAA\u9884\u671F" },
      { num: "11.25", desc: "\u5C0F\u9E4F\u79D1\u6280\u65E5 IRON \u4EBA\u5F62\u673A\u5668\u4EAE\u76F8" },
      { num: "12\u201318\u6708", desc: "\u805A\u7126\u5BB6\u52A1\u573A\u666F\uFF08\u5012\u5783\u573E / \u6D17\u7897 / \u6536\u7897\u789F\uFF09" }
    ],
    tacticalWord: "\u4EA7\u4E1A\u50AC\u5316\u8282\u70B9\u5BC6\u96C6\u53EF\u8DDF\u8E2A\uFF0C\u4F46\u7F29\u91CF\u535A\u5F08\u4E0B\u9AD8\u5F00\u4E00\u81F4\u6613\u5206\u6B67\uFF0C\u64CD\u4F5C\u5B9C\u504F\u4FDD\u5B88\u89C2\u5BDF\u3001\u4E0D\u5B9C\u8FFD\u9AD8"
  },
  summaryFinale: {
    title: "11.20 \u76D8\u524D\u5BA2\u89C2\u89C4\u5F8B\u68B3\u7406",
    bulls: [
      "PCB \u7D27\u7F3A\u5EF6\u81F3 2028\uFF08\u666F\u6C14\u5EA6\u53EF\u8DDF\u8E2A\uFF09",
      "11.25 \u5C0F\u9E4F + Optimus \u8282\u70B9\u50AC\u5316\u5BC6\u96C6",
      "\u957F\u946B 50 \u4EBF\u56DE\u8D2D + A50 \u6025\u63A2\u540E\u9707\u8361\u4F01\u7A33"
    ],
    bears: [
      "\u7F8E\u65E5\u97E9\u8DCC\u8D85 5%\uFF08\u7EB3\u6307 -5.28% / \u8D39\u534A -10.73%\uFF09",
      "\u6D41\u52A8\u6027\u6324\u5151 + COMEX \u9EC4\u91D1 -4.62%",
      "68 \u8DCC\u505C\u4F59\u9707 + \u672A\u91CF\u4EA7\u6982\u5FF5\u516C\u544A\u6F84\u6E05\u98CE\u9669"
    ],
    verdictHeadline: "\u5916\u56F4\u91CD\u632B\u53E0\u52A0\u7F29\u91CF \xB7 \u76D8\u524D\u5B9C\u504F\u8C28\u614E\u9632\u5B88",
    verdictAction: "PCB \u7B49\u7D27\u7F3A\u4E3B\u7EBF\u53EF\u8DDF\u8E2A\u89C2\u5BDF\uFF0C\u79D1\u6280\u627F\u538B\u4E0B\u4E0D\u5B9C\u8FFD\u9AD8",
    scenarioTimeLabels: ["09:30", "10:00", "11:30", "14:00", "15:00"],
    scenarioBase: [-1.35, -1.75],
    scenarioSteady: [-1.75, -0.95, -0.82, -0.75],
    scenarioWeak: [-1.75, -2.05, -2.25, -2.18]
  }
};

// src/video/intelV2/intelV2Timeline.ts
var INTEL_V2_CUT_FRAMES = [78, 498, 648, 798, 948];
var INTEL_V2_SHOTS = [
  {
    id: "v2-01-keyday-video",
    index: 1,
    startFrame: 0,
    endFrame: 77,
    startSec: 0,
    endSec: 2.6,
    kind: "v2_keyday_video_intro",
    title: "2.6\u79D2\u6781\u901F\u5F00\u5C4F\uFF1A\u300C\u4ECA\u5929\u5F88\u5173\u952E\u300D\u6CE2\u666E\u52A8\u6548 + \u7CBE\u70BC\u5927\u5B57\u5F39\u5E55 \u2192 \u5149\u5203\u6E05\u5C4F",
    subtitle: "\u5546\u52A1\u6025\u7535\u62AC\u8155\u770B\u8868\u5B9E\u62CD + 5\u9053 52\u201354px \u7CBE\u70BC\u6838\u5FC3\u6570\u636E\u5F39\u5E55 + \u62FC\u8D34\u70B8\u88C2\u300C\u4ECA\u5929\u5F88\u5173\u952E\u300D\u5E76\u6781\u901F\u6E05\u5C4F",
    editorialCraft: "\u96F6\u5E9F\u8BDD\u6781\u901F\u8FDB\u573A + \u5F39\u5E55\u77AC\u65F6\u9F50\u89C8\u5FEB\u6ED1 + \u7ACB\u4F53\u6CE2\u666E\u6807\u9898\u626B\u5149 + \u5149\u5203\u95ED\u5E55\u8F6C\u573A",
    focusGoal: "2.6 \u79D2\u5185\u5B8C\u6210\u5F3A\u7D27\u8FEB\u611F\u5438\u775B\u3001\u6838\u5FC3\u884C\u60C5\u901F\u89C8\u4E0E\u5E72\u51C0\u6E05\u5C4F\u8F6C\u573A\uFF0C\u4E0D\u8017\u8D39\u89C2\u4F17\u8010\u5FC3"
  },
  {
    id: "v2-02-indices-board",
    index: 2,
    startFrame: 78,
    endFrame: 497,
    startSec: 2.6,
    endSec: 16.6,
    kind: "v2_indices_board",
    title: "\u6309\u5F00\u76D8\u65F6\u5E8F\u62C6\u89E3\u5168\u7403\u5B9E\u76D8\u65E5 K \u4E0E\u5168\u5929\u771F\u5B9E\u5206\u65F6\uFF08+1\u79D2\u505C\u987F\u7248\uFF09",
    subtitle: "\u7F8E\u80A1(\u7EB3\u6307-5.28%/\u8D39\u534A-10.73%)\u21921\u79D2\u505C\u987F\u2192\u4E9A\u592A(\u65E5\u97E9)\u2192\u9EC4\u91D1\u5929\u7136\u6C14\u2192\u5BCC\u65F6A50\u6536\u5C3E\u591A\u505C1\u79D2",
    editorialCraft: "\u5B9E\u76D8\u9A8C\u8BC1\u65E5K\u4E0E5m\u5206\u65F6\u66F2\u7EBF + \u9010\u5B57\u6D88\u606F\u9762\u5F52\u56E0\u6253\u5B57\u673A + A50 \u5C55\u6BD5\u5145\u8DB3\u505C\u7559\u7A97",
    focusGoal: "100% \u5BF9\u9F50\u4EA4\u6613\u6240\u771F\u5B9E\u65E5K\u4E0E\u5206\u65F6\u8D70\u5411\uFF0C\u5BA2\u89C2\u5448\u73B0 A50 \u65E9\u76D8\u6025\u63A2 -2.30% \u540E\u9707\u8361\u4F01\u7A33\u72B6\u6001"
  },
  {
    id: "v2-03-funnel",
    index: 3,
    startFrame: 498,
    endFrame: 647,
    startSec: 16.6,
    endSec: 21.6,
    kind: "v2_liquidity_funnel",
    title: "Vox \u526A\u7EB8\u6D41\u5411\u56FE\uFF1AAnthropic \u767E\u4EBF\u62BD\u8840\u6F0F\u6597",
    subtitle: "\u65E0\u4EA4\u53C9\u591A\u8DEF\u7BAD\u5934\u6E05\u6670\u6307\u5411\u6F0F\u6597 \xD7 68\u5BB6\u8DCC\u505C\u4F59\u9707 \xD7 \u4FDD\u5B88\u89C2\u5BDF\u7A97\u53E3\u63D0\u793A",
    editorialCraft: "\u5206\u9053\u4E0D\u4EA4\u53C9\u8D1D\u585E\u5C14\u7BAD\u5934 + \u8367\u5149\u7B14\u91CD\u70B9\u63D0\u793A",
    focusGoal: "\u6E05\u6670\u5448\u73B0\u8D44\u91D1\u62BD\u8840\u65B9\u5411\uFF0C\u63D0\u793A\u76D8\u524D\u5148\u89C2\u671B\u524D 30 \u5206\u949F\u627F\u63A5\u3001\u5FCC\u76F2\u76EE\u6284\u5E95"
  },
  {
    id: "v2-04-spotlight",
    index: 4,
    startFrame: 648,
    endFrame: 797,
    startSec: 21.6,
    endSec: 26.6,
    kind: "v2_dual_spotlight",
    title: "\u53CC\u7126\u805A\u5149\u5207\u5206\uFF1A2028 PCB \u7D27\u7F3A vs \u4EAC\u84DD\u672A\u91CF\u4EA7",
    subtitle: "\u5148\u805A\u7126\u5DE6\u4FA7\u957F\u5468\u671F\u786C\u7F3A\u53E3 \u2192 \u518D\u5207\u53F3\u4FA7\u672A\u91CF\u4EA7\u5BA1\u614E\u6807\u8BC6",
    editorialCraft: "Focus-and-Dim \u5C40\u90E8\u538B\u6697\u5207\u5206 + \u7269\u7406\u5BA1\u614E\u5370\u7AE0",
    focusGoal: "\u5BA2\u89C2\u89C4\u5F8B\uFF1APCB \u7D27\u7F3A\u903B\u8F91\u53EF\u8DDF\u8E2A\uFF0C\u4F46\u5728\u79D1\u6280\u627F\u538B\u73AF\u5883\u4E0B\u4E0D\u5B9C\u76F2\u76EE\u8FFD\u9AD8"
  },
  {
    id: "v2-05-robot",
    index: 5,
    startFrame: 798,
    endFrame: 947,
    startSec: 26.6,
    endSec: 31.6,
    kind: "v2_robot_countdown",
    title: "\u771F\u9A6C\u65AF\u514B\u8096\u50CF\u65F6\u95F4\u8F74\uFF1A1\u20132\u6708 / 11.25 / 12\u201318\u6708",
    subtitle: "\u771F\u4EBA\u8096\u50CF\u53C2\u7167\u751F\u6210\u53A8\u623F\u540C\u6846 \xD7 \u60AC\u6D6E\u65F6\u95F4\u8282\u70B9 \xD7 \u7F29\u91CF\u9AD8\u5F00\u4E00\u81F4\u8C28\u9632\u5206\u6B67",
    editorialCraft: "\u771F\u4EBA\u8096\u50CF\u53C2\u8003\u7EA7\u89C6\u89C9 + \u53BB\u6846\u5316\u60AC\u6D6E\u65F6\u95F4\u6761 + \u4FDD\u5B88\u8282\u594F\u63D0\u793A\u6A2A\u5E45",
    focusGoal: "\u7406\u6E05\u4EA7\u4E1A\u50AC\u5316\u5148\u540E\u987A\u5E8F\uFF0C\u5F3A\u8C03\u7F29\u91CF\u73AF\u5883\u5B9C\u504F\u89C2\u5BDF\u3001\u4E0D\u5B9C\u76F2\u4ECE\u4E00\u81F4\u9AD8\u70B9"
  },
  {
    id: "v2-06-verdict",
    index: 6,
    startFrame: 948,
    endFrame: 1187,
    startSec: 31.6,
    endSec: 39.6,
    kind: "v2_forecast_verdict",
    title: "\u5BA2\u89C2\u89C4\u5F8B\u603B\u89C8 \xD7 10:00 \u5206\u5316\u53CC\u60C5\u666F\u63A8\u6F14",
    subtitle: "\u5229\u597D\u4E0E\u627F\u538B\u5BA2\u89C2\u5BF9\u7167 \xD7 \u5F3A\u627F\u63A5/\u5F31\u9707\u8361\u53CC\u60C5\u666F\u5206\u652F\uFF08\u4E0D\u4F5C\u4E3B\u89C2\u6DA8\u8DCC\u65AD\u8A00\uFF09",
    editorialCraft: "10:00 \u91CF\u80FD\u89C2\u5BDF\u7A97\u53CC\u8DEF\u5F84\u5206\u53C9\u56FE + \u96F6\u906E\u6321\u6807\u6CE8",
    focusGoal: "\u5BA2\u89C2\u603B\u7ED3\u5E02\u573A\u591A\u7A7A\u56E0\u7D20\u4E0E\u4E24\u79CD\u6F14\u5316\u60C5\u666F\uFF0C\u5B88\u4F4F\u5BA1\u614E\u4FDD\u5B88\u7684\u7814\u5224\u8FB9\u754C"
  }
];

// src/video/intelV2/synthIntelV2Audio.ts
function synthesizeIntelV2TrackPcm(sampleRate = 44100, durationSec = INTEL_V2_SPEC.durationSec) {
  const totalSamples = Math.floor(sampleRate * durationSec);
  const left = new Float32Array(totalSamples);
  const right = new Float32Array(totalSamples);
  const bpm = INTEL_V2_SPEC.bpm;
  const beatDur = 60 / bpm;
  const chords = [
    [220, 261.63, 329.63, 440],
    // Am
    [174.61, 220, 261.63, 349.23],
    // Fmaj7
    [196, 246.94, 293.66, 392],
    // G
    [261.63, 329.63, 392, 493.88]
    // Cmaj7
  ];
  const bassRoots = [55, 43.65, 49, 65.41];
  const fps = INTEL_V2_SPEC.fps;
  const shot1 = INTEL_V2_SHOTS[0];
  const shot2 = INTEL_V2_SHOTS[1];
  const shot4 = INTEL_V2_SHOTS[3];
  const cutTimes = INTEL_V2_CUT_FRAMES.map((f) => f / fps);
  const memeImpactSec = (shot1.startFrame + 8) / fps;
  const s2Base = shot2.startFrame;
  const typeWindows = [
    [(s2Base + SHOT2_PART_TIMING.usTypeStart) / fps, (s2Base + SHOT2_PART_TIMING.usTypeEnd) / fps],
    [(s2Base + SHOT2_PART_TIMING.asiaTypeStart) / fps, (s2Base + SHOT2_PART_TIMING.asiaTypeEnd) / fps],
    [(s2Base + SHOT2_PART_TIMING.commodityTypeStart) / fps, (s2Base + SHOT2_PART_TIMING.commodityTypeEnd) / fps],
    [(s2Base + SHOT2_PART_TIMING.a50NoteStart) / fps, (s2Base + SHOT2_PART_TIMING.a50NoteEnd) / fps]
  ];
  const cardPopTimes = [
    (s2Base + SHOT2_PART_TIMING.usStart + 4) / fps,
    (s2Base + SHOT2_PART_TIMING.asiaStart + 2) / fps,
    (s2Base + SHOT2_PART_TIMING.commodityStart + 2) / fps,
    (s2Base + SHOT2_PART_TIMING.a50Start + 4) / fps
  ];
  const spotlightSnapSec = (shot4.startFrame + 70) / fps;
  const stampThudSec = (shot4.startFrame + 90) / fps;
  let lfsr = 1821285621;
  const nextNoise = () => {
    lfsr ^= lfsr << 13;
    lfsr ^= lfsr >>> 17;
    lfsr ^= lfsr << 5;
    return (lfsr >>> 0) / 4294967296 * 2 - 1;
  };
  let lp = 0;
  for (let i = 0; i < totalSamples; i++) {
    const t = i / sampleRate;
    let masterEnv = 1;
    if (t < 0.04) masterEnv = t / 0.04;
    if (t > durationSec - 0.7) masterEnv = Math.max(0, (durationSec - t) / 0.7);
    const beatFloat = t / beatDur;
    const beatIndex = Math.floor(beatFloat);
    const beatPhase = (beatFloat - beatIndex) * beatDur;
    const barIndex = Math.floor(beatIndex / 4);
    const sixteenthFloat = beatFloat * 4;
    const sixteenthIdx = Math.floor(sixteenthFloat);
    const sixteenthPhase = (sixteenthFloat - sixteenthIdx) * (beatDur * 0.25);
    const n = nextNoise();
    lp = lp * 0.75 + n * 0.25;
    let kick = 0;
    if (beatPhase < 0.13) {
      const kEnv = Math.exp(-beatPhase * 28);
      const kFreq = 50 + 95 * Math.exp(-beatPhase * 42);
      kick = Math.sin(2 * Math.PI * kFreq * beatPhase) * kEnv * 0.35;
    }
    let dataTick = 0;
    const inTypeWindow = typeWindows.some(([ws, we]) => t >= ws && t <= we);
    if (inTypeWindow && sixteenthPhase < 0.015) {
      dataTick = Math.sin(2 * Math.PI * (1280 + sixteenthIdx % 4 * 210) * sixteenthPhase) * Math.exp(-sixteenthPhase * 190) * 0.075;
    }
    const chord = chords[barIndex % chords.length];
    const eighthFloat = beatFloat * 2;
    const eighthIdx = Math.floor(eighthFloat);
    const eighthPhase = (eighthFloat - eighthIdx) * (beatDur * 0.5);
    const note = chord[eighthIdx % chord.length];
    const pluck = (Math.sin(2 * Math.PI * note * t) * 0.7 + Math.sin(4 * Math.PI * note * t) * 0.16) * Math.exp(-eighthPhase * 6.5) * 0.17;
    const pan = (eighthIdx % 4 - 1.5) * 0.22;
    const bassFreq = bassRoots[barIndex % bassRoots.length];
    const bass = Math.sin(2 * Math.PI * bassFreq * t) * Math.exp(-beatPhase * 4.2) * 0.24;
    let sfx = 0;
    const dMeme = t - memeImpactSec;
    if (dMeme >= 0 && dMeme < 0.34) {
      sfx += Math.sin(2 * Math.PI * (165 * Math.exp(-dMeme * 14) + 48) * dMeme) * Math.exp(-dMeme * 12) * 0.48;
      sfx += lp * Math.exp(-dMeme * 18) * 0.14;
    }
    for (let p = 0; p < cardPopTimes.length; p++) {
      const dp = t - cardPopTimes[p];
      if (dp >= 0 && dp < 0.18) {
        sfx += Math.sin(2 * Math.PI * (440 + p * 85) * dp) * Math.exp(-dp * 22) * 0.14;
      }
    }
    const dl = t - spotlightSnapSec;
    if (dl >= 0 && dl < 0.09) {
      sfx += ((n - lp) * 0.25 + Math.sin(2 * Math.PI * 980 * dl) * 0.2) * Math.exp(-dl * 45);
    }
    const dt = t - stampThudSec;
    if (dt >= 0 && dt < 0.22) {
      sfx += (Math.sin(2 * Math.PI * 76 * dt) * 0.6 + lp * 0.35) * Math.exp(-dt * 22);
    }
    for (let c = 0; c < cutTimes.length; c++) {
      const dc = t - cutTimes[c];
      if (dc >= -0.04 && dc <= 0.22) {
        const env = dc < 0 ? (dc + 0.04) / 0.04 : Math.exp(-dc * 12);
        sfx += lp * env * 0.2;
      }
    }
    const mixL = (kick + dataTick + pluck * (1 - pan) + bass + sfx) * masterEnv;
    const mixR = (kick + dataTick + pluck * (1 + pan) + bass + sfx) * masterEnv;
    left[i] = Math.tanh(mixL * 0.92);
    right[i] = Math.tanh(mixR * 0.92);
  }
  return { sampleRate, left, right };
}

// src/video/engine/timeline.ts
var DEFAULT_MARKET_BOARD_TIMING = {
  usStart: 0,
  usHeadlineFrame: 16,
  usTypeStart: 26,
  usTypeEnd: 86,
  asiaStart: 116,
  asiaTypeStart: 134,
  asiaTypeEnd: 188,
  commodityStart: 214,
  commodityTypeStart: 232,
  commodityTypeEnd: 284,
  a50Start: 302,
  a50NoteStart: 332,
  a50NoteEnd: 364
};
function resolveMarketBoardTiming(partial) {
  return {
    ...DEFAULT_MARKET_BOARD_TIMING,
    ...partial ?? {}
  };
}
function compileEpisodeTimeline(episode) {
  const fps = episode.spec.fps || 30;
  let cursor = 0;
  const shots = [];
  const cutFrames = [];
  episode.scenes.forEach((scene, idx) => {
    const dur = Math.max(1, Math.round(scene.durationFrames));
    const startFrame = cursor;
    const endFrame = cursor + dur - 1;
    if (idx > 0) {
      cutFrames.push(startFrame);
    }
    shots.push({
      id: scene.id,
      index: idx + 1,
      kind: scene.kind,
      startFrame,
      endFrame,
      durationFrames: dur,
      startSec: Number((startFrame / fps).toFixed(3)),
      endSec: Number(((endFrame + 1) / fps).toFixed(3)),
      title: scene.title,
      subtitle: scene.subtitle,
      editorialCraft: scene.editorialCraft,
      focusGoal: scene.focusGoal,
      scene
    });
    cursor += dur;
  });
  const totalFrames = Math.max(1, cursor);
  return {
    episodeId: episode.id,
    fps,
    width: episode.spec.width,
    height: episode.spec.height,
    bpm: episode.spec.bpm,
    totalFrames,
    durationSec: Number((totalFrames / fps).toFixed(3)),
    cutFrames,
    shots
  };
}
function getHookExitState(localF, durationFrames = 78) {
  const shift = Math.max(0, durationFrames - 78);
  const step = (start, dur) => {
    const s = start + shift;
    if (localF <= s) return 0;
    return Math.max(0, Math.min(1, (localF - s) / dur));
  };
  return {
    danmakuExit: step(55, 7),
    badgeExit: step(58, 6),
    headlineExit: step(60, 7),
    videoClose: step(64, 10),
    isCleared: localF >= durationFrames - 3
  };
}
function selectAnomalousCommodities(items, thresholdPct = 2.5) {
  return items.filter((item) => Math.abs(item.changePct) >= thresholdPct);
}
function sliceTypewriterText(text, localF, startF, endF) {
  const chars = Array.from(text);
  if (localF < startF) {
    return { visible: "", done: false, typing: false };
  }
  if (localF >= endF) {
    return { visible: text, done: true, typing: false };
  }
  const t = Math.max(0, Math.min(1, (localF - startF) / Math.max(1, endF - startF)));
  const count = Math.max(1, Math.floor(t * chars.length));
  return {
    visible: chars.slice(0, count).join(""),
    done: count >= chars.length,
    typing: count < chars.length
  };
}
function getCardEnterProgress(localFrame, enterFrame, durationFrames = 16) {
  if (durationFrames <= 0) return localFrame >= enterFrame ? 1 : 0;
  return Math.max(0, Math.min(1, (localFrame - enterFrame) / durationFrames));
}

// src/video/engine/audioSynth.ts
function synthesizeEpisodeAudioPcm(episode, sampleRate = 44100) {
  if (episode.audio?.mood === "cinema_impact") {
    return synthesizeCinemaImpactAudioPcm(episode, sampleRate);
  }
  if (episode.audio) {
    return synthesizeStudioV3AudioPcm(episode, sampleRate);
  }
  return synthesizeLegacyEpisodeAudioPcm(episode, sampleRate);
}
function synthesizeLegacyEpisodeAudioPcm(episode, sampleRate = 44100) {
  const tl = compileEpisodeTimeline(episode);
  const durationSec = tl.durationSec;
  const totalSamples = Math.floor(sampleRate * durationSec);
  const left = new Float32Array(totalSamples);
  const right = new Float32Array(totalSamples);
  const bpm = tl.bpm || 112;
  const beatDur = 60 / bpm;
  const fps = tl.fps || 30;
  const chords = [
    [220, 261.63, 329.63, 440],
    // Am
    [174.61, 220, 261.63, 349.23],
    // Fmaj7
    [196, 246.94, 293.66, 392],
    // G
    [261.63, 329.63, 392, 493.88]
    // Cmaj7
  ];
  const bassRoots = [55, 43.65, 49, 65.41];
  const cutTimes = tl.cutFrames.map((f) => f / fps);
  const memeImpactSecs = [];
  const typeWindows = [];
  const cardPopTimes = [];
  const spotlightSnapSecs = [];
  const stampThudSecs = [];
  for (const shot of tl.shots) {
    if (shot.scene.kind === "hook_live_video") {
      memeImpactSecs.push((shot.startFrame + 8) / fps);
    } else if (shot.scene.kind === "market_chrono_board") {
      const timing = resolveMarketBoardTiming(shot.scene.data.timing);
      const base = shot.startFrame;
      typeWindows.push(
        [(base + timing.usTypeStart) / fps, (base + timing.usTypeEnd) / fps],
        [(base + timing.asiaTypeStart) / fps, (base + timing.asiaTypeEnd) / fps],
        [(base + timing.commodityTypeStart) / fps, (base + timing.commodityTypeEnd) / fps],
        [(base + timing.a50NoteStart) / fps, (base + timing.a50NoteEnd) / fps]
      );
      cardPopTimes.push(
        { t: (base + timing.usStart + 4) / fps, pitchIdx: 0 },
        { t: (base + timing.asiaStart + 2) / fps, pitchIdx: 1 },
        { t: (base + timing.commodityStart + 2) / fps, pitchIdx: 2 },
        { t: (base + timing.a50Start + 4) / fps, pitchIdx: 3 }
      );
    } else if (shot.scene.kind === "event_dual_spotlight") {
      const switchF = shot.scene.data.switchFrame ?? 70;
      const stampF = shot.scene.data.stampFrame ?? 90;
      spotlightSnapSecs.push((shot.startFrame + switchF) / fps);
      stampThudSecs.push((shot.startFrame + stampF) / fps);
    } else if (shot.scene.kind === "animated_poster_stage") {
      shot.scene.data.beats.forEach((beat, bIdx) => {
        const beatAbsSec = (shot.startFrame + beat.enterFrame) / fps;
        if (beat.sfx === "snap") {
          spotlightSnapSecs.push(beatAbsSec);
        } else if (beat.sfx === "stamp") {
          spotlightSnapSecs.push(beatAbsSec);
          stampThudSecs.push((shot.startFrame + beat.enterFrame + 6) / fps);
        } else {
          cardPopTimes.push({ t: beatAbsSec, pitchIdx: bIdx % 4 });
        }
        if (beat.stampText && beat.sfx !== "stamp") {
          stampThudSecs.push((shot.startFrame + beat.enterFrame + 6) / fps);
        }
      });
    }
  }
  let lfsr = 1821285621;
  const nextNoise = () => {
    lfsr ^= lfsr << 13;
    lfsr ^= lfsr >>> 17;
    lfsr ^= lfsr << 5;
    return (lfsr >>> 0) / 4294967296 * 2 - 1;
  };
  let lp = 0;
  for (let i = 0; i < totalSamples; i++) {
    const t = i / sampleRate;
    let masterEnv = 1;
    if (t < 0.04) masterEnv = t / 0.04;
    if (t > durationSec - 0.7) masterEnv = Math.max(0, (durationSec - t) / 0.7);
    const beatFloat = t / beatDur;
    const beatIndex = Math.floor(beatFloat);
    const beatPhase = (beatFloat - beatIndex) * beatDur;
    const barIndex = Math.floor(beatIndex / 4);
    const sixteenthFloat = beatFloat * 4;
    const sixteenthIdx = Math.floor(sixteenthFloat);
    const sixteenthPhase = (sixteenthFloat - sixteenthIdx) * (beatDur * 0.25);
    const n = nextNoise();
    lp = lp * 0.75 + n * 0.25;
    let kick = 0;
    if (beatPhase < 0.13) {
      const kEnv = Math.exp(-beatPhase * 28);
      const kFreq = 50 + 95 * Math.exp(-beatPhase * 42);
      kick = Math.sin(2 * Math.PI * kFreq * beatPhase) * kEnv * 0.35;
    }
    let dataTick = 0;
    const inTypeWindow = typeWindows.some(([ws, we]) => t >= ws && t <= we);
    if (inTypeWindow && sixteenthPhase < 0.015) {
      dataTick = Math.sin(2 * Math.PI * (1280 + sixteenthIdx % 4 * 210) * sixteenthPhase) * Math.exp(-sixteenthPhase * 190) * 0.075;
    }
    const chord = chords[barIndex % chords.length];
    const eighthFloat = beatFloat * 2;
    const eighthIdx = Math.floor(eighthFloat);
    const eighthPhase = (eighthFloat - eighthIdx) * (beatDur * 0.5);
    const note = chord[eighthIdx % chord.length];
    const pluck = (Math.sin(2 * Math.PI * note * t) * 0.7 + Math.sin(4 * Math.PI * note * t) * 0.16) * Math.exp(-eighthPhase * 6.5) * 0.17;
    const pan = (eighthIdx % 4 - 1.5) * 0.22;
    const bassFreq = bassRoots[barIndex % bassRoots.length];
    const bass = Math.sin(2 * Math.PI * bassFreq * t) * Math.exp(-beatPhase * 4.2) * 0.24;
    let sfx = 0;
    for (let m = 0; m < memeImpactSecs.length; m++) {
      const dMeme = t - memeImpactSecs[m];
      if (dMeme >= 0 && dMeme < 0.34) {
        sfx += Math.sin(2 * Math.PI * (165 * Math.exp(-dMeme * 14) + 48) * dMeme) * Math.exp(-dMeme * 12) * 0.48;
        sfx += lp * Math.exp(-dMeme * 18) * 0.14;
      }
    }
    for (let p = 0; p < cardPopTimes.length; p++) {
      const dp = t - cardPopTimes[p].t;
      if (dp >= 0 && dp < 0.18) {
        sfx += Math.sin(2 * Math.PI * (440 + cardPopTimes[p].pitchIdx * 85) * dp) * Math.exp(-dp * 22) * 0.14;
      }
    }
    for (let s = 0; s < spotlightSnapSecs.length; s++) {
      const dl = t - spotlightSnapSecs[s];
      if (dl >= 0 && dl < 0.09) {
        sfx += ((n - lp) * 0.25 + Math.sin(2 * Math.PI * 980 * dl) * 0.2) * Math.exp(-dl * 45);
      }
    }
    for (let s = 0; s < stampThudSecs.length; s++) {
      const dt = t - stampThudSecs[s];
      if (dt >= 0 && dt < 0.22) {
        sfx += (Math.sin(2 * Math.PI * 76 * dt) * 0.6 + lp * 0.35) * Math.exp(-dt * 22);
      }
    }
    for (let c = 0; c < cutTimes.length; c++) {
      const dc = t - cutTimes[c];
      if (dc >= -0.04 && dc <= 0.22) {
        const env = dc < 0 ? (dc + 0.04) / 0.04 : Math.exp(-dc * 12);
        sfx += lp * env * 0.2;
      }
    }
    const mixL = (kick + dataTick + pluck * (1 - pan) + bass + sfx) * masterEnv;
    const mixR = (kick + dataTick + pluck * (1 + pan) + bass + sfx) * masterEnv;
    left[i] = Math.tanh(mixL * 0.92);
    right[i] = Math.tanh(mixR * 0.92);
  }
  return { sampleRate, left, right };
}
var STUDIO_MOODS = {
  editorial_lofi: {
    // Warm Bloomberg/Financial-Times Rhodes jazz-electronic progression (Dm9 - Bbmaj7 - Gm9 - A7sus4)
    chords: [
      [293.66, 349.23, 440, 523.25],
      [233.08, 293.66, 349.23, 440],
      [196, 233.08, 293.66, 349.23],
      [220, 293.66, 329.63, 392]
    ],
    bassRoots: [73.42, 58.27, 49, 55],
    padGain: 0.14,
    hatGain: 0.055,
    kickGain: 0.28
  },
  tense_pulse: {
    // Minor urgent pulse (Cm9 - Abmaj7 - Fm9 - Gsus4)
    chords: [
      [261.63, 311.13, 392, 466.16],
      [207.65, 261.63, 311.13, 392],
      [174.61, 207.65, 261.63, 311.13],
      [196, 261.63, 293.66, 349.23]
    ],
    bassRoots: [65.41, 51.91, 43.65, 49],
    padGain: 0.12,
    hatGain: 0.07,
    kickGain: 0.34
  },
  catalyst_drive: {
    // Uplifting futuristic tech progression (Em9 - Cmaj7 - Dadd9 - Bm7)
    chords: [
      [329.63, 392, 493.88, 587.33],
      [261.63, 329.63, 392, 493.88],
      [293.66, 369.99, 440, 587.33],
      [246.94, 293.66, 369.99, 440]
    ],
    bassRoots: [82.41, 65.41, 73.42, 61.74],
    padGain: 0.15,
    hatGain: 0.065,
    kickGain: 0.31
  },
  cinema_impact: {
    // High-energy cinematic broadcast progression (Dm - Bb - C - A)
    chords: [
      [293.66, 349.23, 440, 587.33],
      [233.08, 293.66, 349.23, 466.16],
      [261.63, 329.63, 392, 523.25],
      [220, 277.18, 329.63, 440]
    ],
    bassRoots: [73.42, 58.27, 65.41, 55],
    padGain: 0.2,
    hatGain: 0.1,
    kickGain: 0.44
  }
};
function synthesizeCinemaImpactAudioPcm(episode, sampleRate = 44100) {
  const tl = compileEpisodeTimeline(episode);
  const durationSec = tl.durationSec;
  const totalSamples = Math.floor(sampleRate * durationSec);
  const left = new Float32Array(totalSamples);
  const right = new Float32Array(totalSamples);
  const bpm = tl.bpm || 122;
  const beatDur = 60 / bpm;
  const fps = tl.fps || 30;
  const enableAudioLogo = episode.audio?.audioLogo !== false;
  const chords = [
    [293.66, 349.23, 440, 587.33],
    [233.08, 293.66, 349.23, 466.16],
    [261.63, 329.63, 392, 523.25],
    [220, 277.18, 329.63, 440]
  ];
  const bassRoots = [73.42, 58.27, 65.41, 55];
  const cutTimes = tl.cutFrames.map((f) => f / fps);
  const impactSlams = [];
  const whooshEvents = [];
  const chimeEvents = [];
  const typeWindows = [];
  const rocketRumbles = [];
  const shotRanges = [];
  for (const shot of tl.shots) {
    const base = shot.startFrame;
    const sStart = shot.startSec;
    const sEnd = shot.endSec;
    if (shot.scene.kind === "hook_live_video") {
      shotRanges.push({ start: sStart, end: sEnd, energy: 1.2, fullDrums: true });
      if (shot.scene.data.hookStyle === "v4_reversal_cut") {
        const cutF = shot.scene.data.reversalConfig?.cutFrame ?? 37;
        impactSlams.push(
          { t: (base + 2) / fps, gain: 0.46 },
          { t: (base + cutF) / fps, gain: 0.68 }
        );
        whooshEvents.push(
          { t: (base + cutF - 2) / fps, pitch: 1180 },
          { t: (base + shot.durationFrames - 8) / fps, pitch: 920 }
        );
        chimeEvents.push(
          { t: (base + cutF + 2) / fps, freq: 783.99, gain: 0.24 },
          { t: (base + cutF + 6) / fps, freq: 1046.5, gain: 0.24 }
        );
      } else {
        impactSlams.push({ t: (base + 7) / fps, gain: 0.62 });
        if (shot.scene.data.memeCard) {
          const mf = base + shot.scene.data.memeCard.enterFrame;
          chimeEvents.push(
            { t: mf / fps, freq: 783.99, gain: 0.22 },
            { t: (mf + 3) / fps, freq: 1046.5, gain: 0.2 }
          );
        }
        whooshEvents.push({ t: (base + shot.durationFrames - 10) / fps, pitch: 900 });
      }
    } else if (shot.scene.kind === "market_chrono_board") {
      shotRanges.push({ start: sStart, end: sEnd, energy: 0.96, fullDrums: true });
      const timing = resolveMarketBoardTiming(shot.scene.data.timing);
      if (!shot.scene.data.safeInset) {
        typeWindows.push(
          [(base + timing.usTypeStart) / fps, (base + timing.usTypeEnd) / fps],
          [(base + timing.asiaTypeStart) / fps, (base + timing.asiaTypeEnd) / fps],
          [(base + timing.commodityTypeStart) / fps, (base + timing.commodityTypeEnd) / fps],
          [(base + timing.a50NoteStart) / fps, (base + timing.a50NoteEnd) / fps]
        );
      }
      chimeEvents.push(
        { t: (base + timing.usStart + 3) / fps, freq: 523.25, gain: 0.16 },
        { t: (base + timing.asiaStart + 2) / fps, freq: 587.33, gain: 0.16 },
        { t: (base + timing.commodityStart + 2) / fps, freq: 659.25, gain: 0.15 },
        { t: (base + timing.a50Start + 3) / fps, freq: 783.99, gain: 0.2 }
      );
      impactSlams.push({ t: (base + timing.a50Start) / fps, gain: 0.42 });
    } else if (shot.scene.kind === "animated_poster_stage") {
      const style = shot.scene.data.presentationStyle;
      shotRanges.push({ start: sStart, end: sEnd, energy: 1.14, fullDrums: true });
      if (style === "v4_slice_inflation") {
        whooshEvents.push(
          { t: (base + 40) / fps, pitch: 760 },
          { t: (base + 108) / fps, pitch: 640 }
        );
        impactSlams.push(
          { t: (base + 8) / fps, gain: 0.52 },
          { t: (base + 126) / fps, gain: 0.56 }
        );
        chimeEvents.push(
          { t: (base + 48) / fps, freq: 698.46, gain: 0.2 },
          { t: (base + 118) / fps, freq: 523.25, gain: 0.18 },
          { t: (base + 126) / fps, freq: 466.16, gain: 0.19 },
          { t: (base + 134) / fps, freq: 440, gain: 0.19 },
          { t: (base + 142) / fps, freq: 392, gain: 0.22 }
        );
      } else if (style === "v4_slice_compute") {
        whooshEvents.push(
          { t: (base + 4) / fps, pitch: 1180 },
          { t: (base + 46) / fps, pitch: 1420 }
        );
        impactSlams.push(
          { t: (base + 48) / fps, gain: 0.54 },
          { t: (base + 116) / fps, gain: 0.66 }
        );
        chimeEvents.push(
          { t: (base + 120) / fps, freq: 587.33, gain: 0.2 },
          { t: (base + 126) / fps, freq: 880, gain: 0.22 }
        );
      } else if (style === "v4_slice_aerospace") {
        rocketRumbles.push([sStart, (base + 34) / fps]);
        whooshEvents.push(
          { t: (base + 46) / fps, pitch: 880 },
          { t: (base + 120) / fps, pitch: 980 }
        );
        impactSlams.push(
          { t: (base + 6) / fps, gain: 0.48 },
          { t: (base + 54) / fps, gain: 0.44 }
        );
        const relayNotes = [587.33, 659.25, 783.99, 880, 1174.66];
        relayNotes.forEach((f, idx) => {
          chimeEvents.push({ t: (base + 124 + idx * 9) / fps, freq: f, gain: 0.23 });
        });
      } else {
        shot.scene.data.beats.forEach((b, idx) => {
          chimeEvents.push({ t: (base + b.enterFrame) / fps, freq: 523.25 + idx * 80, gain: 0.16 });
        });
      }
    } else if (shot.scene.kind === "text_summary_board") {
      shotRanges.push({ start: sStart, end: sEnd, energy: 0.85, fullDrums: true });
      whooshEvents.push({ t: (base + 1) / fps, pitch: 820 });
      chimeEvents.push(
        { t: (base + 4) / fps, freq: 587.33, gain: 0.18 },
        { t: (base + 9) / fps, freq: 880, gain: 0.2 }
      );
    } else {
      shotRanges.push({ start: sStart, end: sEnd, energy: 1, fullDrums: true });
    }
  }
  let lfsr = 1941558303;
  const nextNoise = () => {
    lfsr ^= lfsr << 13;
    lfsr ^= lfsr >>> 17;
    lfsr ^= lfsr << 5;
    return (lfsr >>> 0) / 4294967296 * 2 - 1;
  };
  let lp = 0;
  let hpPrev = 0;
  for (let i = 0; i < totalSamples; i++) {
    const t = i / sampleRate;
    let masterEnv = 1;
    if (t < 0.025) masterEnv = t / 0.025;
    if (t > durationSec - 0.75) masterEnv = Math.max(0, (durationSec - t) / 0.75);
    let sceneEnergy = 1;
    for (let s = 0; s < shotRanges.length; s++) {
      if (t >= shotRanges[s].start && t < shotRanges[s].end) {
        sceneEnergy = shotRanges[s].energy;
        break;
      }
    }
    let breathDuck = 1;
    for (let c = 0; c < cutTimes.length; c++) {
      const dc = cutTimes[c] - t;
      if (dc > 0 && dc < 0.045) {
        breathDuck = Math.min(breathDuck, 0.28 + dc / 0.045 * 0.72);
      }
    }
    const beatFloat = t / beatDur;
    const beatIndex = Math.floor(beatFloat);
    const beatPhase = (beatFloat - beatIndex) * beatDur;
    const barIndex = Math.floor(beatIndex / 4);
    const beatInBar = beatIndex % 4;
    const barPhase = (beatFloat - barIndex * 4) * beatDur;
    const eighthFloat = beatFloat * 2;
    const eighthIdx = Math.floor(eighthFloat);
    const eighthPhase = (eighthFloat - eighthIdx) * (beatDur * 0.5);
    const sixteenthFloat = beatFloat * 4;
    const sixteenthIdx = Math.floor(sixteenthFloat);
    const sixteenthPhase = (sixteenthFloat - sixteenthIdx) * (beatDur * 0.25);
    const n = nextNoise();
    lp = lp * 0.8 + n * 0.2;
    const hp = n - hpPrev * 0.9;
    hpPrev = n;
    const sidechain = 0.42 + 0.58 * Math.min(1, beatPhase / 0.14);
    let kick = 0;
    if (beatPhase < 0.16) {
      const kEnv = Math.exp(-beatPhase * 22);
      const kFreq = 48 + 145 * Math.exp(-beatPhase * 48);
      const click = beatPhase < 8e-3 ? (1 - beatPhase / 8e-3) * 0.26 : 0;
      kick = (Math.sin(2 * Math.PI * kFreq * beatPhase) * kEnv * 0.46 + click) * sceneEnergy;
    }
    let snareL = 0;
    let snareR = 0;
    if ((beatInBar === 1 || beatInBar === 3) && beatPhase < 0.13) {
      const sEnv = Math.exp(-beatPhase * 26);
      const body = Math.sin(2 * Math.PI * 195 * beatPhase) * Math.exp(-beatPhase * 38) * 0.22;
      const snap = hp * sEnv * 0.24;
      snareL = (body + snap * 1.06) * sceneEnergy;
      snareR = (body + snap * 0.94) * sceneEnergy;
    }
    let hat = 0;
    const isOffEighth = sixteenthIdx % 4 === 2;
    const hatAccent = isOffEighth ? 1 : sixteenthIdx % 2 === 1 ? 0.48 : 0.25;
    if (sixteenthPhase < 0.042) {
      hat = hp * Math.exp(-sixteenthPhase * (isOffEighth ? 55 : 95)) * 0.11 * hatAccent * sceneEnergy;
    }
    const rootFreq = bassRoots[barIndex % bassRoots.length];
    const bassFreq = eighthIdx % 2 === 1 ? rootFreq * 2 : rootFreq;
    const bassEnv = Math.exp(-eighthPhase * 5.2);
    const bassWave = Math.sin(2 * Math.PI * bassFreq * t) * 0.72 + Math.sin(4 * Math.PI * bassFreq * t) * 0.22 + Math.sin(6 * Math.PI * bassFreq * t) * 0.08;
    const bass = bassWave * bassEnv * sidechain * 0.34 * sceneEnergy;
    const chord = chords[barIndex % chords.length];
    const stab1Env = Math.min(1, barPhase / 0.015) * Math.exp(-barPhase * 1.55);
    const pushPhase = barPhase - beatDur * 2.5;
    const stab2Env = pushPhase >= 0 ? Math.min(1, pushPhase / 0.012) * Math.exp(-pushPhase * 3.8) * 0.65 : 0;
    const stabEnv = (stab1Env + stab2Env) * sidechain;
    let synthL = 0;
    let synthR = 0;
    if (stabEnv > 5e-3) {
      for (let c = 0; c < chord.length; c++) {
        const f = chord[c];
        const vL = Math.sin(2 * Math.PI * (f * 0.996) * t) * 0.65 + Math.sin(4 * Math.PI * (f * 0.996) * t) * 0.22 + Math.sin(6 * Math.PI * (f * 0.996) * t) * 0.1;
        const vR = Math.sin(2 * Math.PI * (f * 1.004) * t) * 0.65 + Math.sin(4 * Math.PI * (f * 1.004) * t) * 0.22 + Math.sin(6 * Math.PI * (f * 1.004) * t) * 0.1;
        synthL += vL;
        synthR += vR;
      }
      synthL *= 0.068 * stabEnv * sceneEnergy;
      synthR *= 0.068 * stabEnv * sceneEnergy;
    }
    const arpFreq = chord[sixteenthIdx * 3 % chord.length] * (sixteenthIdx % 8 === 7 ? 2 : 1);
    const arpTone = (Math.sin(2 * Math.PI * arpFreq * t) * 0.72 + Math.sin(4 * Math.PI * arpFreq * t) * 0.24) * Math.exp(-sixteenthPhase * 15) * 0.085 * sidechain * sceneEnergy;
    const arpPan = (sixteenthIdx % 4 - 1.5) * 0.34;
    let logoL = 0;
    let logoR = 0;
    if (enableAudioLogo && t < 0.55) {
      const notes = [
        { onset: 0.01, freq: 587.33, pan: -0.3 },
        { onset: 0.11, freq: 880, pan: 0 },
        { onset: 0.21, freq: 1174.66, pan: 0.3 }
      ];
      for (const ln of notes) {
        const dt = t - ln.onset;
        if (dt >= 0 && dt < 0.34) {
          const env = Math.min(1, dt / 6e-3) * Math.exp(-dt * 10);
          const tone = (Math.sin(2 * Math.PI * ln.freq * dt) * 0.75 + Math.sin(2 * Math.PI * ln.freq * 2 * dt) * 0.25) * env * 0.2;
          logoL += tone * (1 - ln.pan);
          logoR += tone * (1 + ln.pan);
        }
      }
    }
    let dataTick = 0;
    const inTypeWindow = typeWindows.some(([ws, we]) => t >= ws && t <= we);
    if (inTypeWindow && sixteenthPhase < 0.012) {
      dataTick = Math.sin(2 * Math.PI * (1520 + sixteenthIdx % 4 * 200) * sixteenthPhase) * Math.exp(-sixteenthPhase * 210) * 0.058;
    }
    let sfxL = 0;
    let sfxR = 0;
    for (let m = 0; m < impactSlams.length; m++) {
      const dm = t - impactSlams[m].t;
      if (dm >= 0 && dm < 0.42) {
        const subBoom = Math.sin(2 * Math.PI * (185 * Math.exp(-dm * 16) + 42) * dm) * Math.exp(-dm * 9.5) * impactSlams[m].gain;
        const crunch = (lp * 0.4 + hp * 0.2) * Math.exp(-dm * 18) * impactSlams[m].gain;
        sfxL += subBoom + crunch;
        sfxR += subBoom + crunch * 0.92;
      }
    }
    for (let w = 0; w < whooshEvents.length; w++) {
      const dw = t - whooshEvents[w].t;
      if (dw >= -0.06 && dw <= 0.24) {
        const env = dw < 0 ? (dw + 0.06) / 0.06 : Math.exp(-dw * 12);
        const sweep = Math.sin(2 * Math.PI * (whooshEvents[w].pitch * Math.exp(-Math.max(0, dw) * 7)) * dw);
        const val = (lp * 0.55 + hp * 0.3 + sweep * 0.14) * env * 0.26;
        sfxL += val * 1.08;
        sfxR += val * 0.92;
      }
    }
    for (let c = 0; c < chimeEvents.length; c++) {
      const dc = t - chimeEvents[c].t;
      if (dc >= 0 && dc < 0.24) {
        const tone = (Math.sin(2 * Math.PI * chimeEvents[c].freq * dc) * 0.72 + Math.sin(2 * Math.PI * chimeEvents[c].freq * 2 * dc) * 0.24) * Math.exp(-dc * 14) * chimeEvents[c].gain;
        const pan = (c % 3 - 1) * 0.25;
        sfxL += tone * (1 - pan);
        sfxR += tone * (1 + pan);
      }
    }
    for (let r = 0; r < rocketRumbles.length; r++) {
      const [rs, re] = rocketRumbles[r];
      if (t >= rs && t <= re) {
        const rp = (t - rs) / Math.max(0.05, re - rs);
        const rumble = (lp * 0.7 + Math.sin(2 * Math.PI * (54 + rp * 26) * t) * 0.35) * Math.sin(rp * Math.PI) * 0.26;
        sfxL += rumble;
        sfxR += rumble;
      }
    }
    for (let c = 0; c < cutTimes.length; c++) {
      const dc = t - cutTimes[c];
      if (dc >= -0.04 && dc <= 0.22) {
        const env = dc < 0 ? (dc + 0.04) / 0.04 : Math.exp(-dc * 12);
        const wsh = (lp * 0.65 + hp * 0.35) * env * 0.24;
        sfxL += wsh;
        sfxR += wsh;
      }
    }
    const bedL = (kick + snareL + hat + bass + synthL + arpTone * (1 - arpPan)) * breathDuck;
    const bedR = (kick + snareR + hat + bass + synthR + arpTone * (1 + arpPan)) * breathDuck;
    const mixL = (bedL + dataTick + logoL + sfxL) * masterEnv;
    const mixR = (bedR + dataTick + logoR + sfxR) * masterEnv;
    left[i] = Math.tanh(mixL * 1.15);
    right[i] = Math.tanh(mixR * 1.15);
  }
  return { sampleRate, left, right };
}
function synthesizeStudioV3AudioPcm(episode, sampleRate = 44100) {
  const tl = compileEpisodeTimeline(episode);
  const durationSec = tl.durationSec;
  const totalSamples = Math.floor(sampleRate * durationSec);
  const left = new Float32Array(totalSamples);
  const right = new Float32Array(totalSamples);
  const mood = episode.audio?.mood ?? "editorial_lofi";
  const profile = STUDIO_MOODS[mood] ?? STUDIO_MOODS.editorial_lofi;
  const enableAudioLogo = episode.audio?.audioLogo !== false;
  const bpm = tl.bpm || 108;
  const beatDur = 60 / bpm;
  const fps = tl.fps || 30;
  const cutTimes = tl.cutFrames.map((f) => f / fps);
  const impactTimes = [];
  const chimeEvents = [];
  const stampThudTimes = [];
  const typeWindows = [];
  const shotRanges = [];
  for (const shot of tl.shots) {
    const sStart = shot.startSec;
    const sEnd = shot.endSec;
    const base = shot.startFrame;
    if (shot.scene.kind === "v3_conflict_hook") {
      shotRanges.push({ start: sStart, end: sEnd, energy: 1.05 });
      impactTimes.push((base + 10) / fps);
      chimeEvents.push(
        { t: (base + 18) / fps, freq: 587.33 },
        { t: (base + 26) / fps, freq: 659.25 },
        { t: (base + 34) / fps, freq: 783.99 }
      );
    } else if (shot.scene.kind === "v3_market_pulse") {
      shotRanges.push({ start: sStart, end: sEnd, energy: 0.92 });
      chimeEvents.push(
        { t: (base + 4) / fps, freq: 440 },
        { t: (base + 12) / fps, freq: 523.25 },
        { t: (base + 76) / fps, freq: 493.88 },
        { t: (base + 132) / fps, freq: 587.33 }
      );
      typeWindows.push(
        [(base + 22) / fps, (base + 62) / fps],
        [(base + 92) / fps, (base + 130) / fps]
      );
    } else if (shot.scene.kind === "v3_ashare_anchor") {
      shotRanges.push({ start: sStart, end: sEnd, energy: 0.95 });
      chimeEvents.push(
        { t: (base + 4) / fps, freq: 523.25 },
        { t: (base + 50) / fps, freq: 587.33 },
        { t: (base + 60) / fps, freq: 659.25 },
        { t: (base + 70) / fps, freq: 783.99 },
        { t: (base + 114) / fps, freq: 880 }
      );
      typeWindows.push([(base + 26) / fps, (base + 66) / fps]);
    } else if (shot.scene.kind === "v3_editorial_story") {
      const variant = shot.scene.data.variant;
      shotRanges.push({
        start: sStart,
        end: sEnd,
        energy: variant === "catalyst_chain" ? 1 : 0.88
      });
      chimeEvents.push({ t: (base + 10) / fps, freq: 523.25 });
      if (variant === "macro_gauge") {
        chimeEvents.push({ t: (base + 58) / fps, freq: 659.25 });
      } else if (variant === "vs_split_cards") {
        impactTimes.push((base + 52) / fps);
        stampThudTimes.push((base + 120) / fps);
      } else if (variant === "catalyst_chain") {
        const scale = [523.25, 587.33, 659.25, 783.99, 880];
        scale.forEach((f, idx) => {
          chimeEvents.push({ t: (base + 76 + idx * 10) / fps, freq: f });
        });
      }
    } else if (shot.scene.kind === "v3_action_cheatsheet") {
      shotRanges.push({ start: sStart, end: sEnd, energy: 0.86 });
      chimeEvents.push(
        { t: (base + 32) / fps, freq: 587.33 },
        { t: (base + 76) / fps, freq: 659.25 },
        { t: (base + 86) / fps, freq: 783.99 },
        { t: (base + 100) / fps, freq: 880 },
        { t: (base + 114) / fps, freq: 1046.5 }
      );
    } else {
      shotRanges.push({ start: sStart, end: sEnd, energy: 0.9 });
    }
  }
  let lfsr = 1369961371;
  const nextNoise = () => {
    lfsr ^= lfsr << 13;
    lfsr ^= lfsr >>> 17;
    lfsr ^= lfsr << 5;
    return (lfsr >>> 0) / 4294967296 * 2 - 1;
  };
  let lp = 0;
  let hpPrev = 0;
  for (let i = 0; i < totalSamples; i++) {
    const t = i / sampleRate;
    let masterEnv = 1;
    if (t < 0.03) masterEnv = t / 0.03;
    if (t > durationSec - 0.85) masterEnv = Math.max(0, (durationSec - t) / 0.85);
    let sceneEnergy = 0.9;
    for (let s = 0; s < shotRanges.length; s++) {
      if (t >= shotRanges[s].start && t < shotRanges[s].end) {
        sceneEnergy = shotRanges[s].energy;
        break;
      }
    }
    let breathDuck = 1;
    for (let c = 0; c < cutTimes.length; c++) {
      const dc = cutTimes[c] - t;
      if (dc > 0 && dc < 0.05) {
        breathDuck = Math.min(breathDuck, 0.35 + dc / 0.05 * 0.65);
      }
    }
    for (let s = 0; s < stampThudTimes.length; s++) {
      const ds = stampThudTimes[s] - t;
      if (ds > 0 && ds < 0.06) {
        breathDuck = Math.min(breathDuck, 0.25 + ds / 0.06 * 0.75);
      }
    }
    const beatFloat = t / beatDur;
    const beatIndex = Math.floor(beatFloat);
    const beatPhase = (beatFloat - beatIndex) * beatDur;
    const barIndex = Math.floor(beatIndex / 4);
    const beatInBar = beatIndex % 4;
    const sixteenthFloat = beatFloat * 4;
    const sixteenthIdx = Math.floor(sixteenthFloat);
    const sixteenthPhase = (sixteenthFloat - sixteenthIdx) * (beatDur * 0.25);
    const eighthFloat = beatFloat * 2;
    const eighthIdx = Math.floor(eighthFloat);
    const eighthPhase = (eighthFloat - eighthIdx) * (beatDur * 0.5);
    const n = nextNoise();
    lp = lp * 0.82 + n * 0.18;
    const hp = n - hpPrev * 0.88;
    hpPrev = n;
    const chord = profile.chords[barIndex % profile.chords.length];
    const barPhase = (beatFloat - barIndex * 4) * beatDur;
    const padEnv = Math.min(1, barPhase / 0.04) * Math.exp(-barPhase * 0.72);
    let padL = 0;
    let padR = 0;
    for (let c = 0; c < chord.length; c++) {
      const f = chord[c];
      const v = (Math.sin(2 * Math.PI * f * t) * 0.76 + Math.sin(2 * Math.PI * f * 2 * t) * 0.16 * Math.exp(-barPhase * 2.2)) * padEnv;
      const spread = (c / (chord.length - 1) - 0.5) * 0.45;
      padL += v * (0.5 - spread);
      padR += v * (0.5 + spread);
    }
    padL *= profile.padGain * sceneEnergy;
    padR *= profile.padGain * sceneEnergy;
    const pluckFreq = chord[eighthIdx * 3 % chord.length];
    const pluck = (Math.sin(2 * Math.PI * pluckFreq * t) * 0.75 + Math.sin(2 * Math.PI * pluckFreq * 2 * t) * 0.14) * Math.exp(-eighthPhase * 8.5) * 0.085 * sceneEnergy;
    const pluckPan = (eighthIdx % 4 - 1.5) * 0.24;
    let kick = 0;
    const isKickBeat = beatInBar === 0 || beatInBar === 2;
    if (isKickBeat && beatPhase < 0.15) {
      const kEnv = Math.exp(-beatPhase * 26);
      const kFreq = 46 + 108 * Math.exp(-beatPhase * 45);
      kick = Math.sin(2 * Math.PI * kFreq * beatPhase) * kEnv * profile.kickGain * sceneEnergy;
    }
    let rim = 0;
    if ((beatInBar === 1 || beatInBar === 3) && beatPhase < 0.08) {
      rim = (hp * 0.45 + Math.sin(2 * Math.PI * 340 * beatPhase) * 0.35) * Math.exp(-beatPhase * 46) * 0.11;
    }
    let hat = 0;
    if (eighthIdx % 2 === 1 && eighthPhase < 0.045) {
      hat = hp * Math.exp(-eighthPhase * 75) * profile.hatGain * sceneEnergy;
    }
    const bassFreq = profile.bassRoots[barIndex % profile.bassRoots.length];
    const bass = (Math.sin(2 * Math.PI * bassFreq * t) * 0.8 + Math.sin(2 * Math.PI * bassFreq * 2 * t) * 0.15) * Math.exp(-beatPhase * 3.4) * 0.22 * sceneEnergy;
    let dataTick = 0;
    const inTypeWindow = typeWindows.some(([ws, we]) => t >= ws && t <= we);
    if (inTypeWindow && sixteenthPhase < 0.012) {
      dataTick = Math.sin(2 * Math.PI * (1420 + sixteenthIdx % 4 * 180) * sixteenthPhase) * Math.exp(-sixteenthPhase * 220) * 0.042;
    }
    let logoL = 0;
    let logoR = 0;
    if (enableAudioLogo && t < 0.65) {
      const notes = [
        { onset: 0.02, freq: 587.33, pan: -0.25 },
        { onset: 0.14, freq: 880, pan: 0 },
        { onset: 0.26, freq: 1174.66, pan: 0.25 }
      ];
      for (const ln of notes) {
        const dt = t - ln.onset;
        if (dt >= 0 && dt < 0.38) {
          const env = Math.min(1, dt / 8e-3) * Math.exp(-dt * 9.5);
          const tone = (Math.sin(2 * Math.PI * ln.freq * dt) * 0.78 + Math.sin(2 * Math.PI * ln.freq * 2 * dt) * 0.22) * env * 0.18;
          logoL += tone * (1 - ln.pan);
          logoR += tone * (1 + ln.pan);
        }
      }
    }
    let sfx = 0;
    for (let m = 0; m < impactTimes.length; m++) {
      const dm = t - impactTimes[m];
      if (dm >= 0 && dm < 0.36) {
        sfx += Math.sin(2 * Math.PI * (150 * Math.exp(-dm * 14) + 46) * dm) * Math.exp(-dm * 11) * 0.42;
        sfx += lp * Math.exp(-dm * 18) * 0.12;
      }
    }
    for (let c = 0; c < chimeEvents.length; c++) {
      const dc = t - chimeEvents[c].t;
      if (dc >= 0 && dc < 0.2) {
        sfx += (Math.sin(2 * Math.PI * chimeEvents[c].freq * dc) * 0.8 + Math.sin(2 * Math.PI * chimeEvents[c].freq * 2 * dc) * 0.2) * Math.exp(-dc * 18) * 0.11;
      }
    }
    for (let s = 0; s < stampThudTimes.length; s++) {
      const ds = t - stampThudTimes[s];
      if (ds >= 0 && ds < 0.25) {
        sfx += (Math.sin(2 * Math.PI * (110 * Math.exp(-ds * 18) + 52) * ds) * 0.56 + lp * 0.32) * Math.exp(-ds * 18);
      }
    }
    for (let c = 0; c < cutTimes.length; c++) {
      const dc = t - cutTimes[c];
      if (dc >= -0.05 && dc <= 0.2) {
        const env = dc < 0 ? (dc + 0.05) / 0.05 : Math.exp(-dc * 13);
        sfx += (lp * 0.7 + hp * 0.25) * env * 0.16;
      }
    }
    const bedL = (padL + kick + rim + hat + bass + pluck * (1 - pluckPan)) * breathDuck;
    const bedR = (padR + kick + rim + hat + bass + pluck * (1 + pluckPan)) * breathDuck;
    const mixL = (bedL + dataTick + logoL + sfx) * masterEnv;
    const mixR = (bedR + dataTick + logoR + sfx) * masterEnv;
    left[i] = Math.tanh(mixL * 0.92);
    right[i] = Math.tanh(mixR * 0.92);
  }
  return { sampleRate, left, right };
}
function decodeWavToMonoFloat32(wavBytes) {
  const view = new DataView(wavBytes.buffer, wavBytes.byteOffset, wavBytes.byteLength);
  if (wavBytes.byteLength < 44) {
    throw new Error("Invalid WAV buffer: too short");
  }
  let offset = 12;
  let sampleRate = 24e3;
  let numChannels = 1;
  let bitsPerSample = 16;
  let dataOffset = -1;
  let dataSize = 0;
  while (offset + 8 <= wavBytes.byteLength) {
    const chunkId = String.fromCharCode(
      wavBytes[offset],
      wavBytes[offset + 1],
      wavBytes[offset + 2],
      wavBytes[offset + 3]
    );
    const chunkSize = view.getUint32(offset + 4, true);
    const bodyStart = offset + 8;
    if (chunkId === "fmt " && chunkSize >= 16) {
      numChannels = view.getUint16(bodyStart + 2, true);
      sampleRate = view.getUint32(bodyStart + 4, true);
      bitsPerSample = view.getUint16(bodyStart + 14, true);
    } else if (chunkId === "data") {
      dataOffset = bodyStart;
      dataSize = Math.min(chunkSize, wavBytes.byteLength - bodyStart);
      break;
    }
    offset = bodyStart + chunkSize + chunkSize % 2;
  }
  if (dataOffset < 0 || bitsPerSample !== 16) {
    throw new Error(`Unsupported WAV format (bits=${bitsPerSample}, dataOffset=${dataOffset})`);
  }
  const bytesPerFrame = numChannels * 2;
  const frameCount = Math.floor(dataSize / bytesPerFrame);
  const samples = new Float32Array(frameCount);
  for (let i = 0; i < frameCount; i++) {
    let sum = 0;
    for (let ch = 0; ch < numChannels; ch++) {
      const sampleIdx = dataOffset + i * bytesPerFrame + ch * 2;
      sum += view.getInt16(sampleIdx, true) / 32768;
    }
    samples[i] = sum / numChannels;
  }
  return { sampleRate, samples };
}
function encodeMonoWav(samples, sampleRate) {
  const numSamples = samples.length;
  const dataBytes = numSamples * 2;
  const buf = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buf);
  const writeStr = (off2, s) => {
    for (let i = 0; i < s.length; i++) view.setUint8(off2 + i, s.charCodeAt(i));
  };
  writeStr(0, "RIFF");
  view.setUint32(4, 36 + dataBytes, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, "data");
  view.setUint32(40, dataBytes, true);
  let off = 44;
  for (let i = 0; i < numSamples; i++) {
    const v = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(off, v < 0 ? v * 32768 : v * 32767, true);
    off += 2;
  }
  return new Uint8Array(buf);
}
function mixVoiceoverIntoStereoPcm(bgm, voiceMono, voiceSampleRate, duckingDb = -13) {
  const outLen = bgm.left.length;
  const outL = new Float32Array(outLen);
  const outR = new Float32Array(outLen);
  const ratio = voiceSampleRate / bgm.sampleRate;
  const resampledVoice = new Float32Array(outLen);
  for (let i = 0; i < outLen; i++) {
    const srcPos = i * ratio;
    const idx = Math.floor(srcPos);
    if (idx >= voiceMono.length) break;
    const frac = srcPos - idx;
    const s0 = voiceMono[idx];
    const s1 = idx + 1 < voiceMono.length ? voiceMono[idx + 1] : s0;
    resampledVoice[i] = s0 + (s1 - s0) * frac;
  }
  const minGain = Math.pow(10, Math.min(-3, duckingDb) / 20);
  const attackCoeff = Math.exp(-1 / (bgm.sampleRate * 0.035));
  const releaseCoeff = Math.exp(-1 / (bgm.sampleRate * 0.24));
  let env = 0;
  let duckGain = 1;
  for (let i = 0; i < outLen; i++) {
    const absV = Math.abs(resampledVoice[i]);
    env = absV > env ? env * 0.92 + absV * 0.08 : env * 0.996 + absV * 4e-3;
    const speaking = env > 0.015;
    const targetGain = speaking ? minGain : 1;
    const coeff = targetGain < duckGain ? attackCoeff : releaseCoeff;
    duckGain = targetGain + (duckGain - targetGain) * coeff;
    const voiceBoost = resampledVoice[i] * 1.08;
    outL[i] = Math.tanh(bgm.left[i] * duckGain + voiceBoost);
    outR[i] = Math.tanh(bgm.right[i] * duckGain + voiceBoost);
  }
  return {
    sampleRate: bgm.sampleRate,
    left: outL,
    right: outR
  };
}

// src/server/mobileTunnel.ts
import fs from "fs";
import os from "os";
import path from "path";
import { spawn, spawnSync } from "child_process";
var CLOUDFLARED_RELEASE_URL = "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64";
var TRYCLOUDFLARE_RE = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/i;
var MobileTunnelManager = class {
  constructor() {
    this.proc = null;
    this.status = "idle";
    this.url = null;
    this.verified = false;
    this.statusCode = 0;
    this.error = null;
    this.startedAt = null;
    this.startPromise = null;
    this.registered = false;
    this.port = 3e3;
    this.exitHookInstalled = false;
  }
  getSnapshot() {
    return {
      status: this.status,
      url: this.url,
      verified: this.verified,
      statusCode: this.statusCode,
      error: this.error,
      startedAt: this.startedAt,
      provider: "cloudflare_quick_tunnel"
    };
  }
  installExitHooks() {
    if (this.exitHookInstalled) return;
    this.exitHookInstalled = true;
    const cleanup = () => {
      this.killProcessOnly();
    };
    process.once("exit", cleanup);
    process.once("SIGINT", () => {
      cleanup();
      process.exit(0);
    });
    process.once("SIGTERM", () => {
      cleanup();
      process.exit(0);
    });
  }
  killProcessOnly() {
    if (this.proc) {
      try {
        this.proc.kill("SIGTERM");
      } catch {
      }
      this.proc = null;
    }
  }
  stop() {
    this.killProcessOnly();
    this.status = "idle";
    this.url = null;
    this.verified = false;
    this.statusCode = 0;
    this.error = null;
    this.startedAt = null;
    this.registered = false;
    this.startPromise = null;
    return this.getSnapshot();
  }
  probeBinary(candidate) {
    try {
      const res = spawnSync(candidate, ["--version"], {
        stdio: "ignore",
        timeout: 4e3
      });
      return !res.error && res.status === 0;
    } catch {
      return false;
    }
  }
  async ensureCloudflaredBinary() {
    const cachedBin = path.join(os.tmpdir(), "quantreel-cloudflared");
    const preDownloaded = "/tmp/cf_bin/cloudflared";
    const candidates = [
      process.env.CLOUDFLARED_PATH?.trim(),
      cachedBin,
      preDownloaded,
      "cloudflared",
      "/usr/local/bin/cloudflared",
      "/usr/bin/cloudflared"
    ].filter((c) => Boolean(c));
    for (const candidate of candidates) {
      if (this.probeBinary(candidate)) {
        return candidate;
      }
    }
    if (process.platform !== "linux" || process.arch !== "x64") {
      throw new Error(
        `\u5F53\u524D\u7CFB\u7EDF (${process.platform}/${process.arch}) \u672A\u9884\u88C5 cloudflared\uFF0C\u8BF7\u624B\u52A8\u5B89\u88C5\u6216\u586B\u5199\u81EA\u5B9A\u4E49\u516C\u7F51\u57DF\u540D\u3002`
      );
    }
    const tmpDownload = `${cachedBin}.${Date.now()}.tmp`;
    const res = await fetch(CLOUDFLARED_RELEASE_URL, { redirect: "follow" });
    if (!res.ok) {
      throw new Error(`\u4E0B\u8F7D cloudflared \u5931\u8D25 (HTTP ${res.status})`);
    }
    const buf = Buffer.from(await res.arrayBuffer());
    fs.writeFileSync(tmpDownload, buf, { mode: 493 });
    fs.renameSync(tmpDownload, cachedBin);
    fs.chmodSync(cachedBin, 493);
    if (!this.probeBinary(cachedBin)) {
      throw new Error("\u4E0B\u8F7D\u7684 cloudflared \u53EF\u6267\u884C\u6587\u4EF6\u6821\u9A8C\u5931\u8D25");
    }
    return cachedBin;
  }
  async verifyPublicUrl(targetUrl) {
    await new Promise((r) => setTimeout(r, 2500));
    for (let attempt = 0; attempt < 10; attempt++) {
      if (!this.proc || this.url !== targetUrl) {
        return { ok: false, statusCode: 0 };
      }
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5e3);
      try {
        const res = await fetch(`${targetUrl}/api/health`, {
          method: "GET",
          redirect: "manual",
          signal: controller.signal
        });
        if (res.status === 200) {
          return { ok: true, statusCode: 200 };
        }
        if (attempt === 9) {
          return { ok: false, statusCode: res.status };
        }
      } catch {
      } finally {
        clearTimeout(timer);
      }
      await new Promise((r) => setTimeout(r, 1500));
    }
    return { ok: false, statusCode: 0 };
  }
  async start(port, force = false) {
    this.port = port;
    this.installExitHooks();
    if (!force) {
      if (this.status === "ready" && this.proc && this.url) {
        return this.getSnapshot();
      }
      if (this.startPromise) {
        return this.startPromise;
      }
    } else {
      this.stop();
    }
    this.status = "starting";
    this.error = null;
    this.verified = false;
    this.statusCode = 0;
    this.registered = false;
    const run = (async () => {
      try {
        const binary = await this.ensureCloudflaredBinary();
        const child = spawn(
          binary,
          [
            "tunnel",
            "--no-autoupdate",
            "--protocol",
            "http2",
            "--url",
            `http://127.0.0.1:${port}`
          ],
          {
            stdio: ["ignore", "pipe", "pipe"]
          }
        );
        this.proc = child;
        this.startedAt = Date.now();
        let issuedUrl = null;
        await new Promise((resolve, reject) => {
          let settled = false;
          const finishOk = () => {
            if (settled) return;
            settled = true;
            clearTimeout(timeout);
            resolve();
          };
          const finishErr = (msg) => {
            if (settled) return;
            settled = true;
            clearTimeout(timeout);
            reject(new Error(msg));
          };
          const timeout = setTimeout(() => {
            if (issuedUrl) {
              finishOk();
            } else {
              finishErr("\u5EFA\u7ACB\u514D\u8D39\u516C\u7F51\u901A\u9053\u8D85\u65F6\uFF0825\u79D2\uFF09\uFF0C\u8BF7\u70B9\u51FB\u5237\u65B0\u91CD\u8BD5");
            }
          }, 25e3);
          const handleLogChunk = (chunk) => {
            const text = chunk.toString("utf8");
            if (!issuedUrl) {
              const m = TRYCLOUDFLARE_RE.exec(text);
              if (m) {
                issuedUrl = m[0];
                this.url = issuedUrl;
              }
            }
            if (text.includes("Registered tunnel connection")) {
              this.registered = true;
              if (issuedUrl) {
                finishOk();
              }
            }
          };
          child.stdout?.on("data", handleLogChunk);
          child.stderr?.on("data", handleLogChunk);
          child.once("error", (err) => {
            finishErr(`\u542F\u52A8\u516C\u7F51\u901A\u9053\u5931\u8D25: ${err.message}`);
          });
          child.once("exit", (code, signal) => {
            if (this.proc === child) {
              this.proc = null;
              if (!settled) {
                finishErr(
                  `\u516C\u7F51\u901A\u9053\u8FDB\u7A0B\u63D0\u524D\u9000\u51FA (code=${code ?? "null"}, signal=${signal ?? "null"})`
                );
              } else if (this.status === "ready") {
                this.status = "error";
                this.verified = false;
                this.error = "\u516C\u7F51\u901A\u9053\u5DF2\u65AD\u5F00\uFF0C\u70B9\u51FB\u300C\u5237\u65B0\u901A\u9053\u300D\u53EF\u7ACB\u523B\u91CD\u8FDE";
              }
            }
          });
        });
        if (!issuedUrl || this.proc !== child) {
          throw new Error("\u672A\u80FD\u83B7\u53D6\u514D\u8D39\u516C\u7F51\u9884\u89C8\u57DF\u540D");
        }
        const verify = await this.verifyPublicUrl(issuedUrl);
        if (this.proc !== child) {
          return this.getSnapshot();
        }
        this.statusCode = verify.statusCode;
        this.verified = verify.ok;
        this.status = "ready";
        if (!verify.ok) {
          this.error = "\u516C\u7F51\u57DF\u540D\u5DF2\u5206\u914D\uFF0CDNS \u4ECD\u5728\u540C\u6B65\u4E2D\uFF0C\u51E0\u79D2\u540E\u53EF\u81EA\u52A8\u751F\u6548";
        }
        console.log(
          `[MobileTunnel] Free public preview ready: ${issuedUrl} (verified=${verify.ok}, http=${verify.statusCode})`
        );
        return this.getSnapshot();
      } catch (err) {
        this.killProcessOnly();
        this.status = "error";
        this.url = null;
        this.verified = false;
        this.statusCode = 0;
        this.error = err instanceof Error ? err.message : "\u514D\u8D39\u516C\u7F51\u901A\u9053\u542F\u52A8\u5931\u8D25";
        return this.getSnapshot();
      } finally {
        this.startPromise = null;
      }
    })();
    this.startPromise = run;
    return run;
  }
};
var mobileTunnel = new MobileTunnelManager();

// src/server/cloudVideoShare.ts
import fs2 from "fs";
import path2 from "path";
var CHANNEL_ORDER = {
  droptocdn_mp4: 0,
  uguu_mp4: 1,
  x0_mp4: 2
};
var bundleCache = /* @__PURE__ */ new Map();
var inFlightPublishes = /* @__PURE__ */ new Map();
function getSidecarPath(mp4Path) {
  const dir = path2.dirname(mp4Path);
  const base = path2.basename(mp4Path, path2.extname(mp4Path));
  return path2.join(dir, `${base}.cloud.json`);
}
function isSupportedChannelId(id) {
  return id === "droptocdn_mp4" || id === "uguu_mp4" || id === "x0_mp4";
}
function filterFreshChannels(channels) {
  const now = Date.now();
  const seen = /* @__PURE__ */ new Set();
  const fresh = [];
  for (const ch of channels) {
    if (!ch || !ch.url || !isSupportedChannelId(ch.id) || seen.has(ch.id)) continue;
    if (typeof ch.expiresAtMs === "number" && ch.expiresAtMs <= now) continue;
    seen.add(ch.id);
    fresh.push(ch);
  }
  fresh.sort((a, b) => (CHANNEL_ORDER[a.id] ?? 9) - (CHANNEL_ORDER[b.id] ?? 9));
  return fresh;
}
function saveSidecarBundle(mp4Path, bundle) {
  try {
    const sidecar = getSidecarPath(mp4Path);
    fs2.writeFileSync(sidecar, JSON.stringify(bundle, null, 2), "utf-8");
  } catch {
  }
}
function loadSidecarBundle(mp4Path, expectedMtimeMs) {
  try {
    const sidecar = getSidecarPath(mp4Path);
    if (!fs2.existsSync(sidecar)) return null;
    const parsed = JSON.parse(fs2.readFileSync(sidecar, "utf-8"));
    if (!parsed || Math.floor(parsed.mtimeMs) !== Math.floor(expectedMtimeMs)) {
      return null;
    }
    const fresh = filterFreshChannels(Array.isArray(parsed.channels) ? parsed.channels : []);
    if (fresh.length === 0) return null;
    return {
      ...parsed,
      channels: fresh
    };
  } catch {
    return null;
  }
}
var MOBILE_VERIFY_UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1";
var droptocdnCooldownUntilMs = 0;
async function verifyDirectMp4Stream(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3500);
  try {
    const res = await fetch(url, {
      method: "GET",
      redirect: "follow",
      headers: {
        "User-Agent": MOBILE_VERIFY_UA,
        Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        Range: "bytes=0-65535"
      },
      signal: controller.signal
    });
    const ct = (res.headers.get("content-type") || "").toLowerCase();
    const cd = (res.headers.get("content-disposition") || "").toLowerCase();
    if (cd.includes("attachment")) {
      return false;
    }
    await res.arrayBuffer();
    return (res.status === 206 || res.status === 200) && ct.includes("video/");
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}
async function uploadToDropToCdn(fileBuf, filename) {
  if (Date.now() < droptocdnCooldownUntilMs) {
    throw new Error("Cloudflare \u533F\u540D\u76F4\u94FE\u4ECA\u65E5\u914D\u989D\u51B7\u5374\u4E2D\uFF0C\u79D2\u5207\u5907\u7528\u76F4\u94FE");
  }
  if (fileBuf.length > 15.8 * 1024 * 1024) {
    throw new Error("\u6587\u4EF6\u8D85\u8FC7 16MB \u533F\u540D\u76F4\u94FE\u4E0A\u9650\uFF0C\u81EA\u52A8\u5207\u6362\u5907\u7528\u76F4\u94FE");
  }
  const form = new FormData();
  form.append("file", new Blob([new Uint8Array(fileBuf)], { type: "video/mp4" }), filename);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 9e3);
  try {
    const res = await fetch("https://api.droptocdn.com/v1/files", {
      method: "POST",
      body: form,
      signal: controller.signal
    });
    if (res.status === 429) {
      droptocdnCooldownUntilMs = Date.now() + 30 * 60 * 1e3;
      throw new Error("Cloudflare \u533F\u540D\u8282\u70B9\u4ECA\u65E5\u8BBF\u5BA2\u989D\u5EA6\u5DF2\u6EE1\uFF0C\u81EA\u52A8\u79D2\u5207\u5907\u7528\u76F4\u94FE");
    }
    const json = await res.json();
    const url = json?.url?.trim();
    if (!res.ok || !url || !url.startsWith("https://")) {
      throw new Error(`Cloudflare \u76F4\u94FE\u4E0A\u4F20\u5F02\u5E38 (${res.status})`);
    }
    const verified = await verifyDirectMp4Stream(url);
    if (!verified) {
      throw new Error("Cloudflare \u76F4\u94FE MP4 206 \u6D41\u6821\u9A8C\u672A\u901A\u8FC7");
    }
    const parsedExp = json.expires_at ? Date.parse(json.expires_at) : NaN;
    const expiresAtMs = Number.isFinite(parsedExp) && parsedExp > Date.now() ? parsedExp - 3600 * 1e3 : Date.now() + 6 * 24 * 3600 * 1e3;
    return {
      id: "droptocdn_mp4",
      label: "\u7EBF\u8DEF 1\uFF1ACloudflare \u6781\u901F\u7EAF MP4 \u76F4\u94FE\uFF08\u63A8\u8350 \xB7 \u79D2\u5F00\u4E0D\u5361\u987F\uFF09",
      shortLabel: "\u7EBF\u8DEF1 \xB7 \u6781\u901F\u76F4\u94FE",
      url,
      description: "\u76F4\u8FDE Cloudflare \u4E9A\u592A\u8FB9\u7F18\u8282\u70B9\u7684\u7EAF MP4 \u89C6\u9891\u6D41\uFF08\u65E0\u4EFB\u4F55\u8DF3\u8F6C\u7F51\u9875\u4E0E\u5E73\u53F0\u754C\u9762\uFF09\uFF0C\u626B\u7801\u76F4\u63A5\u62C9\u8D77\u624B\u673A\u539F\u751F\u5168\u5C4F\u64AD\u653E\u5668\u5E76\u9AD8\u901F\u9884\u7F13\u51B2\u3002",
      verified: true,
      expiresHint: "7 \u5929\u6709\u6548 \xB7 \u7EAFMP4\u76F4\u64AD",
      providerName: "cdn.droptocdn.com",
      expiresAtMs
    };
  } finally {
    clearTimeout(timer);
  }
}
async function uploadToUguu(fileBuf, filename) {
  const form = new FormData();
  form.append("files[]", new Blob([new Uint8Array(fileBuf)], { type: "video/mp4" }), filename);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 14e3);
  try {
    const res = await fetch("https://uguu.se/upload", {
      method: "POST",
      body: form,
      signal: controller.signal
    });
    const json = await res.json();
    const url = json?.files?.[0]?.url?.trim();
    if (!res.ok || !json?.success || !url || !url.startsWith("https://")) {
      throw new Error(`uguu.se \u4E0A\u4F20\u5931\u8D25 (${res.status})`);
    }
    const verified = await verifyDirectMp4Stream(url);
    if (!verified) {
      throw new Error("uguu.se \u76F4\u94FE MP4 206 \u6D41\u6821\u9A8C\u672A\u901A\u8FC7");
    }
    return {
      id: "uguu_mp4",
      label: "\u7EBF\u8DEF 2\uFF1A\u5907\u7528\u7EAF MP4 \u76F4\u94FE\uFF08uguu.se\uFF09",
      shortLabel: "\u7EBF\u8DEF2 \xB7 \u5907\u7528\u76F4\u94FE",
      url,
      description: "\u72EC\u7ACB\u7EAF MP4 \u89C6\u9891\u6D41\u76F4\u94FE\uFF08HTTP 206\uFF09\uFF0C\u4E0D\u8DF3\u8F6C\u4EFB\u4F55\u7B2C\u4E09\u65B9\u7F51\u9875\uFF0C\u9002\u5408\u4F5C\u4E3A\u7EBF\u8DEF 1 \u7684\u5907\u7528\u626B\u7801\u901A\u9053\u3002",
      verified: true,
      expiresHint: "3 \u5C0F\u65F6\u6709\u6548 \xB7 \u7EAFMP4\u76F4\u64AD",
      providerName: "uguu.se",
      expiresAtMs: Date.now() + 2.5 * 3600 * 1e3
    };
  } finally {
    clearTimeout(timer);
  }
}
async function uploadToX0(fileBuf, filename) {
  const form = new FormData();
  form.append("file", new Blob([new Uint8Array(fileBuf)], { type: "video/mp4" }), filename);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 16e3);
  try {
    const res = await fetch("https://x0.at/", {
      method: "POST",
      body: form,
      signal: controller.signal
    });
    const url = (await res.text()).trim();
    if (!res.ok || !url.startsWith("https://x0.at/")) {
      throw new Error(`x0.at \u4E0A\u4F20\u8FD4\u56DE\u5F02\u5E38 (${res.status}): ${url.slice(0, 80)}`);
    }
    const verified = await verifyDirectMp4Stream(url);
    if (!verified) {
      throw new Error("x0.at \u76F4\u94FE MP4 206 \u6D41\u6821\u9A8C\u672A\u901A\u8FC7");
    }
    return {
      id: "x0_mp4",
      label: "\u7EBF\u8DEF 3\uFF1A\u6781\u77ED\u7801\u7EAF MP4 \u76F4\u94FE\uFF08x0.at\uFF09",
      shortLabel: "\u7EBF\u8DEF3 \xB7 \u6781\u77ED\u76F4\u94FE",
      url,
      description: "\u6781\u77ED\u94FE\u63A5\u7EAF MP4 \u89C6\u9891\u6D41\uFF08HTTP 206 inline\uFF09\uFF0C\u4E0D\u8DF3\u8F6C\u4EFB\u4F55\u5E73\u53F0\u9875\u9762\uFF0C\u9002\u5408\u4F5C\u4E3A\u7B2C\u4E8C\u5907\u7528\u76F4\u94FE\u3002",
      verified: true,
      expiresHint: "3~30 \u5929\u6709\u6548 \xB7 \u7EAFMP4\u76F4\u64AD",
      providerName: "x0.at",
      expiresAtMs: Date.now() + 48 * 3600 * 1e3
    };
  } finally {
    clearTimeout(timer);
  }
}
async function warmCloudUploaders() {
}
function getCachedCloudShareBundle(key, mtimeMs, mp4Path) {
  const cached = bundleCache.get(key);
  if (cached && Math.floor(cached.mtimeMs) === Math.floor(mtimeMs)) {
    const fresh = filterFreshChannels(cached.channels);
    if (fresh.length > 0) {
      return { ...cached, channels: fresh };
    }
  }
  if (mp4Path) {
    const fromDisk = loadSidecarBundle(mp4Path, mtimeMs);
    if (fromDisk) {
      bundleCache.set(key, fromDisk);
      return fromDisk;
    }
  }
  return null;
}
async function publishMp4ToCloudChannels(key, mp4Path, force = false, fastFirst = true) {
  const stat = fs2.statSync(mp4Path);
  if (!force) {
    const cached = getCachedCloudShareBundle(key, stat.mtimeMs, mp4Path);
    if (cached && cached.channels.length > 0) {
      return cached;
    }
  }
  const inflightKey = `${key}:${Math.floor(stat.mtimeMs)}`;
  if (!force) {
    const existing = inFlightPublishes.get(inflightKey);
    if (existing) return existing;
  }
  const runPromise = (async () => {
    const fileBuf = fs2.readFileSync(mp4Path);
    const filename = `${key}_1080p.mp4`;
    const uploadedAt = (/* @__PURE__ */ new Date()).toISOString();
    const collectedChannels = [];
    const collectedErrors = {};
    const orderedProviders = [
      { id: "droptocdn_mp4", upload: () => uploadToDropToCdn(fileBuf, filename) },
      { id: "uguu_mp4", upload: () => uploadToUguu(fileBuf, filename) },
      { id: "x0_mp4", upload: () => uploadToX0(fileBuf, filename) }
    ];
    const syncCache = (pendingBackups) => {
      const snapshot = {
        key,
        mtimeMs: stat.mtimeMs,
        uploadedAt,
        channels: filterFreshChannels(collectedChannels),
        errors: { ...collectedErrors },
        pendingBackups
      };
      if (snapshot.channels.length > 0) {
        bundleCache.set(key, snapshot);
        saveSidecarBundle(mp4Path, snapshot);
      }
      return snapshot;
    };
    let nextIdx = 0;
    while (nextIdx < orderedProviders.length) {
      const prov = orderedProviders[nextIdx++];
      try {
        const ch = await prov.upload();
        collectedChannels.push(ch);
        if (fastFirst) {
          const hasRemaining = nextIdx < orderedProviders.length;
          const firstSnap = syncCache(hasRemaining);
          if (hasRemaining) {
            void (async () => {
              for (let i = nextIdx; i < orderedProviders.length; i++) {
                const backup = orderedProviders[i];
                try {
                  const bch = await backup.upload();
                  collectedChannels.push(bch);
                } catch (err) {
                  collectedErrors[backup.id] = err instanceof Error ? err.message : String(err);
                }
                syncCache(i + 1 < orderedProviders.length);
              }
              inFlightPublishes.delete(inflightKey);
              syncCache(false);
            })();
          } else {
            inFlightPublishes.delete(inflightKey);
          }
          return firstSnap;
        }
      } catch (err) {
        collectedErrors[prov.id] = err instanceof Error ? err.message : String(err);
      }
    }
    inFlightPublishes.delete(inflightKey);
    const finalBundle = syncCache(false);
    if (finalBundle.channels.length === 0) {
      throw new Error(
        `\u76F4\u94FE MP4 \u53D1\u5E03\u5931\u8D25\uFF1A${Object.entries(finalBundle.errors).map(([k, v]) => `${k}: ${v}`).join("\uFF1B")}`
      );
    }
    return finalBundle;
  })();
  inFlightPublishes.set(inflightKey, runPromise);
  return runPromise;
}

// src/server/mobilePlayerHtml.ts
function escapeHtml(input) {
  return input.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}
function renderStandaloneMobilePlayerHtml(opts) {
  const safeTitle = escapeHtml(opts.title);
  const safeVideoUrl = escapeHtml(opts.videoUrl);
  const safeDownloadUrl = escapeHtml(opts.downloadUrl);
  const fps = Math.max(1, Math.round(opts.fps || 30));
  const sizeMb = (opts.sizeBytes / (1024 * 1024)).toFixed(2);
  const resTag = opts.width && opts.height ? `${opts.width}\xD7${opts.height} \xB7 ` : "";
  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no,viewport-fit=cover" />
  <meta name="apple-mobile-web-app-capable" content="yes" />
  <meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />
  <meta name="theme-color" content="#000000" />
  <title>${safeTitle} \u2014 \u5168\u5C4F\u5BA1\u7247</title>
  <style>
    *{box-sizing:border-box;-webkit-tap-highlight-color:transparent;margin:0;padding:0}
    html,body{width:100%;height:100%;background:#000;color:#fff;overflow:hidden;font-family:-apple-system,BlinkMacSystemFont,"PingFang SC","Helvetica Neue",sans-serif;user-select:none}
    .stage{position:fixed;inset:0;width:100vw;height:100dvh;background:#000;overflow:hidden}
    video{width:100%;height:100%;display:block;object-fit:cover;background:#000}
    video.contain{object-fit:contain}
    .overlay{position:fixed;inset:0;z-index:20;background:rgba(0,0,0,.45);display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;padding:24px;text-align:center}
    .overlay.hide{display:none}
    .play-big{width:80px;height:80px;border-radius:999px;border:none;background:#fff;color:#0a0a0a;font-size:30px;display:flex;align-items:center;justify-content:center;cursor:pointer;box-shadow:0 12px 32px rgba(0,0,0,.55);padding-left:5px}
    .play-big:active{transform:scale(.94)}
    .ov-title{font-size:16px;font-weight:700;text-shadow:0 2px 10px rgba(0,0,0,.8)}
    .ov-sub{font-size:12px;color:#fcd34d}
    .ov-note{font-size:11px;color:rgba(255,255,255,.7)}
    .top-bar{position:fixed;left:0;right:0;top:0;z-index:15;padding:max(12px,env(safe-area-inset-top)) 14px 26px;background:linear-gradient(to bottom,rgba(0,0,0,.78),rgba(0,0,0,0));display:flex;align-items:center;justify-content:space-between;gap:10px;pointer-events:none;transition:opacity .2s}
    .top-title{font-size:12px;font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
    .frame-pill{font-size:11px;font-variant-numeric:tabular-nums;background:rgba(0,0,0,.55);border:1px solid rgba(255,255,255,.18);padding:4px 8px;border-radius:8px;white-space:nowrap}
    .hud{position:fixed;left:0;right:0;bottom:0;z-index:15;padding:28px 14px max(14px,env(safe-area-inset-bottom));background:linear-gradient(to top,rgba(0,0,0,.92),rgba(0,0,0,.7) 65%,rgba(0,0,0,0));display:flex;flex-direction:column;gap:10px;transition:opacity .2s}
    .hud.hide,.top-bar.hide{opacity:0;pointer-events:none}
    .scrub-row{display:flex;align-items:center;gap:8px}
    .time-txt{font-size:11px;font-variant-numeric:tabular-nums;color:rgba(255,255,255,.9);width:44px;flex-shrink:0}
    .time-txt.r{text-align:right;color:rgba(255,255,255,.65)}
    input[type=range]{flex:1;accent-color:#fbbf24;height:6px;cursor:pointer}
    .btn-row{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:6px}
    .grp{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
    .btn{border:1px solid rgba(255,255,255,.2);background:rgba(255,255,255,.12);color:#fff;border-radius:999px;padding:7px 11px;font-size:12px;font-weight:600;cursor:pointer;text-decoration:none;display:inline-flex;align-items:center;gap:4px}
    .btn:active{background:rgba(255,255,255,.25)}
    .btn.primary{background:#fff;color:#0a0a0a;border-color:#fff;padding:7px 14px;font-weight:700}
    .btn.gold{background:#fbbf24;color:#0a0a0a;border-color:#fbbf24;font-weight:700}
    .btn.on{background:rgba(16,185,129,.35);border-color:#34d399;color:#d1fae5}
    .safe-zone{position:fixed;inset:0;z-index:10;pointer-events:none;display:none}
    .safe-zone.show{display:block}
    .sz-top{position:absolute;top:0;left:0;right:0;height:5.6%;background:rgba(239,68,68,.24);border-bottom:1px dashed #f87171;display:flex;align-items:center;justify-content:center;font-size:11px;font-weight:700;color:#fee2e2}
    .sz-bot{position:absolute;bottom:0;left:0;right:0;height:17.7%;background:rgba(239,68,68,.24);border-top:1px dashed #f87171;display:flex;align-items:center;justify-content:center;font-size:11px;font-weight:700;color:#fee2e2}
    .sz-right{position:absolute;right:0;top:44.8%;bottom:17.7%;width:13.3%;background:rgba(249,115,22,.24);border-left:1px dashed #fb923c;display:flex;flex-direction:column;align-items:center;justify-content:space-around;padding:12px 0}
    .sz-dot{width:28px;height:28px;border-radius:999px;background:rgba(0,0,0,.6);border:1px solid #fdba74;color:#ffedd5;font-size:11px;font-weight:700;display:flex;align-items:center;justify-content:center}
    .hint{font-size:11px;color:#fcd34d;text-align:center;display:none}
    .hint.show{display:block}
  </style>
</head>
<body>
  <div class="stage" id="stage">
    <video id="vid" src="${safeVideoUrl}" playsinline webkit-playsinline="true" x5-playsinline="true" x5-video-player-type="h5-page" preload="auto"></video>

    <div class="safe-zone" id="safeZone">
      <div class="sz-top">\u9876\u90E8\u72B6\u6001\u680F\u7981\u533A</div>
      <div class="sz-bot">\u6296\u97F3\u5E95\u90E8\u6587\u6848\u4E0E\u8FDB\u5EA6\u6761\u906E\u6321\u533A</div>
      <div class="sz-right">
        <span class="sz-dot">\u8D5E</span><span class="sz-dot">\u8BC4</span><span class="sz-dot">\u85CF</span><span class="sz-dot">\u8F6C</span>
      </div>
    </div>

    <div class="overlay" id="startOverlay">
      <button class="play-big" id="startBtn" aria-label="\u5F00\u59CB\u5168\u5C4F\u64AD\u653E">\u25B6</button>
      <div class="ov-title">${safeTitle}</div>
      <div class="ov-sub">\u8F7B\u70B9\u64AD\u653E\u6296\u97F3\u5168\u5C4F\u539F\u753B\uFF08${resTag}\u542B\u5B8C\u6574\u7ACB\u4F53\u58F0 \xB7 ${sizeMb} MB\uFF09</div>
      <div class="ov-note">\u539F\u751F H.264 1080P \u786C\u4EF6\u89E3\u7801 \xB7 \u652F\u6301\u9010\u5E27\u68C0\u67E5\u4E0E\u4E00\u952E\u5B58\u76F8\u518C</div>
    </div>

    <div class="top-bar hide" id="topBar">
      <div class="top-title">${safeTitle}</div>
      <div class="frame-pill" id="framePill">\u5E27 0000</div>
    </div>

    <div class="hud hide" id="hud">
      <div class="hint" id="hint"></div>
      <div class="scrub-row">
        <span class="time-txt" id="curTime">0.00s</span>
        <input type="range" id="scrubber" min="0" max="1000" step="1" value="0" />
        <span class="time-txt r" id="durTime">0.0s</span>
      </div>
      <div class="btn-row">
        <div class="grp">
          <button class="btn primary" id="playBtn">\u6682\u505C</button>
          <button class="btn" id="prevFrameBtn">-1\u5E27</button>
          <button class="btn" id="nextFrameBtn">+1\u5E27</button>
          <button class="btn" id="replayBtn">\u91CD\u64AD</button>
          <button class="btn" id="muteBtn">\u6709\u58F0</button>
        </div>
        <div class="grp">
          <button class="btn" id="speedBtn">1\xD7</button>
          <button class="btn" id="safeBtn">\u6296\u97F3\u906E\u6321</button>
          <button class="btn" id="fitBtn">\u94FA\u6EE1</button>
          <a class="btn gold" href="${safeDownloadUrl}" download>\u5B58MP4</a>
        </div>
      </div>
    </div>
  </div>
  <script>
    (function(){
      var FPS = ${fps};
      var vid = document.getElementById('vid');
      var stage = document.getElementById('stage');
      var overlay = document.getElementById('startOverlay');
      var startBtn = document.getElementById('startBtn');
      var topBar = document.getElementById('topBar');
      var hud = document.getElementById('hud');
      var framePill = document.getElementById('framePill');
      var curTime = document.getElementById('curTime');
      var durTime = document.getElementById('durTime');
      var scrubber = document.getElementById('scrubber');
      var playBtn = document.getElementById('playBtn');
      var prevFrameBtn = document.getElementById('prevFrameBtn');
      var nextFrameBtn = document.getElementById('nextFrameBtn');
      var replayBtn = document.getElementById('replayBtn');
      var muteBtn = document.getElementById('muteBtn');
      var speedBtn = document.getElementById('speedBtn');
      var safeBtn = document.getElementById('safeBtn');
      var safeZone = document.getElementById('safeZone');
      var fitBtn = document.getElementById('fitBtn');
      var hint = document.getElementById('hint');
      var started = false, hudVisible = false, hideTimer = null, speeds = [0.5, 1, 1.5], spIdx = 1;

      if (window.innerWidth > window.innerHeight) {
        vid.classList.add('contain');
        fitBtn.textContent = '\u5B8C\u6574\u5E27';
      }

      function showHud(autoHide) {
        hudVisible = true;
        topBar.classList.remove('hide');
        hud.classList.remove('hide');
        if (hideTimer) clearTimeout(hideTimer);
        if (autoHide && !vid.paused) {
          hideTimer = setTimeout(function(){
            if (!vid.paused) {
              hudVisible = false;
              topBar.classList.add('hide');
              hud.classList.add('hide');
            }
          }, 2600);
        }
      }

      function syncUi() {
        var t = vid.currentTime || 0;
        var d = isFinite(vid.duration) && vid.duration > 0 ? vid.duration : 0;
        curTime.textContent = t.toFixed(2) + 's';
        durTime.textContent = d.toFixed(1) + 's';
        var f = Math.round(t * FPS);
        var tf = Math.max(1, Math.round(d * FPS));
        framePill.textContent = '\u5E27 ' + String(f).padStart(4,'0') + ' / ' + tf;
        if (d > 0) {
          scrubber.max = String(tf);
          scrubber.value = String(Math.min(tf, f));
        }
        playBtn.textContent = vid.paused ? (d > 0 && t >= d - 0.08 ? '\u91CD\u64AD' : '\u7EE7\u7EED') : '\u6682\u505C';
        muteBtn.textContent = vid.muted ? '\u5DF2\u9759\u97F3' : '\u6709\u58F0';
      }

      function startPlay(fromZero) {
        started = true;
        overlay.classList.add('hide');
        if (fromZero) vid.currentTime = 0;
        var p = vid.play();
        if (p && p.then) {
          p.then(function(){
            hint.classList.remove('show');
            syncUi();
            showHud(true);
          }).catch(function(){
            vid.muted = true;
            hint.textContent = '\u7CFB\u7EDF\u62E6\u622A\u81EA\u52A8\u53D1\u58F0\uFF0C\u5DF2\u9759\u97F3\u64AD\u653E\uFF0C\u70B9\u4E0B\u65B9\u300C\u5DF2\u9759\u97F3\u300D\u6062\u590D\u58F0\u97F3';
            hint.classList.add('show');
            vid.play().catch(function(){});
            syncUi();
            showHud(false);
          });
        } else {
          syncUi();
          showHud(true);
        }
      }

      startBtn.addEventListener('click', function(e){ e.stopPropagation(); startPlay(false); });
      overlay.addEventListener('click', function(){ startPlay(false); });
      hud.addEventListener('click', function(e){ e.stopPropagation(); });

      stage.addEventListener('click', function(){
        if (!started) { startPlay(false); return; }
        if (vid.paused) { startPlay(false); return; }
        if (hudVisible) {
          hudVisible = false;
          topBar.classList.add('hide');
          hud.classList.add('hide');
        } else {
          showHud(true);
        }
      });

      playBtn.addEventListener('click', function(){
        if (vid.paused) {
          var d = vid.duration || 0;
          startPlay(d > 0 && vid.currentTime >= d - 0.08);
        } else {
          vid.pause();
          syncUi();
          showHud(false);
        }
      });

      prevFrameBtn.addEventListener('click', function(){
        vid.pause();
        vid.currentTime = Math.max(0, (vid.currentTime || 0) - 1 / FPS);
        syncUi();
        showHud(false);
      });

      nextFrameBtn.addEventListener('click', function(){
        vid.pause();
        var d = vid.duration || 9999;
        vid.currentTime = Math.min(d, (vid.currentTime || 0) + 1 / FPS);
        syncUi();
        showHud(false);
      });

      replayBtn.addEventListener('click', function(){ startPlay(true); });
      muteBtn.addEventListener('click', function(){ vid.muted = !vid.muted; syncUi(); });
      speedBtn.addEventListener('click', function(){
        spIdx = (spIdx + 1) % speeds.length;
        vid.playbackRate = speeds[spIdx];
        speedBtn.textContent = speeds[spIdx] + '\xD7';
      });
      safeBtn.addEventListener('click', function(){
        var on = safeZone.classList.toggle('show');
        safeBtn.classList.toggle('on', on);
      });
      fitBtn.addEventListener('click', function(){
        var isContain = vid.classList.toggle('contain');
        fitBtn.textContent = isContain ? '\u5B8C\u6574\u5E27' : '\u94FA\u6EE1';
      });

      scrubber.addEventListener('input', function(){
        vid.pause();
        vid.currentTime = Number(scrubber.value) / FPS;
        syncUi();
        showHud(false);
      });

      vid.addEventListener('loadedmetadata', syncUi);
      vid.addEventListener('timeupdate', syncUi);
      vid.addEventListener('pause', function(){ syncUi(); showHud(false); });
      vid.addEventListener('ended', function(){ syncUi(); showHud(false); });
    })();
  </script>
</body>
</html>`;
}

// src/video/engine/sceneRegistry.ts
var SceneRegistryError = class extends Error {
  constructor(code, message) {
    super(message);
    this.name = "SceneRegistryError";
    this.code = code;
  }
};
function formatSceneRendererKey(kind, version = 1) {
  return `${kind}@${version}`;
}
function parseSceneRendererKey(key) {
  const atIdx = key.lastIndexOf("@");
  if (atIdx <= 0) return null;
  const kind = key.slice(0, atIdx).trim();
  const version = Number(key.slice(atIdx + 1));
  if (!kind || !Number.isInteger(version) || version <= 0) return null;
  return { kind, version };
}
function createSceneRegistry() {
  const registry = /* @__PURE__ */ new Map();
  const register = (descriptor) => {
    if (!descriptor.kind || !descriptor.kind.trim()) {
      throw new SceneRegistryError("SCENE_KIND_INVALID", "Scene kind must be a non-empty string");
    }
    if (!Number.isInteger(descriptor.version) || descriptor.version <= 0) {
      throw new SceneRegistryError(
        "SCENE_VERSION_INVALID",
        `Scene "${descriptor.kind}" version must be a positive integer, got ${descriptor.version}`
      );
    }
    const key = formatSceneRendererKey(descriptor.kind, descriptor.version);
    const existing = registry.get(key);
    if (existing?.frozen) {
      throw new SceneRegistryError(
        "FROZEN_RENDERER_IMMUTABLE",
        `Renderer "${key}" is frozen for historical compatibility and cannot be overwritten. Register "${descriptor.kind}@${descriptor.version + 1}" instead.`
      );
    }
    registry.set(key, descriptor);
  };
  const resolve = (kind, version) => {
    const targetVersion = version ?? 1;
    const key = formatSceneRendererKey(kind, targetVersion);
    const found = registry.get(key);
    if (!found) {
      throw new SceneRegistryError(
        "SCENE_RENDERER_NOT_FOUND",
        `No scene renderer registered for "${key}". Available versions for "${kind}": [${listVersionsForKind(kind).join(", ") || "none"}]`
      );
    }
    return found;
  };
  const listVersionsForKind = (kind) => {
    const versions = [];
    for (const desc of registry.values()) {
      if (desc.kind === kind) versions.push(desc.version);
    }
    return versions.sort((a, b) => a - b);
  };
  const has = (kind, version) => {
    const targetVersion = version ?? 1;
    return registry.has(formatSceneRendererKey(kind, targetVersion));
  };
  const getLatestVersion = (kind) => {
    const versions = listVersionsForKind(kind);
    return versions.length > 0 ? versions[versions.length - 1] : void 0;
  };
  const list = () => Array.from(registry.values()).map((d) => ({
    key: formatSceneRendererKey(d.kind, d.version),
    kind: d.kind,
    version: d.version,
    label: d.label,
    description: d.description,
    frozen: Boolean(d.frozen),
    supportsDynamicStyle: Boolean(d.supportsDynamicStyle)
  })).sort((a, b) => a.kind !== b.kind ? a.kind.localeCompare(b.kind) : a.version - b.version);
  return { register, resolve, has, getLatestVersion, list };
}

// src/video/engine/styles.ts
var DEFAULT_FONT_BODY = '"Noto Sans SC", "Plus Jakarta Sans", "PingFang SC", "Microsoft YaHei", sans-serif';
var DEFAULT_FONT_DISPLAY = '"Noto Sans SC", "Plus Jakarta Sans", "PingFang SC", "Microsoft YaHei", sans-serif';
var DEFAULT_FONT_MONO = '"JetBrains Mono", monospace';
function formatStylePackKey(id, version) {
  return `${id}@${version}`;
}
function parseStylePackRef(ref) {
  const trimmed = ref.trim();
  const atIdx = trimmed.lastIndexOf("@");
  if (atIdx <= 0) {
    return { id: trimmed };
  }
  const id = trimmed.slice(0, atIdx).trim();
  const verNum = Number(trimmed.slice(atIdx + 1));
  if (!Number.isInteger(verNum) || verNum <= 0) {
    return { id: trimmed };
  }
  return { id, version: verNum };
}
var BUILTIN_STYLE_PACKS = [
  {
    id: "obsidian-terminal",
    version: 1,
    label: "\u7EAF\u9ED1\u91CF\u5316\u7EC8\u7AEF",
    description: "\u9AD8\u5BF9\u6BD4\u9ED1\u91D1\u6697\u591C\u4EA4\u6613\u7EC8\u7AEF\u98CE\u683C\uFF0C\u56DB\u8FB9\u6296\u97F3\u5B89\u5168\u7559\u767D\u4E0E\u9510\u5229\u7EA2\u7EFF\u6DA8\u8DCC\u8BED\u4E49\u3002",
    frozen: true,
    tokens: {
      mode: "dark",
      canvasBg: "#000000",
      canvasBgAlt: "#090D14",
      gridColor: "rgba(255, 255, 255, 0.028)",
      surfaceCard: "rgba(15, 20, 30, 0.88)",
      surfaceElevated: "rgba(24, 31, 46, 0.94)",
      borderSubtle: "rgba(148, 163, 184, 0.22)",
      borderStrong: "rgba(250, 204, 21, 0.45)",
      textPrimary: "#F8FAFC",
      textSecondary: "#CBD5E1",
      textMuted: "#94A3B8",
      accentPrimary: "#FACC15",
      accentSecondary: "#38BDF8",
      accentGold: "#FACC15",
      marketUp: "#F87171",
      marketDown: "#34D399",
      progressBg: "rgba(255, 255, 255, 0.16)",
      progressFill: "#FACC15",
      fontDisplay: DEFAULT_FONT_DISPLAY,
      fontBody: DEFAULT_FONT_BODY,
      fontMono: DEFAULT_FONT_MONO,
      cardRadius: 16,
      backdropStyle: "obsidian_grid"
    },
    motion: {
      enterStyle: "slide_up",
      transitionStyle: "light_blade",
      enterDurationFrames: 16,
      paceMultiplier: 1,
      emphasisFx: "glow_pulse"
    },
    layout: {
      safeInset: { top: 58, right: 34, bottom: 112, left: 34 },
      headerStyle: "terminal_bar",
      density: "balanced"
    }
  },
  {
    id: "vox-editorial",
    version: 1,
    label: "\u6696\u767D\u8D22\u7ECF\u6742\u5FD7",
    description: "Vox \u98CE\u683C\u6696\u767D\u65B9\u683C\u7EB8\u8D28\u753B\u5E03\u3001\u6DF1\u58A8\u9ED1\u6392\u7248\u4E0E\u514B\u5236\u6731\u7EA2\u91D1\u91CD\u70B9\u5F3A\u8C03\u3002",
    frozen: true,
    tokens: {
      mode: "light",
      canvasBg: "#F6F2E9",
      canvasBgAlt: "#EFE8D8",
      gridColor: "rgba(120, 108, 90, 0.08)",
      surfaceCard: "#FFFFFF",
      surfaceElevated: "#FBF9F4",
      borderSubtle: "#D6CEC0",
      borderStrong: "#B91C1C",
      textPrimary: "#141518",
      textSecondary: "#374151",
      textMuted: "#6B7280",
      accentPrimary: "#C8342A",
      accentSecondary: "#1D4ED8",
      accentGold: "#B45309",
      marketUp: "#DC2626",
      marketDown: "#059669",
      progressBg: "rgba(20, 21, 24, 0.12)",
      progressFill: "#C8342A",
      fontDisplay: DEFAULT_FONT_DISPLAY,
      fontBody: DEFAULT_FONT_BODY,
      fontMono: DEFAULT_FONT_MONO,
      cardRadius: 12,
      backdropStyle: "paper_grain"
    },
    motion: {
      enterStyle: "fade_glide",
      transitionStyle: "wipe_left",
      enterDurationFrames: 18,
      paceMultiplier: 1.05,
      emphasisFx: "underline_sweep"
    },
    layout: {
      safeInset: { top: 64, right: 40, bottom: 118, left: 40 },
      headerStyle: "editorial_masthead",
      density: "spacious"
    }
  },
  {
    id: "alert-crimson",
    version: 1,
    label: "\u7A81\u53D1\u5730\u7F18\u8B66\u62A5",
    description: "\u9AD8\u7D27\u8FEB\u611F\u6697\u7EEF\u7EA2\u6001\u52BF\u7B80\u62A5\u98CE\u683C\uFF0C\u9002\u914D\u5730\u7F18\u51B2\u7A81\u3001\u80FD\u6E90\u5B89\u5168\u3001\u5B8F\u89C2\u9ED1\u5929\u9E45\u4E13\u9898\u3002",
    frozen: true,
    tokens: {
      mode: "dark",
      canvasBg: "#0D0608",
      canvasBgAlt: "#1A0B0F",
      gridColor: "rgba(239, 68, 68, 0.08)",
      surfaceCard: "rgba(28, 12, 16, 0.90)",
      surfaceElevated: "rgba(42, 16, 22, 0.94)",
      borderSubtle: "rgba(248, 113, 113, 0.28)",
      borderStrong: "rgba(239, 68, 68, 0.72)",
      textPrimary: "#FEF2F2",
      textSecondary: "#FECACA",
      textMuted: "#FCA5A5",
      accentPrimary: "#EF4444",
      accentSecondary: "#F59E0B",
      accentGold: "#FBBF24",
      marketUp: "#F87171",
      marketDown: "#34D399",
      progressBg: "rgba(248, 113, 113, 0.22)",
      progressFill: "#EF4444",
      fontDisplay: DEFAULT_FONT_DISPLAY,
      fontBody: DEFAULT_FONT_BODY,
      fontMono: DEFAULT_FONT_MONO,
      cardRadius: 10,
      backdropStyle: "crimson_radar"
    },
    motion: {
      enterStyle: "snap_cut",
      transitionStyle: "flash_white",
      enterDurationFrames: 10,
      paceMultiplier: 0.85,
      emphasisFx: "stamp_slam"
    },
    layout: {
      safeInset: { top: 56, right: 32, bottom: 112, left: 32 },
      headerStyle: "terminal_bar",
      density: "compact"
    }
  },
  {
    id: "clean-white-card",
    version: 1,
    label: "\u6781\u7B80\u767D\u5361\u7814\u62A5",
    description: "\u7EAF\u767D\u6E05\u723D\u673A\u6784\u7814\u62A5\u98CE\u683C\uFF0C\u4F4E\u566A\u70B9\u7070\u9636\u5361\u7247\u4E0E\u6E05\u6670\u84DD\u7EA2\u6570\u636E\u5BF9\u6BD4\u3002",
    frozen: true,
    tokens: {
      mode: "light",
      canvasBg: "#FFFFFF",
      canvasBgAlt: "#F8FAFC",
      gridColor: "rgba(15, 23, 42, 0.035)",
      surfaceCard: "#FFFFFF",
      surfaceElevated: "#F1F5F9",
      borderSubtle: "#CBD5E1",
      borderStrong: "#0F172A",
      textPrimary: "#0F172A",
      textSecondary: "#334155",
      textMuted: "#64748B",
      accentPrimary: "#2563EB",
      accentSecondary: "#0EA5E9",
      accentGold: "#D97706",
      marketUp: "#DC2626",
      marketDown: "#059669",
      progressBg: "rgba(15, 23, 42, 0.10)",
      progressFill: "#2563EB",
      fontDisplay: DEFAULT_FONT_DISPLAY,
      fontBody: DEFAULT_FONT_BODY,
      fontMono: DEFAULT_FONT_MONO,
      cardRadius: 14,
      backdropStyle: "clean_flat"
    },
    motion: {
      enterStyle: "slide_up",
      transitionStyle: "wipe_left",
      enterDurationFrames: 16,
      paceMultiplier: 1,
      emphasisFx: "underline_sweep"
    },
    layout: {
      safeInset: { top: 60, right: 36, bottom: 114, left: 36 },
      headerStyle: "minimal_pill",
      density: "balanced"
    }
  }
];
var StylePackError = class extends Error {
  constructor(code, message) {
    super(message);
    this.name = "StylePackError";
    this.code = code;
  }
};
function validateStylePack(pack) {
  const errors = [];
  if (!pack.id || !/^[a-z0-9-]+$/.test(pack.id)) {
    errors.push(`Invalid style pack id "${pack.id}": must match /^[a-z0-9-]+$/`);
  }
  if (!Number.isInteger(pack.version) || pack.version <= 0) {
    errors.push(`Invalid style pack version "${pack.version}": must be positive integer`);
  }
  if (!pack.label || !pack.label.trim()) {
    errors.push("Style pack label must be non-empty");
  }
  const t = pack.tokens;
  if (!t || t.mode !== "dark" && t.mode !== "light") {
    errors.push('tokens.mode must be "dark" or "light"');
  } else {
    const requiredColors = [
      "canvasBg",
      "surfaceCard",
      "textPrimary",
      "accentPrimary",
      "marketUp",
      "marketDown",
      "progressFill"
    ];
    for (const key of requiredColors) {
      const val = t[key];
      if (typeof val !== "string" || !val.trim()) {
        errors.push(`tokens.${key} must be a non-empty color string`);
      }
    }
    if (!Number.isFinite(t.cardRadius) || t.cardRadius < 0 || t.cardRadius > 64) {
      errors.push(`tokens.cardRadius must be within [0, 64], got ${t.cardRadius}`);
    }
  }
  const m = pack.motion;
  if (!m || !Number.isFinite(m.paceMultiplier) || m.paceMultiplier < 0.4 || m.paceMultiplier > 2.5) {
    errors.push(`motion.paceMultiplier must be within [0.4, 2.5], got ${m?.paceMultiplier}`);
  }
  if (!m || !Number.isFinite(m.enterDurationFrames) || m.enterDurationFrames < 1 || m.enterDurationFrames > 60) {
    errors.push(`motion.enterDurationFrames must be within [1, 60], got ${m?.enterDurationFrames}`);
  }
  const inset = pack.layout?.safeInset;
  if (!inset || inset.top < 0 || inset.right < 0 || inset.bottom < 0 || inset.left < 0 || inset.left + inset.right > 400 || inset.top + inset.bottom > 600) {
    errors.push("layout.safeInset values are out of safe display bounds");
  }
  return { ok: errors.length === 0, errors };
}
function createStylePackRegistry(initialPacks = BUILTIN_STYLE_PACKS) {
  const byKey = /* @__PURE__ */ new Map();
  const register = (pack) => {
    const check = validateStylePack(pack);
    if (!check.ok) {
      throw new StylePackError(
        "STYLE_PACK_INVALID",
        `Cannot register invalid StylePack "${pack.id}@${pack.version}": ${check.errors.join("; ")}`
      );
    }
    const key = formatStylePackKey(pack.id, pack.version);
    const existing = byKey.get(key);
    if (existing?.frozen) {
      throw new StylePackError(
        "FROZEN_STYLE_PACK_IMMUTABLE",
        `StylePack "${key}" is frozen and cannot be overwritten. Register "${pack.id}@${pack.version + 1}" instead.`
      );
    }
    byKey.set(key, structuredClone(pack));
  };
  for (const pack of initialPacks) {
    register(pack);
  }
  const getLatestVersion = (id) => {
    let best;
    for (const pack of byKey.values()) {
      if (pack.id === id && (best === void 0 || pack.version > best)) {
        best = pack.version;
      }
    }
    return best;
  };
  const get = (ref) => {
    const parsed = parseStylePackRef(ref);
    if (parsed.version !== void 0) {
      return byKey.get(formatStylePackKey(parsed.id, parsed.version));
    }
    const latest = getLatestVersion(parsed.id);
    if (latest === void 0) return void 0;
    return byKey.get(formatStylePackKey(parsed.id, latest));
  };
  const resolveRef = (ref) => {
    const found = get(ref);
    if (!found) {
      throw new StylePackError(
        "STYLE_PACK_NOT_FOUND",
        `StylePack "${ref}" is not registered in StylePackRegistry`
      );
    }
    return found;
  };
  const has = (ref) => Boolean(get(ref));
  const list = () => Array.from(byKey.values()).sort(
    (a, b) => a.id !== b.id ? a.id.localeCompare(b.id) : b.version - a.version
  );
  return { register, get, resolveRef, has, list, getLatestVersion };
}
var defaultStylePackRegistry = createStylePackRegistry(BUILTIN_STYLE_PACKS);
function getDefaultStylePackRefForEpisode(episode) {
  if (episode.stylePack) return episode.stylePack;
  return episode.metadata?.theme === "light" ? "clean-white-card@1" : "obsidian-terminal@1";
}

// src/video/engine/scenes/primitives.ts
var FONT = '"Noto Sans SC", "Plus Jakarta Sans", "PingFang SC", "Microsoft YaHei", sans-serif';
var MONO = '"JetBrains Mono", monospace';
function drawStyleBackdrop(ctx, width, height, style) {
  const { tokens } = style;
  ctx.fillStyle = tokens.canvasBg;
  ctx.fillRect(0, 0, width, height);
  if (tokens.backdropStyle === "obsidian_grid" || tokens.backdropStyle === "paper_grain") {
    ctx.save();
    ctx.strokeStyle = tokens.gridColor;
    ctx.lineWidth = 1;
    const step = tokens.backdropStyle === "paper_grain" ? 48 : 60;
    for (let gx = 0; gx <= width; gx += step) {
      ctx.beginPath();
      ctx.moveTo(gx, 0);
      ctx.lineTo(gx, height);
      ctx.stroke();
    }
    for (let gy = 0; gy <= height; gy += step) {
      ctx.beginPath();
      ctx.moveTo(0, gy);
      ctx.lineTo(width, gy);
      ctx.stroke();
    }
    ctx.restore();
  } else if (tokens.backdropStyle === "crimson_radar" || tokens.backdropStyle === "radial_glow") {
    ctx.save();
    const grad = ctx.createRadialGradient(
      width * 0.5,
      height * 0.28,
      40,
      width * 0.5,
      height * 0.42,
      Math.max(width, height) * 0.72
    );
    grad.addColorStop(0, tokens.canvasBgAlt);
    grad.addColorStop(1, tokens.canvasBg);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, width, height);
    ctx.strokeStyle = tokens.gridColor;
    ctx.lineWidth = 1;
    for (let gx = 0; gx <= width; gx += 72) {
      ctx.beginPath();
      ctx.moveTo(gx, 0);
      ctx.lineTo(gx, height);
      ctx.stroke();
    }
    ctx.restore();
  }
}
function computeStyleMotionProgress(localFrame, enterFrame, style) {
  const dur = Math.max(
    1,
    Math.round(style.motion.enterDurationFrames * style.motion.paceMultiplier)
  );
  const raw = clamp((localFrame - enterFrame) / dur, 0, 1);
  if (style.motion.enterStyle === "snap_cut") {
    const eased2 = raw >= 0.15 ? 1 : easeOutCubic(raw / 0.15);
    return { raw, eased: eased2, alpha: clamp(raw * 4, 0, 1), offsetX: 0, offsetY: lerp(14, 0, eased2) };
  }
  if (style.motion.enterStyle === "spring_pop") {
    const eased2 = easeOutBack(raw);
    return { raw, eased: eased2, alpha: clamp(raw * 2.2, 0, 1), offsetX: 0, offsetY: lerp(40, 0, eased2) };
  }
  if (style.motion.enterStyle === "fade_glide") {
    const eased2 = easeOutCubic(raw);
    return { raw, eased: eased2, alpha: eased2, offsetX: lerp(28, 0, eased2), offsetY: 0 };
  }
  const eased = easeOutCubic(raw);
  return { raw, eased, alpha: clamp(raw * 1.8, 0, 1), offsetX: 0, offsetY: lerp(32, 0, eased) };
}
function easeOutBack(t) {
  const c1 = 1.70158;
  const c3 = c1 + 1;
  const x = clamp(t, 0, 1);
  return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2);
}
function roundRect(ctx, x, y, w, h, r) {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}
function wrapLines(ctx, text, maxWidth) {
  const tokens = text.match(/[A-Za-z0-9.+%\-–$]+|./g) ?? [];
  const lines = [];
  let cur = "";
  for (const tok of tokens) {
    const test = cur + tok;
    if (ctx.measureText(test).width > maxWidth && cur.length > 0) {
      lines.push(cur);
      cur = tok === " " ? "" : tok;
    } else {
      cur = test;
    }
  }
  if (cur.length > 0) lines.push(cur);
  return lines;
}
function drawWrappedText(ctx, text, x, y, maxWidth, lineHeight) {
  const paragraphs = text.split("\n");
  let curY = y;
  for (const para of paragraphs) {
    const lines = wrapLines(ctx, para, maxWidth);
    for (let i = 0; i < lines.length; i++) {
      ctx.fillText(lines[i], x, curY);
      curY += lineHeight;
    }
  }
  return curY;
}
function drawStyledPlaceholder(ctx, dx, dy, dw, dh, dark = true) {
  ctx.save();
  ctx.beginPath();
  ctx.rect(dx, dy, dw, dh);
  ctx.clip();
  const grad = ctx.createLinearGradient(dx, dy, dx + dw, dy + dh);
  if (dark) {
    grad.addColorStop(0, "#131A26");
    grad.addColorStop(0.5, "#0F1520");
    grad.addColorStop(1, "#1A2233");
  } else {
    grad.addColorStop(0, "#E7E0D3");
    grad.addColorStop(0.5, "#DED6C6");
    grad.addColorStop(1, "#D6CCB9");
  }
  ctx.fillStyle = grad;
  ctx.fillRect(dx, dy, dw, dh);
  ctx.strokeStyle = dark ? "rgba(255, 255, 255, 0.045)" : "rgba(24, 24, 27, 0.06)";
  ctx.lineWidth = 1;
  const step = 24;
  for (let offset = -dh; offset < dw + dh; offset += step) {
    ctx.beginPath();
    ctx.moveTo(dx + offset, dy);
    ctx.lineTo(dx + offset - dh, dy + dh);
    ctx.stroke();
  }
  const cx = dx + dw / 2;
  const cy = dy + dh / 2;
  const ringR = Math.min(dw, dh) * 0.14;
  ctx.strokeStyle = dark ? "rgba(251, 191, 36, 0.24)" : "rgba(24, 24, 27, 0.18)";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(cx, cy, ringR, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(cx - ringR * 1.45, cy);
  ctx.lineTo(cx + ringR * 1.45, cy);
  ctx.moveTo(cx, cy - ringR * 1.45);
  ctx.lineTo(cx, cy + ringR * 1.45);
  ctx.stroke();
  ctx.strokeStyle = dark ? "rgba(255, 255, 255, 0.1)" : "rgba(24, 24, 27, 0.14)";
  ctx.lineWidth = 2;
  ctx.strokeRect(dx + 12, dy + 12, Math.max(0, dw - 24), Math.max(0, dh - 24));
  ctx.restore();
}
function drawCroppedCoverImage(ctx, img, dx, dy, dw, dh, cropFrac = { x: 0, y: 0, w: 1, h: 1 }, zoom = 1, panX = 0, panY = 0, fallbackDark = true) {
  let natW = 0;
  let natH = 0;
  if (typeof HTMLImageElement !== "undefined" && img instanceof HTMLImageElement) {
    if (!img.complete || img.naturalWidth === 0) {
      drawStyledPlaceholder(ctx, dx, dy, dw, dh, fallbackDark);
      return;
    }
    natW = img.naturalWidth;
    natH = img.naturalHeight;
  } else if (typeof HTMLCanvasElement !== "undefined" && img instanceof HTMLCanvasElement) {
    if (img.width === 0 || img.height === 0) {
      drawStyledPlaceholder(ctx, dx, dy, dw, dh, fallbackDark);
      return;
    }
    natW = img.width;
    natH = img.height;
  } else if (typeof HTMLVideoElement !== "undefined" && img instanceof HTMLVideoElement) {
    if (img.readyState < 2 || !img.videoWidth) {
      drawStyledPlaceholder(ctx, dx, dy, dw, dh, fallbackDark);
      return;
    }
    natW = img.videoWidth;
    natH = img.videoHeight;
  } else {
    drawStyledPlaceholder(ctx, dx, dy, dw, dh, fallbackDark);
    return;
  }
  const sx = natW * cropFrac.x;
  const sy = natH * cropFrac.y;
  const sw = Math.max(1, natW * cropFrac.w);
  const sh = Math.max(1, natH * cropFrac.h);
  const targetRatio = dw / Math.max(1, dh);
  const srcRatio = sw / sh;
  let drawSrcW = sw;
  let drawSrcH = sh;
  let drawSrcX = sx;
  let drawSrcY = sy;
  if (srcRatio > targetRatio) {
    drawSrcW = sh * targetRatio;
    drawSrcX = sx + (sw - drawSrcW) / 2;
  } else {
    drawSrcH = sw / targetRatio;
    drawSrcY = sy + (sh - drawSrcH) / 2;
  }
  const zoomedW = drawSrcW / zoom;
  const zoomedH = drawSrcH / zoom;
  const finalX = clamp(
    drawSrcX + (drawSrcW - zoomedW) / 2 + panX * (sw - zoomedW),
    sx,
    sx + sw - zoomedW
  );
  const finalY = clamp(
    drawSrcY + (drawSrcH - zoomedH) / 2 + panY * (sh - zoomedH),
    sy,
    sy + sh - zoomedH
  );
  ctx.drawImage(img, finalX, finalY, zoomedW, zoomedH, dx, dy, dw, dh);
}
function drawHeaderProgress(ctx, opts) {
  const { frame, totalFrames, width, seriesTitle, tag, dark } = opts;
  const progress = clamp(frame / Math.max(1, totalFrames - 1), 0, 1);
  ctx.save();
  ctx.fillStyle = dark ? "rgba(255,255,255,0.14)" : "rgba(24,24,27,0.14)";
  ctx.fillRect(56, 46, width - 112, 4);
  ctx.fillStyle = dark ? "#FBBF24" : "#C8342A";
  ctx.fillRect(56, 46, Math.max(12, (width - 112) * progress), 4);
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.font = `700 24px ${FONT}`;
  ctx.fillStyle = dark ? "rgba(248,250,252,0.82)" : "rgba(24,24,27,0.78)";
  ctx.fillText(seriesTitle, 56, 84);
  ctx.textAlign = "right";
  ctx.font = `700 22px ${MONO}, ${FONT}`;
  ctx.fillStyle = dark ? "#FBBF24" : "#C8342A";
  ctx.fillText(tag, width - 56, 84);
  ctx.restore();
}
function drawChangePctHeroBox(ctx, x, y, w, h, changePct, displayText, localF, enterFrame, numColor, accentLabel = "#94A3B8", heroMode = false, light = false) {
  const isPos = changePct >= 0;
  const dir = isPos ? -1 : 1;
  const chevRgb = isPos ? "239, 68, 68" : "16, 185, 129";
  const brightChevRgb = isPos ? "248, 113, 113" : "52, 211, 153";
  const elapsed = Math.max(0, localF - enterFrame);
  ctx.save();
  ctx.fillStyle = light ? heroMode ? "rgba(255, 255, 255, 0.88)" : "#F8FAFC" : "rgba(7, 11, 18, 0.88)";
  roundRect(ctx, x, y, w, h, 10);
  ctx.fill();
  ctx.strokeStyle = light ? heroMode ? "rgba(217, 119, 6, 0.36)" : "#E2E8F0" : heroMode ? "rgba(251, 191, 36, 0.25)" : `rgba(${chevRgb}, 0.16)`;
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.save();
  roundRect(ctx, x + 1, y + 1, Math.max(1, w - 2), Math.max(1, h - 2), 9);
  ctx.clip();
  const ambientPulse = 0.5 + 0.5 * Math.sin(elapsed * 0.06);
  const tintGrad = ctx.createLinearGradient(0, isPos ? y + h : y, 0, isPos ? y : y + h);
  tintGrad.addColorStop(0, `rgba(${chevRgb}, ${(light ? 0.02 : 0.02 + ambientPulse * 0.02).toFixed(3)})`);
  tintGrad.addColorStop(0.55, `rgba(${chevRgb}, ${(light ? 0.05 : 0.055 + ambientPulse * 0.03).toFixed(3)})`);
  tintGrad.addColorStop(1, `rgba(${chevRgb}, ${(light ? 0.08 : 0.1 + ambientPulse * 0.04).toFixed(3)})`);
  ctx.fillStyle = tintGrad;
  ctx.fillRect(x, y, w, h);
  const streakXs = [0.11, 0.23, 0.77, 0.89];
  const streakLen = Math.round(h * 0.38);
  const streakSpeed = heroMode ? 0.015 : 0.017;
  for (let si = 0; si < streakXs.length; si++) {
    const sp = (elapsed * streakSpeed + si * 0.27) % 1;
    const syCenter = dir === -1 ? lerp(y + h + streakLen * 0.5, y - streakLen * 0.5, sp) : lerp(y - streakLen * 0.5, y + h + streakLen * 0.5, sp);
    const sFade = Math.sin(sp * Math.PI);
    const sx = x + w * streakXs[si];
    const sGrad = ctx.createLinearGradient(sx, syCenter - streakLen * 0.5, sx, syCenter + streakLen * 0.5);
    sGrad.addColorStop(0, `rgba(${brightChevRgb}, 0)`);
    sGrad.addColorStop(0.5, `rgba(${brightChevRgb}, ${(sFade * (light ? 0.1 : 0.14)).toFixed(3)})`);
    sGrad.addColorStop(1, `rgba(${brightChevRgb}, 0)`);
    ctx.strokeStyle = sGrad;
    ctx.lineWidth = heroMode ? 2.2 : 1.5;
    ctx.beginPath();
    ctx.moveTo(sx, syCenter - streakLen * 0.5);
    ctx.lineTo(sx, syCenter + streakLen * 0.5);
    ctx.stroke();
  }
  const cx = x + w / 2;
  const halfW = Math.min(w * 0.38, heroMode ? 120 : 74);
  const tipH = Math.round(h * (heroMode ? 0.19 : 0.23));
  const bandH = Math.round(h * (heroMode ? 0.105 : 0.14));
  const cycleSpeed = heroMode ? 0.01 : 0.012;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.lineWidth = heroMode ? 3.5 : 2.5;
  for (let slot = 0; slot < 3; slot++) {
    const phase = (elapsed * cycleSpeed + slot / 3) % 1;
    const arrowY = dir === -1 ? lerp(y + h + tipH * 0.85, y - tipH * 0.85, phase) : lerp(y - tipH * 0.85, y + h + tipH * 0.85, phase);
    const edgeFade = Math.sin(phase * Math.PI);
    const fillAlpha = clamp(edgeFade * (light ? 0.1 : 0.15), 0, 0.18);
    const strokeAlpha = clamp(edgeFade * (light ? 0.18 : 0.25), 0, 0.28);
    const leadCenterY = arrowY + dir * (tipH * 0.5);
    const trailCenterY = leadCenterY - dir * bandH;
    const wingLeadY = arrowY - dir * (tipH * 0.5);
    const wingTrailY = wingLeadY - dir * bandH;
    ctx.fillStyle = `rgba(${chevRgb}, ${fillAlpha.toFixed(3)})`;
    ctx.beginPath();
    ctx.moveTo(cx - halfW, wingLeadY);
    ctx.lineTo(cx, leadCenterY);
    ctx.lineTo(cx + halfW, wingLeadY);
    ctx.lineTo(cx + halfW, wingTrailY);
    ctx.lineTo(cx, trailCenterY);
    ctx.lineTo(cx - halfW, wingTrailY);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = `rgba(${brightChevRgb}, ${strokeAlpha.toFixed(3)})`;
    ctx.beginPath();
    ctx.moveTo(cx - halfW, wingLeadY);
    ctx.lineTo(cx, leadCenterY);
    ctx.lineTo(cx + halfW, wingLeadY);
    ctx.stroke();
  }
  ctx.restore();
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  ctx.font = `800 ${heroMode ? 26 : 19}px ${FONT}`;
  ctx.fillStyle = light ? heroMode ? "#92400E" : "#475569" : accentLabel;
  ctx.fillText("\u6DA8\u8DCC\u5E45", x + 10, y + 6);
  const charCount = displayText.length;
  const baseFontSize = heroMode ? charCount >= 7 ? 80 : 92 : charCount >= 7 ? 45 : 54;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = `900 ${baseFontSize}px ${MONO}`;
  ctx.lineJoin = "round";
  ctx.miterLimit = 2;
  ctx.lineWidth = heroMode ? 14 : 10;
  ctx.strokeStyle = light ? "rgba(255, 255, 255, 0.92)" : "rgba(5, 8, 16, 0.94)";
  ctx.strokeText(displayText, x + w / 2, y + h * 0.58, w - 16);
  if (!light) {
    ctx.shadowColor = "rgba(0, 0, 0, 0.88)";
    ctx.shadowBlur = 14;
    ctx.shadowOffsetY = 3;
  }
  ctx.fillStyle = numColor;
  ctx.fillText(displayText, x + w / 2, y + h * 0.58, w - 16);
  ctx.shadowBlur = 0;
  ctx.shadowOffsetY = 0;
  ctx.restore();
}
function drawMiniIntradayChart(ctx, x, y, w, h, points, volumes, lineColor, drawT, loopPhase, accentLabel = "#94A3B8", heroMode = false, light = false, extremeLowTag, showAxisBounds = false, hideAvgLine = false) {
  ctx.save();
  ctx.fillStyle = light ? heroMode ? "rgba(255, 255, 255, 0.88)" : "#F8FAFC" : "rgba(7, 11, 18, 0.84)";
  roundRect(ctx, x, y, w, h, 10);
  ctx.fill();
  ctx.strokeStyle = light ? heroMode ? "rgba(217, 119, 6, 0.36)" : "#E2E8F0" : heroMode ? "rgba(251, 191, 36, 0.25)" : "rgba(255, 255, 255, 0.08)";
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  ctx.font = `800 ${heroMode ? 26 : 20}px ${FONT}`;
  ctx.fillStyle = light ? heroMode ? "#92400E" : "#475569" : accentLabel;
  ctx.fillText("\u5206\u65F6", x + 10, y + 6);
  ctx.textAlign = "right";
  ctx.font = `700 ${heroMode ? 21 : 17}px ${FONT}`;
  ctx.fillStyle = light ? "#64748B" : "rgba(148, 163, 184, 0.9)";
  ctx.fillText(heroMode ? "\u5168\u5929\u5206\u65F6\u8D70\u52BF" : "\u5168\u5929\u5206\u65F6", x + w - 9, y + 7);
  if (points.length < 2) {
    ctx.restore();
    return;
  }
  let minV = 0;
  let maxV = 0;
  for (const p of points) {
    if (p < minV) minV = p;
    if (p > maxV) maxV = p;
  }
  const span = Math.max(1.2, maxV - minV);
  const padMin = minV - span * 0.14;
  const padMax = maxV + span * 0.16;
  const plotX = x + 10;
  const plotW = w - 20;
  const plotTop = y + (heroMode ? 42 : 33);
  const axisLabelH = heroMode ? 26 : 21;
  const volHeight = Math.max(14, Math.round(h * 0.16));
  const plotBot = y + h - volHeight - axisLabelH - 6;
  const mapX = (idxFloat) => plotX + idxFloat / (points.length - 1) * plotW;
  const mapY = (v) => lerp(plotBot, plotTop, clamp((v - padMin) / (padMax - padMin), 0, 1));
  ctx.strokeStyle = light ? "rgba(15, 23, 42, 0.06)" : "rgba(255, 255, 255, 0.05)";
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(plotX + plotW * 0.5, plotTop);
  ctx.lineTo(plotX + plotW * 0.5, plotBot + volHeight);
  ctx.stroke();
  const zeroY = mapY(0);
  ctx.strokeStyle = light ? "rgba(15, 23, 42, 0.24)" : "rgba(255, 255, 255, 0.24)";
  ctx.lineWidth = 1;
  ctx.setLineDash([4, 4]);
  ctx.beginPath();
  ctx.moveTo(plotX, zeroY);
  ctx.lineTo(plotX + plotW, zeroY);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.textAlign = "left";
  ctx.textBaseline = "bottom";
  ctx.font = `700 ${heroMode ? 18 : 15}px ${MONO}`;
  ctx.fillStyle = light ? "#64748B" : "rgba(148, 163, 184, 0.8)";
  ctx.fillText("0%", plotX + 2, zeroY - 2);
  if (showAxisBounds) {
    const fmtBound = (v) => `${v >= 0 ? "+" : ""}${v.toFixed(1)}%`;
    ctx.save();
    ctx.textAlign = "right";
    ctx.font = `700 ${heroMode ? 17 : 13}px ${MONO}`;
    ctx.lineJoin = "round";
    ctx.lineWidth = 3.5;
    ctx.strokeStyle = light ? "rgba(255, 255, 255, 0.92)" : "rgba(6, 10, 18, 0.92)";
    ctx.fillStyle = light ? "rgba(71, 85, 105, 0.88)" : "rgba(226, 232, 240, 0.86)";
    ctx.textBaseline = "top";
    ctx.strokeText(fmtBound(maxV), plotX + plotW - 2, plotTop + 1);
    ctx.fillText(fmtBound(maxV), plotX + plotW - 2, plotTop + 1);
    ctx.textBaseline = "bottom";
    ctx.strokeText(fmtBound(minV), plotX + plotW - 2, plotBot - 1);
    ctx.fillText(fmtBound(minV), plotX + plotW - 2, plotBot - 1);
    ctx.restore();
  }
  const tickY = y + h - 2;
  ctx.textBaseline = "bottom";
  ctx.font = `700 ${heroMode ? 20 : 17}px ${FONT}`;
  ctx.fillStyle = light ? "#64748B" : "rgba(203, 213, 225, 0.86)";
  ctx.textAlign = "left";
  ctx.fillText("\u5F00\u76D8", plotX, tickY);
  ctx.textAlign = "center";
  ctx.fillText("\u76D8\u4E2D", plotX + plotW / 2, tickY);
  ctx.textAlign = "right";
  ctx.fillText("\u6536\u76D8", plotX + plotW, tickY);
  const prog = clamp(drawT, 0, 1);
  const maxFloatIdx = prog * (points.length - 1);
  const fullIdx = Math.floor(maxFloatIdx);
  const frac = maxFloatIdx - fullIdx;
  const tipX = fullIdx >= points.length - 1 ? mapX(points.length - 1) : mapX(fullIdx + frac);
  const tipVal = fullIdx >= points.length - 1 ? points[points.length - 1] : lerp(points[fullIdx], points[fullIdx + 1], frac);
  const tipY = mapY(tipVal);
  const volBaseY = y + h - axisLabelH - 2;
  const barW = Math.max(2, plotW / Math.max(1, volumes.length) * 0.62);
  volumes.forEach((v, vi) => {
    if (vi > maxFloatIdx + 0.3) return;
    const barAlpha = vi <= fullIdx ? 0.44 : 0.22;
    const bx = mapX(vi) - barW / 2;
    const bh = Math.max(2, v * volHeight);
    ctx.fillStyle = points[vi] >= (points[vi - 1] ?? points[0]) ? light ? `rgba(220, 38, 38, ${barAlpha})` : `rgba(248, 113, 113, ${barAlpha})` : light ? `rgba(5, 150, 105, ${barAlpha})` : `rgba(45, 212, 191, ${barAlpha})`;
    ctx.fillRect(bx, volBaseY - bh, barW, bh);
  });
  if (prog > 0.01) {
    const areaGrad = ctx.createLinearGradient(0, plotTop, 0, plotBot);
    areaGrad.addColorStop(0, light ? `${lineColor}33` : `${lineColor}44`);
    areaGrad.addColorStop(1, `${lineColor}05`);
    ctx.fillStyle = areaGrad;
    ctx.beginPath();
    ctx.moveTo(mapX(0), plotBot);
    for (let i = 0; i <= fullIdx; i++) {
      ctx.lineTo(mapX(i), mapY(points[i]));
    }
    ctx.lineTo(tipX, tipY);
    ctx.lineTo(tipX, plotBot);
    ctx.closePath();
    ctx.fill();
    if (!hideAvgLine) {
      const maPoints = [];
      let runningSum = 0;
      for (let i = 0; i < points.length; i++) {
        runningSum += points[i];
        maPoints.push(runningSum / (i + 1));
      }
      const maTipVal = fullIdx >= maPoints.length - 1 ? maPoints[maPoints.length - 1] : lerp(maPoints[fullIdx], maPoints[fullIdx + 1], frac);
      ctx.strokeStyle = light ? "rgba(217, 119, 6, 0.85)" : "rgba(251, 191, 36, 0.72)";
      ctx.lineWidth = heroMode ? 1.8 : 1.3;
      ctx.beginPath();
      for (let i = 0; i <= fullIdx; i++) {
        const px = mapX(i);
        const py = mapY(maPoints[i]);
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.lineTo(tipX, mapY(maTipVal));
      ctx.stroke();
    }
    ctx.strokeStyle = lineColor;
    ctx.lineWidth = heroMode ? 3.2 : 2.3;
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    ctx.beginPath();
    for (let i = 0; i <= fullIdx; i++) {
      const px = mapX(i);
      const py = mapY(points[i]);
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.lineTo(tipX, tipY);
    ctx.stroke();
    let dotX = tipX;
    let dotY = tipY;
    if (prog >= 0.999) {
      const scanFloat = loopPhase * (points.length - 1);
      const si = Math.min(points.length - 2, Math.floor(scanFloat));
      const sf = scanFloat - si;
      dotX = mapX(si + sf);
      dotY = mapY(lerp(points[si], points[si + 1], sf));
    }
    ctx.fillStyle = `${lineColor}4D`;
    ctx.beginPath();
    ctx.arc(dotX, dotY, heroMode ? 9 : 6.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = light ? lineColor : "#FFFFFF";
    ctx.beginPath();
    ctx.arc(dotX, dotY, heroMode ? 4 : 3, 0, Math.PI * 2);
    ctx.fill();
    if (extremeLowTag && !light) {
      let minIdx = 0;
      let minVal = points[0];
      for (let i = 1; i < points.length; i++) {
        if (points[i] < minVal) {
          minVal = points[i];
          minIdx = i;
        }
      }
      if (maxFloatIdx >= minIdx) {
        const pinReveal = clamp((maxFloatIdx - minIdx) / 6, 0, 1);
        const exX = mapX(minIdx);
        const exY = mapY(minVal);
        ctx.save();
        ctx.globalAlpha = pinReveal;
        ctx.fillStyle = "rgba(251, 191, 36, 0.34)";
        ctx.beginPath();
        ctx.arc(exX, exY, 7.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = "#FDE047";
        ctx.beginPath();
        ctx.arc(exX, exY, 3.6, 0, Math.PI * 2);
        ctx.fill();
        ctx.font = `800 ${heroMode ? 20 : 16}px ${MONO}, ${FONT}`;
        const pillTextW = ctx.measureText(extremeLowTag).width;
        const pillW = pillTextW + 16;
        const pillH = heroMode ? 30 : 25;
        const pillX = clamp(exX + 8, plotX + 2, plotX + plotW - pillW - 2);
        const pillY = clamp(exY - pillH - 6, plotTop + 2, plotBot - pillH - 2);
        ctx.fillStyle = "rgba(12, 18, 32, 0.92)";
        roundRect(ctx, pillX, pillY, pillW, pillH, 6);
        ctx.fill();
        ctx.strokeStyle = "rgba(251, 191, 36, 0.78)";
        ctx.lineWidth = 1.2;
        ctx.stroke();
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillStyle = "#FDE047";
        ctx.fillText(extremeLowTag, pillX + pillW / 2, pillY + pillH / 2 + 0.5);
        ctx.restore();
      }
    }
  }
  ctx.restore();
}
function drawCleanIndexCard(ctx, x, y, w, h, item, localF, enterFrame, slideFrom, options) {
  if (localF < enterFrame) return;
  const light = Boolean(options?.light);
  const polished = Boolean(options?.polished);
  const activeGlow = Boolean(options?.activeGlow);
  const heroInstant = Boolean(options?.heroInstantReveal);
  const p = getCardEnterProgress(localF, enterFrame, 16);
  const e = easeOutCubic(p);
  const heroShapeNote = options?.heroShapeNote;
  const isHero = Boolean(heroShapeNote);
  const isCompact = !isHero && h <= 226;
  const isPending = Boolean(item.pendingLabel);
  const isPos = item.changePct >= 0;
  const pctColor = isPending ? "#94A3B8" : options?.accentColorOverride ?? (light ? isPos ? "#DC2626" : "#059669" : isPos ? "#F87171" : item.color);
  ctx.save();
  ctx.globalAlpha = clamp(p * 1.6, 0, 1);
  if (slideFrom === "left") ctx.translate(lerp(-140, 0, e), 0);
  else if (slideFrom === "right") ctx.translate(lerp(140, 0, e), 0);
  else if (slideFrom === "bottom") ctx.translate(0, lerp(90, 0, e));
  else ctx.translate(0, lerp(-50, 0, e));
  if (light) {
    ctx.shadowColor = "rgba(15, 23, 42, 0.08)";
    ctx.shadowBlur = 18;
    ctx.shadowOffsetY = 6;
    if (isHero) {
      const heroBg = ctx.createLinearGradient(x, y, x + w, y + h);
      heroBg.addColorStop(0, "#FFFBEB");
      heroBg.addColorStop(1, "#FEF3C7");
      ctx.fillStyle = heroBg;
    } else {
      ctx.fillStyle = "#FFFFFF";
    }
  } else if (isHero) {
    if (polished && activeGlow) {
      ctx.shadowColor = "rgba(251, 191, 36, 0.28)";
      ctx.shadowBlur = 28;
    }
    const heroBg = ctx.createLinearGradient(x, y, x + w, y + h);
    heroBg.addColorStop(0, polished ? "rgba(251, 191, 36, 0.2)" : "rgba(251, 191, 36, 0.16)");
    heroBg.addColorStop(0.55, polished ? "rgba(17, 24, 39, 0.94)" : "rgba(251, 191, 36, 0.08)");
    heroBg.addColorStop(1, polished ? "rgba(6, 10, 18, 0.96)" : "rgba(251, 191, 36, 0.04)");
    ctx.fillStyle = heroBg;
  } else if (polished) {
    if (activeGlow) {
      ctx.shadowColor = isPending ? "rgba(148, 163, 184, 0.2)" : `${pctColor}44`;
      ctx.shadowBlur = 24;
    }
    const glassBg = ctx.createLinearGradient(x, y, x, y + h);
    glassBg.addColorStop(0, activeGlow ? "#111A2E" : "#0B111E");
    glassBg.addColorStop(1, "#050810");
    ctx.fillStyle = glassBg;
  } else {
    ctx.fillStyle = "rgba(255, 255, 255, 0.045)";
  }
  roundRect(ctx, x, y, w, h, isHero ? 18 : 14);
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.shadowOffsetY = 0;
  ctx.strokeStyle = light ? isHero ? "rgba(217, 119, 6, 0.65)" : p < 0.9 ? pctColor : "#CBD5E1" : isHero ? activeGlow ? "#FACC15" : "rgba(251, 191, 36, 0.65)" : activeGlow || p < 0.9 ? pctColor : polished ? "rgba(255, 255, 255, 0.14)" : "rgba(255, 255, 255, 0.12)";
  ctx.lineWidth = isHero ? activeGlow ? 3 : 2.5 : activeGlow || p < 0.9 ? 2.2 : 1.3;
  ctx.stroke();
  if (polished && !light) {
    const rimGrad = ctx.createLinearGradient(x + 18, y, x + w - 18, y);
    rimGrad.addColorStop(0, "rgba(255, 255, 255, 0)");
    rimGrad.addColorStop(0.5, activeGlow ? "rgba(255, 255, 255, 0.34)" : "rgba(255, 255, 255, 0.16)");
    rimGrad.addColorStop(1, "rgba(255, 255, 255, 0)");
    ctx.fillStyle = rimGrad;
    ctx.fillRect(x + 18, y + 1, w - 36, 1.5);
  }
  if (!polished || light) {
    ctx.fillStyle = pctColor;
    roundRect(ctx, x, y + 14, isHero ? 8 : 6, h - 28, 4);
    ctx.fill();
  }
  const headerCenterY = isHero ? 44 : isCompact ? 29 : 35;
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.font = `900 ${isHero ? 48 : isCompact ? 33 : 36}px ${FONT}`;
  ctx.fillStyle = light ? isHero ? "#78350F" : "#0F172A" : isHero ? "#FEF3C7" : "#F8FAFC";
  ctx.fillText(item.name, x + (isHero ? 28 : 18), y + headerCenterY, w - (isHero ? 56 : 36));
  const padX = isHero ? 24 : 14;
  const chartTop = y + (isHero ? 88 : isCompact ? 54 : 68);
  const chartH = isHero ? heroInstant ? h - 226 : h - 202 : h - (isCompact ? 66 : 82);
  const kW = isHero ? 336 : Math.min(286, Math.round((w - padX * 2 - 10) * 0.42));
  const intraW = w - padX * 2 - kW - (isHero ? 14 : 10);
  if (isPending) {
    const leftX = x + padX;
    const rightX = x + padX + kW + (isHero ? 14 : 10);
    const labelCol = light ? "#475569" : "#94A3B8";
    ctx.fillStyle = light ? "#F8FAFC" : "rgba(7, 11, 18, 0.88)";
    roundRect(ctx, leftX, chartTop, kW, chartH, 10);
    ctx.fill();
    ctx.strokeStyle = light ? "#E2E8F0" : "rgba(148, 163, 184, 0.18)";
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    ctx.font = `800 ${isHero ? 26 : 19}px ${FONT}`;
    ctx.fillStyle = labelCol;
    ctx.fillText("\u6DA8\u8DCC\u5E45", leftX + 10, chartTop + 6);
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = `900 ${isHero ? 56 : 36}px ${FONT}`;
    ctx.fillStyle = light ? "#64748B" : "#CBD5E1";
    ctx.fillText(item.pendingLabel ?? "\u5F85\u5F00\u76D8", leftX + kW / 2, chartTop + chartH * 0.58, kW - 18);
    ctx.fillStyle = light ? "#F8FAFC" : "rgba(7, 11, 18, 0.84)";
    roundRect(ctx, rightX, chartTop, intraW, chartH, 10);
    ctx.fill();
    ctx.strokeStyle = light ? "#E2E8F0" : "rgba(148, 163, 184, 0.16)";
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    ctx.font = `800 ${isHero ? 26 : 20}px ${FONT}`;
    ctx.fillStyle = labelCol;
    ctx.fillText("\u5206\u65F6", rightX + 10, chartTop + 6);
    ctx.textAlign = "right";
    ctx.font = `700 ${isHero ? 21 : 16}px ${FONT}`;
    ctx.fillStyle = light ? "#94A3B8" : "rgba(148, 163, 184, 0.72)";
    ctx.fillText("\u6682\u672A\u5F00\u76D8", rightX + intraW - 9, chartTop + 7);
    const midY = chartTop + chartH * 0.56;
    ctx.strokeStyle = light ? "rgba(15, 23, 42, 0.16)" : "rgba(255, 255, 255, 0.16)";
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(rightX + 12, midY);
    ctx.lineTo(rightX + intraW - 12, midY);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = `700 ${isHero ? 26 : 20}px ${FONT}`;
    ctx.fillStyle = light ? "#64748B" : "rgba(148, 163, 184, 0.85)";
    ctx.fillText("\u5F00\u76D8\u540E\u66F4\u65B0\u5B9E\u76D8", rightX + intraW / 2, midY - 12, intraW - 20);
  } else {
    const valT = easeOutCubic(clamp((localF - enterFrame) / 18, 0, 1));
    const curVal = lerp(0, item.changePct, valT);
    const valStr = `${curVal >= 0 ? "+" : ""}${curVal.toFixed(2)}%`;
    const heroNumColor = options?.accentColorOverride ? options.accentColorOverride : light ? isPos ? "#DC2626" : "#059669" : isPos ? "#F87171" : "#34D399";
    const intraDrawT = clamp((localF - enterFrame - 6) / 34, 0, 1);
    const loopPhase = (localF + enterFrame) % 90 / 90;
    drawChangePctHeroBox(
      ctx,
      x + padX,
      chartTop,
      kW,
      chartH,
      item.changePct,
      valStr,
      localF,
      enterFrame,
      heroNumColor,
      light ? isHero ? "#92400E" : "#475569" : isHero ? "#FDE68A" : "#94A3B8",
      isHero,
      light
    );
    drawMiniIntradayChart(
      ctx,
      x + padX + kW + (isHero ? 14 : 10),
      chartTop,
      intraW,
      chartH,
      item.points,
      item.volumes,
      pctColor,
      intraDrawT,
      loopPhase,
      light ? isHero ? "#92400E" : "#475569" : isHero ? "#FDE68A" : "#94A3B8",
      isHero,
      light,
      item.extremeLowTag,
      Boolean(options?.showAxisBounds),
      Boolean(options?.hideAvgLine)
    );
  }
  if (heroShapeNote) {
    if (heroInstant) {
      const noteEnter = enterFrame + 4;
      if (localF >= noteEnter) {
        const revealT = easeOutCubic(clamp((localF - noteEnter) / 14, 0, 1));
        const noteSize = 39;
        ctx.save();
        ctx.globalAlpha *= revealT;
        ctx.translate(0, lerp(18, 0, revealT));
        ctx.textAlign = "left";
        ctx.textBaseline = "top";
        ctx.font = `800 ${noteSize}px ${FONT}`;
        ctx.fillStyle = light ? "#92400E" : "#FDE68A";
        drawWrappedText(
          ctx,
          heroShapeNote,
          x + 26,
          y + h - 124,
          w - 52,
          53
        );
        ctx.restore();
      }
    } else {
      const noteStart = options?.heroNoteStartFrame ?? enterFrame + 30;
      const noteEnd = options?.heroNoteEndFrame ?? noteStart + 32;
      const noteRes = sliceTypewriterText(heroShapeNote, localF, noteStart, noteEnd);
      const noteSize = 36;
      ctx.textAlign = "left";
      ctx.textBaseline = "top";
      ctx.font = `800 ${noteSize}px ${FONT}`;
      ctx.fillStyle = light ? "#92400E" : "#FDE68A";
      const caret = noteRes.typing && Math.floor(localF / 7) % 2 === 0 ? " \u258C" : "";
      drawWrappedText(
        ctx,
        noteRes.visible + caret,
        x + 26,
        y + h - 98,
        w - 52,
        noteSize + 8
      );
    }
  }
  ctx.restore();
}
function drawTypewriterSummaryStrip(ctx, x, y, w, h, accentColor, title, reasonText, localF, titleFrame, typeStartFrame, typeEndFrame, titleSize, bodySize, holdPauseUntilFrame, light = false, polished = false, activeGlow = false, instantReveal = false, lineSpacing) {
  if (localF < titleFrame) return;
  const enterT = easeOutCubic(clamp((localF - titleFrame) / (instantReveal ? 14 : 10), 0, 1));
  const typed = instantReveal ? { visible: reasonText, typing: false } : sliceTypewriterText(reasonText, localF, typeStartFrame, typeEndFrame);
  const showHoldCursor = !instantReveal && holdPauseUntilFrame !== void 0 && localF >= typeEndFrame && localF < holdPauseUntilFrame && Math.floor(localF / 10) % 2 === 0;
  const caret = !instantReveal && (typed.typing && Math.floor(localF / 6) % 2 === 0 || showHoldCursor) ? "\u258C" : "";
  ctx.save();
  ctx.globalAlpha = enterT;
  if (instantReveal) {
    ctx.translate(0, lerp(20, 0, enterT));
  }
  if (light) {
    ctx.shadowColor = "rgba(15, 23, 42, 0.06)";
    ctx.shadowBlur = 12;
    ctx.shadowOffsetY = 4;
    ctx.fillStyle = "#F8FAFC";
  } else if (polished) {
    const bg = ctx.createLinearGradient(x, y, x + w, y + h);
    bg.addColorStop(0, activeGlow ? "rgba(17, 25, 42, 0.96)" : "rgba(11, 16, 28, 0.92)");
    bg.addColorStop(1, "rgba(6, 9, 16, 0.94)");
    ctx.fillStyle = bg;
  } else {
    ctx.fillStyle = "rgba(15, 23, 42, 0.85)";
  }
  roundRect(ctx, x, y, w, h, 12);
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.shadowOffsetY = 0;
  ctx.strokeStyle = light ? "#CBD5E1" : activeGlow ? `${accentColor}88` : "rgba(255, 255, 255, 0.1)";
  ctx.lineWidth = activeGlow ? 1.6 : 1;
  ctx.stroke();
  if (!polished || light) {
    ctx.fillStyle = accentColor;
    roundRect(ctx, x, y + 10, 6, h - 20, 3);
    ctx.fill();
  }
  const topPad = instantReveal ? 14 : h <= 162 ? 10 : 12;
  const titleGap = instantReveal ? 12 : h <= 162 ? 6 : 8;
  const bodyLH = lineSpacing ?? (instantReveal ? bodySize + 15 : bodySize + (h <= 162 ? 7 : 8));
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  ctx.font = `900 ${titleSize}px ${FONT}`;
  ctx.fillStyle = accentColor;
  ctx.fillText(title, x + 20, y + topPad);
  if (instantReveal || localF >= typeStartFrame) {
    ctx.font = `600 ${bodySize}px ${FONT}`;
    ctx.fillStyle = light ? "#1E293B" : "#F1F5F9";
    drawWrappedText(
      ctx,
      typed.visible + caret,
      x + 20,
      y + topPad + titleSize + titleGap,
      w - 38,
      bodyLH
    );
  }
  ctx.restore();
}

// src/video/engine/scenes/AnimatedPosterStageScene.ts
function getPosterNaturalSize(img) {
  if (!img || !img.complete || img.naturalWidth === 0 || img.naturalHeight === 0) {
    return null;
  }
  return { natW: img.naturalWidth, natH: img.naturalHeight };
}
function easeInOutCubic(t) {
  const x = clamp(t, 0, 1);
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}
function drawPosterCameraView(ctx, img, nat, dx, dy, dw, dh, cx, cy, spanW, light = true) {
  if (!img || !nat) {
    drawStyledPlaceholder(ctx, dx, dy, dw, dh, !light);
    return { sx: 0, sy: 0, sw: 1, sh: 1 };
  }
  const targetAspect = dw / Math.max(1, dh);
  let sw = clamp(spanW, 0.18, 1) * nat.natW;
  let sh = sw / targetAspect;
  if (sh > nat.natH) {
    sh = nat.natH;
    sw = sh * targetAspect;
  }
  if (sw > nat.natW) {
    sw = nat.natW;
    sh = sw / targetAspect;
  }
  const sx = clamp(cx * nat.natW - sw / 2, 0, Math.max(0, nat.natW - sw));
  const sy = clamp(cy * nat.natH - sh / 2, 0, Math.max(0, nat.natH - sh));
  ctx.drawImage(img, sx, sy, sw, sh, dx, dy, dw, dh);
  return { sx, sy, sw, sh };
}
function mapPosterToScreen(nx, ny, nat, cam, dx, dy, dw, dh) {
  const px = nx * nat.natW;
  const py = ny * nat.natH;
  return {
    x: dx + (px - cam.sx) / Math.max(1, cam.sw) * dw,
    y: dy + (py - cam.sy) / Math.max(1, cam.sh) * dh
  };
}
function drawTopProgressHairline(ctx, frame, totalFrames, width, accentColor, light) {
  const progress = clamp(frame / Math.max(1, totalFrames - 1), 0, 1);
  ctx.save();
  ctx.fillStyle = light ? "rgba(255, 255, 255, 0.72)" : "rgba(0, 0, 0, 0.78)";
  ctx.fillRect(0, 0, width, 10);
  ctx.fillStyle = light ? "rgba(15, 23, 42, 0.14)" : "rgba(255, 255, 255, 0.16)";
  ctx.fillRect(0, 0, width, 6);
  ctx.fillStyle = accentColor;
  ctx.fillRect(0, 0, Math.max(12, width * progress), 6);
  ctx.restore();
}
function drawDaylightPillCard(ctx, x, y, w, h, accentColor, title, alpha = 1, metricRight, light = true) {
  if (alpha <= 0.01) return;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.shadowColor = light ? "rgba(15, 23, 42, 0.18)" : "rgba(0, 0, 0, 0.72)";
  ctx.shadowBlur = 26;
  ctx.shadowOffsetY = 8;
  ctx.fillStyle = light ? "rgba(255, 255, 255, 0.95)" : "rgba(7, 10, 18, 0.94)";
  roundRect(ctx, x, y, w, h, 20);
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.shadowOffsetY = 0;
  ctx.strokeStyle = accentColor;
  ctx.lineWidth = 3;
  ctx.stroke();
  ctx.fillStyle = accentColor;
  roundRect(ctx, x + 12, y + 16, 8, h - 32, 4);
  ctx.fill();
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.font = `900 32px ${FONT}`;
  ctx.fillStyle = light ? "#0F172A" : "#F8FAFC";
  const maxTitleW = metricRight ? w - 260 : w - 56;
  ctx.fillText(title, x + 34, y + h / 2, maxTitleW);
  if (metricRight) {
    ctx.textAlign = "right";
    ctx.font = `900 44px ${MONO}, ${FONT}`;
    ctx.fillStyle = accentColor;
    ctx.fillText(metricRight, x + w - 28, y + h / 2);
  }
  ctx.restore();
}
function drawReticleBrackets(ctx, x, y, w, h, len, color, lineWidth = 4) {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = lineWidth;
  ctx.lineCap = "square";
  ctx.beginPath();
  ctx.moveTo(x, y + len);
  ctx.lineTo(x, y);
  ctx.lineTo(x + len, y);
  ctx.moveTo(x + w - len, y);
  ctx.lineTo(x + w, y);
  ctx.lineTo(x + w, y + len);
  ctx.moveTo(x, y + h - len);
  ctx.lineTo(x, y + h);
  ctx.lineTo(x + len, y + h);
  ctx.moveTo(x + w - len, y + h);
  ctx.lineTo(x + w, y + h);
  ctx.lineTo(x + w, y + h - len);
  ctx.stroke();
  ctx.restore();
}
function renderCameraCrashTour(rc, data, img, nat) {
  const { ctx, frame, localFrame: localF, timeline } = rc;
  const { width, height, totalFrames } = timeline;
  const isLight = data.theme === "light";
  const alertCol = isLight ? "#DC2626" : "#F87171";
  ctx.fillStyle = isLight ? "#FFFFFF" : "#000000";
  ctx.fillRect(0, 0, width, height);
  let cx = 0.5;
  let cy = 0.24;
  let spanW = 0.844;
  if (localF < 32) {
    const t = easeOutCubic(localF / 24);
    cx = 0.5;
    cy = lerp(0.18, 0.23, t);
    spanW = lerp(0.74, 0.844, t);
  } else if (localF < 92) {
    const t = easeInOutCubic((localF - 32) / 20);
    cx = lerp(0.5, 0.23, t);
    cy = lerp(0.23, 0.34, t);
    spanW = lerp(0.844, 0.53, t);
  } else if (localF < 152) {
    const t = easeInOutCubic((localF - 92) / 22);
    cx = lerp(0.23, 0.62, t);
    cy = lerp(0.34, 0.48, t);
    spanW = lerp(0.53, 0.6, t);
  } else if (localF < 208) {
    const t = easeInOutCubic((localF - 152) / 20);
    cx = lerp(0.62, 0.43, t);
    cy = lerp(0.48, 0.72, t);
    spanW = lerp(0.6, 0.844, t);
  } else {
    const t = easeOutCubic((localF - 208) / 20);
    cx = lerp(0.43, 0.5, t);
    cy = lerp(0.72, 0.56, t);
    spanW = 0.844;
  }
  const cam = drawPosterCameraView(ctx, img, nat, 0, 0, width, height, cx, cy, spanW, isLight);
  if (localF < 42 && nat) {
    const p33 = mapPosterToScreen(0.73, 0.11, nat, cam, 0, 0, width, height);
    for (let r = 0; r < 3; r++) {
      const rp = clamp((localF - r * 7) / 28, 0, 1);
      if (rp <= 0 || rp >= 1) continue;
      ctx.save();
      ctx.strokeStyle = `rgba(239, 68, 68, ${(1 - rp) * 0.84})`;
      ctx.lineWidth = lerp(8, 2, rp);
      ctx.beginPath();
      ctx.arc(p33.x, p33.y, lerp(36, 420, easeOutCubic(rp)), 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
  }
  if (localF >= 34 && localF < 92) {
    const inT = easeOutBack(clamp((localF - 34) / 12, 0, 1));
    const outT = localF > 84 ? clamp((92 - localF) / 8, 0, 1) : 1;
    const valT = easeOutCubic(clamp((localF - 38) / 22, 0, 1));
    const pceVal = lerp(2.8, 3.3, valT).toFixed(1);
    ctx.save();
    ctx.globalAlpha = inT * outT;
    const cardW = 470;
    const cardH = 148;
    const cardX = width - cardW - 44;
    const cardY = 82;
    ctx.shadowColor = isLight ? "rgba(15, 23, 42, 0.2)" : "rgba(0, 0, 0, 0.72)";
    ctx.shadowBlur = 24;
    ctx.fillStyle = isLight ? "rgba(255, 255, 255, 0.95)" : "rgba(7, 10, 18, 0.94)";
    roundRect(ctx, cardX, cardY, cardW, cardH, 22);
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.strokeStyle = alertCol;
    ctx.lineWidth = 3.5;
    ctx.stroke();
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    ctx.font = `800 24px ${FONT}`;
    ctx.fillStyle = isLight ? "#475569" : "#94A3B8";
    ctx.fillText("10\u6708\u6838\u5FC3PCE \xB7 \u8D85\u9884\u671F", cardX + 26, cardY + 20);
    ctx.font = `900 58px ${MONO}, ${FONT}`;
    ctx.fillStyle = alertCol;
    ctx.fillText(`${pceVal}%`, cardX + 26, cardY + 60);
    ctx.textAlign = "right";
    ctx.font = `800 24px ${FONT}`;
    ctx.fillStyle = isLight ? "#0F172A" : "#F8FAFC";
    ctx.fillText("2023.11\u4EE5\u6765\u9AD8\u4F4D", cardX - 24 + cardW, cardY + 86);
    ctx.restore();
  }
  if (localF >= 94 && localF < 152) {
    const inT = easeOutCubic(clamp((localF - 94) / 10, 0, 1));
    const outT = localF > 144 ? clamp((152 - localF) / 8, 0, 1) : 1;
    const pctT = easeOutCubic(clamp((localF - 98) / 26, 0, 1));
    const pctVal = Math.round(lerp(45, 99, pctT));
    ctx.save();
    ctx.globalAlpha = inT * outT;
    const gx = 220;
    const gy = 250;
    ctx.shadowColor = isLight ? "rgba(15, 23, 42, 0.22)" : "rgba(0, 0, 0, 0.78)";
    ctx.shadowBlur = 28;
    ctx.fillStyle = isLight ? "rgba(255, 255, 255, 0.95)" : "rgba(7, 10, 18, 0.94)";
    ctx.beginPath();
    ctx.arc(gx, gy, 134, 0, Math.PI * 2);
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.lineWidth = 14;
    ctx.strokeStyle = isLight ? "#E2E8F0" : "rgba(255, 255, 255, 0.14)";
    ctx.beginPath();
    ctx.arc(gx, gy, 108, -Math.PI * 0.5, Math.PI * 1.5);
    ctx.stroke();
    ctx.strokeStyle = alertCol;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.arc(gx, gy, 108, -Math.PI * 0.5, -Math.PI * 0.5 + Math.PI * 2 * pctVal / 100);
    ctx.stroke();
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = `900 54px ${MONO}, ${FONT}`;
    ctx.fillStyle = alertCol;
    ctx.fillText(`${pctVal}%`, gx, gy - 10);
    ctx.font = `800 22px ${FONT}`;
    ctx.fillStyle = isLight ? "#0F172A" : "#F8FAFC";
    ctx.fillText("\u52A0\u606F\u6982\u7387\u98D9\u5347", gx, gy + 42);
    ctx.restore();
  }
  if (localF >= 152 && localF < 212) {
    const inT = easeOutCubic(clamp((localF - 152) / 10, 0, 1));
    const outT = localF > 202 ? clamp((212 - localF) / 10, 0, 1) : 1;
    if (nat) {
      const pts = [
        [0.06, 0.64],
        [0.24, 0.69],
        [0.37, 0.63],
        [0.54, 0.72],
        [0.64, 0.67],
        [0.77, 0.78]
      ].map(([nx, ny]) => mapPosterToScreen(nx, ny, nat, cam, 0, 0, width, height));
      const traceT = clamp((localF - 156) / 26, 0, 1);
      const segs = pts.length - 1;
      const curF = traceT * segs;
      const fullS = Math.floor(curF);
      const frac = curF - fullS;
      ctx.save();
      ctx.globalAlpha = inT * outT;
      ctx.strokeStyle = "#FFFFFF";
      ctx.lineWidth = 10;
      ctx.lineJoin = "round";
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      for (let i = 1; i <= fullS; i++) ctx.lineTo(pts[i].x, pts[i].y);
      if (fullS < segs) {
        ctx.lineTo(
          lerp(pts[fullS].x, pts[fullS + 1].x, frac),
          lerp(pts[fullS].y, pts[fullS + 1].y, frac)
        );
      }
      ctx.stroke();
      ctx.strokeStyle = "#EF4444";
      ctx.lineWidth = 5;
      ctx.stroke();
      const tipX = fullS >= segs ? pts[segs].x : lerp(pts[fullS].x, pts[fullS + 1].x, frac);
      const tipY = fullS >= segs ? pts[segs].y : lerp(pts[fullS].y, pts[fullS + 1].y, frac);
      ctx.fillStyle = "#FFFFFF";
      ctx.beginPath();
      ctx.arc(tipX, tipY, 12, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#EF4444";
      ctx.beginPath();
      ctx.arc(tipX, tipY, 7, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
    ctx.save();
    ctx.globalAlpha = inT * outT;
    const tapeY = height - 96;
    ctx.shadowColor = isLight ? "rgba(15, 23, 42, 0.18)" : "rgba(0, 0, 0, 0.72)";
    ctx.shadowBlur = 18;
    ctx.fillStyle = isLight ? "rgba(255, 255, 255, 0.96)" : "rgba(4, 7, 13, 0.96)";
    ctx.fillRect(0, tapeY, width, 96);
    ctx.shadowBlur = 0;
    ctx.fillStyle = alertCol;
    ctx.fillRect(0, tapeY, width, 5);
    const tickerText = "NVDA -3.8%   \u25BC   MSFT -2.9%   \u25BC   AAPL -3.1%   \u25BC   META -3.2%   \u25BC   \u901A\u80C0\u4E0D\u80AF\u964D \xB7 \u79D1\u6280\u6743\u91CD\u77ED\u671F\u627F\u538B   \u25BC   ";
    ctx.font = `900 32px ${MONO}, ${FONT}`;
    ctx.textBaseline = "middle";
    ctx.textAlign = "left";
    const textW = ctx.measureText(tickerText).width;
    const scrollX = -((localF - 152) * 8) % textW;
    ctx.fillStyle = isLight ? "#0F172A" : "#F8FAFC";
    ctx.fillText(tickerText, scrollX, tapeY + 50);
    ctx.fillText(tickerText, scrollX + textW, tapeY + 50);
    ctx.restore();
  }
  if (localF >= 208) {
    const finT = easeOutCubic(clamp((localF - 208) / 14, 0, 1));
    drawDaylightPillCard(
      ctx,
      44,
      height - 136,
      width - 88,
      92,
      alertCol,
      data.bottomTicker,
      finT,
      void 0,
      isLight
    );
  }
  if (localF < 6) {
    ctx.save();
    ctx.fillStyle = isLight ? `rgba(255, 255, 255, ${lerp(0.85, 0, localF / 6)})` : `rgba(248, 113, 113, ${lerp(0.35, 0, localF / 6)})`;
    ctx.fillRect(0, 0, width, height);
    ctx.restore();
  }
  drawTopProgressHairline(ctx, frame, totalFrames, width, alertCol, isLight);
}
function renderSplitPrismCompare(rc, data, img, nat) {
  const { ctx, frame, localFrame: localF, timeline } = rc;
  const { width, height, totalFrames } = timeline;
  const isLight = data.theme === "light";
  const cyanCol = isLight ? "#0284C7" : "#38BDF8";
  const riskCol = isLight ? "#DC2626" : "#F87171";
  const bullCol = isLight ? "#059669" : "#34D399";
  ctx.fillStyle = isLight ? "#FFFFFF" : "#000000";
  ctx.fillRect(0, 0, width, height);
  if (localF >= 136 && localF < 208) {
    const splitAge = localF - 136;
    const inT = easeOutCubic(clamp(splitAge / 14, 0, 1));
    const outT = localF > 196 ? easeInOutCubic((localF - 196) / 12) : 0;
    const gutter = lerp(18, 0, outT);
    const halfH = (height - gutter) / 2;
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, width, halfH);
    ctx.clip();
    ctx.translate(lerp(-180, 0, inT), 0);
    drawPosterCameraView(ctx, img, nat, 0, 0, width, halfH, 0.255, 0.665, 0.49, isLight);
    ctx.restore();
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, halfH + gutter, width, halfH);
    ctx.clip();
    ctx.translate(lerp(180, 0, inT), 0);
    drawPosterCameraView(
      ctx,
      img,
      nat,
      0,
      halfH + gutter,
      width,
      halfH,
      0.745,
      0.665,
      0.49,
      isLight
    );
    ctx.restore();
    const badgeAlpha = inT * (1 - outT);
    if (badgeAlpha > 0.02) {
      ctx.save();
      ctx.globalAlpha = badgeAlpha;
      ctx.fillStyle = isLight ? "#FFFFFF" : "#000000";
      ctx.fillRect(0, halfH, width, gutter);
      drawDaylightPillCard(
        ctx,
        44,
        46,
        width - 88,
        92,
        riskCol,
        "\u98CE\u9669\u7AEF \xB7 CoreWeave 5Y CDS",
        1,
        "15.34%",
        isLight
      );
      drawDaylightPillCard(
        ctx,
        44,
        height - 134,
        width - 88,
        92,
        bullCol,
        "\u666F\u6C14\u7AEF \xB7 \u9AD8\u7AEFPCB\u8BA2\u5355\u6392\u81F3",
        1,
        "2028\u5E74",
        isLight
      );
      ctx.shadowColor = isLight ? "rgba(15, 23, 42, 0.28)" : "rgba(0, 0, 0, 0.85)";
      ctx.shadowBlur = 24;
      ctx.fillStyle = isLight ? "#FFFFFF" : "#000000";
      ctx.beginPath();
      ctx.arc(width / 2, height * 0.5, 58, 0, Math.PI * 2);
      ctx.fill();
      ctx.shadowBlur = 0;
      ctx.strokeStyle = isLight ? "#0F172A" : "#F8FAFC";
      ctx.lineWidth = 5;
      ctx.stroke();
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.font = `900 40px ${MONO}, ${FONT}`;
      ctx.fillStyle = isLight ? "#0F172A" : "#F8FAFC";
      ctx.fillText("VS", width / 2, height * 0.5 + 2);
      ctx.restore();
    }
  } else {
    let cx = 0.5;
    let cy = 0.34;
    let spanW = 0.844;
    if (localF < 84) {
      const t = easeInOutCubic(clamp((localF - 24) / 30, 0, 1));
      cx = 0.5;
      cy = lerp(0.28, 0.35, t);
      spanW = 0.844;
    } else if (localF < 136) {
      const t = easeInOutCubic(clamp((localF - 84) / 18, 0, 1));
      cx = 0.5;
      cy = lerp(0.35, 0.49, t);
      spanW = lerp(0.844, 0.78, t);
    } else {
      const t = easeOutCubic(clamp((localF - 208) / 16, 0, 1));
      cx = 0.5;
      cy = lerp(0.68, 0.72, t);
      spanW = 0.844;
    }
    const cam = drawPosterCameraView(ctx, img, nat, 0, 0, width, height, cx, cy, spanW, isLight);
    if (localF < 28) {
      const colW = width / 3;
      for (let c = 0; c < 3; c++) {
        const sT = easeInOutCubic(clamp((localF - c * 4) / 14, 0, 1));
        const wipeH = height * (1 - sT);
        if (wipeH > 1) {
          ctx.fillStyle = isLight ? "#FFFFFF" : "#000000";
          ctx.fillRect(c * colW, 0, colW + 2, wipeH);
        }
      }
      const scanY = lerp(80, 620, clamp(localF / 24, 0, 1));
      const scanGrad = ctx.createLinearGradient(0, scanY - 40, 0, scanY + 40);
      scanGrad.addColorStop(0, "rgba(56, 189, 248, 0)");
      scanGrad.addColorStop(0.5, isLight ? "rgba(2, 132, 199, 0.55)" : "rgba(56, 189, 248, 0.72)");
      scanGrad.addColorStop(1, "rgba(56, 189, 248, 0)");
      ctx.fillStyle = scanGrad;
      ctx.fillRect(0, scanY - 40, width, 80);
    }
    if (localF >= 30 && localF < 84 && nat) {
      const cardFocus = localF < 57 ? 0 : 1;
      const targetCrop = cardFocus === 0 ? { x: 0.04, y: 0.24, w: 0.45, h: 0.16 } : { x: 0.51, y: 0.24, w: 0.45, h: 0.16 };
      const tl = mapPosterToScreen(targetCrop.x, targetCrop.y, nat, cam, 0, 0, width, height);
      const br = mapPosterToScreen(
        targetCrop.x + targetCrop.w,
        targetCrop.y + targetCrop.h,
        nat,
        cam,
        0,
        0,
        width,
        height
      );
      drawReticleBrackets(
        ctx,
        tl.x - 8,
        tl.y - 8,
        br.x - tl.x + 16,
        br.y - tl.y + 16,
        28,
        cyanCol,
        5
      );
      drawDaylightPillCard(
        ctx,
        44,
        height - 144,
        width - 88,
        96,
        cyanCol,
        cardFocus === 0 ? "\u4E8C\u624B\u7B97\u529B\u5356\u5BB6\u6025\u5BFB\u63A5\u76D8\u65B9" : "AI\u82AF\u7247\u6F5C\u5728\u8FC7\u5269\u91CD\u4F30\u9700\u6C42",
        easeOutCubic(clamp((localF - 30) / 10, 0, 1)),
        void 0,
        isLight
      );
    }
    if (localF >= 84 && localF < 136) {
      const inT = easeOutCubic(clamp((localF - 84) / 10, 0, 1));
      const dropT = easeOutCubic(clamp((localF - 90) / 22, 0, 1));
      const curPrice = lerp(15.5, 10, dropT);
      const pctDrop = Math.round(lerp(0, -35, dropT));
      ctx.save();
      ctx.globalAlpha = inT;
      const boxX = 48;
      const boxY = height - 228;
      const boxW = width - 96;
      const boxH = 180;
      ctx.shadowColor = isLight ? "rgba(15, 23, 42, 0.22)" : "rgba(0, 0, 0, 0.78)";
      ctx.shadowBlur = 24;
      ctx.fillStyle = isLight ? "rgba(255, 255, 255, 0.96)" : "rgba(7, 10, 18, 0.95)";
      roundRect(ctx, boxX, boxY, boxW, boxH, 22);
      ctx.fill();
      ctx.shadowBlur = 0;
      ctx.strokeStyle = cyanCol;
      ctx.lineWidth = 3.5;
      ctx.stroke();
      ctx.textAlign = "left";
      ctx.textBaseline = "top";
      ctx.font = `900 30px ${FONT}`;
      ctx.fillStyle = isLight ? "#0F172A" : "#F8FAFC";
      ctx.fillText("SpaceX \u4E0B\u8C03 Blackwell GPU \u79DF\u91D1", boxX + 28, boxY + 22);
      ctx.textAlign = "right";
      ctx.font = `900 44px ${MONO}, ${FONT}`;
      ctx.fillStyle = cyanCol;
      ctx.fillText(`${pctDrop}%`, boxX + boxW - 28, boxY + 16);
      const barX = boxX + 28;
      const barY = boxY + 84;
      const barMaxW = boxW - 56;
      ctx.fillStyle = isLight ? "#E2E8F0" : "rgba(255, 255, 255, 0.14)";
      roundRect(ctx, barX, barY, barMaxW, 34, 10);
      ctx.fill();
      const activeW = barMaxW * (curPrice / 15.5);
      const bGrad = ctx.createLinearGradient(barX, 0, barX + activeW, 0);
      bGrad.addColorStop(0, "#0284C7");
      bGrad.addColorStop(1, "#38BDF8");
      ctx.fillStyle = bGrad;
      roundRect(ctx, barX, barY, activeW, 34, 10);
      ctx.fill();
      ctx.textAlign = "left";
      ctx.textBaseline = "top";
      ctx.font = `800 26px ${MONO}, ${FONT}`;
      ctx.fillStyle = isLight ? "#334155" : "#CBD5E1";
      ctx.fillText(`$15.5/h  \u2192  $${curPrice.toFixed(1)}/h`, barX, barY + 46);
      ctx.restore();
    }
    if (localF >= 208) {
      const finT = easeOutCubic(clamp((localF - 208) / 14, 0, 1));
      drawDaylightPillCard(
        ctx,
        44,
        height - 136,
        width - 88,
        92,
        cyanCol,
        data.bottomTicker,
        finT,
        void 0,
        isLight
      );
    }
  }
  drawTopProgressHairline(ctx, frame, totalFrames, width, cyanCol, isLight);
}
function renderParallaxOrbitalFlight(rc, data, img, nat) {
  const { ctx, frame, localFrame: localF, timeline } = rc;
  const { width, height, totalFrames } = timeline;
  const isLight = data.theme === "light";
  ctx.fillStyle = isLight ? "#FFFFFF" : "#000000";
  ctx.fillRect(0, 0, width, height);
  let cx = 0.5;
  let cy = 0.5;
  let spanW = 1;
  if (localF < 38) {
    const t = easeOutCubic(localF / 28);
    cx = lerp(0.36, 0.5, t);
    cy = lerp(0.24, 0.34, t);
    spanW = lerp(0.76, 0.94, t);
  } else if (localF < 98) {
    const t = easeInOutCubic((localF - 38) / 20);
    cx = 0.5;
    cy = lerp(0.34, 0.41, t);
    spanW = lerp(0.94, 0.96, t);
  } else if (localF < 158) {
    const t = easeInOutCubic((localF - 98) / 22);
    cx = 0.5;
    cy = lerp(0.41, 0.59, t);
    spanW = lerp(0.96, 0.9, t);
  } else {
    const t = easeOutCubic((localF - 158) / 18);
    cx = 0.5;
    cy = lerp(0.59, 0.5, t);
    spanW = lerp(0.9, 1, t);
  }
  const cam = drawPosterCameraView(ctx, img, nat, 0, 0, width, height, cx, cy, spanW, isLight);
  if (localF >= 158 && nat) {
    const tileColors = ["#F87171", "#FBBF24", "#38BDF8", "#34D399", "#C084FC"];
    const tileCentersX = [0.122, 0.311, 0.5, 0.689, 0.878];
    tileCentersX.forEach((tcx, idx) => {
      const startF = 164 + idx * 7;
      if (localF < startF) return;
      const tl = mapPosterToScreen(tcx - 0.087, 0.733, nat, cam, 0, 0, width, height);
      const br = mapPosterToScreen(tcx + 0.087, 0.821, nat, cam, 0, 0, width, height);
      drawReticleBrackets(ctx, tl.x, tl.y, br.x - tl.x, br.y - tl.y, 20, tileColors[idx], 5);
    });
  }
  drawTopProgressHairline(ctx, frame, totalFrames, width, data.accentColor, isLight);
}
function drawSpotlightHudCallout(ctx, x, y, w, beat, localF, isLight) {
  const age = localF - beat.enterFrame;
  const hudIn = easeOutCubic(clamp(age / 10, 0, 1));
  const hasDetail = Boolean(beat.calloutDetail);
  const chipList = beat.chips ?? [];
  const hasChips = chipList.length > 0;
  const chipRows = hasChips ? chipList.length > 3 ? 2 : 1 : 0;
  const hudH = 124 + (hasDetail ? 42 : 0) + (hasChips ? chipRows * 58 + 16 : 0);
  ctx.save();
  ctx.globalAlpha = hudIn;
  ctx.translate(0, lerp(beat.hudPosition === "top" ? -24 : 24, 0, hudIn));
  ctx.shadowColor = isLight ? "rgba(15, 23, 42, 0.2)" : "rgba(0, 0, 0, 0.82)";
  ctx.shadowBlur = 28;
  ctx.fillStyle = isLight ? "rgba(255, 255, 255, 0.96)" : "rgba(7, 10, 18, 0.95)";
  roundRect(ctx, x, y, w, hudH, 20);
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.strokeStyle = beat.accentColor;
  ctx.lineWidth = 3;
  ctx.stroke();
  ctx.fillStyle = beat.accentColor;
  roundRect(ctx, x + 12, y + 16, 8, hudH - 32, 4);
  ctx.fill();
  const rightMetricW = beat.counter ? 240 : 0;
  const contentX = x + 36;
  const contentMaxW = w - 64 - rightMetricW;
  ctx.font = `800 20px ${MONO}, ${FONT}`;
  const badgeW = Math.min(contentMaxW, ctx.measureText(beat.badge).width + 26);
  ctx.fillStyle = `${beat.accentColor}26`;
  roundRect(ctx, contentX, y + 18, badgeW, 32, 8);
  ctx.fill();
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.fillStyle = beat.accentColor;
  ctx.fillText(beat.badge, contentX + 13, y + 34, badgeW - 20);
  ctx.font = `900 34px ${FONT}`;
  ctx.fillStyle = isLight ? "#0F172A" : "#F8FAFC";
  ctx.fillText(beat.calloutTitle, contentX, y + 84, contentMaxW);
  if (beat.calloutDetail) {
    ctx.font = `700 23px ${FONT}`;
    ctx.fillStyle = isLight ? "#475569" : "#CBD5E1";
    ctx.fillText(beat.calloutDetail, contentX, y + 126, contentMaxW);
  }
  if (beat.counter) {
    const cT = easeOutCubic(clamp((age - 4) / 24, 0, 1));
    const curVal = lerp(beat.counter.startValue, beat.counter.endValue, cT);
    const valStr = `${beat.counter.prefix ?? ""}${curVal.toFixed(beat.counter.decimals ?? 0)}${beat.counter.suffix ?? ""}`;
    ctx.textAlign = "right";
    ctx.textBaseline = "top";
    ctx.font = `700 21px ${FONT}`;
    ctx.fillStyle = isLight ? "#64748B" : "#94A3B8";
    ctx.fillText(beat.counter.label, x + w - 28, y + 20, rightMetricW - 12);
    ctx.font = `900 54px ${MONO}, ${FONT}`;
    ctx.fillStyle = beat.accentColor;
    ctx.fillText(valStr, x + w - 28, y + 48, rightMetricW - 12);
  }
  if (hasChips) {
    const chipsStartY = y + (hasDetail ? 158 : 120);
    const perRow = chipList.length > 3 ? 3 : chipList.length;
    const chipGap = 14;
    const chipW = Math.floor((w - 64 - chipGap * (perRow - 1)) / perRow);
    const chipH = 46;
    chipList.forEach((chip, idx) => {
      const chipAge = age - (5 + idx * 5);
      if (chipAge < 0) return;
      const cPop = easeOutBack(clamp(chipAge / 10, 0, 1));
      const row = Math.floor(idx / perRow);
      const col = idx % perRow;
      const rowCount = row === 0 ? Math.min(perRow, chipList.length) : chipList.length - perRow;
      const rowTotalW = rowCount * chipW + (rowCount - 1) * chipGap;
      const rowStartX = contentX + (w - 64 - rowTotalW) / 2;
      const cx = rowStartX + col * (chipW + chipGap);
      const cy = chipsStartY + row * (chipH + 12);
      const chipColor = chip.color ?? beat.accentColor;
      ctx.save();
      ctx.globalAlpha = hudIn * clamp(chipAge / 5, 0, 1);
      ctx.translate(cx + chipW / 2, cy + chipH / 2);
      ctx.scale(lerp(0.75, 1, cPop), lerp(0.75, 1, cPop));
      ctx.fillStyle = isLight ? "#F8FAFC" : "rgba(255, 255, 255, 0.06)";
      roundRect(ctx, -chipW / 2, -chipH / 2, chipW, chipH, 10);
      ctx.fill();
      ctx.strokeStyle = chipColor;
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.font = `800 22px ${FONT}`;
      ctx.fillStyle = chipColor;
      ctx.fillText(`${chip.label} ${chip.value}`, 0, 1, chipW - 16);
      ctx.restore();
    });
  }
  ctx.restore();
  return hudH;
}
function renderSpotlightPopout(rc, data, img, nat) {
  const { ctx, frame, localFrame: localF, shot, timeline } = rc;
  const { width, height, totalFrames } = timeline;
  const isLight = data.theme === "light";
  const duration = shot.durationFrames;
  ctx.fillStyle = isLight ? "#FFFFFF" : "#000000";
  ctx.fillRect(0, 0, width, height);
  const breath = 1 - 0.025 * Math.sin(localF / Math.max(1, duration) * Math.PI);
  const cam = drawPosterCameraView(ctx, img, nat, 0, 0, width, height, 0.5, 0.5, breath, isLight);
  if (localF < 18 || localF >= (data.revealHoldStartFrame ?? 204)) {
    const sheenT = localF < 18 ? localF / 18 : (localF - (data.revealHoldStartFrame ?? 204)) / 36;
    const sweepX = lerp(-240, width + 240, clamp(sheenT, 0, 1));
    ctx.save();
    const sGrad = ctx.createLinearGradient(sweepX - 160, 0, sweepX + 160, height * 0.4);
    sGrad.addColorStop(0, "rgba(255, 255, 255, 0)");
    sGrad.addColorStop(0.5, "rgba(255, 255, 255, 0.16)");
    sGrad.addColorStop(1, "rgba(255, 255, 255, 0)");
    ctx.fillStyle = sGrad;
    ctx.fillRect(0, 0, width, height);
    ctx.restore();
  }
  const activeBeat = data.beats.find(
    (b) => localF >= b.enterFrame && localF < b.exitFrame
  );
  if (activeBeat) {
    const age = localF - activeBeat.enterFrame;
    const remain = activeBeat.exitFrame - localF;
    const inOutAlpha = clamp(age / 7, 0, 1) * clamp(remain / 7, 0, 1);
    ctx.save();
    ctx.fillStyle = isLight ? `rgba(15, 23, 42, ${0.74 * inOutAlpha})` : `rgba(0, 0, 0, ${0.84 * inOutAlpha})`;
    ctx.fillRect(0, 0, width, height);
    ctx.restore();
    if (nat) {
      const srcTL = mapPosterToScreen(
        activeBeat.crop.x,
        activeBeat.crop.y,
        nat,
        cam,
        0,
        0,
        width,
        height
      );
      const srcBR = mapPosterToScreen(
        activeBeat.crop.x + activeBeat.crop.w,
        activeBeat.crop.y + activeBeat.crop.h,
        nat,
        cam,
        0,
        0,
        width,
        height
      );
      ctx.save();
      ctx.globalAlpha = 0.55 * inOutAlpha;
      ctx.strokeStyle = activeBeat.accentColor;
      ctx.lineWidth = 2.5;
      ctx.setLineDash([10, 8]);
      ctx.strokeRect(srcTL.x, srcTL.y, srcBR.x - srcTL.x, srcBR.y - srcTL.y);
      ctx.setLineDash([]);
      ctx.restore();
    }
    const popScale = lerp(0.84, 1, easeOutBack(clamp(age / 12, 0, 1)));
    const hudW = width - 88;
    const hudX = 44;
    const estHudH = 124 + (activeBeat.calloutDetail ? 42 : 0) + ((activeBeat.chips?.length ?? 0) > 0 ? ((activeBeat.chips?.length ?? 0) > 3 ? 2 : 1) * 58 + 16 : 0);
    let popW = width - 88;
    let popH = 440;
    let sx = 0;
    let sy = 0;
    let sw = 1;
    let sh = 1;
    if (nat) {
      sx = activeBeat.crop.x * nat.natW;
      sy = activeBeat.crop.y * nat.natH;
      sw = Math.max(1, activeBeat.crop.w * nat.natW);
      sh = Math.max(1, activeBeat.crop.h * nat.natH);
      const maxPopH = 660;
      const ratio = sw / sh;
      popH = Math.round(popW / ratio);
      if (popH > maxPopH) {
        popH = maxPopH;
        popW = Math.round(popH * ratio);
      }
    }
    const popX = Math.round((width - popW) / 2);
    const isHudTop = activeBeat.hudPosition === "top";
    const safeTop = 58;
    const safeBottom = height - 134;
    let hudY = isHudTop ? safeTop : safeBottom - estHudH;
    let popY = isHudTop ? Math.round((hudY + estHudH + safeBottom - popH) / 2) : Math.round((safeTop + hudY - popH) / 2);
    if (isHudTop && popY < hudY + estHudH + 28) {
      popY = hudY + estHudH + 28;
    } else if (!isHudTop && popY + popH > hudY - 28) {
      popY = Math.max(safeTop, hudY - 28 - popH);
    }
    drawSpotlightHudCallout(ctx, hudX, hudY, hudW, activeBeat, localF, isLight);
    ctx.save();
    ctx.globalAlpha = inOutAlpha;
    ctx.translate(popX + popW / 2, popY + popH / 2);
    ctx.scale(popScale, popScale);
    ctx.translate(-(popX + popW / 2), -(popY + popH / 2));
    ctx.shadowColor = "rgba(0, 0, 0, 0.88)";
    ctx.shadowBlur = 42;
    ctx.shadowOffsetY = 16;
    ctx.fillStyle = "#05070B";
    roundRect(ctx, popX, popY, popW, popH, 20);
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.shadowOffsetY = 0;
    ctx.save();
    roundRect(ctx, popX, popY, popW, popH, 20);
    ctx.clip();
    if (img && nat) {
      ctx.drawImage(img, sx, sy, sw, sh, popX, popY, popW, popH);
    } else {
      drawStyledPlaceholder(ctx, popX, popY, popW, popH, true);
    }
    if (age < 26) {
      const gX = lerp(popX - 180, popX + popW + 180, age / 26);
      const glassGrad = ctx.createLinearGradient(gX - 80, popY, gX + 80, popY + popH);
      glassGrad.addColorStop(0, "rgba(255,255,255,0)");
      glassGrad.addColorStop(0.5, "rgba(255,255,255,0.22)");
      glassGrad.addColorStop(1, "rgba(255,255,255,0)");
      ctx.fillStyle = glassGrad;
      ctx.fillRect(popX, popY, popW, popH);
    }
    ctx.restore();
    ctx.strokeStyle = activeBeat.accentColor;
    ctx.lineWidth = 3.5;
    roundRect(ctx, popX, popY, popW, popH, 20);
    ctx.stroke();
    drawReticleBrackets(ctx, popX - 8, popY - 8, popW + 16, popH + 16, 30, "#FFFFFF", 4.5);
    if (activeBeat.stampText && age >= 6) {
      const sPop = easeOutBack(clamp((age - 6) / 10, 0, 1));
      ctx.save();
      ctx.translate(popX + popW - 92, popY - 8);
      ctx.rotate(-0.14);
      ctx.scale(lerp(1.45, 1, sPop), lerp(1.45, 1, sPop));
      ctx.fillStyle = "#B91C1C";
      roundRect(ctx, -96, -28, 192, 56, 10);
      ctx.fill();
      ctx.strokeStyle = "#FEF08A";
      ctx.lineWidth = 3;
      ctx.stroke();
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.font = `900 30px ${FONT}`;
      ctx.fillStyle = "#FFFFFF";
      ctx.fillText(activeBeat.stampText, 0, 2);
      ctx.restore();
    }
    ctx.restore();
  }
  drawDaylightPillCard(
    ctx,
    44,
    height - 114,
    width - 88,
    78,
    data.accentColor,
    data.bottomTicker,
    easeOutCubic(clamp(localF / 12, 0, 1)),
    void 0,
    isLight
  );
  drawTopProgressHairline(ctx, frame, totalFrames, width, data.accentColor, isLight);
}
function getV4SafeStageRect(width, height) {
  const hudPadX = 40;
  return {
    x: 0,
    y: 0,
    w: width,
    h: height,
    r: 0,
    hudX: hudPadX,
    hudW: width - hudPadX * 2,
    hudTop: 108,
    hudBottom: height - 256
  };
}
function drawV4OuterFrameAndProgress(ctx, frame, totalFrames, width, height, stage, accentColor, chapterBadge) {
  const botGrad = ctx.createLinearGradient(0, height - 320, 0, height);
  botGrad.addColorStop(0, "rgba(0, 0, 0, 0)");
  botGrad.addColorStop(1, "rgba(0, 0, 0, 0.58)");
  ctx.fillStyle = botGrad;
  ctx.fillRect(0, height - 320, width, 320);
  const progress = clamp(frame / Math.max(1, totalFrames - 1), 0, 1);
  ctx.save();
  ctx.fillStyle = "rgba(0, 0, 0, 0.55)";
  ctx.fillRect(0, 0, width, 16);
  ctx.fillStyle = "rgba(255, 255, 255, 0.18)";
  ctx.fillRect(0, 8, width, 5);
  ctx.fillStyle = accentColor;
  ctx.fillRect(0, 8, Math.max(14, width * progress), 5);
  ctx.restore();
  if (chapterBadge) {
    ctx.save();
    ctx.font = `800 22px ${MONO}, ${FONT}`;
    const tw = ctx.measureText(chapterBadge).width;
    const bw = tw + 30;
    const bh = 38;
    const bx = stage.hudX;
    const by = stage.hudTop;
    ctx.fillStyle = "rgba(6, 10, 18, 0.9)";
    roundRect(ctx, bx, by, bw, bh, 10);
    ctx.fill();
    ctx.strokeStyle = `${accentColor}99`;
    ctx.lineWidth = 1.8;
    ctx.stroke();
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillStyle = accentColor;
    ctx.fillText(chapterBadge, bx + 15, by + bh / 2 + 0.5);
    ctx.restore();
  }
}
function drawPosterInPlaceLiftTile(ctx, img, nat, cam, stage, crop, liftPx, scaleBoost, accentColor, alpha, radius = 14) {
  if (!img || !nat || alpha <= 0.01) return null;
  const tl = mapPosterToScreen(crop.x, crop.y, nat, cam, stage.x, stage.y, stage.w, stage.h);
  const br = mapPosterToScreen(
    crop.x + crop.w,
    crop.y + crop.h,
    nat,
    cam,
    stage.x,
    stage.y,
    stage.w,
    stage.h
  );
  const baseW = Math.max(8, br.x - tl.x);
  const baseH = Math.max(8, br.y - tl.y);
  const dstW = baseW * scaleBoost;
  const dstH = baseH * scaleBoost;
  const cx = (tl.x + br.x) / 2;
  const cy = (tl.y + br.y) / 2 - liftPx;
  const dstX = cx - dstW / 2;
  const dstY = cy - dstH / 2;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.fillStyle = "rgba(0, 0, 0, 0.56)";
  roundRect(ctx, tl.x + 4, tl.y + 8, baseW - 8, baseH, radius);
  ctx.fill();
  ctx.shadowColor = accentColor;
  ctx.shadowBlur = 24;
  ctx.fillStyle = "#050810";
  roundRect(ctx, dstX, dstY, dstW, dstH, radius);
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.save();
  roundRect(ctx, dstX, dstY, dstW, dstH, radius);
  ctx.clip();
  ctx.drawImage(
    img,
    crop.x * nat.natW,
    crop.y * nat.natH,
    Math.max(1, crop.w * nat.natW),
    Math.max(1, crop.h * nat.natH),
    dstX,
    dstY,
    dstW,
    dstH
  );
  ctx.restore();
  ctx.strokeStyle = accentColor;
  ctx.lineWidth = 3;
  roundRect(ctx, dstX, dstY, dstW, dstH, radius);
  ctx.stroke();
  ctx.restore();
  return { x: dstX, y: dstY, w: dstW, h: dstH };
}
function drawOpticalPosterLoupe(ctx, img, nat, cam, stage, nx, ny, radius, magnify, accentColor, alpha, age) {
  if (!img || !nat || alpha <= 0.01) return;
  const center = mapPosterToScreen(nx, ny, nat, cam, stage.x, stage.y, stage.w, stage.h);
  const cx = clamp(center.x, stage.x + radius + 18, stage.x + stage.w - radius - 18);
  const cy = clamp(center.y, stage.y + radius + 18, stage.y + stage.h - radius - 18);
  const srcHalfW = radius / stage.w * cam.sw / magnify;
  const srcHalfH = radius / stage.h * cam.sh / magnify;
  const srcX = clamp(nx * nat.natW - srcHalfW, 0, Math.max(0, nat.natW - srcHalfW * 2));
  const srcY = clamp(ny * nat.natH - srcHalfH, 0, Math.max(0, nat.natH - srcHalfH * 2));
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.shadowColor = "rgba(0, 0, 0, 0.85)";
  ctx.shadowBlur = 32;
  ctx.shadowOffsetY = 12;
  ctx.fillStyle = "#070B14";
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.shadowOffsetY = 0;
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, radius - 3, 0, Math.PI * 2);
  ctx.clip();
  ctx.drawImage(
    img,
    srcX,
    srcY,
    Math.max(1, srcHalfW * 2),
    Math.max(1, srcHalfH * 2),
    cx - radius,
    cy - radius,
    radius * 2,
    radius * 2
  );
  const glassG = ctx.createLinearGradient(cx - radius, cy - radius, cx + radius * 0.6, cy + radius * 0.6);
  glassG.addColorStop(0, "rgba(255, 255, 255, 0.28)");
  glassG.addColorStop(0.35, "rgba(255, 255, 255, 0.05)");
  glassG.addColorStop(1, "rgba(255, 255, 255, 0)");
  ctx.fillStyle = glassG;
  ctx.beginPath();
  ctx.arc(cx, cy, radius - 3, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
  ctx.strokeStyle = accentColor;
  ctx.lineWidth = 4.5;
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.stroke();
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(age * 0.035);
  ctx.strokeStyle = "rgba(255, 255, 255, 0.72)";
  ctx.lineWidth = 2.2;
  ctx.setLineDash([18, 22]);
  ctx.beginPath();
  ctx.arc(0, 0, radius + 11, 0, Math.PI * 2);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.restore();
  ctx.restore();
}
function renderV4SliceInflation(rc, data, img, nat) {
  const { ctx, frame, localFrame: localF, timeline } = rc;
  const { width, height, totalFrames } = timeline;
  const stage = getV4SafeStageRect(width, height);
  const alertCol = "#F87171";
  const warmGold = "#FBBF24";
  ctx.fillStyle = "#000000";
  ctx.fillRect(0, 0, width, height);
  let cx = 0.5;
  let cy = 0.5;
  let spanW = 0.96;
  if (localF < 40) {
    const t = easeOutCubic(clamp(localF / 22, 0, 1));
    cx = lerp(0.5, 0.44, t);
    cy = lerp(0.28, 0.24, t);
    spanW = lerp(0.96, 0.84, t);
  } else if (localF < 108) {
    const t = easeInOutCubic(clamp((localF - 40) / 18, 0, 1));
    cx = lerp(0.44, 0.57, t);
    cy = lerp(0.24, 0.48, t);
    spanW = lerp(0.84, 0.72, t);
  } else if (localF < 190) {
    const t = easeInOutCubic(clamp((localF - 108) / 18, 0, 1));
    cx = lerp(0.57, 0.37, t);
    cy = lerp(0.48, 0.74, t);
    spanW = lerp(0.72, 0.76, t);
  } else {
    const t = easeOutCubic(clamp((localF - 190) / 20, 0, 1));
    cx = lerp(0.37, 0.5, t);
    cy = lerp(0.74, 0.5, t);
    spanW = lerp(0.76, 0.96, t);
  }
  const jolt = localF >= 126 && localF <= 134 ? (1 - (localF - 126) / 8) * 6 : 0;
  const jx = jolt ? Math.sin(localF * 3.5) * jolt : 0;
  const jy = jolt ? Math.cos(localF * 3.1) * jolt : 0;
  ctx.save();
  roundRect(ctx, stage.x, stage.y, stage.w, stage.h, stage.r);
  ctx.clip();
  ctx.save();
  ctx.translate(jx, jy);
  const cam = drawPosterCameraView(ctx, img, nat, stage.x, stage.y, stage.w, stage.h, cx, cy, spanW, false);
  ctx.restore();
  if (localF < 46 && nat) {
    const outAlpha = localF > 36 ? clamp((46 - localF) / 10, 0, 1) : 1;
    const p33 = mapPosterToScreen(0.74, 0.09, nat, cam, stage.x, stage.y, stage.w, stage.h);
    for (let r = 0; r < 3; r++) {
      const rp = clamp((localF - r * 7) / 28, 0, 1);
      if (rp <= 0 || rp >= 1) continue;
      ctx.save();
      ctx.strokeStyle = `rgba(248, 113, 113, ${(1 - rp) * 0.88 * outAlpha})`;
      ctx.lineWidth = lerp(8, 2, rp);
      ctx.beginPath();
      ctx.arc(p33.x, p33.y, lerp(28, 320, easeOutCubic(rp)), 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
    if (localF >= 8) {
      const lAge = localF - 8;
      const lPop = easeOutBack(clamp(lAge / 10, 0, 1));
      const loupeR = 162 * lerp(0.55, 1, lPop);
      drawOpticalPosterLoupe(
        ctx,
        img,
        nat,
        cam,
        stage,
        0.195,
        0.315,
        loupeR,
        1.42,
        alertCol,
        clamp(lAge / 5, 0, 1) * outAlpha,
        lAge
      );
    }
    const valT = easeOutCubic(clamp((localF - 6) / 22, 0, 1));
    const pceStr = `${lerp(2.8, 3.3, valT).toFixed(1)}%`;
    drawDaylightPillCard(
      ctx,
      stage.hudX,
      stage.hudBottom - 92,
      stage.hudW,
      88,
      alertCol,
      "10\u6708\u6838\u5FC3PCE\u8D85\u9884\u671F \xB7 2023.11\u4EE5\u6765\u9AD8\u4F4D",
      clamp(localF / 7, 0, 1) * outAlpha,
      pceStr,
      false
    );
  }
  if (localF >= 40 && localF < 112 && nat) {
    const age = localF - 40;
    const alpha = clamp(age / 8, 0, 1) * clamp((112 - localF) / 10, 0, 1);
    const arrowStart = mapPosterToScreen(0.75, 0.58, nat, cam, stage.x, stage.y, stage.w, stage.h);
    const arrowEnd = mapPosterToScreen(0.76, 0.41, nat, cam, stage.x, stage.y, stage.w, stage.h);
    const traceP = easeOutCubic(clamp((age - 8) / 22, 0, 1));
    const curX = lerp(arrowStart.x, arrowEnd.x, traceP);
    const curY = lerp(arrowStart.y, arrowEnd.y, traceP);
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.shadowColor = "#EF4444";
    ctx.shadowBlur = 22;
    ctx.strokeStyle = "#FEF08A";
    ctx.lineWidth = 8;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(arrowStart.x, arrowStart.y);
    ctx.lineTo(curX, curY);
    ctx.stroke();
    ctx.strokeStyle = "#EF4444";
    ctx.lineWidth = 4;
    ctx.stroke();
    ctx.fillStyle = "#FFFFFF";
    ctx.beginPath();
    ctx.arc(curX, curY, 10, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    const pctT = easeOutCubic(clamp((age - 6) / 28, 0, 1));
    const pctVal = Math.round(lerp(45, 99, pctT));
    const gx = stage.hudX + 126;
    const gy = stage.hudTop + 190;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.shadowColor = "rgba(0, 0, 0, 0.85)";
    ctx.shadowBlur = 26;
    ctx.fillStyle = "rgba(7, 11, 19, 0.92)";
    ctx.beginPath();
    ctx.arc(gx, gy, 116, 0, Math.PI * 2);
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.lineWidth = 12;
    ctx.strokeStyle = "rgba(255, 255, 255, 0.14)";
    ctx.beginPath();
    ctx.arc(gx, gy, 92, -Math.PI * 0.5, Math.PI * 1.5);
    ctx.stroke();
    ctx.strokeStyle = alertCol;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.arc(gx, gy, 92, -Math.PI * 0.5, -Math.PI * 0.5 + Math.PI * 2 * pctVal / 100);
    ctx.stroke();
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = `900 46px ${MONO}, ${FONT}`;
    ctx.fillStyle = alertCol;
    ctx.fillText(`${pctVal}%`, gx, gy - 8);
    ctx.font = `800 20px ${FONT}`;
    ctx.fillStyle = "#F8FAFC";
    ctx.fillText("\u52A0\u606F\u6982\u7387\u98D9\u5347", gx, gy + 36);
    ctx.restore();
    drawDaylightPillCard(
      ctx,
      stage.hudX,
      stage.hudBottom - 92,
      stage.hudW,
      88,
      warmGold,
      "\u964D\u606F\u5E7B\u60F3\u6D88\u9000 \xB7 \u9AD8\u5229\u7387\u538B\u5236\u9AD8\u4F30\u503C\u8D44\u4EA7",
      alpha,
      "\u903C\u8FD1100%",
      false
    );
  }
  if (localF >= 108 && localF < 194 && nat) {
    const age = localF - 108;
    const alpha = clamp(age / 8, 0, 1) * clamp((194 - localF) / 10, 0, 1);
    const towers = [
      { label: "NVDA", pct: "-3.8%", triggerAge: 10, crop: { x: 5e-3, y: 0.64, w: 0.23, h: 0.21 } },
      { label: "MSFT", pct: "-2.9%", triggerAge: 18, crop: { x: 0.235, y: 0.675, w: 0.185, h: 0.175 } },
      { label: "AAPL", pct: "-3.1%", triggerAge: 26, crop: { x: 0.42, y: 0.705, w: 0.16, h: 0.145 } },
      { label: "META", pct: "-3.2%", triggerAge: 34, crop: { x: 0.58, y: 0.735, w: 0.155, h: 0.115 } }
    ];
    towers.forEach((tw) => {
      const tAge = age - tw.triggerAge;
      if (tAge < 0) return;
      const pop = easeOutBack(clamp(tAge / 10, 0, 1));
      const lift = lerp(0, 26, pop);
      const scale = lerp(1, 1.07, pop);
      const rect = drawPosterInPlaceLiftTile(
        ctx,
        img,
        nat,
        cam,
        stage,
        tw.crop,
        lift,
        scale,
        alertCol,
        alpha * clamp(tAge / 5, 0, 1),
        12
      );
      if (rect) {
        const pillW = Math.max(138, rect.w - 8);
        const pillH = 44;
        const px = rect.x + (rect.w - pillW) / 2;
        const py = rect.y - pillH - 10;
        ctx.save();
        ctx.globalAlpha = alpha * clamp(tAge / 6, 0, 1);
        ctx.fillStyle = "rgba(220, 38, 38, 0.94)";
        roundRect(ctx, px, py, pillW, pillH, 10);
        ctx.fill();
        ctx.strokeStyle = "#FEF08A";
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.font = `900 22px ${MONO}, ${FONT}`;
        ctx.fillStyle = "#FFFFFF";
        ctx.fillText(`${tw.label} ${tw.pct}`, px + pillW / 2, py + pillH / 2 + 1, pillW - 14);
        ctx.restore();
      }
    });
    const rawPts = [
      [0.24, 0.65],
      [0.41, 0.63],
      [0.48, 0.67],
      [0.58, 0.64],
      [0.72, 0.75]
    ].map(([nx, ny]) => mapPosterToScreen(nx, ny, nat, cam, stage.x, stage.y, stage.w, stage.h));
    const boltT = clamp((age - 4) / 34, 0, 1);
    if (boltT > 0) {
      const segs = rawPts.length - 1;
      const curF = boltT * segs;
      const fullS = Math.floor(curF);
      const frac = curF - fullS;
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.shadowColor = "#EF4444";
      ctx.shadowBlur = 24;
      ctx.strokeStyle = "#FEF08A";
      ctx.lineWidth = 9;
      ctx.lineJoin = "round";
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(rawPts[0].x, rawPts[0].y);
      for (let i = 1; i <= fullS; i++) ctx.lineTo(rawPts[i].x, rawPts[i].y);
      const tipX = fullS >= segs ? rawPts[segs].x : lerp(rawPts[fullS].x, rawPts[fullS + 1].x, frac);
      const tipY = fullS >= segs ? rawPts[segs].y : lerp(rawPts[fullS].y, rawPts[fullS + 1].y, frac);
      if (fullS < segs) ctx.lineTo(tipX, tipY);
      ctx.stroke();
      ctx.strokeStyle = "#EF4444";
      ctx.lineWidth = 4;
      ctx.stroke();
      ctx.fillStyle = "#FFFFFF";
      ctx.beginPath();
      ctx.arc(tipX, tipY, 11, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
    const tapeY = stage.hudBottom - 76;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.fillStyle = "rgba(6, 10, 18, 0.94)";
    ctx.fillRect(0, tapeY, width, 72);
    ctx.fillStyle = alertCol;
    ctx.fillRect(0, tapeY, width, 3.5);
    const tickerText = "NVDA -3.8%   \u25BC   MSFT -2.9%   \u25BC   AAPL -3.1%   \u25BC   META -3.2%   \u25BC   \u901A\u80C0\u53CD\u5F39\u538B\u5236\u79D1\u6280\u4F30\u503C   \u25BC   ";
    ctx.font = `900 28px ${MONO}, ${FONT}`;
    ctx.textBaseline = "middle";
    ctx.textAlign = "left";
    const textW = ctx.measureText(tickerText).width;
    const scrollX = -(age * 7.5 % textW);
    ctx.fillStyle = "#F8FAFC";
    ctx.fillText(tickerText, scrollX, tapeY + 38);
    ctx.fillText(tickerText, scrollX + textW, tapeY + 38);
    ctx.restore();
  }
  if (localF >= 192) {
    const finT = easeOutCubic(clamp((localF - 192) / 14, 0, 1));
    const sheenX = lerp(stage.x - 180, stage.x + stage.w + 180, clamp((localF - 192) / 30, 0, 1));
    const sGrad = ctx.createLinearGradient(sheenX - 110, stage.y, sheenX + 110, stage.y + stage.h * 0.45);
    sGrad.addColorStop(0, "rgba(255,255,255,0)");
    sGrad.addColorStop(0.5, "rgba(255,255,255,0.22)");
    sGrad.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = sGrad;
    ctx.fillRect(stage.x, stage.y, stage.w, stage.h);
    drawDaylightPillCard(
      ctx,
      stage.hudX,
      stage.hudBottom - 88,
      stage.hudW,
      84,
      alertCol,
      data.bottomTicker,
      finT,
      void 0,
      false
    );
  }
  ctx.restore();
  drawV4OuterFrameAndProgress(ctx, frame, totalFrames, width, height, stage, alertCol, data.kicker);
}
function renderV4SliceCompute(rc, data, img, nat) {
  const { ctx, frame, localFrame: localF, timeline } = rc;
  const { width, height, totalFrames } = timeline;
  const stage = getV4SafeStageRect(width, height);
  const cyanCol = "#38BDF8";
  const riskCol = "#F87171";
  const bullCol = "#34D399";
  const goldCol = "#FBBF24";
  ctx.fillStyle = "#000000";
  ctx.fillRect(0, 0, width, height);
  ctx.save();
  roundRect(ctx, stage.x, stage.y, stage.w, stage.h, stage.r);
  ctx.clip();
  if (localF >= 116 && localF < 198) {
    const age = localF - 116;
    const inT = easeOutCubic(clamp(age / 12, 0, 1));
    const outT = localF > 186 ? easeInOutCubic((localF - 186) / 12) : 0;
    const activeAlpha = inT * (1 - outT);
    const topSplitX = stage.x + stage.w * 0.56;
    const botSplitX = stage.x + stage.w * 0.44;
    const slideOff = lerp(160, 0, inT);
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(stage.x, stage.y);
    ctx.lineTo(topSplitX, stage.y);
    ctx.lineTo(botSplitX, stage.y + stage.h);
    ctx.lineTo(stage.x, stage.y + stage.h);
    ctx.closePath();
    ctx.clip();
    ctx.translate(-slideOff, 0);
    drawPosterCameraView(
      ctx,
      img,
      nat,
      stage.x,
      stage.y,
      stage.w * 0.62,
      stage.h,
      0.26,
      0.665,
      0.5,
      false
    );
    const redTint = ctx.createLinearGradient(stage.x, stage.y, topSplitX, stage.y);
    redTint.addColorStop(0, "rgba(220, 38, 38, 0.24)");
    redTint.addColorStop(0.75, "rgba(220, 38, 38, 0.04)");
    redTint.addColorStop(1, "rgba(239, 68, 68, 0.34)");
    ctx.fillStyle = redTint;
    ctx.fillRect(stage.x, stage.y, stage.w, stage.h);
    ctx.restore();
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(topSplitX, stage.y);
    ctx.lineTo(stage.x + stage.w, stage.y);
    ctx.lineTo(stage.x + stage.w, stage.y + stage.h);
    ctx.lineTo(botSplitX, stage.y + stage.h);
    ctx.closePath();
    ctx.clip();
    ctx.translate(slideOff, 0);
    drawPosterCameraView(
      ctx,
      img,
      nat,
      stage.x + stage.w * 0.38,
      stage.y,
      stage.w * 0.62,
      stage.h,
      0.74,
      0.665,
      0.5,
      false
    );
    const iceTint = ctx.createLinearGradient(botSplitX, stage.y, stage.x + stage.w, stage.y);
    iceTint.addColorStop(0, "rgba(52, 211, 153, 0.34)");
    iceTint.addColorStop(0.28, "rgba(56, 189, 248, 0.04)");
    iceTint.addColorStop(1, "rgba(56, 189, 248, 0.22)");
    ctx.fillStyle = iceTint;
    ctx.fillRect(stage.x, stage.y, stage.w, stage.h);
    ctx.restore();
    if (activeAlpha > 0.02) {
      ctx.save();
      ctx.globalAlpha = activeAlpha;
      const segCount = 16;
      const riftPts = [];
      for (let s = 0; s <= segCount; s++) {
        const frac = s / segCount;
        const baseX = lerp(topSplitX, botSplitX, frac);
        const baseY = lerp(stage.y, stage.y + stage.h, frac);
        const jitter = s === 0 || s === segCount ? 0 : Math.sin(localF * 1.9 + s * 2.7) * 14 + Math.cos(localF * 2.3 + s * 1.9) * 8;
        riftPts.push({ x: baseX + jitter, y: baseY });
      }
      ctx.shadowColor = "#FEF08A";
      ctx.shadowBlur = 24;
      ctx.strokeStyle = "#FDE047";
      ctx.lineWidth = 8;
      ctx.lineJoin = "round";
      ctx.beginPath();
      ctx.moveTo(riftPts[0].x, riftPts[0].y);
      for (let i = 1; i < riftPts.length; i++) ctx.lineTo(riftPts[i].x, riftPts[i].y);
      ctx.stroke();
      ctx.strokeStyle = "#FFFFFF";
      ctx.lineWidth = 3;
      ctx.stroke();
      ctx.shadowBlur = 0;
      drawDaylightPillCard(
        ctx,
        stage.hudX,
        stage.hudTop + 56,
        520,
        88,
        riskCol,
        "\u4FE1\u7528\u8B66\u62A5 \xB7 CoreWeave CDS",
        1,
        "15.34%",
        false
      );
      drawDaylightPillCard(
        ctx,
        stage.hudX + stage.hudW - 520,
        stage.hudBottom - 186,
        520,
        88,
        bullCol,
        "\u786C\u4EF6\u666F\u6C14 \xB7 \u9AD8\u7AEFPCB\u6392\u5355",
        1,
        "2028\u5E74",
        false
      );
      const vsX = stage.x + stage.w * 0.5;
      const vsY = stage.y + stage.h * 0.48;
      const vsPop = easeOutBack(clamp((age - 4) / 10, 0, 1));
      ctx.save();
      ctx.translate(vsX, vsY);
      ctx.scale(lerp(0.25, 1, vsPop), lerp(0.25, 1, vsPop));
      ctx.shadowColor = "rgba(0, 0, 0, 0.9)";
      ctx.shadowBlur = 28;
      ctx.fillStyle = "#050810";
      ctx.beginPath();
      ctx.arc(0, 0, 62, 0, Math.PI * 2);
      ctx.fill();
      ctx.shadowBlur = 0;
      ctx.strokeStyle = "#FEF08A";
      ctx.lineWidth = 5;
      ctx.stroke();
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.font = `900 40px ${MONO}, ${FONT}`;
      ctx.fillStyle = "#FEF08A";
      ctx.fillText("VS", 0, 2);
      ctx.restore();
      const barW = stage.hudW;
      const barX = stage.hudX;
      const barY = stage.hudBottom - 70;
      ctx.fillStyle = "rgba(7, 11, 19, 0.94)";
      roundRect(ctx, barX, barY, barW, 66, 16);
      ctx.fill();
      ctx.strokeStyle = "rgba(255, 255, 255, 0.2)";
      ctx.lineWidth = 2;
      ctx.stroke();
      const trackX = barX + 188;
      const trackW = barW - 376;
      const trackY = barY + 26;
      const needleFrac = 0.5 + Math.sin(age * 0.2) * 0.24;
      const needleX = trackX + trackW * needleFrac;
      ctx.fillStyle = riskCol;
      roundRect(ctx, trackX, trackY, Math.max(8, needleX - trackX), 14, 7);
      ctx.fill();
      ctx.fillStyle = bullCol;
      roundRect(ctx, needleX, trackY, Math.max(8, trackX + trackW - needleX), 14, 7);
      ctx.fill();
      ctx.fillStyle = "#FEF08A";
      ctx.beginPath();
      ctx.arc(needleX, trackY + 7, 12, 0, Math.PI * 2);
      ctx.fill();
      ctx.textBaseline = "middle";
      ctx.font = `900 24px ${FONT}`;
      ctx.textAlign = "left";
      ctx.fillStyle = riskCol;
      ctx.fillText("\u4FE1\u7528\u627F\u538B", barX + 24, barY + 34);
      ctx.textAlign = "right";
      ctx.fillStyle = bullCol;
      ctx.fillText("\u786C\u4EF6\u666F\u6C14", barX + barW - 24, barY + 34);
      ctx.restore();
    }
  } else {
    let cx = 0.5;
    let cy = 0.5;
    let spanW = 0.96;
    if (localF < 38) {
      cx = 0.5;
      cy = lerp(0.42, 0.48, easeOutCubic(localF / 34));
      spanW = 0.96;
    } else if (localF < 116) {
      const t = easeInOutCubic(clamp((localF - 38) / 16, 0, 1));
      cx = 0.5;
      cy = lerp(0.48, 0.5, t);
      spanW = lerp(0.96, 0.88, t);
    } else {
      const t = easeOutCubic(clamp((localF - 198) / 16, 0, 1));
      cx = 0.5;
      cy = lerp(0.62, 0.5, t);
      spanW = lerp(0.88, 0.96, t);
    }
    const cam = drawPosterCameraView(ctx, img, nat, stage.x, stage.y, stage.w, stage.h, cx, cy, spanW, false);
    if (localF < 38) {
      const scanP = clamp(localF / 30, 0, 1);
      const scanY = lerp(stage.y, stage.y + stage.h, easeInOutCubic(scanP));
      const beamG = ctx.createLinearGradient(0, scanY - 70, 0, scanY + 70);
      beamG.addColorStop(0, "rgba(56, 189, 248, 0)");
      beamG.addColorStop(0.45, "rgba(56, 189, 248, 0.25)");
      beamG.addColorStop(0.5, "rgba(186, 230, 253, 0.95)");
      beamG.addColorStop(0.55, "rgba(56, 189, 248, 0.25)");
      beamG.addColorStop(1, "rgba(56, 189, 248, 0)");
      ctx.fillStyle = beamG;
      ctx.fillRect(stage.x, scanY - 70, stage.w, 140);
      if (nat) {
        const chip = mapPosterToScreen(0.83, 0.16, nat, cam, stage.x, stage.y, stage.w, stage.h);
        for (let r = 0; r < 2; r++) {
          const rp = clamp((localF - 4 - r * 8) / 22, 0, 1);
          if (rp <= 0 || rp >= 1) continue;
          ctx.save();
          ctx.strokeStyle = `rgba(56, 189, 248, ${(1 - rp) * 0.9})`;
          ctx.lineWidth = lerp(5, 1.5, rp);
          ctx.beginPath();
          ctx.arc(chip.x, chip.y, lerp(24, 190, easeOutCubic(rp)), 0, Math.PI * 2);
          ctx.stroke();
          ctx.restore();
        }
      }
    }
    if (localF >= 38 && localF < 116 && nat) {
      const age = localF - 38;
      const alpha = clamp(age / 7, 0, 1) * clamp((116 - localF) / 8, 0, 1);
      const cardTop = mapPosterToScreen(0, 0.415, nat, cam, stage.x, stage.y, stage.w, stage.h).y;
      const cardBot = mapPosterToScreen(0, 0.575, nat, cam, stage.x, stage.y, stage.w, stage.h).y;
      ctx.save();
      ctx.fillStyle = `rgba(3, 6, 12, ${0.62 * alpha})`;
      ctx.fillRect(stage.x, stage.y, stage.w, Math.max(0, cardTop - stage.y));
      ctx.fillRect(stage.x, cardBot, stage.w, Math.max(0, stage.y + stage.h - cardBot));
      ctx.restore();
      const lifted = drawPosterInPlaceLiftTile(
        ctx,
        img,
        nat,
        cam,
        stage,
        { x: 0.02, y: 0.42, w: 0.96, h: 0.155 },
        lerp(0, 12, easeOutCubic(clamp(age / 12, 0, 1))),
        1.03,
        goldCol,
        alpha,
        16
      );
      const rocketPos = mapPosterToScreen(0.12, 0.52, nat, cam, stage.x, stage.y, stage.w, stage.h);
      ctx.save();
      ctx.globalAlpha = alpha;
      for (let p = 0; p < 16; p++) {
        const life = (age * 0.065 + p * 0.063) % 1;
        const px = rocketPos.x + Math.sin(p * 3.1 + age * 0.3) * lerp(4, 28, life);
        const py = rocketPos.y + life * 115;
        ctx.fillStyle = p % 2 === 0 ? `rgba(251, 146, 60, ${(1 - life) * 0.95})` : `rgba(254, 240, 138, ${(1 - life) * 0.9})`;
        ctx.beginPath();
        ctx.arc(px, py, lerp(5.5, 1.5, life), 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
      if (age >= 8 && age <= 34 && lifted) {
        const slashP = easeOutCubic(clamp((age - 8) / 10, 0, 1));
        const slashFade = age > 20 ? clamp((34 - age) / 14, 0, 1) : 1;
        const sX0 = lifted.x + lifted.w * 0.24;
        const sY0 = lifted.y + lifted.h * 0.85;
        const sX1 = lerp(sX0, lifted.x + lifted.w * 0.62, slashP);
        const sY1 = lerp(sY0, lifted.y + lifted.h * 0.14, slashP);
        ctx.save();
        ctx.globalAlpha = alpha * slashFade;
        ctx.shadowColor = "#38BDF8";
        ctx.shadowBlur = 24;
        ctx.strokeStyle = "#38BDF8";
        ctx.lineWidth = 10;
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.moveTo(sX0, sY0);
        ctx.lineTo(sX1, sY1);
        ctx.stroke();
        ctx.strokeStyle = "#FFFFFF";
        ctx.lineWidth = 4;
        ctx.stroke();
        ctx.restore();
      }
      const dropT = easeOutCubic(clamp((age - 10) / 24, 0, 1));
      const curPrice = lerp(15.5, 10, dropT);
      const pctDrop = Math.round(lerp(0, -35, dropT));
      const hudX = stage.hudX;
      const hudY = Math.min(stage.hudBottom - 204, (lifted ? lifted.y + lifted.h : cardBot) + 46);
      const hudW = stage.hudW;
      const hudH = 196;
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.fillStyle = "rgba(7, 11, 20, 0.95)";
      roundRect(ctx, hudX, hudY, hudW, hudH, 22);
      ctx.fill();
      ctx.strokeStyle = cyanCol;
      ctx.lineWidth = 2.8;
      ctx.stroke();
      ctx.textAlign = "left";
      ctx.textBaseline = "top";
      ctx.font = `900 30px ${FONT}`;
      ctx.fillStyle = "#F8FAFC";
      ctx.fillText("SpaceX \u4E0B\u8C03 Blackwell GPU \u79DF\u91D1", hudX + 28, hudY + 24);
      ctx.textAlign = "right";
      ctx.font = `900 50px ${MONO}, ${FONT}`;
      ctx.fillStyle = riskCol;
      ctx.fillText(`${pctDrop}%`, hudX + hudW - 28, hudY + 14);
      const barX = hudX + 28;
      const barY = hudY + 90;
      const barMaxW = hudW - 56;
      ctx.fillStyle = "rgba(255, 255, 255, 0.14)";
      roundRect(ctx, barX, barY, barMaxW, 34, 10);
      ctx.fill();
      const activeW = barMaxW * (curPrice / 15.5);
      const bGrad = ctx.createLinearGradient(barX, 0, barX + activeW, 0);
      bGrad.addColorStop(0, "#0284C7");
      bGrad.addColorStop(1, "#38BDF8");
      ctx.fillStyle = bGrad;
      roundRect(ctx, barX, barY, activeW, 34, 10);
      ctx.fill();
      ctx.textAlign = "left";
      ctx.font = `800 26px ${MONO}, ${FONT}`;
      ctx.fillStyle = "#CBD5E1";
      ctx.fillText(`$15.5/h  \u2192  $${curPrice.toFixed(1)}/h \xB7 5\u4E07\u5757H200\u4E0D\u7EED\u79DF`, barX, barY + 48, barMaxW);
      ctx.restore();
    }
    if (localF >= 198) {
      const finT = easeOutCubic(clamp((localF - 198) / 14, 0, 1));
      const sheenX = lerp(stage.x - 180, stage.x + stage.w + 180, clamp((localF - 198) / 28, 0, 1));
      const sGrad = ctx.createLinearGradient(sheenX - 110, stage.y, sheenX + 110, stage.y + stage.h * 0.45);
      sGrad.addColorStop(0, "rgba(255,255,255,0)");
      sGrad.addColorStop(0.5, "rgba(56, 189, 248, 0.22)");
      sGrad.addColorStop(1, "rgba(255,255,255,0)");
      ctx.fillStyle = sGrad;
      ctx.fillRect(stage.x, stage.y, stage.w, stage.h);
      drawDaylightPillCard(
        ctx,
        stage.hudX,
        stage.hudBottom - 88,
        stage.hudW,
        84,
        cyanCol,
        data.bottomTicker,
        finT,
        void 0,
        false
      );
    }
  }
  ctx.restore();
  drawV4OuterFrameAndProgress(ctx, frame, totalFrames, width, height, stage, cyanCol, data.kicker);
}
function renderV4SliceAerospace(rc, data, img, nat) {
  const { ctx, frame, localFrame: localF, timeline } = rc;
  const { width, height, totalFrames } = timeline;
  const stage = getV4SafeStageRect(width, height);
  const goldCol = "#FBBF24";
  const cyanCol = "#38BDF8";
  ctx.fillStyle = "#000000";
  ctx.fillRect(0, 0, width, height);
  let cx = 0.5;
  let cy = 0.5;
  let spanW = 0.96;
  if (localF < 46) {
    const t = easeInOutCubic(clamp(localF / 36, 0, 1));
    cx = lerp(0.24, 0.52, t);
    cy = lerp(0.27, 0.34, t);
    spanW = lerp(0.62, 0.88, t);
  } else if (localF < 120) {
    const t = easeInOutCubic(clamp((localF - 46) / 18, 0, 1));
    cx = lerp(0.52, 0.5, t);
    cy = lerp(0.34, 0.62, t);
    spanW = lerp(0.88, 0.92, t);
  } else if (localF < 194) {
    const t = easeInOutCubic(clamp((localF - 120) / 16, 0, 1));
    cx = 0.5;
    cy = lerp(0.62, 0.78, t);
    spanW = lerp(0.92, 0.96, t);
  } else {
    const t = easeOutCubic(clamp((localF - 194) / 20, 0, 1));
    cx = 0.5;
    cy = lerp(0.78, 0.5, t);
    spanW = 0.96;
  }
  const vib = localF < 24 ? (1 - localF / 24) * 5.5 : 0;
  const vx = vib ? Math.sin(localF * 4.3) * vib : 0;
  const vy = vib ? Math.cos(localF * 3.7) * vib : 0;
  ctx.save();
  roundRect(ctx, stage.x, stage.y, stage.w, stage.h, stage.r);
  ctx.clip();
  ctx.save();
  ctx.translate(vx, vy);
  const cam = drawPosterCameraView(ctx, img, nat, stage.x, stage.y, stage.w, stage.h, cx, cy, spanW, false);
  ctx.restore();
  for (let i = 0; i < 16; i++) {
    const phase = (localF * 0.018 + i * 0.067) % 1;
    const px = stage.x + 36 + i * 211 % (stage.w - 72);
    const py = lerp(stage.y + stage.h - 30, stage.y + 30, phase);
    const pAlpha = Math.sin(phase * Math.PI) * 0.55;
    ctx.fillStyle = i % 3 === 0 ? `rgba(251, 191, 36, ${pAlpha})` : `rgba(248, 250, 252, ${pAlpha * 0.7})`;
    ctx.beginPath();
    ctx.arc(px, py, i % 3 === 0 ? 3 : 1.8, 0, Math.PI * 2);
    ctx.fill();
  }
  if (localF < 50 && nat) {
    const outAlpha = localF > 40 ? clamp((50 - localF) / 10, 0, 1) : 1;
    const plumePos = mapPosterToScreen(0.15, 0.31, nat, cam, stage.x, stage.y, stage.w, stage.h);
    ctx.save();
    ctx.globalAlpha = outAlpha;
    for (let p = 0; p < 22; p++) {
      const life = (localF * 0.08 + p * 0.047) % 1;
      const spread = lerp(6, 44, life);
      const px = plumePos.x + Math.sin(p * 2.9 + localF * 0.4) * spread;
      const py = plumePos.y + life * 160;
      const rad = lerp(9, 2, life);
      ctx.fillStyle = p % 3 === 0 ? `rgba(254, 240, 138, ${(1 - life) * 0.95})` : `rgba(249, 115, 22, ${(1 - life) * 0.85})`;
      ctx.beginPath();
      ctx.arc(px, py, rad, 0, Math.PI * 2);
      ctx.fill();
    }
    const pRocket = mapPosterToScreen(0.16, 0.21, nat, cam, stage.x, stage.y, stage.w, stage.h);
    const pCtrl = mapPosterToScreen(0.45, 0.14, nat, cam, stage.x, stage.y, stage.w, stage.h);
    const pStation = mapPosterToScreen(0.76, 0.25, nat, cam, stage.x, stage.y, stage.w, stage.h);
    const arcT = easeOutCubic(clamp((localF - 6) / 26, 0, 1));
    ctx.strokeStyle = "rgba(251, 191, 36, 0.85)";
    ctx.lineWidth = 4;
    ctx.setLineDash([12, 8]);
    ctx.beginPath();
    ctx.moveTo(pRocket.x, pRocket.y);
    ctx.quadraticCurveTo(pCtrl.x, pCtrl.y, pStation.x, pStation.y);
    ctx.stroke();
    ctx.setLineDash([]);
    const bx = (1 - arcT) * (1 - arcT) * pRocket.x + 2 * (1 - arcT) * arcT * pCtrl.x + arcT * arcT * pStation.x;
    const by = (1 - arcT) * (1 - arcT) * pRocket.y + 2 * (1 - arcT) * arcT * pCtrl.y + arcT * arcT * pStation.y;
    ctx.fillStyle = "#FFFFFF";
    ctx.shadowColor = goldCol;
    ctx.shadowBlur = 18;
    ctx.beginPath();
    ctx.arc(bx, by, 9, 0, Math.PI * 2);
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.restore();
    drawDaylightPillCard(
      ctx,
      stage.hudX,
      stage.hudBottom - 92,
      stage.hudW,
      88,
      "#FB923C",
      "\u795E\u821F\u4E8C\u5341\u56DB\u53F7\u53D1\u5C04\u6210\u529F \xB7 \u4E2D\u5916\u9996\u6B21\u8054\u5408\u98DE\u884C",
      clamp(localF / 7, 0, 1) * outAlpha,
      "\u5165\u8F68\u6210\u529F",
      false
    );
  }
  if (localF >= 46 && localF < 124 && nat) {
    const age = localF - 46;
    const alpha = clamp(age / 8, 0, 1) * clamp((124 - localF) / 10, 0, 1);
    const c2TL = mapPosterToScreen(0.025, 0.54, nat, cam, stage.x, stage.y, stage.w, stage.h);
    const c2BR = mapPosterToScreen(0.975, 0.72, nat, cam, stage.x, stage.y, stage.w, stage.h);
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = cyanCol;
    ctx.lineWidth = 3;
    roundRect(ctx, c2TL.x, c2TL.y, c2BR.x - c2TL.x, c2BR.y - c2TL.y, 16);
    ctx.stroke();
    const earthC = mapPosterToScreen(0.76, 0.63, nat, cam, stage.x, stage.y, stage.w, stage.h);
    const orbits = [
      { rx: 175, ry: 52, rot: -0.26, speed: 0.085, color: cyanCol, count: 5 },
      { rx: 145, ry: 44, rot: 0.34, speed: -0.068, color: goldCol, count: 5 }
    ];
    orbits.forEach((orb) => {
      ctx.save();
      ctx.translate(earthC.x, earthC.y);
      ctx.rotate(orb.rot);
      ctx.strokeStyle = `${orb.color}88`;
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.ellipse(0, 0, orb.rx, orb.ry, 0, 0, Math.PI * 2);
      ctx.stroke();
      for (let s = 0; s < orb.count; s++) {
        const ang = age * orb.speed + s / orb.count * Math.PI * 2;
        const sx = Math.cos(ang) * orb.rx;
        const sy = Math.sin(ang) * orb.ry;
        const depthScale = 0.7 + 0.45 * ((Math.sin(ang) + 1) / 2);
        ctx.fillStyle = "#FFFFFF";
        ctx.shadowColor = orb.color;
        ctx.shadowBlur = 12;
        ctx.beginPath();
        ctx.arc(sx, sy, 5.5 * depthScale, 0, Math.PI * 2);
        ctx.fill();
        ctx.shadowBlur = 0;
      }
      ctx.restore();
    });
    ctx.restore();
    const satVal = Math.round(lerp(1, 100, easeOutCubic(clamp((age - 6) / 28, 0, 1))));
    drawDaylightPillCard(
      ctx,
      stage.hudX,
      stage.hudBottom - 92,
      stage.hudW,
      88,
      cyanCol,
      "FCC \u6279\u51C6 SpaceX \u592A\u7A7AAI\u6570\u636E\u4E2D\u5FC3\u8BA1\u5212",
      alpha,
      `${satVal}\u4E07\u9897`,
      false
    );
  }
  if (localF >= 120 && localF < 198 && nat) {
    const age = localF - 120;
    const alpha = clamp(age / 8, 0, 1) * clamp((198 - localF) / 10, 0, 1);
    const chainNodes = [
      { idx: "01", name: "\u706B\u7BAD\u53D1\u5C04", col: "#F87171", crop: { x: 0.025, y: 0.745, w: 0.185, h: 0.095 } },
      { idx: "02", name: "\u536B\u661F\u5236\u9020", col: "#FBBF24", crop: { x: 0.215, y: 0.745, w: 0.185, h: 0.095 } },
      { idx: "03", name: "\u536B\u661F\u901A\u4FE1", col: "#38BDF8", crop: { x: 0.405, y: 0.745, w: 0.185, h: 0.095 } },
      { idx: "04", name: "\u5730\u9762\u8BBE\u5907", col: "#34D399", crop: { x: 0.595, y: 0.745, w: 0.185, h: 0.095 } },
      { idx: "05", name: "\u592A\u7A7A\u7B97\u529B", col: "#C084FC", crop: { x: 0.785, y: 0.745, w: 0.185, h: 0.095 } }
    ];
    const beamStart = mapPosterToScreen(0.115, 0.79, nat, cam, stage.x, stage.y, stage.w, stage.h);
    const beamEnd = mapPosterToScreen(0.88, 0.79, nat, cam, stage.x, stage.y, stage.w, stage.h);
    const beamT = clamp((age - 4) / 42, 0, 1);
    const curBeamX = lerp(beamStart.x, beamEnd.x, beamT);
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.shadowColor = goldCol;
    ctx.shadowBlur = 22;
    const beamG = ctx.createLinearGradient(beamStart.x, 0, beamEnd.x, 0);
    beamG.addColorStop(0, "#F87171");
    beamG.addColorStop(0.5, "#38BDF8");
    beamG.addColorStop(1, "#C084FC");
    ctx.strokeStyle = beamG;
    ctx.lineWidth = 7;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(beamStart.x, beamStart.y);
    ctx.lineTo(curBeamX, beamStart.y);
    ctx.stroke();
    if (beamT > 0 && beamT < 0.99) {
      ctx.fillStyle = "#FFFFFF";
      ctx.beginPath();
      ctx.arc(curBeamX, beamStart.y, 11, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
    chainNodes.forEach((node, idx) => {
      const triggerAge = 4 + idx * 9;
      const nAge = age - triggerAge;
      if (nAge < 0) return;
      const pop = easeOutBack(clamp(nAge / 10, 0, 1));
      const hover = Math.sin(nAge * 0.22 + idx) * 4;
      const lift = lerp(0, 32, pop) + hover;
      const rect = drawPosterInPlaceLiftTile(
        ctx,
        img,
        nat,
        cam,
        stage,
        node.crop,
        lift,
        lerp(1, 1.14, pop),
        node.col,
        alpha * clamp(nAge / 4, 0, 1),
        14
      );
      if (rect) {
        const tagW = Math.max(150, rect.w);
        const tagH = 40;
        const tx = clamp(rect.x + (rect.w - tagW) / 2, stage.x + 12, stage.x + stage.w - tagW - 12);
        const ty = rect.y - tagH - 12;
        ctx.save();
        ctx.globalAlpha = alpha * clamp(nAge / 5, 0, 1);
        ctx.fillStyle = "rgba(7, 11, 20, 0.94)";
        roundRect(ctx, tx, ty, tagW, tagH, 10);
        ctx.fill();
        ctx.strokeStyle = node.col;
        ctx.lineWidth = 2.2;
        ctx.stroke();
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.font = `900 22px ${FONT}`;
        ctx.fillStyle = node.col;
        ctx.fillText(`${node.idx} ${node.name}`, tx + tagW / 2, ty + tagH / 2 + 1, tagW - 12);
        ctx.restore();
      }
    });
    drawDaylightPillCard(
      ctx,
      stage.hudX,
      stage.hudTop + 56,
      stage.hudW,
      84,
      goldCol,
      "\u5546\u4E1A\u822A\u5929 5 \u5927\u6838\u5FC3\u4EA7\u4E1A\u94FE \xB7 \u5168\u7EBF\u6FC0\u5149\u70B9\u4EAE",
      alpha,
      "5/5",
      false
    );
  }
  if (localF >= 196) {
    const finT = easeOutCubic(clamp((localF - 196) / 14, 0, 1));
    const sheenX = lerp(stage.x - 180, stage.x + stage.w + 180, clamp((localF - 196) / 28, 0, 1));
    const sGrad = ctx.createLinearGradient(sheenX - 120, stage.y, sheenX + 120, stage.y + stage.h * 0.45);
    sGrad.addColorStop(0, "rgba(255,255,255,0)");
    sGrad.addColorStop(0.5, "rgba(251, 191, 36, 0.24)");
    sGrad.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = sGrad;
    ctx.fillRect(stage.x, stage.y, stage.w, stage.h);
    drawDaylightPillCard(
      ctx,
      stage.hudX,
      stage.hudBottom - 88,
      stage.hudW,
      84,
      goldCol,
      data.bottomTicker,
      finT,
      void 0,
      false
    );
  }
  ctx.restore();
  drawV4OuterFrameAndProgress(ctx, frame, totalFrames, width, height, stage, goldCol, data.kicker);
}
function renderV4DynamicBeats(rc, data, img, nat) {
  const { ctx, frame, localFrame: localF, timeline } = rc;
  const { width, height, totalFrames } = timeline;
  const stage = getV4SafeStageRect(width, height);
  const accent = data.accentColor || "#38BDF8";
  const beats = Array.isArray(data.beats) ? data.beats : [];
  const holdStart = data.revealHoldStartFrame ?? (beats.length > 0 ? Math.max(...beats.map((b) => b.exitFrame)) : Math.max(0, rc.shot.durationFrames - 36));
  ctx.fillStyle = "#000000";
  ctx.fillRect(0, 0, width, height);
  let activeIdx = -1;
  for (let i = 0; i < beats.length; i++) {
    if (localF >= beats[i].enterFrame && localF < beats[i].exitFrame) {
      activeIdx = i;
      break;
    }
  }
  const sidePad = 14;
  const topSafePad = 86;
  const botSafePad = 104;
  const maxPosterW = stage.w - sidePad * 2;
  const maxPosterH = stage.h - topSafePad - botSafePad;
  let baseW = maxPosterW;
  let baseH = maxPosterH;
  if (nat) {
    const aspect = nat.natW / Math.max(1, nat.natH);
    baseW = maxPosterW;
    baseH = baseW / aspect;
    if (baseH > maxPosterH) {
      baseH = maxPosterH;
      baseW = baseH * aspect;
    }
  }
  const targetShiftY = (b) => {
    const midY = b.crop.y + b.crop.h * 0.5;
    const preferTopHud = b.hudPosition === "top" || b.hudPosition !== "bottom" && midY > 0.56;
    return preferTopHud ? 42 : -36;
  };
  let shiftY = 0;
  let introScale = 1;
  if (beats.length === 0 || localF < beats[0].enterFrame) {
    const firstEnter = beats.length > 0 ? Math.max(12, beats[0].enterFrame) : 24;
    const t = easeOutCubic(clamp(localF / firstEnter, 0, 1));
    introScale = lerp(0.97, 1, t);
    shiftY = lerp(16, 0, t);
  } else if (activeIdx >= 0) {
    const cur = beats[activeIdx];
    const prevY = activeIdx > 0 ? targetShiftY(beats[activeIdx - 1]) : 0;
    const t = easeInOutCubic(clamp((localF - cur.enterFrame) / 12, 0, 1));
    shiftY = lerp(prevY, targetShiftY(cur), t);
  } else if (localF >= holdStart) {
    const lastY = beats.length > 0 ? targetShiftY(beats[beats.length - 1]) : 0;
    const t = easeOutCubic(clamp((localF - holdStart) / 14, 0, 1));
    shiftY = lerp(lastY, 0, t);
  } else {
    const lastPassed = [...beats].reverse().find((b) => localF >= b.exitFrame);
    if (lastPassed) {
      shiftY = targetShiftY(lastPassed);
    }
  }
  const drawW = baseW * introScale;
  const drawH = baseH * introScale;
  const posterX = stage.x + (stage.w - drawW) * 0.5;
  const posterY = stage.y + topSafePad + (maxPosterH - drawH) * 0.5 + shiftY;
  const mapNormToScreen = (nx, ny) => ({
    x: posterX + nx * drawW,
    y: posterY + ny * drawH
  });
  ctx.save();
  roundRect(ctx, stage.x, stage.y, stage.w, stage.h, stage.r);
  ctx.clip();
  const bgGlow = ctx.createRadialGradient(
    stage.x + stage.w * 0.5,
    posterY + drawH * 0.48,
    120,
    stage.x + stage.w * 0.5,
    posterY + drawH * 0.48,
    stage.w * 0.85
  );
  bgGlow.addColorStop(0, `${accent}1A`);
  bgGlow.addColorStop(1, "rgba(0, 0, 0, 0)");
  ctx.fillStyle = bgGlow;
  ctx.fillRect(stage.x, stage.y, stage.w, stage.h);
  if (img && nat) {
    ctx.save();
    roundRect(ctx, posterX, posterY, drawW, drawH, 18);
    ctx.clip();
    ctx.drawImage(img, 0, 0, nat.natW, nat.natH, posterX, posterY, drawW, drawH);
    ctx.restore();
    ctx.strokeStyle = "rgba(255, 255, 255, 0.14)";
    ctx.lineWidth = 1.5;
    roundRect(ctx, posterX, posterY, drawW, drawH, 18);
    ctx.stroke();
  } else {
    drawStyledPlaceholder(ctx, posterX, posterY, drawW, drawH, true);
  }
  const particleCount = data.themeFx === "aerospace_launch" ? 14 : 10;
  for (let i = 0; i < particleCount; i++) {
    const phase = (localF * 0.016 + i * (1 / particleCount)) % 1;
    const px = stage.x + 36 + (i * 197 + 41) % (stage.w - 72);
    const py = lerp(stage.y + stage.h - 24, stage.y + 24, phase);
    const pAlpha = Math.sin(phase * Math.PI) * 0.4;
    ctx.fillStyle = i % 2 === 0 ? `rgba(255, 255, 255, ${pAlpha * 0.65})` : data.themeFx === "inflation_alert" ? `rgba(248, 113, 113, ${pAlpha})` : data.themeFx === "aerospace_launch" ? `rgba(251, 191, 36, ${pAlpha})` : `rgba(56, 189, 248, ${pAlpha})`;
    ctx.beginPath();
    ctx.arc(px, py, i % 3 === 0 ? 2.6 : 1.7, 0, Math.PI * 2);
    ctx.fill();
  }
  const introEnd = beats.length > 0 ? beats[0].enterFrame : 26;
  if (localF < introEnd) {
    const scanP = clamp(localF / Math.max(12, introEnd), 0, 1);
    const scanY = lerp(posterY, posterY + drawH, easeInOutCubic(scanP));
    const beamG = ctx.createLinearGradient(0, scanY - 56, 0, scanY + 56);
    beamG.addColorStop(0, "rgba(255, 255, 255, 0)");
    beamG.addColorStop(0.46, `${accent}3A`);
    beamG.addColorStop(0.5, "rgba(255, 255, 255, 0.9)");
    beamG.addColorStop(0.54, `${accent}3A`);
    beamG.addColorStop(1, "rgba(255, 255, 255, 0)");
    ctx.fillStyle = beamG;
    ctx.fillRect(posterX, scanY - 56, drawW, 112);
  }
  if (activeIdx >= 0 && img && nat) {
    const beat = beats[activeIdx];
    const age = localF - beat.enterFrame;
    const rem = beat.exitFrame - localF;
    const alpha = clamp(age / 7, 0, 1) * clamp(rem / 7, 0, 1);
    const beatAccent = beat.accentColor || accent;
    const tl = mapNormToScreen(beat.crop.x, beat.crop.y);
    const br = mapNormToScreen(beat.crop.x + beat.crop.w, beat.crop.y + beat.crop.h);
    ctx.save();
    roundRect(ctx, posterX, posterY, drawW, drawH, 18);
    ctx.clip();
    ctx.fillStyle = `rgba(3, 6, 13, ${0.58 * alpha})`;
    if (tl.y > posterY) {
      ctx.fillRect(posterX, posterY, drawW, Math.max(0, tl.y - posterY));
    }
    if (br.y < posterY + drawH) {
      ctx.fillRect(posterX, br.y, drawW, Math.max(0, posterY + drawH - br.y));
    }
    ctx.restore();
    const liftPop = easeOutBack(clamp(age / 11, 0, 1));
    const liftPx = lerp(0, 8, liftPop);
    const scaleBoost = lerp(1, 1.022, clamp(age / 12, 0, 1));
    const rawW = Math.max(16, br.x - tl.x);
    const rawH = Math.max(16, br.y - tl.y);
    const maxLiftW = stage.w - 20;
    const dstW = Math.min(maxLiftW, rawW * scaleBoost);
    const dstH = rawH * (dstW / rawW);
    const centerX = clamp((tl.x + br.x) * 0.5, stage.x + 10 + dstW * 0.5, stage.x + stage.w - 10 - dstW * 0.5);
    const centerY = (tl.y + br.y) * 0.5 - liftPx;
    const dstX = centerX - dstW * 0.5;
    const dstY = centerY - dstH * 0.5;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.fillStyle = "rgba(0, 0, 0, 0.56)";
    roundRect(ctx, tl.x + 4, tl.y + 8, rawW - 8, rawH, 14);
    ctx.fill();
    ctx.shadowColor = beatAccent;
    ctx.shadowBlur = 24;
    ctx.fillStyle = "#050810";
    roundRect(ctx, dstX, dstY, dstW, dstH, 14);
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.save();
    roundRect(ctx, dstX, dstY, dstW, dstH, 14);
    ctx.clip();
    ctx.drawImage(
      img,
      beat.crop.x * nat.natW,
      beat.crop.y * nat.natH,
      Math.max(1, beat.crop.w * nat.natW),
      Math.max(1, beat.crop.h * nat.natH),
      dstX,
      dstY,
      dstW,
      dstH
    );
    if (age >= 4 && age <= 24) {
      const sp = clamp((age - 4) / 20, 0, 1);
      const sx = lerp(dstX - 100, dstX + dstW + 100, sp);
      const g = ctx.createLinearGradient(sx - 75, dstY, sx + 75, dstY + dstH * 0.6);
      g.addColorStop(0, "rgba(255,255,255,0)");
      g.addColorStop(0.5, "rgba(255,255,255,0.22)");
      g.addColorStop(1, "rgba(255,255,255,0)");
      ctx.fillStyle = g;
      ctx.fillRect(dstX, dstY, dstW, dstH);
    }
    ctx.restore();
    ctx.strokeStyle = beatAccent;
    ctx.lineWidth = 3;
    roundRect(ctx, dstX, dstY, dstW, dstH, 14);
    ctx.stroke();
    const bLen = 20;
    ctx.strokeStyle = "#FFFFFF";
    ctx.lineWidth = 3.2;
    ctx.lineCap = "round";
    const corners = [
      [dstX + 8, dstY + 8, 1, 1],
      [dstX + dstW - 8, dstY + 8, -1, 1],
      [dstX + 8, dstY + dstH - 8, 1, -1],
      [dstX + dstW - 8, dstY + dstH - 8, -1, -1]
    ];
    for (const [x0, y0, dx, dy] of corners) {
      ctx.beginPath();
      ctx.moveTo(x0, y0 + dy * bLen);
      ctx.lineTo(x0, y0);
      ctx.lineTo(x0 + dx * bLen, y0);
      ctx.stroke();
    }
    ctx.restore();
    const hudX = stage.hudX;
    const hudW = stage.hudW;
    const hasChips = Array.isArray(beat.chips) && beat.chips.length > 0;
    const detailText = beat.calloutDetail || "";
    ctx.font = `700 24px ${FONT}`;
    const detailLines = detailText ? wrapLines(ctx, detailText, hudW - 48).slice(0, 2) : [];
    const hudH = 98 + (detailLines.length > 0 ? detailLines.length * 32 + 8 : 0) + (hasChips ? 54 : 0);
    const cropMidY = beat.crop.y + beat.crop.h * 0.5;
    const preferTop = beat.hudPosition === "top" || beat.hudPosition !== "bottom" && cropMidY > 0.56;
    const hudY = preferTop ? stage.hudTop + 50 : stage.hudBottom - hudH;
    const slideOffset = lerp(preferTop ? -16 : 16, 0, easeOutCubic(clamp(age / 9, 0, 1)));
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(0, slideOffset);
    ctx.shadowColor = "rgba(0, 0, 0, 0.8)";
    ctx.shadowBlur = 26;
    ctx.shadowOffsetY = 8;
    ctx.fillStyle = "rgba(7, 11, 20, 0.95)";
    roundRect(ctx, hudX, hudY, hudW, hudH, 20);
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.shadowOffsetY = 0;
    ctx.strokeStyle = beatAccent;
    ctx.lineWidth = 2.4;
    roundRect(ctx, hudX, hudY, hudW, hudH, 20);
    ctx.stroke();
    ctx.fillStyle = beatAccent;
    roundRect(ctx, hudX + 10, hudY + 14, 6, hudH - 28, 3);
    ctx.fill();
    ctx.font = `800 21px ${MONO}, ${FONT}`;
    const badgeLabel = beat.badge || `FOCUS ${activeIdx + 1}`;
    const badgeW = Math.min(hudW * 0.58, ctx.measureText(badgeLabel).width + 26);
    ctx.fillStyle = `${beatAccent}26`;
    roundRect(ctx, hudX + 26, hudY + 14, badgeW, 32, 8);
    ctx.fill();
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillStyle = beatAccent;
    ctx.fillText(badgeLabel, hudX + 39, hudY + 30.5, badgeW - 22);
    if (beat.counter) {
      const cT = easeOutCubic(clamp((age - 3) / 22, 0, 1));
      const curVal = lerp(beat.counter.startValue, beat.counter.endValue, cT);
      const dec = beat.counter.decimals ?? 0;
      const valStr = `${beat.counter.prefix ?? ""}${curVal.toFixed(dec)}${beat.counter.suffix ?? ""}`;
      ctx.textAlign = "right";
      ctx.font = `900 30px ${MONO}, ${FONT}`;
      ctx.fillStyle = "#FEF08A";
      ctx.fillText(valStr, hudX + hudW - 22, hudY + 31);
    } else if (beat.stampText) {
      ctx.textAlign = "right";
      ctx.font = `900 22px ${FONT}`;
      ctx.fillStyle = "#FEF08A";
      ctx.fillText(beat.stampText, hudX + hudW - 22, hudY + 30.5);
    }
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    ctx.font = `900 31px ${FONT}`;
    ctx.fillStyle = "#F8FAFC";
    ctx.fillText(beat.calloutTitle, hudX + 26, hudY + 54, hudW - 48);
    let curY = hudY + 94;
    if (detailLines.length > 0) {
      ctx.font = `700 24px ${FONT}`;
      ctx.fillStyle = "#CBD5E1";
      for (const line of detailLines) {
        ctx.fillText(line, hudX + 26, curY, hudW - 48);
        curY += 32;
      }
      curY += 6;
    }
    if (hasChips && beat.chips) {
      const chips = beat.chips.slice(0, 3);
      const chipGap = 12;
      const chipW = Math.floor((hudW - 52 - chipGap * (chips.length - 1)) / chips.length);
      chips.forEach((chip, cIdx) => {
        const cx0 = hudX + 26 + cIdx * (chipW + chipGap);
        const col = chip.color || beatAccent;
        ctx.fillStyle = "rgba(255, 255, 255, 0.06)";
        roundRect(ctx, cx0, curY, chipW, 42, 10);
        ctx.fill();
        ctx.strokeStyle = `${col}66`;
        ctx.lineWidth = 1.4;
        ctx.stroke();
        ctx.textBaseline = "middle";
        ctx.textAlign = "left";
        ctx.font = `700 19px ${FONT}`;
        ctx.fillStyle = "#94A3B8";
        ctx.fillText(chip.label, cx0 + 12, curY + 21, chipW * 0.48);
        ctx.textAlign = "right";
        ctx.font = `900 21px ${MONO}, ${FONT}`;
        ctx.fillStyle = col;
        ctx.fillText(chip.value, cx0 + chipW - 12, curY + 21, chipW * 0.52);
      });
    }
    ctx.restore();
  }
  if (localF >= holdStart) {
    const finAge = localF - holdStart;
    const finT = easeOutCubic(clamp(finAge / 14, 0, 1));
    const sheenX = lerp(posterX - 180, posterX + drawW + 180, clamp(finAge / 28, 0, 1));
    ctx.save();
    roundRect(ctx, posterX, posterY, drawW, drawH, 18);
    ctx.clip();
    const sGrad = ctx.createLinearGradient(sheenX - 120, posterY, sheenX + 120, posterY + drawH * 0.45);
    sGrad.addColorStop(0, "rgba(255,255,255,0)");
    sGrad.addColorStop(0.5, `${accent}3A`);
    sGrad.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = sGrad;
    ctx.fillRect(posterX, posterY, drawW, drawH);
    ctx.restore();
    if (data.bottomTicker) {
      drawDaylightPillCard(
        ctx,
        stage.hudX,
        stage.hudBottom - 88,
        stage.hudW,
        84,
        accent,
        data.bottomTicker,
        finT,
        void 0,
        false
      );
    }
  }
  ctx.restore();
  drawV4OuterFrameAndProgress(ctx, frame, totalFrames, width, height, stage, accent, data.kicker);
}
function renderV4LensDossier(rc, data, img, nat) {
  const { ctx, frame, localFrame: localF, timeline } = rc;
  const { width, height, totalFrames } = timeline;
  const stage = getV4SafeStageRect(width, height);
  const accent = data.accentColor || "#FBBF24";
  const crimson = "#F87171";
  const beats = Array.isArray(data.beats) ? data.beats : [];
  const holdStart = data.revealHoldStartFrame ?? (beats.length > 0 ? Math.max(...beats.map((b) => b.exitFrame)) : Math.max(0, rc.shot.durationFrames - 36));
  ctx.fillStyle = "#000000";
  ctx.fillRect(0, 0, width, height);
  let activeIdx = -1;
  for (let i = 0; i < beats.length; i++) {
    if (localF >= beats[i].enterFrame && localF < beats[i].exitFrame) {
      activeIdx = i;
      break;
    }
  }
  const sidePad = 14;
  const topSafePad = 88;
  const botSafePad = 108;
  const maxPosterW = stage.w - sidePad * 2;
  const maxPosterH = stage.h - topSafePad - botSafePad;
  let baseW = maxPosterW;
  let baseH = maxPosterH;
  if (nat) {
    const aspect = nat.natW / Math.max(1, nat.natH);
    baseW = maxPosterW;
    baseH = baseW / aspect;
    if (baseH > maxPosterH) {
      baseH = maxPosterH;
      baseW = baseH * aspect;
    }
  }
  const introEnd = beats.length > 0 ? Math.max(14, beats[0].enterFrame) : 22;
  const introT = easeOutCubic(clamp(localF / introEnd, 0, 1));
  const posterX = stage.x + (stage.w - baseW) * 0.5;
  const posterY = stage.y + topSafePad + (maxPosterH - baseH) * 0.5;
  const mapNorm = (nx, ny) => ({
    x: posterX + nx * baseW,
    y: posterY + ny * baseH
  });
  ctx.save();
  roundRect(ctx, stage.x, stage.y, stage.w, stage.h, stage.r);
  ctx.clip();
  const rimG = ctx.createRadialGradient(
    stage.x + stage.w * 0.5,
    posterY + baseH * 0.35,
    80,
    stage.x + stage.w * 0.5,
    posterY + baseH * 0.45,
    stage.w * 0.85
  );
  rimG.addColorStop(0, "rgba(248, 113, 113, 0.22)");
  rimG.addColorStop(0.5, "rgba(251, 191, 36, 0.10)");
  rimG.addColorStop(1, "rgba(0, 0, 0, 0)");
  ctx.fillStyle = rimG;
  ctx.fillRect(stage.x, stage.y, stage.w, stage.h);
  if (img && nat) {
    ctx.save();
    roundRect(ctx, posterX, posterY, baseW, baseH, 18);
    ctx.clip();
    if (localF < introEnd) {
      const revealH = Math.max(4, baseH * introT);
      const revealY = posterY + (baseH - revealH) * 0.5;
      ctx.save();
      ctx.beginPath();
      ctx.rect(posterX, revealY, baseW, revealH);
      ctx.clip();
      ctx.drawImage(img, 0, 0, nat.natW, nat.natH, posterX, posterY, baseW, baseH);
      ctx.restore();
      const drawSeam = (sy) => {
        const sg = ctx.createLinearGradient(0, sy - 18, 0, sy + 18);
        sg.addColorStop(0, "rgba(251, 191, 36, 0)");
        sg.addColorStop(0.5, "rgba(254, 240, 138, 0.95)");
        sg.addColorStop(1, "rgba(248, 113, 113, 0)");
        ctx.fillStyle = sg;
        ctx.fillRect(posterX, sy - 18, baseW, 36);
      };
      drawSeam(revealY);
      drawSeam(revealY + revealH);
    } else {
      ctx.drawImage(img, 0, 0, nat.natW, nat.natH, posterX, posterY, baseW, baseH);
    }
    ctx.restore();
    ctx.strokeStyle = "rgba(251, 191, 36, 0.35)";
    ctx.lineWidth = 2;
    roundRect(ctx, posterX, posterY, baseW, baseH, 18);
    ctx.stroke();
    if (localF < introEnd + 14) {
      const origin = mapNorm(0.36, 0.22);
      for (let r = 0; r < 2; r++) {
        const rp = clamp((localF - r * 6) / 22, 0, 1);
        if (rp <= 0 || rp >= 1) continue;
        ctx.save();
        ctx.strokeStyle = `rgba(251, 191, 36, ${(1 - rp) * 0.85})`;
        ctx.lineWidth = lerp(6, 1.5, rp);
        ctx.beginPath();
        ctx.arc(origin.x, origin.y, lerp(24, 240, easeOutCubic(rp)), 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }
    }
  } else {
    drawStyledPlaceholder(ctx, posterX, posterY, baseW, baseH, true);
  }
  for (let i = 0; i < 12; i++) {
    const phase = (localF * 0.022 + i * 0.083) % 1;
    const isLeft = i % 2 === 0;
    const ex = isLeft ? stage.x + 22 + i * 29 % 44 : stage.x + stage.w - 22 - i * 31 % 44;
    const ey = lerp(stage.y + stage.h - 40, stage.y + 40, phase);
    const eAlpha = Math.sin(phase * Math.PI) * 0.72;
    ctx.fillStyle = i % 3 === 0 ? `rgba(248, 113, 113, ${eAlpha})` : `rgba(251, 191, 36, ${eAlpha})`;
    ctx.beginPath();
    ctx.arc(ex, ey, lerp(3.4, 1.4, phase), 0, Math.PI * 2);
    ctx.fill();
  }
  if (activeIdx >= 0 && img && nat) {
    const beat = beats[activeIdx];
    const age = localF - beat.enterFrame;
    const dur = Math.max(1, beat.exitFrame - beat.enterFrame);
    const rem = beat.exitFrame - localF;
    const alpha = clamp(age / 7, 0, 1) * clamp(rem / 7, 0, 1);
    const beatCol = beat.accentColor || accent;
    const tl = mapNorm(beat.crop.x, beat.crop.y);
    const br = mapNorm(beat.crop.x + beat.crop.w, beat.crop.y + beat.crop.h);
    const bandW = Math.max(20, br.x - tl.x);
    const bandH = Math.max(20, br.y - tl.y);
    const ribX = stage.hudX;
    const ribW = stage.hudW;
    const ribH = 86;
    const cropMidY = beat.crop.y + beat.crop.h * 0.5;
    const ribTop = beat.hudPosition === "top" || beat.hudPosition !== "bottom" && cropMidY > 0.62;
    const ribY = ribTop ? stage.hudTop + 34 : stage.hudBottom - ribH;
    ctx.save();
    roundRect(ctx, posterX, posterY, baseW, baseH, 18);
    ctx.clip();
    ctx.fillStyle = `rgba(6, 5, 10, ${0.52 * alpha})`;
    if (tl.y > posterY) ctx.fillRect(posterX, posterY, baseW, Math.max(0, tl.y - posterY));
    if (br.y < posterY + baseH) ctx.fillRect(posterX, br.y, baseW, Math.max(0, posterY + baseH - br.y));
    ctx.restore();
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = beatCol;
    ctx.lineWidth = 2.8;
    ctx.shadowColor = beatCol;
    ctx.shadowBlur = 14;
    roundRect(ctx, tl.x, tl.y, bandW, bandH, 14);
    ctx.stroke();
    ctx.shadowBlur = 0;
    ctx.strokeStyle = "rgba(254, 240, 138, 0.70)";
    ctx.lineWidth = 2;
    ctx.setLineDash([14, 10]);
    ctx.lineDashOffset = -age * 1.8;
    ctx.beginPath();
    ctx.moveTo(tl.x + 14, tl.y);
    ctx.lineTo(br.x - 14, tl.y);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();
    const pts = Array.isArray(beat.focusPoints) && beat.focusPoints.length > 0 ? beat.focusPoints : [
      { x: beat.crop.x + beat.crop.w * 0.28, y: beat.crop.y + beat.crop.h * 0.5, zoom: 1.24, radius: 220 },
      { x: beat.crop.x + beat.crop.w * 0.72, y: beat.crop.y + beat.crop.h * 0.5, zoom: 1.24, radius: 220 }
    ];
    const getRX = (p) => p.radiusX ?? p.radius ?? 220;
    const getRY = (p) => p.radiusY ?? p.radius ?? 220;
    let loupeNormX = pts[0].x;
    let loupeNormY = pts[0].y;
    let targetZoom = pts[0].zoom ?? 1.24;
    let targetRX = getRX(pts[0]);
    let targetRY = getRY(pts[0]);
    let activeFocusLabel = pts[0].label ?? "";
    let activeLabelPos = pts[0].labelPosition;
    let lockPulseAge = age;
    let isGliding = false;
    if (pts.length >= 2) {
      const dwell1End = Math.round(dur * 0.44);
      const glideEnd = Math.round(dur * 0.62);
      if (age <= dwell1End) {
        loupeNormX = pts[0].x;
        loupeNormY = pts[0].y;
        targetZoom = pts[0].zoom ?? 1.24;
        targetRX = getRX(pts[0]);
        targetRY = getRY(pts[0]);
        activeFocusLabel = pts[0].label ?? "";
        activeLabelPos = pts[0].labelPosition;
        lockPulseAge = age;
      } else if (age < glideEnd) {
        const gt = easeInOutCubic(clamp((age - dwell1End) / Math.max(1, glideEnd - dwell1End), 0, 1));
        loupeNormX = lerp(pts[0].x, pts[1].x, gt);
        loupeNormY = lerp(pts[0].y, pts[1].y, gt);
        targetZoom = lerp(pts[0].zoom ?? 1.24, pts[1].zoom ?? 1.24, gt);
        targetRX = lerp(getRX(pts[0]), getRX(pts[1]), gt);
        targetRY = lerp(getRY(pts[0]), getRY(pts[1]), gt);
        activeFocusLabel = gt < 0.5 ? pts[0].label ?? "" : pts[1].label ?? "";
        activeLabelPos = gt < 0.5 ? pts[0].labelPosition : pts[1].labelPosition;
        lockPulseAge = 999;
        isGliding = true;
      } else {
        loupeNormX = pts[1].x;
        loupeNormY = pts[1].y;
        targetZoom = pts[1].zoom ?? 1.24;
        targetRX = getRX(pts[1]);
        targetRY = getRY(pts[1]);
        activeFocusLabel = pts[1].label ?? "";
        activeLabelPos = pts[1].labelPosition;
        lockPulseAge = age - glideEnd;
      }
    }
    const loupePop = easeOutBack(clamp(age / 12, 0, 1));
    const popScale = lerp(0.62, 1, loupePop);
    const lockSettle = isGliding ? 0 : easeOutCubic(clamp(lockPulseAge / 14, 0, 1)) * 0.018;
    const dwellBreath = isGliding ? 0 : Math.sin(age * 0.12) * 2;
    const loupeRX = Math.min(stage.w * 0.47, targetRX * popScale);
    const loupeRY = Math.min(stage.h * 0.34, targetRY * popScale);
    const wideRatio = loupeRX / Math.max(1, loupeRY);
    const barSmooth = clamp((wideRatio - 2.2) / 1.6, 0, 1);
    const lensCornerR = lerp(Math.min(loupeRX, loupeRY), Math.min(loupeRY, 36), barSmooth);
    const effectiveZoom = targetZoom + lockSettle;
    const lCenter = mapNorm(loupeNormX, loupeNormY);
    const topClamp = ribTop ? ribY + ribH + loupeRY + 16 : stage.y + loupeRY + 54;
    const bottomClamp = ribTop ? stage.y + stage.h - loupeRY - 26 : ribY - loupeRY - 18;
    const lcx = clamp(lCenter.x, stage.x + loupeRX + 14, stage.x + stage.w - loupeRX - 14);
    const lcy = clamp(lCenter.y + dwellBreath, topClamp, Math.max(topClamp, bottomClamp));
    const srcHalfW = loupeRX / baseW * nat.natW / effectiveZoom;
    const srcHalfH = loupeRY / baseH * nat.natH / effectiveZoom;
    const srcX = clamp(loupeNormX * nat.natW - srcHalfW, 0, Math.max(0, nat.natW - srcHalfW * 2));
    const srcY = clamp(loupeNormY * nat.natH - srcHalfH, 0, Math.max(0, nat.natH - srcHalfH * 2));
    const hasGauge = Boolean(beat.counter);
    const gaugeX = stage.x + stage.w - 112;
    const gaugeY = posterY + baseH * 0.185;
    const gaugeR = 82;
    ctx.save();
    ctx.globalAlpha = alpha;
    if (lockPulseAge >= 1 && lockPulseAge <= 20) {
      const lp = clamp((lockPulseAge - 1) / 19, 0, 1);
      const expand = lerp(6, 46, easeOutCubic(lp));
      ctx.save();
      ctx.strokeStyle = `rgba(254, 240, 138, ${(1 - lp) * 0.84})`;
      ctx.lineWidth = lerp(5, 1.4, lp);
      roundRect(
        ctx,
        lcx - loupeRX - expand,
        lcy - loupeRY - expand,
        (loupeRX + expand) * 2,
        (loupeRY + expand) * 2,
        lensCornerR + expand
      );
      ctx.stroke();
      ctx.restore();
    }
    const handleFade = clamp((440 - loupeRX) / 50, 0, 1);
    if (handleFade > 0.05) {
      const isRightSide = lcx > stage.x + stage.w * 0.56;
      const handleAng = isRightSide ? Math.PI * 0.74 : Math.PI * 0.26;
      const arcCenterX = isRightSide ? lcx - (loupeRX - lensCornerR) : lcx + (loupeRX - lensCornerR);
      const arcCenterY = lcy + (loupeRY - lensCornerR);
      const hx0 = arcCenterX + Math.cos(handleAng) * (lensCornerR + 4);
      const hy0 = arcCenterY + Math.sin(handleAng) * (lensCornerR + 4);
      const hx1 = arcCenterX + Math.cos(handleAng) * (lensCornerR + 62);
      const hy1 = arcCenterY + Math.sin(handleAng) * (lensCornerR + 62);
      ctx.save();
      ctx.globalAlpha = alpha * handleFade;
      ctx.lineCap = "round";
      ctx.strokeStyle = "rgba(0, 0, 0, 0.72)";
      ctx.lineWidth = 20;
      ctx.beginPath();
      ctx.moveTo(hx0, hy0 + 4);
      ctx.lineTo(hx1, hy1 + 4);
      ctx.stroke();
      const hGrad = ctx.createLinearGradient(hx0, hy0, hx1, hy1);
      hGrad.addColorStop(0, beatCol);
      hGrad.addColorStop(0.35, "#1E293B");
      hGrad.addColorStop(1, "#0F172A");
      ctx.strokeStyle = hGrad;
      ctx.lineWidth = 14;
      ctx.beginPath();
      ctx.moveTo(hx0, hy0);
      ctx.lineTo(hx1, hy1);
      ctx.stroke();
      ctx.strokeStyle = "rgba(254, 240, 138, 0.58)";
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.moveTo(hx0, hy0);
      ctx.lineTo(hx1, hy1);
      ctx.stroke();
      ctx.restore();
    }
    ctx.shadowColor = "rgba(0, 0, 0, 0.90)";
    ctx.shadowBlur = 38;
    ctx.shadowOffsetY = 14;
    ctx.fillStyle = "#070A12";
    roundRect(ctx, lcx - loupeRX, lcy - loupeRY, loupeRX * 2, loupeRY * 2, lensCornerR);
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.shadowOffsetY = 0;
    ctx.save();
    roundRect(
      ctx,
      lcx - loupeRX + 3,
      lcy - loupeRY + 3,
      Math.max(4, loupeRX * 2 - 6),
      Math.max(4, loupeRY * 2 - 6),
      Math.max(2, lensCornerR - 3)
    );
    ctx.clip();
    ctx.drawImage(
      img,
      srcX,
      srcY,
      Math.max(1, srcHalfW * 2),
      Math.max(1, srcHalfH * 2),
      lcx - loupeRX,
      lcy - loupeRY,
      loupeRX * 2,
      loupeRY * 2
    );
    const maxR = Math.max(loupeRX, loupeRY);
    const innerEdge = ctx.createRadialGradient(lcx, lcy, maxR * 0.76, lcx, lcy, maxR * 1.05);
    innerEdge.addColorStop(0, "rgba(0, 0, 0, 0)");
    innerEdge.addColorStop(1, "rgba(0, 0, 0, 0.28)");
    ctx.fillStyle = innerEdge;
    ctx.fillRect(lcx - loupeRX, lcy - loupeRY, loupeRX * 2, loupeRY * 2);
    const glintG = ctx.createLinearGradient(
      lcx - loupeRX,
      lcy - loupeRY,
      lcx - loupeRX * 0.18,
      lcy - loupeRY * 0.05
    );
    glintG.addColorStop(0, "rgba(255, 255, 255, 0.24)");
    glintG.addColorStop(0.55, "rgba(255, 255, 255, 0.03)");
    glintG.addColorStop(1, "rgba(255, 255, 255, 0)");
    ctx.fillStyle = glintG;
    ctx.fillRect(lcx - loupeRX, lcy - loupeRY, loupeRX * 2, loupeRY * 2);
    ctx.restore();
    ctx.shadowColor = beatCol;
    ctx.shadowBlur = 18;
    ctx.strokeStyle = beatCol;
    ctx.lineWidth = 5.5;
    roundRect(ctx, lcx - loupeRX, lcy - loupeRY, loupeRX * 2, loupeRY * 2, lensCornerR);
    ctx.stroke();
    ctx.shadowBlur = 0;
    ctx.strokeStyle = "rgba(255, 255, 255, 0.72)";
    ctx.lineWidth = 1.5;
    roundRect(
      ctx,
      lcx - loupeRX + 4.5,
      lcy - loupeRY + 4.5,
      Math.max(4, loupeRX * 2 - 9),
      Math.max(4, loupeRY * 2 - 9),
      Math.max(2, lensCornerR - 4.5)
    );
    ctx.stroke();
    ctx.save();
    ctx.strokeStyle = "rgba(254, 240, 138, 0.76)";
    ctx.lineWidth = 2.2;
    ctx.setLineDash([20, 18]);
    ctx.lineDashOffset = -age * 2.2;
    roundRect(
      ctx,
      lcx - loupeRX - 10,
      lcy - loupeRY - 10,
      (loupeRX + 10) * 2,
      (loupeRY + 10) * 2,
      lensCornerR + 10
    );
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();
    if (activeFocusLabel) {
      ctx.font = `900 21px ${FONT}`;
      const lw = ctx.measureText(activeFocusLabel).width + 32;
      const lh = 36;
      const lx = clamp(lcx - lw * 0.5, stage.x + 18, stage.x + stage.w - lw - 18);
      const topLy = lcy - loupeRY - lh - 14;
      const botLy = lcy + loupeRY + 14;
      const hitsGauge = hasGauge && lx + lw + 12 > gaugeX - gaugeR && lx - 12 < gaugeX + gaugeR && topLy + lh + 12 > gaugeY - gaugeR && topLy - 12 < gaugeY + gaugeR;
      const hitsTopRibbon = ribTop && topLy < ribY + ribH + 10;
      const useBottom = activeLabelPos === "bottom" || activeLabelPos !== "top" && (hitsGauge || hitsTopRibbon) && botLy + lh < (ribTop ? stage.y + stage.h - 14 : ribY - 12);
      const ly = useBottom ? botLy : Math.max(stage.hudTop + 44, topLy);
      ctx.fillStyle = "rgba(8, 11, 20, 0.95)";
      roundRect(ctx, lx, ly, lw, lh, 18);
      ctx.fill();
      ctx.strokeStyle = beatCol;
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillStyle = "#FEF08A";
      ctx.fillText(activeFocusLabel, lx + lw * 0.5, ly + lh * 0.5 + 1);
    }
    ctx.restore();
    if (beat.counter) {
      const cT = easeOutCubic(clamp((age - 4) / 24, 0, 1));
      const curVal = lerp(beat.counter.startValue, beat.counter.endValue, cT);
      const dec = beat.counter.decimals ?? 1;
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.shadowColor = "rgba(0, 0, 0, 0.85)";
      ctx.shadowBlur = 24;
      ctx.fillStyle = "rgba(11, 10, 18, 0.92)";
      ctx.beginPath();
      ctx.arc(gaugeX, gaugeY, gaugeR, 0, Math.PI * 2);
      ctx.fill();
      ctx.shadowBlur = 0;
      const startA = Math.PI * 0.75;
      const sweepMax = Math.PI * 1.5;
      ctx.lineWidth = 9.5;
      ctx.lineCap = "round";
      ctx.strokeStyle = "rgba(255, 255, 255, 0.14)";
      ctx.beginPath();
      ctx.arc(gaugeX, gaugeY, gaugeR - 18, startA, startA + sweepMax);
      ctx.stroke();
      const frac = clamp(curVal / 100, 0.05, 1);
      const arcG = ctx.createLinearGradient(gaugeX - 66, gaugeY, gaugeX + 66, gaugeY);
      arcG.addColorStop(0, "#F59E0B");
      arcG.addColorStop(1, "#EF4444");
      ctx.strokeStyle = arcG;
      ctx.beginPath();
      ctx.arc(gaugeX, gaugeY, gaugeR - 18, startA, startA + sweepMax * frac);
      ctx.stroke();
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.font = `900 32px ${MONO}, ${FONT}`;
      ctx.fillStyle = "#FEF08A";
      ctx.fillText(`${curVal.toFixed(dec)}${beat.counter.suffix ?? ""}`, gaugeX, gaugeY - 4);
      ctx.font = `800 16px ${FONT}`;
      ctx.fillStyle = "#FCA5A5";
      ctx.fillText("\u7B97\u5B50\u786C\u4EF6\u5CF0\u503C", gaugeX, gaugeY + 26);
      ctx.restore();
    } else if (beat.stampText) {
      const sAge = age - 8;
      if (sAge >= 0) {
        const slamT = easeOutBack(clamp(sAge / 9, 0, 1));
        const sc = lerp(2.05, 1, slamT);
        const sx = stage.x + stage.w - 134;
        const sy = posterY + baseH * 0.79;
        ctx.save();
        ctx.globalAlpha = alpha * clamp(sAge / 4, 0, 1);
        ctx.translate(sx, sy);
        ctx.rotate(-0.1);
        ctx.scale(sc, sc);
        ctx.shadowColor = "rgba(0, 0, 0, 0.72)";
        ctx.shadowBlur = 18;
        ctx.fillStyle = "rgba(185, 28, 28, 0.94)";
        roundRect(ctx, -110, -28, 220, 56, 10);
        ctx.fill();
        ctx.shadowBlur = 0;
        ctx.strokeStyle = "#FEF08A";
        ctx.lineWidth = 3.2;
        ctx.stroke();
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.font = `900 25px ${FONT}`;
        ctx.fillStyle = "#FEF08A";
        ctx.fillText(beat.stampText, 0, 2);
        ctx.restore();
      }
    }
    const slideY = lerp(ribTop ? -18 : 18, 0, easeOutCubic(clamp(age / 9, 0, 1)));
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(0, slideY);
    const rGrad = ctx.createLinearGradient(ribX, ribY, ribX + ribW, ribY);
    rGrad.addColorStop(0, "rgba(30, 12, 16, 0.96)");
    rGrad.addColorStop(0.55, "rgba(18, 12, 18, 0.96)");
    rGrad.addColorStop(1, "rgba(38, 24, 10, 0.96)");
    ctx.fillStyle = rGrad;
    roundRect(ctx, ribX, ribY, ribW, ribH, 16);
    ctx.fill();
    ctx.strokeStyle = beatCol;
    ctx.lineWidth = 2.2;
    ctx.stroke();
    ctx.fillStyle = beatCol;
    roundRect(ctx, ribX + 12, ribY + 14, 118, 60, 10);
    ctx.fill();
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = `900 22px ${MONO}, ${FONT}`;
    ctx.fillStyle = "#09090B";
    ctx.fillText(`0${activeIdx + 1} / 0${beats.length}`, ribX + 71, ribY + 44);
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    ctx.font = `900 29px ${FONT}`;
    ctx.fillStyle = "#FEF9C3";
    ctx.fillText(beat.calloutTitle, ribX + 146, ribY + 12, ribW - 166);
    if (beat.calloutDetail) {
      ctx.font = `700 21px ${FONT}`;
      ctx.fillStyle = "#CBD5E1";
      ctx.fillText(beat.calloutDetail, ribX + 146, ribY + 49, ribW - 166);
    }
    ctx.restore();
  }
  if (localF >= holdStart) {
    const finAge = localF - holdStart;
    const finT = easeOutCubic(clamp(finAge / 14, 0, 1));
    const sheenX = lerp(posterX - 180, posterX + baseW + 180, clamp(finAge / 28, 0, 1));
    ctx.save();
    roundRect(ctx, posterX, posterY, baseW, baseH, 18);
    ctx.clip();
    const sGrad = ctx.createLinearGradient(sheenX - 120, posterY, sheenX + 120, posterY + baseH * 0.45);
    sGrad.addColorStop(0, "rgba(255,255,255,0)");
    sGrad.addColorStop(0.45, "rgba(251, 191, 36, 0.28)");
    sGrad.addColorStop(0.55, "rgba(248, 113, 113, 0.22)");
    sGrad.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = sGrad;
    ctx.fillRect(posterX, posterY, baseW, baseH);
    ctx.restore();
    if (data.bottomTicker) {
      drawDaylightPillCard(
        ctx,
        stage.hudX,
        stage.hudBottom - 88,
        stage.hudW,
        84,
        crimson,
        data.bottomTicker,
        finT,
        void 0,
        false
      );
    }
  }
  ctx.restore();
  drawV4OuterFrameAndProgress(ctx, frame, totalFrames, width, height, stage, accent, data.kicker);
}
function renderV4OrbitalSplit(rc, data, img, nat) {
  const { ctx, frame, localFrame: localF, timeline } = rc;
  const { width, height, totalFrames } = timeline;
  const stage = getV4SafeStageRect(width, height);
  const accent = data.accentColor || "#38BDF8";
  const gold = "#FBBF24";
  const beats = Array.isArray(data.beats) ? data.beats : [];
  const holdStart = data.revealHoldStartFrame ?? (beats.length > 0 ? Math.max(...beats.map((b) => b.exitFrame)) : Math.max(0, rc.shot.durationFrames - 36));
  ctx.fillStyle = "#000000";
  ctx.fillRect(0, 0, width, height);
  let activeIdx = -1;
  for (let i = 0; i < beats.length; i++) {
    if (localF >= beats[i].enterFrame && localF < beats[i].exitFrame) {
      activeIdx = i;
      break;
    }
  }
  const sidePad = 14;
  const topSafePad = 88;
  const botSafePad = 104;
  const maxPosterW = stage.w - sidePad * 2;
  const maxPosterH = stage.h - topSafePad - botSafePad;
  let fullW = maxPosterW;
  let fullH = maxPosterH;
  if (nat) {
    const aspect = nat.natW / Math.max(1, nat.natH);
    fullW = maxPosterW;
    fullH = fullW / aspect;
    if (fullH > maxPosterH) {
      fullH = maxPosterH;
      fullW = fullH * aspect;
    }
  }
  let recessT = 0;
  if (activeIdx >= 0) {
    const b = beats[activeIdx];
    const inT = easeOutCubic(clamp((localF - b.enterFrame) / 10, 0, 1));
    const isLastBeat = activeIdx === beats.length - 1;
    const outT = isLastBeat ? clamp((b.exitFrame - localF) / 10, 0, 1) : 1;
    recessT = activeIdx === 0 ? inT * outT : outT;
  } else if (localF >= holdStart) {
    recessT = 1 - easeOutCubic(clamp((localF - holdStart) / 14, 0, 1));
  } else if (beats.length > 0 && localF >= beats[0].enterFrame) {
    recessT = 1;
  }
  const introEnd = beats.length > 0 ? Math.max(12, beats[0].enterFrame) : 22;
  const introScale = localF < introEnd ? lerp(1.06, 1, easeOutCubic(clamp(localF / introEnd, 0, 1))) : 1;
  ctx.save();
  roundRect(ctx, stage.x, stage.y, stage.w, stage.h, stage.r);
  ctx.clip();
  const cxStage = stage.x + stage.w * 0.5;
  const cyStage = stage.y + stage.h * 0.48;
  const spaceGrad = ctx.createRadialGradient(cxStage, cyStage, 60, cxStage, cyStage, stage.h * 0.62);
  spaceGrad.addColorStop(0, "rgba(14, 38, 72, 0.45)");
  spaceGrad.addColorStop(0.55, "rgba(6, 14, 30, 0.25)");
  spaceGrad.addColorStop(1, "rgba(0, 0, 0, 0)");
  ctx.fillStyle = spaceGrad;
  ctx.fillRect(stage.x, stage.y, stage.w, stage.h);
  for (let i = 0; i < 26; i++) {
    const sx = stage.x + 24 + (i * 173 + 53) % (stage.w - 48);
    const sy = stage.y + 30 + (i * 269 + localF * (0.4 + i % 3 * 0.35)) % (stage.h - 60);
    const twinkle = 0.28 + 0.52 * (0.5 + 0.5 * Math.sin(localF * 0.14 + i * 1.9));
    ctx.fillStyle = i % 4 === 0 ? `rgba(251, 191, 36, ${twinkle})` : `rgba(186, 230, 253, ${twinkle})`;
    ctx.beginPath();
    ctx.arc(sx, sy, i % 5 === 0 ? 2.6 : 1.5, 0, Math.PI * 2);
    ctx.fill();
  }
  const bgScale = lerp(introScale, 0.84, recessT);
  const bgW = fullW * bgScale;
  const bgH = fullH * bgScale;
  const bgX = stage.x + (stage.w - bgW) * 0.5;
  const bgY = lerp(stage.y + topSafePad + (maxPosterH - fullH) * 0.5, stage.y + topSafePad + 8, recessT);
  if (img && nat) {
    ctx.save();
    ctx.globalAlpha = lerp(1, 0.36, recessT);
    roundRect(ctx, bgX, bgY, bgW, bgH, 16);
    ctx.clip();
    ctx.drawImage(img, 0, 0, nat.natW, nat.natH, bgX, bgY, bgW, bgH);
    ctx.restore();
    ctx.strokeStyle = `rgba(56, 189, 248, ${lerp(0.28, 0.45, recessT)})`;
    ctx.lineWidth = 1.6;
    roundRect(ctx, bgX, bgY, bgW, bgH, 16);
    ctx.stroke();
  } else {
    drawStyledPlaceholder(ctx, bgX, bgY, bgW, bgH, true);
  }
  if (localF < introEnd || localF >= holdStart) {
    const ringAlpha = localF < introEnd ? clamp(localF / 6, 0, 1) * clamp((introEnd - localF) / 6, 0, 1) : clamp((localF - holdStart) / 12, 0, 1);
    const orbitY = bgY + bgH * 0.14;
    ctx.save();
    ctx.globalAlpha = ringAlpha * 0.88;
    ctx.translate(cxStage, orbitY);
    ctx.rotate(-0.14);
    ctx.strokeStyle = "rgba(56, 189, 248, 0.65)";
    ctx.lineWidth = 2.4;
    ctx.setLineDash([12, 10]);
    ctx.beginPath();
    ctx.ellipse(0, 0, stage.w * 0.44, 66, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
    const ang = localF * 0.11;
    const satX = Math.cos(ang) * stage.w * 0.44;
    const satY = Math.sin(ang) * 66;
    ctx.fillStyle = "#FEF08A";
    ctx.shadowColor = "#38BDF8";
    ctx.shadowBlur = 18;
    ctx.beginPath();
    ctx.arc(satX, satY, 7.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
  if (activeIdx >= 0 && img && nat) {
    const beat = beats[activeIdx];
    const age = localF - beat.enterFrame;
    const rem = beat.exitFrame - localF;
    const alpha = clamp(age / 7, 0, 1) * clamp(rem / 7, 0, 1);
    const beatCol = beat.accentColor || accent;
    const srcBx = bgX + beat.crop.x * bgW;
    const srcBy = bgY + beat.crop.y * bgH;
    const srcBw = beat.crop.w * bgW;
    const srcBh = beat.crop.h * bgH;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.fillStyle = `${beatCol}24`;
    roundRect(ctx, srcBx, srcBy, srcBw, srcBh, 10);
    ctx.fill();
    ctx.strokeStyle = beatCol;
    ctx.lineWidth = 2.6;
    ctx.stroke();
    ctx.restore();
    const slideDir = activeIdx % 2 === 0 ? 1 : -1;
    const slideT = easeOutBack(clamp(age / 13, 0, 1));
    const slideX = lerp(slideDir * 140, 0, slideT);
    const deckW = stage.w - 36;
    const deckX = stage.x + 18 + slideX;
    const cropPixW = Math.max(1, beat.crop.w * nat.natW);
    const cropPixH = Math.max(1, beat.crop.h * nat.natH);
    const innerPad = 14;
    const imgBoxW = deckW - innerPad * 2;
    const maxImgBoxH = 560;
    let imgBoxH = imgBoxW * (cropPixH / cropPixW);
    let imgDrawW = imgBoxW;
    if (imgBoxH > maxImgBoxH) {
      imgBoxH = maxImgBoxH;
      imgDrawW = imgBoxH * (cropPixW / cropPixH);
    }
    const hasChips = Array.isArray(beat.chips) && beat.chips.length > 0;
    ctx.font = `700 24px ${FONT}`;
    const detailLines = beat.calloutDetail ? wrapLines(ctx, beat.calloutDetail, deckW - 52).slice(0, 2) : [];
    const headerH = 68;
    const footerH = 88 + (detailLines.length > 0 ? detailLines.length * 32 + 6 : 0) + (hasChips ? 54 : 0);
    const deckH = headerH + imgBoxH + footerH + 16;
    const deckY = clamp(stage.hudBottom - deckH - 8, stage.hudTop + 210, stage.hudBottom - deckH);
    const anchorSrcX = srcBx + srcBw * 0.5;
    const anchorSrcY = srcBy + srcBh * 0.5;
    const anchorDstX = deckX + deckW * 0.5;
    const anchorDstY = deckY + 6;
    ctx.save();
    ctx.globalAlpha = alpha * 0.85;
    ctx.strokeStyle = beatCol;
    ctx.lineWidth = 2.6;
    ctx.setLineDash([8, 8]);
    ctx.lineDashOffset = -age * 2.5;
    ctx.beginPath();
    ctx.moveTo(anchorSrcX, anchorSrcY);
    ctx.lineTo(anchorDstX, anchorDstY);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = "#FFFFFF";
    ctx.shadowColor = beatCol;
    ctx.shadowBlur = 14;
    ctx.beginPath();
    ctx.arc(anchorSrcX, anchorSrcY, 7, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.shadowColor = "rgba(0, 0, 0, 0.88)";
    ctx.shadowBlur = 36;
    ctx.shadowOffsetY = 14;
    const cardBg = ctx.createLinearGradient(deckX, deckY, deckX, deckY + deckH);
    cardBg.addColorStop(0, "rgba(9, 17, 32, 0.97)");
    cardBg.addColorStop(1, "rgba(4, 8, 16, 0.98)");
    ctx.fillStyle = cardBg;
    roundRect(ctx, deckX, deckY, deckW, deckH, 24);
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.shadowOffsetY = 0;
    ctx.strokeStyle = beatCol;
    ctx.lineWidth = 2.8;
    roundRect(ctx, deckX, deckY, deckW, deckH, 24);
    ctx.stroke();
    ctx.font = `800 21px ${MONO}, ${FONT}`;
    const bLabel = beat.badge || `STAGE 0${activeIdx + 1}`;
    const bW = Math.min(deckW * 0.56, ctx.measureText(bLabel).width + 28);
    ctx.fillStyle = `${beatCol}28`;
    roundRect(ctx, deckX + 20, deckY + 18, bW, 34, 9);
    ctx.fill();
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillStyle = beatCol;
    ctx.fillText(bLabel, deckX + 34, deckY + 35, bW - 22);
    if (beat.counter) {
      const cT = easeOutCubic(clamp((age - 4) / 22, 0, 1));
      const curVal = lerp(beat.counter.startValue, beat.counter.endValue, cT);
      const dec = beat.counter.decimals ?? 0;
      ctx.textAlign = "right";
      ctx.font = `900 32px ${MONO}, ${FONT}`;
      ctx.fillStyle = gold;
      ctx.fillText(
        `${beat.counter.prefix ?? ""}${curVal.toFixed(dec)}${beat.counter.suffix ?? ""}`,
        deckX + deckW - 22,
        deckY + 35
      );
    } else {
      const dotR = 6;
      const dotGap = 20;
      const startDotX = deckX + deckW - 26 - (beats.length - 1) * dotGap;
      for (let d = 0; d < beats.length; d++) {
        ctx.fillStyle = d === activeIdx ? beatCol : "rgba(255,255,255,0.22)";
        ctx.beginPath();
        ctx.arc(startDotX + d * dotGap, deckY + 35, d === activeIdx ? dotR + 2 : dotR, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    const imgDrawX = deckX + (deckW - imgDrawW) * 0.5;
    const imgDrawY = deckY + headerH;
    ctx.save();
    roundRect(ctx, imgDrawX, imgDrawY, imgDrawW, imgBoxH, 14);
    ctx.clip();
    ctx.drawImage(
      img,
      beat.crop.x * nat.natW,
      beat.crop.y * nat.natH,
      cropPixW,
      cropPixH,
      imgDrawX,
      imgDrawY,
      imgDrawW,
      imgBoxH
    );
    if (age >= 3 && age <= 22) {
      const sp = clamp((age - 3) / 19, 0, 1);
      const sy = lerp(imgDrawY, imgDrawY + imgBoxH, sp);
      const sg = ctx.createLinearGradient(0, sy - 24, 0, sy + 24);
      sg.addColorStop(0, "rgba(56, 189, 248, 0)");
      sg.addColorStop(0.5, "rgba(186, 230, 253, 0.55)");
      sg.addColorStop(1, "rgba(56, 189, 248, 0)");
      ctx.fillStyle = sg;
      ctx.fillRect(imgDrawX, sy - 24, imgDrawW, 48);
    }
    ctx.restore();
    ctx.strokeStyle = "rgba(255, 255, 255, 0.22)";
    ctx.lineWidth = 1.6;
    roundRect(ctx, imgDrawX, imgDrawY, imgDrawW, imgBoxH, 14);
    ctx.stroke();
    let curY = imgDrawY + imgBoxH + 18;
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    ctx.font = `900 31px ${FONT}`;
    ctx.fillStyle = "#F8FAFC";
    ctx.fillText(beat.calloutTitle, deckX + 24, curY, deckW - 48);
    curY += 42;
    if (detailLines.length > 0) {
      ctx.font = `700 24px ${FONT}`;
      ctx.fillStyle = "#CBD5E1";
      for (const line of detailLines) {
        ctx.fillText(line, deckX + 24, curY, deckW - 48);
        curY += 32;
      }
      curY += 8;
    }
    if (hasChips && beat.chips) {
      const chips = beat.chips.slice(0, 3);
      const chipGap = 12;
      const chipW = Math.floor((deckW - 48 - chipGap * (chips.length - 1)) / chips.length);
      chips.forEach((chip, cIdx) => {
        const cx0 = deckX + 24 + cIdx * (chipW + chipGap);
        const col = chip.color || beatCol;
        ctx.fillStyle = "rgba(255, 255, 255, 0.06)";
        roundRect(ctx, cx0, curY, chipW, 42, 10);
        ctx.fill();
        ctx.strokeStyle = `${col}77`;
        ctx.lineWidth = 1.5;
        ctx.stroke();
        ctx.textBaseline = "middle";
        ctx.textAlign = "left";
        ctx.font = `700 19px ${FONT}`;
        ctx.fillStyle = "#94A3B8";
        ctx.fillText(chip.label, cx0 + 12, curY + 21, chipW * 0.46);
        ctx.textAlign = "right";
        ctx.font = `900 21px ${MONO}, ${FONT}`;
        ctx.fillStyle = col;
        ctx.fillText(chip.value, cx0 + chipW - 12, curY + 21, chipW * 0.54);
      });
    }
    ctx.restore();
  }
  if (localF >= holdStart) {
    const finAge = localF - holdStart;
    const finT = easeOutCubic(clamp(finAge / 14, 0, 1));
    const sheenX = lerp(bgX - 180, bgX + bgW + 180, clamp(finAge / 28, 0, 1));
    ctx.save();
    roundRect(ctx, bgX, bgY, bgW, bgH, 16);
    ctx.clip();
    const sGrad = ctx.createLinearGradient(sheenX - 120, bgY, sheenX + 120, bgY + bgH * 0.45);
    sGrad.addColorStop(0, "rgba(255,255,255,0)");
    sGrad.addColorStop(0.5, "rgba(251, 191, 36, 0.28)");
    sGrad.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = sGrad;
    ctx.fillRect(bgX, bgY, bgW, bgH);
    ctx.restore();
    if (data.bottomTicker) {
      drawDaylightPillCard(
        ctx,
        stage.hudX,
        stage.hudBottom - 88,
        stage.hudW,
        84,
        gold,
        data.bottomTicker,
        finT,
        void 0,
        false
      );
    }
  }
  ctx.restore();
  drawV4OuterFrameAndProgress(ctx, frame, totalFrames, width, height, stage, accent, data.kicker);
}
function easeInCubic(t) {
  const x = clamp(t, 0, 1);
  return x * x * x;
}
var v5PosterBitmapCache = /* @__PURE__ */ new WeakMap();
function getPrescaledV5PosterCanvas(img, sx, sy, sw, sh, dw, dh) {
  if (typeof document === "undefined" || dw <= 0 || dh <= 0) return null;
  let perImg = v5PosterBitmapCache.get(img);
  if (!perImg) {
    perImg = /* @__PURE__ */ new Map();
    v5PosterBitmapCache.set(img, perImg);
  }
  const key = `${Math.round(sx)}_${Math.round(sy)}_${Math.round(sw)}_${Math.round(sh)}_${dw}x${dh}`;
  const existing = perImg.get(key);
  if (existing) return existing;
  const off = document.createElement("canvas");
  off.width = dw;
  off.height = dh;
  const octx = off.getContext("2d", { alpha: false });
  if (!octx) return null;
  octx.imageSmoothingEnabled = true;
  octx.imageSmoothingQuality = "high";
  octx.drawImage(img, sx, sy, sw, sh, 0, 0, dw, dh);
  if (perImg.size >= 4) {
    const oldest = perImg.keys().next().value;
    if (oldest) perImg.delete(oldest);
  }
  perImg.set(key, off);
  return off;
}
function renderV5CleanSlidePoster(rc, data, img, nat) {
  const { ctx, frame, localFrame: localF, shot, timeline } = rc;
  const { width, height, totalFrames } = timeline;
  const dur = Math.max(36, shot.durationFrames);
  ctx.fillStyle = "#000000";
  ctx.fillRect(0, 0, width, height);
  const enterFrames = 16;
  const exitFrames = 14;
  const exitStart = Math.max(enterFrames + 6, dur - exitFrames);
  let translateX = 0;
  let alpha = 1;
  if (localF < enterFrames) {
    const t = easeOutCubic(clamp(localF / enterFrames, 0, 1));
    translateX = Math.round(lerp(width * 0.92, 0, t));
    alpha = clamp(localF / 7, 0.15, 1);
  } else if (localF >= exitStart) {
    const t = easeInCubic(clamp((localF - exitStart) / exitFrames, 0, 1));
    translateX = Math.round(lerp(0, -width * 0.92, t));
    alpha = clamp(1 - t * 0.82, 0.12, 1);
  }
  if (data.fullBleed) {
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(translateX, 0);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    if (img && nat) {
      const targetAspect = width / Math.max(1, height);
      const imgAspect = nat.natW / Math.max(1, nat.natH);
      let sx = 0;
      let sy = 0;
      let sw = nat.natW;
      let sh = nat.natH;
      if (imgAspect > targetAspect) {
        sw = nat.natH * targetAspect;
        sx = (nat.natW - sw) / 2;
      } else {
        sh = nat.natW / targetAspect;
        sy = (nat.natH - sh) / 2;
      }
      const cached = getPrescaledV5PosterCanvas(img, sx, sy, sw, sh, width, height);
      if (cached) {
        ctx.drawImage(cached, 0, 0);
      } else {
        ctx.drawImage(img, sx, sy, sw, sh, 0, 0, width, height);
      }
    } else {
      drawStyledPlaceholder(ctx, 0, 0, width, height, true);
    }
    ctx.restore();
  } else {
    const padX = data.safeMarginX ?? 72;
    const padTop = 34;
    const padBottom = 40;
    const availW = width - padX * 2;
    const availH = height - padTop - padBottom;
    let drawW = availW;
    let drawH = availH;
    if (nat) {
      const imgAspect = nat.natW / Math.max(1, nat.natH);
      const boxAspect = availW / Math.max(1, availH);
      if (imgAspect > boxAspect) {
        drawW = availW;
        drawH = Math.round(availW / imgAspect);
      } else {
        drawH = availH;
        drawW = Math.round(availH * imgAspect);
      }
    }
    const drawX = Math.round((width - drawW) / 2);
    const drawY = Math.round(padTop + (availH - drawH) / 2);
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(translateX, 0);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.shadowColor = "rgba(0, 0, 0, 0.72)";
    ctx.shadowBlur = 30;
    ctx.fillStyle = "#05070B";
    roundRect(ctx, drawX, drawY, drawW, drawH, 16);
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.save();
    roundRect(ctx, drawX, drawY, drawW, drawH, 16);
    ctx.clip();
    if (img && nat) {
      const cached = getPrescaledV5PosterCanvas(img, 0, 0, nat.natW, nat.natH, drawW, drawH);
      if (cached) {
        ctx.drawImage(cached, drawX, drawY);
      } else {
        ctx.drawImage(img, 0, 0, nat.natW, nat.natH, drawX, drawY, drawW, drawH);
      }
    } else {
      drawStyledPlaceholder(ctx, drawX, drawY, drawW, drawH, true);
    }
    ctx.restore();
    ctx.strokeStyle = "rgba(255, 255, 255, 0.08)";
    ctx.lineWidth = 1.5;
    roundRect(ctx, drawX, drawY, drawW, drawH, 16);
    ctx.stroke();
    ctx.restore();
  }
  const progress = clamp(frame / Math.max(1, totalFrames - 1), 0, 1);
  ctx.fillStyle = "rgba(255, 255, 255, 0.16)";
  ctx.fillRect(0, 8, width, 5);
  ctx.fillStyle = data.accentColor || "#FACC15";
  ctx.fillRect(0, 8, Math.max(14, width * progress), 5);
}
function renderAnimatedPosterStageScene(rc, data) {
  const img = data.imageSrc ? rc.assets.imagesBySrc[data.imageSrc] : null;
  const nat = getPosterNaturalSize(img);
  const style = data.presentationStyle ?? "camera_crash_tour";
  if (style === "v5_clean_slide") {
    renderV5CleanSlidePoster(rc, data, img, nat);
  } else if (style === "v4_dynamic_beats") {
    renderV4DynamicBeats(rc, data, img, nat);
  } else if (style === "v4_lens_dossier") {
    renderV4LensDossier(rc, data, img, nat);
  } else if (style === "v4_orbital_split") {
    renderV4OrbitalSplit(rc, data, img, nat);
  } else if (style === "v4_slice_inflation") {
    renderV4SliceInflation(rc, data, img, nat);
  } else if (style === "v4_slice_compute") {
    renderV4SliceCompute(rc, data, img, nat);
  } else if (style === "v4_slice_aerospace") {
    renderV4SliceAerospace(rc, data, img, nat);
  } else if (style === "split_prism_compare") {
    renderSplitPrismCompare(rc, data, img, nat);
  } else if (style === "parallax_orbital_flight") {
    renderParallaxOrbitalFlight(rc, data, img, nat);
  } else if (style === "spotlight_popout") {
    renderSpotlightPopout(rc, data, img, nat);
  } else {
    renderCameraCrashTour(rc, data, img, nat);
  }
}

// src/video/engine/scenes/EventDualSpotlightScene.ts
function renderEventDualSpotlightScene(rc, data) {
  const { ctx, frame, localFrame: localF, timeline, episode, assets } = rc;
  const { width, height, totalFrames } = timeline;
  const img = data.imageSrc ? assets.imagesBySrc[data.imageSrc] : null;
  const switchFrame = data.switchFrame ?? 70;
  const stampFrame = data.stampFrame ?? 90;
  const switchT = easeOutCubic(clamp((localF - switchFrame) / 14, 0, 1));
  const leftFocusAlpha = lerp(1, 0.24, switchT);
  const rightFocusAlpha = lerp(0.24, 1, switchT);
  ctx.save();
  ctx.fillStyle = "#0A111D";
  ctx.fillRect(-20, -20, width + 40, height + 40);
  drawHeaderProgress(ctx, {
    frame,
    totalFrames,
    width,
    seriesTitle: episode.seriesTitle,
    tag: data.headerTag ?? "EVENT 02 \xB7 \u805A\u5149\u5207\u5206",
    dark: true
  });
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  ctx.font = `800 28px ${FONT}`;
  ctx.fillStyle = "#38BDF8";
  ctx.fillText(data.kicker, 56, 134);
  ctx.font = `900 54px ${FONT}`;
  ctx.fillStyle = "#FFFFFF";
  ctx.fillText(data.headline, 56, 178);
  const imgY = 286;
  const imgH = 590;
  const halfW = (width - 112) / 2;
  ctx.save();
  ctx.beginPath();
  ctx.rect(56, imgY, halfW, imgH);
  ctx.clip();
  ctx.globalAlpha = leftFocusAlpha;
  drawCroppedCoverImage(
    ctx,
    img,
    56,
    imgY,
    halfW,
    imgH,
    { x: 0, y: 0, w: 0.5, h: 1 },
    lerp(1.1, 1, switchT),
    0,
    0,
    true
  );
  ctx.restore();
  ctx.save();
  ctx.beginPath();
  ctx.rect(56 + halfW, imgY, halfW, imgH);
  ctx.clip();
  ctx.globalAlpha = rightFocusAlpha;
  drawCroppedCoverImage(
    ctx,
    img,
    56 + halfW,
    imgY,
    halfW,
    imgH,
    { x: 0.5, y: 0, w: 0.5, h: 1 },
    lerp(1, 1.14, switchT),
    0,
    0,
    true
  );
  ctx.restore();
  if (switchT > 0.1) {
    const cx = 56 + halfW + halfW * 0.52;
    const cy = imgY + imgH * 0.52;
    ctx.save();
    ctx.globalAlpha = switchT;
    ctx.strokeStyle = "#EF4444";
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(cx, cy, lerp(180, 110, switchT), 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }
  ctx.save();
  ctx.globalAlpha = leftFocusAlpha;
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  ctx.font = `900 84px ${MONO}, ${FONT}`;
  ctx.fillStyle = "#FBBF24";
  ctx.fillText(data.leftFocus.bigNumber, 56, 946);
  ctx.font = `900 40px ${FONT}`;
  ctx.fillStyle = "#FFFFFF";
  ctx.fillText(data.leftFocus.title, 56, 1056);
  data.leftFocus.bullets.forEach((b, idx) => {
    ctx.font = `600 30px ${FONT}`;
    ctx.fillStyle = "#E2E8F0";
    ctx.fillText(`\u25B2 ${b}`, 56, 1130 + idx * 52);
  });
  ctx.restore();
  ctx.fillStyle = "rgba(255,255,255,0.14)";
  ctx.fillRect(56, 1280, width - 112, 2);
  ctx.save();
  ctx.globalAlpha = rightFocusAlpha;
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  ctx.font = `900 60px ${FONT}`;
  ctx.fillStyle = "#F87171";
  ctx.fillText(data.rightFocus.target, 56, 1336);
  ctx.font = `700 34px ${FONT}`;
  ctx.fillStyle = "#FECACA";
  drawWrappedText(ctx, data.rightFocus.warning, 56, 1430, width - 400, 50);
  if (localF >= stampFrame) {
    const stT = clamp((localF - stampFrame) / 8, 0, 1);
    const stScale = lerp(2.5, 1, easeOutBack(stT));
    ctx.save();
    ctx.translate(width - 210, 1466);
    ctx.rotate(-0.15);
    ctx.scale(stScale, stScale);
    roundRect(ctx, -148, -48, 296, 96, 12);
    ctx.fillStyle = "rgba(185, 28, 28, 0.25)";
    ctx.fill();
    ctx.strokeStyle = "#EF4444";
    ctx.lineWidth = 6;
    ctx.stroke();
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = `900 32px ${FONT}`;
    ctx.fillStyle = "#FCA5A5";
    ctx.fillText(data.rightFocus.stamp, 0, 0);
    ctx.restore();
  }
  ctx.restore();
  ctx.save();
  ctx.globalAlpha = lerp(0.6, 1, switchT);
  ctx.fillStyle = "rgba(255,255,255,0.08)";
  roundRect(ctx, 56, height - 230, width - 112, 122, 14);
  ctx.fill();
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = `800 32px ${FONT}`;
  ctx.fillStyle = "#FBBF24";
  ctx.fillText(data.footerLine1, width / 2, height - 190);
  ctx.font = `700 29px ${FONT}`;
  ctx.fillStyle = "#E2E8F0";
  ctx.fillText(data.footerLine2, width / 2, height - 140);
  ctx.restore();
  ctx.restore();
}

// src/video/engine/scenes/EventFlowFunnelScene.ts
function renderEventFlowFunnelScene(rc, data) {
  const { ctx, frame, localFrame: localF, timeline, episode, assets } = rc;
  const { width, height, totalFrames } = timeline;
  const img = data.imageSrc ? assets.imagesBySrc[data.imageSrc] : null;
  ctx.fillStyle = "#F2ECE1";
  ctx.fillRect(0, 0, width, height);
  ctx.strokeStyle = "rgba(24, 24, 27, 0.055)";
  ctx.lineWidth = 1;
  for (let gx = 0; gx <= width; gx += 48) {
    ctx.beginPath();
    ctx.moveTo(gx, 0);
    ctx.lineTo(gx, height);
    ctx.stroke();
  }
  for (let gy = 0; gy <= height; gy += 48) {
    ctx.beginPath();
    ctx.moveTo(0, gy);
    ctx.lineTo(width, gy);
    ctx.stroke();
  }
  drawHeaderProgress(ctx, {
    frame,
    totalFrames,
    width,
    seriesTitle: episode.seriesTitle,
    tag: data.headerTag ?? "EVENT 01 \xB7 \u62BD\u8840\u56FE\u8C31",
    dark: false
  });
  const enterT = easeOutCubic(clamp(localF / 16, 0, 1));
  ctx.save();
  ctx.globalAlpha = enterT;
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  ctx.font = `800 28px ${FONT}`;
  ctx.fillStyle = "#B91C1C";
  ctx.fillText(data.kicker, 56, 134);
  ctx.font = `900 84px ${FONT}`;
  ctx.fillStyle = "#141417";
  ctx.fillText(data.bigHeadline, 56, 178);
  ctx.font = `700 32px ${FONT}`;
  ctx.fillStyle = "#52525B";
  ctx.fillText(data.subTag, 56, 286);
  const cutY = 368;
  const cutW = 440;
  const cutH = 660;
  const cutEnter = easeOutCubic(clamp((localF - 4) / 18, 0, 1));
  ctx.save();
  ctx.translate(56 + cutW / 2, cutY + cutH / 2);
  ctx.rotate(lerp(-0.08, -0.025, cutEnter));
  ctx.scale(lerp(0.9, 1, cutEnter), lerp(0.9, 1, cutEnter));
  ctx.shadowColor = "rgba(24, 24, 27, 0.22)";
  ctx.shadowBlur = 24;
  ctx.shadowOffsetY = 12;
  ctx.fillStyle = "#FFFFFF";
  ctx.fillRect(-cutW / 2 - 12, -cutH / 2 - 12, cutW + 24, cutH + 24);
  ctx.shadowBlur = 0;
  ctx.shadowOffsetY = 0;
  const crop = data.imageCrop ?? { x: 0, y: 0, w: 1, h: 1 };
  drawCroppedCoverImage(ctx, img, -cutW / 2, -cutH / 2, cutW, cutH, crop, 1.04, 0, 0, false);
  ctx.fillStyle = "rgba(251, 191, 36, 0.65)";
  ctx.fillRect(-70, -cutH / 2 - 22, 140, 26);
  ctx.restore();
  const fx = 538;
  const funnelAnchorX = 815;
  const funnelAnchorY = 936;
  const flows = data.flows.slice(0, 4);
  const flowCount = flows.length;
  let startY = 390;
  let stepY = 134;
  if (flowCount === 1) {
    startY = 510;
    stepY = 0;
  } else if (flowCount === 2) {
    startY = 432;
    stepY = 172;
  } else if (flowCount === 4) {
    startY = 374;
    stepY = 104;
  }
  const laneStartX = flowCount <= 3 ? 860 : 846;
  const laneStepX = flowCount <= 3 ? 48 : 40;
  const targetSpan = flowCount <= 1 ? 0 : Math.min(140, (flowCount - 1) * 50);
  flows.forEach((flow, idx) => {
    const sy = startY + idx * stepY;
    const fT = easeOutCubic(clamp((localF - 14 - idx * 10) / 18, 0, 1));
    ctx.save();
    ctx.globalAlpha = enterT * fT;
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    ctx.font = `800 28px ${FONT}`;
    ctx.fillStyle = "#18181B";
    ctx.fillText(flow.from, fx, sy);
    ctx.font = `900 30px ${MONO}, ${FONT}`;
    ctx.fillStyle = "#B91C1C";
    ctx.fillText(flow.pct, fx, sy + 38);
    const flowProg = clamp((localF - 20 - idx * 8) / 28, 0, 1);
    const laneX = Math.min(width - 44, laneStartX + idx * laneStepX);
    const p0x = fx + 244;
    const p0y = sy + 32;
    const c1x = laneX;
    const c1y = sy + 32;
    const c2x = laneX;
    const c2y = funnelAnchorY - 120;
    const p3x = flowCount <= 1 ? funnelAnchorX : funnelAnchorX - targetSpan / 2 + idx / (flowCount - 1) * targetSpan;
    const p3y = funnelAnchorY - 46;
    ctx.strokeStyle = "#D97706";
    ctx.lineWidth = 3.5;
    ctx.setLineDash([10, 8]);
    ctx.lineDashOffset = -localF * 3.4;
    ctx.beginPath();
    ctx.moveTo(p0x, p0y);
    ctx.bezierCurveTo(c1x, c1y, c2x, c2y, p3x, p3y);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = "#D97706";
    ctx.beginPath();
    ctx.moveTo(p3x, p3y + 10);
    ctx.lineTo(p3x - 8, p3y - 6);
    ctx.lineTo(p3x + 8, p3y - 6);
    ctx.closePath();
    ctx.fill();
    if (flowProg > 0) {
      const bt = (localF * 0.026 + idx * (1 / Math.max(1, flowCount))) % 1;
      const u = 1 - bt;
      const bx = u * u * u * p0x + 3 * u * u * bt * c1x + 3 * u * bt * bt * c2x + bt * bt * bt * p3x;
      const by = u * u * u * p0y + 3 * u * u * bt * c1y + 3 * u * bt * bt * c2y + bt * bt * bt * p3y;
      ctx.fillStyle = "rgba(185, 28, 28, 0.24)";
      ctx.beginPath();
      ctx.arc(bx, by, 13, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#B91C1C";
      ctx.beginPath();
      ctx.arc(bx, by, 7, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  });
  const anchorT = easeOutBack(clamp((localF - 40) / 14, 0, 1));
  ctx.save();
  ctx.translate(funnelAnchorX, funnelAnchorY + 24);
  ctx.scale(anchorT, anchorT);
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = "#18181B";
  roundRect(ctx, -184, -54, 368, 108, 12);
  ctx.fill();
  ctx.font = `900 30px ${FONT}`;
  const fLines = data.funnelLabel.split("\n").filter((l) => l.length > 0);
  if (fLines.length >= 2) {
    ctx.fillStyle = "#FACC15";
    ctx.fillText(fLines[0], 0, -18);
    ctx.fillStyle = "#FFFFFF";
    ctx.fillText(fLines[1], 0, 20);
  } else if (fLines.length === 1) {
    ctx.fillStyle = "#FACC15";
    ctx.fillText(fLines[0], 0, 0);
  }
  ctx.restore();
  ctx.fillStyle = "rgba(24, 24, 27, 0.16)";
  ctx.fillRect(56, 1138, width - 112, 2);
  const botT = easeOutCubic(clamp((localF - 46) / 16, 0, 1));
  ctx.save();
  ctx.globalAlpha = botT;
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  ctx.font = `900 108px ${MONO}, ${FONT}`;
  ctx.fillStyle = data.bigStatColor ?? "#059669";
  ctx.fillText(data.bigStatText, 56, 1188);
  ctx.font = `800 34px ${FONT}`;
  ctx.fillStyle = "#3F3F46";
  ctx.fillText(data.ashareContext, 56, 1326);
  const hlT = easeOutCubic(clamp((localF - 66) / 22, 0, 1));
  const hlY = 1424;
  ctx.fillStyle = "rgba(250, 204, 21, 0.65)";
  ctx.fillRect(56, hlY, (width - 112) * hlT, 162);
  ctx.font = `900 44px ${FONT}`;
  ctx.fillStyle = "#141417";
  ctx.fillText(data.highlightLine1, 80, hlY + 24);
  ctx.fillStyle = "#B91C1C";
  ctx.fillText(data.highlightLine2, 80, hlY + 90);
  ctx.font = `600 26px ${FONT}`;
  ctx.fillStyle = "#52525B";
  ctx.fillText(data.bottomCaption, 56, hlY + 210);
  ctx.restore();
  ctx.restore();
}

// src/video/engine/scenes/EventTimelineScene.ts
function renderEventTimelineScene(rc, data) {
  const { ctx, frame, localFrame: localF, timeline, episode, assets } = rc;
  const { width, height, totalFrames } = timeline;
  const img = data.imageSrc ? assets.imagesBySrc[data.imageSrc] : null;
  ctx.fillStyle = "#FAF6EE";
  ctx.fillRect(0, 0, width, height);
  drawHeaderProgress(ctx, {
    frame,
    totalFrames,
    width,
    seriesTitle: episode.seriesTitle,
    tag: data.headerTag ?? "EVENT 03 \xB7 \u50AC\u5316\u8282\u594F",
    dark: false
  });
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  ctx.font = `800 28px ${FONT}`;
  ctx.fillStyle = "#D97706";
  ctx.fillText(data.kicker, 56, 134);
  ctx.font = `900 54px ${FONT}`;
  ctx.fillStyle = "#141417";
  ctx.fillText(data.headline, 56, 178);
  const imgY = 282;
  const imgH = 780;
  const panT = easeOutCubic(clamp(localF / 120, 0, 1));
  ctx.save();
  roundRect(ctx, 56, imgY, width - 112, imgH, 16);
  ctx.clip();
  drawCroppedCoverImage(
    ctx,
    img,
    56,
    imgY,
    width - 112,
    imgH,
    { x: 0.02, y: 0.02, w: 0.96, h: 0.96 },
    lerp(1, 1.07, panT),
    lerp(-0.03, 0.03, panT),
    0,
    false
  );
  ctx.restore();
  const milestones = data.milestones;
  const hasExplicitHighlight = milestones.some((m) => m.highlight !== void 0);
  const availableH = Math.max(240, height - 340 - 1104);
  const rowStep = milestones.length <= 3 ? 116 : Math.max(82, Math.floor(availableH / milestones.length));
  const numFontSize = milestones.length <= 3 ? 54 : 46;
  const descFontSize = milestones.length <= 3 ? 32 : 28;
  let my = 1104;
  milestones.forEach((m, idx) => {
    const mT = easeOutCubic(clamp((localF - 14 - idx * 22) / 14, 0, 1));
    const isHighlighted = hasExplicitHighlight ? Boolean(m.highlight) : idx === 1;
    ctx.save();
    ctx.globalAlpha = mT;
    ctx.translate(lerp(60, 0, mT), 0);
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.font = `900 ${numFontSize}px ${MONO}, ${FONT}`;
    ctx.fillStyle = isHighlighted ? "#C8342A" : "#B45309";
    ctx.fillText(m.num, 56, my + rowStep * 0.36);
    ctx.font = `700 ${descFontSize}px ${FONT}`;
    ctx.fillStyle = "#18181B";
    ctx.fillText(m.desc, 298, my + rowStep * 0.36);
    ctx.fillStyle = "rgba(24, 24, 27, 0.12)";
    ctx.fillRect(56, my + rowStep * 0.81, width - 112, 1.5);
    ctx.restore();
    my += rowStep;
  });
  const ruleT = easeOutCubic(clamp((localF - 76) / 16, 0, 1));
  ctx.save();
  ctx.globalAlpha = ruleT;
  ctx.fillStyle = "#18181B";
  roundRect(ctx, 56, height - 320, width - 112, 168, 16);
  ctx.fill();
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = `900 44px ${FONT}`;
  ctx.fillStyle = "#FACC15";
  ctx.fillText(data.bannerHeadline, width / 2, height - 258);
  ctx.font = `600 26px ${FONT}`;
  ctx.fillStyle = "#CBD5E1";
  ctx.fillText(data.bannerSubline, width / 2, height - 194);
  ctx.restore();
}

// src/video/engine/scenes/HookLiveVideoScene.ts
function renderV4ReversalCutHook(rc, data) {
  const { ctx, frame, localFrame: localF, shot, timeline, assets } = rc;
  const { width, height, totalFrames } = timeline;
  const exit = getHookExitState(localF, shot.durationFrames);
  const stageX = 0;
  const stageY = 0;
  const stageW = width;
  const stageH = height;
  const hudX = 40;
  const hudW = width - hudX * 2;
  const hudTop = 112;
  const hudBottom = height - 256;
  ctx.fillStyle = "#000000";
  ctx.fillRect(0, 0, width, height);
  if (exit.isCleared) {
    return;
  }
  const cfg = data.reversalConfig ?? {
    cutFrame: 37,
    act1TimeBadge: "03:00 \xB7 \u71AC\u591C\u76EF\u7F8E\u80A1",
    act1MetricBadge: "\u7EB3\u6307 -4.33%",
    act1Headline: "\u534A\u591C\u770B\u7F8E\u80A1\uFF1A\u5FC3\u51C9\u534A\u622A",
    act1Subline: "\u7EB3\u6307\u76D8\u4E2D\u8DCC\u8D85 4.3% \xB7 \u8D39\u534A\u4E00\u5EA6\u7838\u7A7F -7.7%",
    act2TimeBadge: "08:30 \xB7 \u65E9\u4E0A\u9192\u6765",
    act2MetricBadge: "\u6DF1V -0.62%",
    act2Headline: "\u5C3E\u76D8\u6DF1V\u62C9\u56DE \xB7 \u865A\u60CA\u4E00\u573A?!",
    act2Subline: "40\u79D2\u770B\u6E05\u4ECA\u65E93\u6761\u786C\u6838\u4E3B\u7EBF \u2193",
    deepVCurve: [-3.78, -4.33, -4.08, -3.52, -4.07, -3.96, -4.13, -4.02, -4.08, -3.21, -2.29, -2, -1.79, -1.27, -0.77, -0.59, -0.66, -0.84, -0.96, -0.62]
  };
  const cutF = clamp(cfg.cutFrame, 20, shot.durationFrames - 18);
  const isAct2 = localF >= cutF;
  const actAge = isAct2 ? localF - cutF : localF;
  const videoFrames = data.videoSrc ? assets.videoFramesBySrc[data.videoSrc] : void 0;
  const liveVideo = data.videoSrc ? assets.videosBySrc[data.videoSrc] : void 0;
  const posterImg = data.posterSrc ? assets.imagesBySrc[data.posterSrc] : void 0;
  const vidProg = clamp(localF / Math.max(1, shot.durationFrames - 4), 0, 0.999);
  let mediaSrc = null;
  if (videoFrames && videoFrames.length > 0) {
    const idx = Math.min(videoFrames.length - 1, Math.floor(vidProg * videoFrames.length));
    mediaSrc = videoFrames[idx];
  } else if (liveVideo && liveVideo.readyState >= 2) {
    mediaSrc = liveVideo;
  } else if (posterImg) {
    mediaSrc = posterImg;
  }
  let shakeMag = 0;
  if (localF < 8) {
    shakeMag = (1 - localF / 8) * 7;
  } else if (localF >= cutF && localF < cutF + 8) {
    shakeMag = (1 - (localF - cutF) / 8) * 11;
  }
  const shakeX = shakeMag ? Math.sin(localF * 3.2) * shakeMag : 0;
  const shakeY = shakeMag ? Math.cos(localF * 2.9) * shakeMag * 0.7 : 0;
  const closeE = easeOutCubic(exit.videoClose);
  const clipH = Math.max(0, stageH * (1 - closeE));
  const clipY = stageY + (stageH - clipH) / 2;
  const accentColor = isAct2 ? "#FBBF24" : "#F87171";
  const secondaryColor = isAct2 ? "#34D399" : "#EF4444";
  const outerGlow = ctx.createRadialGradient(
    width / 2,
    stageY + stageH * 0.45,
    80,
    width / 2,
    stageY + stageH * 0.45,
    620
  );
  outerGlow.addColorStop(0, isAct2 ? "rgba(251, 191, 36, 0.24)" : "rgba(239, 68, 68, 0.22)");
  outerGlow.addColorStop(1, "rgba(0, 0, 0, 0)");
  ctx.fillStyle = outerGlow;
  ctx.fillRect(0, 0, width, height);
  if (clipH > 2) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(stageX, clipY, stageW, clipH);
    ctx.clip();
    ctx.globalAlpha = 1 - closeE * 0.48;
    const actZoom = isAct2 ? lerp(1.12, 1.03, easeOutCubic(clamp(actAge / 14, 0, 1))) : lerp(1.01, 1.09, easeOutCubic(clamp(actAge / Math.max(1, cutF), 0, 1)));
    drawCroppedCoverImage(
      ctx,
      mediaSrc,
      stageX + shakeX,
      stageY + shakeY,
      stageW,
      stageH,
      { x: 0, y: 0, w: 1, h: 1 },
      actZoom,
      0,
      0,
      true
    );
    const pulse = 0.55 + 0.45 * Math.sin(localF * 0.45);
    const vig = ctx.createRadialGradient(
      stageX + stageW * 0.5,
      stageY + stageH * 0.42,
      stageW * 0.22,
      stageX + stageW * 0.5,
      stageY + stageH * 0.48,
      stageH * 0.72
    );
    if (!isAct2) {
      vig.addColorStop(0, "rgba(15, 23, 42, 0)");
      vig.addColorStop(0.65, `rgba(127, 29, 29, ${0.18 + pulse * 0.14})`);
      vig.addColorStop(1, "rgba(3, 7, 15, 0.78)");
    } else {
      vig.addColorStop(0, "rgba(251, 191, 36, 0.05)");
      vig.addColorStop(0.68, "rgba(15, 23, 42, 0.16)");
      vig.addColorStop(1, "rgba(4, 9, 18, 0.72)");
    }
    ctx.fillStyle = vig;
    ctx.fillRect(stageX, stageY, stageW, stageH);
    const topScrim = ctx.createLinearGradient(0, 0, 0, 280);
    topScrim.addColorStop(0, "rgba(4, 7, 14, 0.84)");
    topScrim.addColorStop(1, "rgba(4, 7, 14, 0)");
    ctx.fillStyle = topScrim;
    ctx.fillRect(0, 0, width, 280);
    const botScrim = ctx.createLinearGradient(0, height - 760, 0, height);
    botScrim.addColorStop(0, "rgba(4, 7, 14, 0)");
    botScrim.addColorStop(0.36, "rgba(4, 7, 14, 0.72)");
    botScrim.addColorStop(0.75, "rgba(4, 7, 14, 0.92)");
    botScrim.addColorStop(1, "rgba(4, 7, 14, 0.98)");
    ctx.fillStyle = botScrim;
    ctx.fillRect(0, height - 760, width, 760);
    const cutDist = Math.abs(localF - cutF);
    if (cutDist <= 5) {
      const flashAlpha = Math.pow(1 - cutDist / 5.5, 1.5);
      ctx.fillStyle = `rgba(254, 249, 195, ${flashAlpha * 0.78})`;
      ctx.fillRect(stageX, stageY, stageW, stageH);
      ctx.save();
      ctx.globalAlpha = flashAlpha * 0.85;
      for (let s = 0; s < 10; s++) {
        const sy = stageY + 140 + s * 149 % (stageH - 280);
        const sw = 240 + s % 3 * 180;
        const sx = stageX + (s * 231 + localF * 90) % Math.max(100, stageW - sw);
        ctx.fillStyle = s % 2 === 0 ? "#FEF08A" : "#FFFFFF";
        ctx.fillRect(sx, sy, sw, 4);
      }
      ctx.restore();
    }
    const badgeExitE = easeOutCubic(exit.badgeExit);
    if (badgeExitE < 0.99) {
      const bPop = easeOutBack(clamp(actAge / 8, 0, 1));
      const bY = hudTop - badgeExitE * 60;
      ctx.save();
      ctx.globalAlpha = 1 - badgeExitE;
      const timeText = isAct2 ? cfg.act2TimeBadge : cfg.act1TimeBadge;
      ctx.font = `900 28px ${MONO}, ${FONT}`;
      const timeW = ctx.measureText(timeText).width + 64;
      const leftX = hudX;
      ctx.save();
      ctx.translate(leftX + timeW / 2, bY + 28);
      ctx.scale(lerp(0.86, 1, bPop), lerp(0.86, 1, bPop));
      ctx.fillStyle = "rgba(7, 11, 20, 0.9)";
      roundRect(ctx, -timeW / 2, -28, timeW, 56, 14);
      ctx.fill();
      ctx.strokeStyle = `${accentColor}AA`;
      ctx.lineWidth = 2.2;
      ctx.stroke();
      ctx.fillStyle = accentColor;
      ctx.beginPath();
      ctx.arc(-timeW / 2 + 24, 0, 7.5 * (0.85 + 0.2 * pulse), 0, Math.PI * 2);
      ctx.fill();
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillStyle = "#F8FAFC";
      ctx.fillText(timeText, -timeW / 2 + 44, 1);
      ctx.restore();
      const metricText = isAct2 ? cfg.act2MetricBadge : cfg.act1MetricBadge;
      ctx.font = `900 30px ${MONO}, ${FONT}`;
      const metricW = ctx.measureText(metricText).width + 44;
      const rightX = hudX + hudW - metricW;
      ctx.save();
      ctx.translate(rightX + metricW / 2, bY + 28);
      ctx.scale(lerp(0.82, 1, bPop), lerp(0.82, 1, bPop));
      ctx.fillStyle = isAct2 ? "rgba(251, 191, 36, 0.2)" : "rgba(220, 38, 38, 0.28)";
      roundRect(ctx, -metricW / 2, -28, metricW, 56, 14);
      ctx.fill();
      ctx.strokeStyle = accentColor;
      ctx.lineWidth = 2.5;
      ctx.stroke();
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillStyle = isAct2 ? "#FEF08A" : "#FCA5A5";
      ctx.fillText(metricText, 0, 1);
      ctx.restore();
      ctx.restore();
    }
    const headExitE = easeOutCubic(exit.headlineExit);
    if (headExitE < 0.99) {
      const cardX = hudX;
      const cardW = hudW;
      const cardH = 356;
      const cardY = hudBottom - cardH + headExitE * 280;
      const capPop = easeOutBack(clamp(actAge / 9, 0, 1));
      ctx.save();
      ctx.globalAlpha = 1 - headExitE;
      ctx.shadowColor = "rgba(0, 0, 0, 0.82)";
      ctx.shadowBlur = 32;
      ctx.fillStyle = "rgba(7, 11, 19, 0.92)";
      roundRect(ctx, cardX, cardY, cardW, cardH, 24);
      ctx.fill();
      ctx.shadowBlur = 0;
      const borderGrad = ctx.createLinearGradient(cardX, cardY, cardX + cardW, cardY + cardH);
      borderGrad.addColorStop(0, accentColor);
      borderGrad.addColorStop(0.5, "rgba(255, 255, 255, 0.22)");
      borderGrad.addColorStop(1, secondaryColor);
      ctx.strokeStyle = borderGrad;
      ctx.lineWidth = 2.8;
      ctx.stroke();
      const pts = cfg.deepVCurve.length >= 4 ? cfg.deepVCurve : [-3.8, -4.3, -2.5, -0.62];
      const plotX = cardX + 32;
      const plotY = cardY + 26;
      const plotW = cardW - 64;
      const plotH = 128;
      ctx.strokeStyle = "rgba(148, 163, 184, 0.28)";
      ctx.lineWidth = 1.6;
      ctx.setLineDash([7, 7]);
      ctx.beginPath();
      ctx.moveTo(plotX, plotY + 14);
      ctx.lineTo(plotX + plotW, plotY + 14);
      ctx.stroke();
      ctx.setLineDash([]);
      const troughRatio = 0.42;
      const drawRatio = !isAct2 ? lerp(0.06, troughRatio, easeOutCubic(clamp(localF / Math.max(1, cutF - 2), 0, 1))) : lerp(troughRatio, 1, easeOutCubic(clamp(actAge / 22, 0, 1)));
      const minV = Math.min(...pts) - 0.35;
      const maxV = Math.max(0.2, ...pts);
      const valToY = (v) => plotY + 14 + (maxV - v) / Math.max(0.5, maxV - minV) * (plotH - 22);
      const totalSegs = pts.length - 1;
      const curF = drawRatio * totalSegs;
      const fullIdx = Math.min(totalSegs, Math.floor(curF));
      const frac = curF - fullIdx;
      const coords = [];
      for (let i = 0; i <= fullIdx; i++) {
        coords.push({
          x: plotX + i / totalSegs * plotW,
          y: valToY(pts[i])
        });
      }
      if (fullIdx < totalSegs && frac > 1e-3) {
        coords.push({
          x: plotX + (fullIdx + frac) / totalSegs * plotW,
          y: valToY(lerp(pts[fullIdx], pts[fullIdx + 1], frac))
        });
      }
      if (coords.length >= 2) {
        ctx.save();
        ctx.beginPath();
        ctx.moveTo(coords[0].x, plotY + plotH);
        for (const p of coords) ctx.lineTo(p.x, p.y);
        ctx.lineTo(coords[coords.length - 1].x, plotY + plotH);
        ctx.closePath();
        const areaG = ctx.createLinearGradient(0, plotY, 0, plotY + plotH);
        areaG.addColorStop(0, isAct2 ? "rgba(251, 191, 36, 0.34)" : "rgba(239, 68, 68, 0.36)");
        areaG.addColorStop(1, "rgba(7, 11, 19, 0)");
        ctx.fillStyle = areaG;
        ctx.fill();
        ctx.restore();
        ctx.save();
        ctx.lineJoin = "round";
        ctx.lineCap = "round";
        ctx.shadowColor = accentColor;
        ctx.shadowBlur = 16;
        ctx.strokeStyle = isAct2 ? "#FDE047" : "#F87171";
        ctx.lineWidth = 6.5;
        ctx.beginPath();
        ctx.moveTo(coords[0].x, coords[0].y);
        for (let i = 1; i < coords.length; i++) ctx.lineTo(coords[i].x, coords[i].y);
        ctx.stroke();
        ctx.shadowBlur = 0;
        const tip = coords[coords.length - 1];
        ctx.fillStyle = "#FFFFFF";
        ctx.beginPath();
        ctx.arc(tip.x, tip.y, 10, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = accentColor;
        ctx.beginPath();
        ctx.arc(tip.x, tip.y, 6, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
      ctx.textBaseline = "top";
      ctx.font = `800 21px ${MONO}, ${FONT}`;
      ctx.textAlign = "left";
      ctx.fillStyle = "rgba(203, 213, 225, 0.85)";
      ctx.fillText("NASDAQ \u9694\u591C\u771F\u5B9E\u5206\u65F6", plotX, plotY);
      ctx.textAlign = "right";
      ctx.fillStyle = isAct2 ? "#FDE047" : "#FCA5A5";
      ctx.fillText(isAct2 ? "\u6DF1V\u6536\u590D +3.7% \u5931\u5730" : "\u76D8\u4E2D\u6025\u6740\u63A2\u5E95 -4.33%", plotX + plotW, plotY);
      ctx.fillStyle = "rgba(255, 255, 255, 0.12)";
      ctx.fillRect(cardX + 32, cardY + 170, cardW - 64, 1.5);
      const headline = isAct2 ? cfg.act2Headline : cfg.act1Headline;
      const subline = isAct2 ? cfg.act2Subline : cfg.act1Subline;
      ctx.save();
      ctx.translate(cardX + cardW / 2, cardY + 232);
      ctx.scale(lerp(0.84, 1, capPop), lerp(0.84, 1, capPop));
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.font = `900 64px ${FONT}`;
      ctx.lineWidth = 10;
      ctx.strokeStyle = "rgba(4, 7, 14, 0.96)";
      ctx.strokeText(headline, 0, 0, cardW - 56);
      ctx.fillStyle = isAct2 ? "#FEF08A" : "#FFFFFF";
      ctx.fillText(headline, 0, 0, cardW - 56);
      ctx.restore();
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.font = `800 30px ${FONT}`;
      ctx.fillStyle = isAct2 ? "#34D399" : "#FCA5A5";
      ctx.fillText(subline, cardX + cardW / 2, cardY + 306, cardW - 56);
      ctx.restore();
    }
    ctx.restore();
    if (closeE > 0.08 && closeE < 0.98) {
      const seamAlpha = Math.sin(closeE * Math.PI) * 0.95;
      ctx.save();
      ctx.globalAlpha = seamAlpha;
      const seamGrad = ctx.createLinearGradient(0, 0, width, 0);
      seamGrad.addColorStop(0, "rgba(56, 189, 248, 0)");
      seamGrad.addColorStop(0.25, "#38BDF8");
      seamGrad.addColorStop(0.5, "#FEF08A");
      seamGrad.addColorStop(0.75, "#F87171");
      seamGrad.addColorStop(1, "rgba(248, 113, 113, 0)");
      ctx.fillStyle = seamGrad;
      ctx.fillRect(0, clipY - 2, width, 4);
      ctx.fillRect(0, clipY + clipH - 2, width, 4);
      ctx.restore();
    }
  }
  const topExitE = easeOutCubic(exit.badgeExit);
  if (topExitE < 0.99) {
    const progress = clamp(frame / Math.max(1, totalFrames - 1), 0, 1);
    ctx.save();
    ctx.globalAlpha = 1 - topExitE;
    ctx.fillStyle = "rgba(255, 255, 255, 0.16)";
    ctx.fillRect(0, 10, width, 5);
    ctx.fillStyle = accentColor;
    ctx.fillRect(0, 10, Math.max(14, width * progress), 5);
    ctx.restore();
  }
}
function renderHookLiveVideoScene(rc, data) {
  if (data.hookStyle === "v4_reversal_cut") {
    renderV4ReversalCutHook(rc, data);
    return;
  }
  const { ctx, frame, localFrame: localF, shot, timeline, assets } = rc;
  const { width, height, totalFrames } = timeline;
  const exit = getHookExitState(localF, shot.durationFrames);
  const safeInset = Boolean(data.safeInset);
  const stageX = safeInset ? 48 : 0;
  const stageY = safeInset ? 96 : 0;
  const stageW = safeInset ? width - 96 : width;
  const stageH = safeInset ? height - 96 - 252 : height;
  const stageR = safeInset ? 28 : 0;
  ctx.fillStyle = safeInset ? "#000000" : "#090D14";
  ctx.fillRect(0, 0, width, height);
  if (exit.isCleared) {
    return;
  }
  const videoFrames = data.videoSrc ? assets.videoFramesBySrc[data.videoSrc] : void 0;
  const liveVideo = data.videoSrc ? assets.videosBySrc[data.videoSrc] : void 0;
  const posterImg = data.posterSrc ? assets.imagesBySrc[data.posterSrc] : void 0;
  const activeEndF = Math.max(20, shot.durationFrames - 22);
  let vidProg = clamp(localF / activeEndF, 0, 1);
  if (localF > activeEndF) {
    const tailWave = 0.5 - 0.5 * Math.cos((localF - activeEndF) / 14 * Math.PI * 2);
    vidProg = clamp(0.84 + 0.16 * tailWave, 0, 1);
  }
  let mediaSrc = null;
  if (videoFrames && videoFrames.length > 0) {
    const idx = Math.min(videoFrames.length - 1, Math.floor(vidProg * (videoFrames.length - 1)));
    mediaSrc = videoFrames[idx];
  } else if (liveVideo && liveVideo.readyState >= 2) {
    mediaSrc = liveVideo;
  } else if (posterImg) {
    mediaSrc = posterImg;
  }
  const shakeMag = safeInset && localF >= 7 && localF <= 16 ? (1 - (localF - 7) / 9) * 10 : 0;
  const shakeX = shakeMag ? Math.sin(localF * 2.9) * shakeMag : 0;
  const shakeY = shakeMag ? Math.cos(localF * 3.4) * shakeMag * 0.7 : 0;
  const closeE = easeOutCubic(exit.videoClose);
  const clipH = Math.max(0, stageH * (1 - closeE));
  const clipY = stageY + (stageH - clipH) / 2;
  if (clipH > 2) {
    ctx.save();
    if (safeInset) {
      roundRect(ctx, stageX, clipY, stageW, clipH, Math.min(stageR, clipH / 2));
      ctx.clip();
    } else {
      ctx.beginPath();
      ctx.rect(stageX, clipY, stageW, clipH);
      ctx.clip();
    }
    ctx.globalAlpha = 1 - closeE * 0.52;
    const zoomSpanF = Math.max(24, shot.durationFrames - 14);
    const liveZoom = lerp(1.02, 1.15, easeOutCubic(clamp(localF / zoomSpanF, 0, 1)));
    drawCroppedCoverImage(
      ctx,
      mediaSrc,
      stageX + shakeX,
      stageY + shakeY,
      stageW,
      stageH,
      { x: 0, y: 0, w: 1, h: 1 },
      liveZoom,
      0,
      0,
      true
    );
    const flashT = clamp(1 - Math.abs(localF - 9) / 8, 0, 1);
    if (flashT > 0) {
      const flashCY = safeInset ? stageY + stageH - 180 : 1580;
      const flashG = ctx.createRadialGradient(width / 2, flashCY, 70, width / 2, flashCY, 860);
      flashG.addColorStop(0, `rgba(251, 191, 36, ${0.42 * flashT})`);
      flashG.addColorStop(0.55, `rgba(239, 68, 68, ${0.28 * flashT})`);
      flashG.addColorStop(1, "rgba(9, 13, 20, 0)");
      ctx.fillStyle = flashG;
      ctx.fillRect(stageX, stageY, stageW, stageH);
    }
    const topScrim = ctx.createLinearGradient(0, stageY, 0, stageY + 340);
    topScrim.addColorStop(0, "rgba(5, 8, 15, 0.9)");
    topScrim.addColorStop(0.5, "rgba(5, 8, 15, 0.45)");
    topScrim.addColorStop(1, "rgba(5, 8, 15, 0)");
    ctx.fillStyle = topScrim;
    ctx.fillRect(stageX, stageY, stageW, 340);
    const botScrimH = safeInset ? 720 : 920;
    const botScrim = ctx.createLinearGradient(
      0,
      stageY + stageH - botScrimH,
      0,
      stageY + stageH
    );
    botScrim.addColorStop(0, "rgba(5, 8, 15, 0)");
    botScrim.addColorStop(0.45, "rgba(5, 8, 15, 0.72)");
    botScrim.addColorStop(1, "rgba(5, 8, 15, 0.96)");
    ctx.fillStyle = botScrim;
    ctx.fillRect(stageX, stageY + stageH - botScrimH, stageW, botScrimH);
    ctx.restore();
    if (safeInset && closeE < 0.85) {
      ctx.save();
      ctx.globalAlpha = (1 - closeE) * 0.85;
      roundRect(ctx, stageX, clipY, stageW, clipH, Math.min(stageR, clipH / 2));
      const rimGrad = ctx.createLinearGradient(stageX, clipY, stageX + stageW, clipY + clipH);
      rimGrad.addColorStop(0, "rgba(251, 191, 36, 0.45)");
      rimGrad.addColorStop(0.5, "rgba(255, 255, 255, 0.14)");
      rimGrad.addColorStop(1, "rgba(239, 68, 68, 0.45)");
      ctx.strokeStyle = rimGrad;
      ctx.lineWidth = 2.5;
      ctx.stroke();
      ctx.restore();
    }
    if (closeE > 0.08 && closeE < 0.98) {
      const seamAlpha = Math.sin(closeE * Math.PI) * 0.95;
      ctx.save();
      ctx.globalAlpha = seamAlpha;
      const seamGrad = ctx.createLinearGradient(stageX, 0, stageX + stageW, 0);
      seamGrad.addColorStop(0, "rgba(56, 189, 248, 0)");
      seamGrad.addColorStop(0.25, "#38BDF8");
      seamGrad.addColorStop(0.5, "#FEF08A");
      seamGrad.addColorStop(0.75, "#F87171");
      seamGrad.addColorStop(1, "rgba(248, 113, 113, 0)");
      ctx.fillStyle = seamGrad;
      ctx.fillRect(stageX, clipY - 2, stageW, 4);
      ctx.fillRect(stageX, clipY + clipH - 2, stageW, 4);
      ctx.restore();
    }
  }
  const topExitE = easeOutCubic(exit.badgeExit);
  if (topExitE < 0.99) {
    const progress = clamp(frame / Math.max(1, totalFrames - 1), 0, 1);
    const barY = safeInset ? 74 : 46;
    const barX = safeInset ? 56 : 56;
    const barW = width - barX * 2;
    ctx.save();
    ctx.globalAlpha = 1 - topExitE;
    ctx.fillStyle = "rgba(255,255,255,0.16)";
    ctx.fillRect(barX, barY, barW, 5);
    ctx.fillStyle = "#FBBF24";
    ctx.fillRect(barX, barY, Math.max(14, barW * progress), 5);
    ctx.restore();
  }
  if (data.tickerStrip && topExitE < 0.99) {
    const stripIn = easeOutCubic(clamp(localF / 8, 0, 1));
    const stripX = stageX + 24;
    const stripY = stageY + 24;
    const stripW = stageW - 48;
    const stripH = 52;
    ctx.save();
    ctx.globalAlpha = stripIn * (1 - topExitE);
    ctx.translate(0, lerp(-18, 0, stripIn));
    ctx.fillStyle = "rgba(7, 11, 20, 0.88)";
    roundRect(ctx, stripX, stripY, stripW, stripH, 14);
    ctx.fill();
    ctx.strokeStyle = "rgba(248, 113, 113, 0.55)";
    ctx.lineWidth = 1.8;
    ctx.stroke();
    const pulse = 0.55 + 0.45 * Math.sin(localF * 0.42);
    ctx.fillStyle = `rgba(239, 68, 68, ${pulse})`;
    ctx.beginPath();
    ctx.arc(stripX + 26, stripY + stripH / 2, 7.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.font = `800 24px ${MONO}, ${FONT}`;
    ctx.fillStyle = "#F8FAFC";
    ctx.fillText(data.tickerStrip, stripX + 46, stripY + stripH / 2 + 1, stripW - 64);
    ctx.restore();
  }
  const memeExitE = easeOutCubic(exit.danmakuExit);
  if (data.memeCard && localF >= data.memeCard.enterFrame && memeExitE < 0.99) {
    const mc = data.memeCard;
    const memeImg = assets.imagesBySrc[mc.imageSrc];
    const age = localF - mc.enterFrame;
    const popP = clamp(age / 10, 0, 1);
    const popS = lerp(0.25, 1, easeOutBack(popP));
    const cardW = 312;
    const cardH = 330;
    const anchorX = stageX + stageW - cardW / 2 - 26 + memeExitE * 420;
    const anchorY = stageY + stageH - 538;
    const wobble = Math.sin(age * 0.25) * 0.02;
    ctx.save();
    ctx.globalAlpha = clamp(age / 5, 0, 1) * (1 - memeExitE);
    ctx.translate(anchorX, anchorY);
    ctx.rotate(0.075 + wobble);
    ctx.scale(popS, popS);
    ctx.shadowColor = "rgba(0, 0, 0, 0.78)";
    ctx.shadowBlur = 32;
    ctx.shadowOffsetY = 14;
    ctx.fillStyle = "#F8FAFC";
    roundRect(ctx, -cardW / 2, -cardH / 2, cardW, cardH, 16);
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.shadowOffsetY = 0;
    const photoX = -cardW / 2 + 14;
    const photoY = -cardH / 2 + 14;
    const photoW = cardW - 28;
    const photoH = 236;
    ctx.save();
    roundRect(ctx, photoX, photoY, photoW, photoH, 10);
    ctx.clip();
    drawCroppedCoverImage(
      ctx,
      memeImg,
      photoX,
      photoY,
      photoW,
      photoH,
      { x: 0.05, y: 0.02, w: 0.9, h: 0.92 },
      lerp(1.06, 1.14, clamp(age / 36, 0, 1)),
      0,
      0,
      true
    );
    ctx.restore();
    ctx.fillStyle = "#DC2626";
    roundRect(ctx, -84, -cardH / 2 - 16, 168, 36, 8);
    ctx.fill();
    ctx.strokeStyle = "#FEF08A";
    ctx.lineWidth = 2.5;
    ctx.stroke();
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = `900 20px ${FONT}`;
    ctx.fillStyle = "#FFFFFF";
    ctx.fillText(mc.topCaption, 0, -cardH / 2 + 3, 152);
    ctx.font = `900 31px ${FONT}`;
    ctx.fillStyle = "#0F172A";
    ctx.fillText(mc.bottomCaption, 0, cardH / 2 - 38, cardW - 24);
    ctx.restore();
  }
  const dmExitE = easeOutCubic(exit.danmakuExit);
  if (dmExitE < 0.99 && data.danmakuItems.length > 0) {
    ctx.save();
    if (safeInset) {
      roundRect(ctx, stageX, stageY, stageW, stageH, stageR);
      ctx.clip();
    }
    ctx.globalAlpha = 1 - dmExitE;
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    data.danmakuItems.forEach((dm, idx) => {
      if (localF < dm.delay) return;
      const df = localF - dm.delay;
      ctx.font = `900 ${dm.fontSize}px ${FONT}`;
      const textW = ctx.measureText(dm.text).width;
      const whipIn = easeOutCubic(clamp(df / 10, 0, 1));
      const holdDrift = Math.max(0, df - 10) * dm.speed * 0.52;
      const minLeft = safeInset ? stageX + 26 : 48;
      const maxRight = safeInset ? stageX + stageW - 26 : width - 68;
      const targetAnchorX = Math.min(dm.offset, maxRight - textW);
      const posX = lerp(width + 48, Math.max(minLeft, targetAnchorX), whipIn) - holdDrift - dmExitE * (1120 + idx * 140);
      ctx.fillStyle = "rgba(7, 10, 18, 0.84)";
      roundRect(ctx, posX - 20, dm.y - dm.fontSize * 0.68, textW + 40, dm.fontSize * 1.36, 16);
      ctx.fill();
      ctx.strokeStyle = `${dm.color}55`;
      ctx.lineWidth = 2.2;
      ctx.stroke();
      ctx.lineWidth = 9;
      ctx.strokeStyle = "rgba(9, 13, 20, 0.98)";
      ctx.strokeText(dm.text, posX, dm.y);
      ctx.fillStyle = dm.color;
      ctx.fillText(dm.text, posX, dm.y);
    });
    ctx.restore();
  }
  const headExitE = easeOutCubic(exit.headlineExit);
  const wm = data.wordmark;
  if (localF >= 3 && headExitE < 0.99) {
    const baseHeroY = safeInset ? stageY + stageH - 178 : 1565;
    const heroY = baseHeroY + lerp(0, 380, headExitE);
    const enterP = clamp((localF - 4) / 10, 0, 1);
    const springScale = (enterP < 1 ? lerp(2.15, 1, easeOutBack(enterP)) : 1 + 0.02 * Math.sin(localF * 0.24)) * lerp(1, 0.86, headExitE);
    if (localF >= 5 && headExitE < 0.35) {
      const rayAlpha = clamp((localF - 5) / 7, 0, 1) * (1 - headExitE) * 0.26;
      ctx.save();
      if (safeInset) {
        roundRect(ctx, stageX, stageY, stageW, stageH, stageR);
        ctx.clip();
      }
      ctx.translate(width / 2, heroY);
      ctx.rotate(localF * 0.018);
      const rayCount = 16;
      for (let r = 0; r < rayCount; r++) {
        const a0 = r / rayCount * Math.PI * 2;
        const a1 = a0 + Math.PI / (rayCount * 1.7);
        ctx.fillStyle = r % 2 === 0 ? `rgba(251, 191, 36, ${rayAlpha})` : `rgba(239, 68, 68, ${rayAlpha * 0.8})`;
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(Math.cos(a0) * 620, Math.sin(a0) * 260);
        ctx.lineTo(Math.cos(a1) * 620, Math.sin(a1) * 260);
        ctx.closePath();
        ctx.fill();
      }
      ctx.restore();
    }
    if (localF >= 7 && localF <= 34 && headExitE < 0.25) {
      const waveT = (localF - 7) / 26;
      const waveAlpha = (1 - waveT) * 0.82 * (1 - headExitE);
      ctx.save();
      if (safeInset) {
        roundRect(ctx, stageX, stageY, stageW, stageH, stageR);
        ctx.clip();
      }
      ctx.strokeStyle = `rgba(253, 224, 71, ${waveAlpha})`;
      ctx.lineWidth = lerp(9, 2, waveT);
      ctx.beginPath();
      ctx.ellipse(
        width / 2,
        heroY,
        lerp(95, 520, easeOutCubic(waveT)),
        lerp(34, 185, easeOutCubic(waveT)),
        0,
        0,
        Math.PI * 2
      );
      ctx.stroke();
      const wave2T = clamp((localF - 10) / 22, 0, 1);
      if (wave2T > 0) {
        ctx.strokeStyle = `rgba(56, 189, 248, ${(1 - wave2T) * 0.68})`;
        ctx.lineWidth = lerp(6, 1.5, wave2T);
        ctx.beginPath();
        ctx.ellipse(
          width / 2,
          heroY,
          lerp(70, 440, easeOutCubic(wave2T)),
          lerp(22, 145, easeOutCubic(wave2T)),
          0,
          0,
          Math.PI * 2
        );
        ctx.stroke();
      }
      ctx.restore();
    }
    if (wm.badgeText) {
      const tagP = clamp((localF - 3) / 7, 0, 1);
      const tagScale = lerp(0.4, 1, easeOutBack(tagP));
      const tagWobble = Math.sin(localF * 0.26) * 0.024;
      ctx.save();
      ctx.font = `900 30px ${FONT}`;
      const badgeTextW = ctx.measureText(wm.badgeText).width;
      const stickerW = clamp(Math.max(392, badgeTextW + 64), 260, stageW - 88);
      const stickerAnchorX = clamp(
        width / 2 - (safeInset ? 110 : 140),
        stageX + 36 + stickerW / 2,
        stageX + stageW - 36 - stickerW / 2
      );
      ctx.globalAlpha = clamp(tagP * 2.2, 0, 1) * (1 - headExitE);
      ctx.translate(stickerAnchorX, heroY - (safeInset ? 140 : 154));
      ctx.rotate(-0.055 + tagWobble);
      ctx.scale(tagScale, tagScale);
      ctx.fillStyle = "#EF4444";
      roundRect(ctx, -stickerW / 2 + 8, -28, stickerW, 62, 16);
      ctx.fill();
      ctx.fillStyle = "#FDE047";
      roundRect(ctx, -stickerW / 2, -34, stickerW, 62, 16);
      ctx.fill();
      ctx.strokeStyle = "#090D14";
      ctx.lineWidth = 5;
      ctx.stroke();
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillStyle = "#090D14";
      ctx.fillText(wm.badgeText, 0, -2);
      ctx.restore();
    }
    if (localF >= 4) {
      const leftText = wm.leftText ?? "";
      const stampText = wm.stampText ?? "";
      const heroText = wm.heroText ?? "";
      const exclaimText = wm.exclaimText ?? "";
      ctx.save();
      ctx.font = `900 116px ${FONT}`;
      const leftW = leftText ? ctx.measureText(leftText).width : 0;
      ctx.font = `900 94px ${FONT}`;
      const stampTextW = stampText ? ctx.measureText(stampText).width : 0;
      const stampBoxW = stampText ? Math.max(122, stampTextW + 30) : 0;
      ctx.font = `900 172px ${FONT}`;
      const heroW = heroText ? ctx.measureText(heroText).width : 0;
      ctx.font = `900 124px ${MONO}, ${FONT}`;
      const exW = exclaimText ? ctx.measureText(exclaimText).width : 0;
      const slots = [];
      if (leftText) slots.push({ kind: "left", width: leftW, gapAfter: 26 });
      if (stampText) slots.push({ kind: "stamp", width: stampBoxW, gapAfter: 28 });
      if (heroText) slots.push({ kind: "hero", width: heroW, gapAfter: 16 });
      if (exclaimText) slots.push({ kind: "exclaim", width: exW, gapAfter: 0 });
      let totalW = 0;
      slots.forEach((s, i) => {
        totalW += s.width + (i < slots.length - 1 ? s.gapAfter : 0);
      });
      const centers = {
        left: -305,
        stamp: -92,
        hero: 182,
        exclaim: 418
      };
      let cursorX = -totalW / 2;
      slots.forEach((s, i) => {
        centers[s.kind] = cursorX + s.width / 2;
        cursorX += s.width + (i < slots.length - 1 ? s.gapAfter : 0);
      });
      const fitMaxW = safeInset ? stageW - 68 : width - 108;
      const fitScale = totalW > 0 ? Math.min(1, fitMaxW / totalW) : 1;
      ctx.globalAlpha = clamp(enterP * 2.1, 0, 1) * (1 - headExitE);
      ctx.translate(width / 2, heroY);
      ctx.scale(springScale * fitScale, springScale * fitScale);
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      const sway1 = Math.sin(localF * 0.22) * 5;
      if (leftText) {
        ctx.save();
        ctx.translate(centers.left, sway1);
        ctx.rotate(-0.07);
        ctx.font = `900 116px ${FONT}`;
        ctx.fillStyle = "#38BDF8";
        ctx.fillText(leftText, 8, 9);
        ctx.lineWidth = 16;
        ctx.strokeStyle = "#090D14";
        ctx.strokeText(leftText, 0, 0);
        ctx.fillStyle = "#FFFFFF";
        ctx.fillText(leftText, 0, 0);
        ctx.restore();
      }
      if (stampText) {
        const henP = clamp((localF - 6) / 8, 0, 1);
        const henS = lerp(0.3, 1, easeOutBack(henP));
        ctx.save();
        ctx.translate(centers.stamp, -8 - sway1 * 0.7);
        ctx.rotate(0.11 + Math.sin(localF * 0.28) * 0.025);
        ctx.scale(henS, henS);
        ctx.fillStyle = "#090D14";
        roundRect(ctx, -stampBoxW / 2 + 5, -62, stampBoxW, 128, 24);
        ctx.fill();
        ctx.fillStyle = "#EF4444";
        roundRect(ctx, -stampBoxW / 2 - 1, -68, stampBoxW, 128, 24);
        ctx.fill();
        ctx.strokeStyle = "#FDE047";
        ctx.lineWidth = 6;
        ctx.stroke();
        ctx.font = `900 94px ${FONT}`;
        ctx.lineWidth = 10;
        ctx.strokeStyle = "#090D14";
        ctx.strokeText(stampText, -1, -2);
        ctx.fillStyle = "#FFFFFF";
        ctx.fillText(stampText, -1, -2);
        ctx.restore();
      }
      if (heroText) {
        const keyP = clamp((localF - 7) / 9, 0, 1);
        const keyS = keyP < 1 ? lerp(2.2, 1, easeOutBack(keyP)) : 1;
        const gradHalfW = Math.max(150, heroW / 2);
        ctx.save();
        ctx.translate(centers.hero, sway1 * 0.6);
        ctx.rotate(-0.025);
        ctx.scale(keyS, keyS);
        ctx.font = `900 172px ${FONT}`;
        ctx.fillStyle = "#B91C1C";
        ctx.fillText(heroText, 10, 12);
        ctx.lineWidth = 20;
        ctx.strokeStyle = "#090D14";
        ctx.strokeText(heroText, 0, 0);
        const titleGrad = ctx.createLinearGradient(-gradHalfW, -85, gradHalfW, 85);
        const sheenPos = clamp((localF - 14) % 24 / 22, 0, 1);
        titleGrad.addColorStop(0, "#FEF08A");
        titleGrad.addColorStop(Math.max(0.05, sheenPos - 0.14), "#FBBF24");
        if (localF >= 14 && sheenPos > 0.05 && sheenPos < 0.95) {
          titleGrad.addColorStop(sheenPos, "#FFFFFF");
        }
        titleGrad.addColorStop(Math.min(0.95, sheenPos + 0.16), "#F59E0B");
        titleGrad.addColorStop(1, "#FB923C");
        ctx.fillStyle = titleGrad;
        ctx.fillText(heroText, 0, 0);
        ctx.restore();
      }
      if (exclaimText) {
        const exP = clamp((localF - 10) / 8, 0, 1);
        const exS = lerp(0.2, 1, easeOutBack(exP));
        ctx.save();
        ctx.translate(centers.exclaim, -22 + Math.sin(localF * 0.34) * 6);
        ctx.rotate(0.18);
        ctx.scale(exS, exS);
        ctx.font = `900 124px ${MONO}, ${FONT}`;
        ctx.lineWidth = 14;
        ctx.strokeStyle = "#090D14";
        ctx.strokeText(exclaimText, 0, 0);
        ctx.fillStyle = "#FDE047";
        ctx.fillText(exclaimText, 0, 0);
        ctx.restore();
      }
      const edgeHalf = Math.max(360, totalW / 2 + 24);
      const sparkOffsets = [
        { x: -edgeHalf, y: -92, sym: "\u26A1", size: 46, phase: 0 },
        { x: edgeHalf - 12, y: 74, sym: "\u2726", size: 38, phase: 1.7 },
        { x: Math.min(edgeHalf - 60, centers.hero + 116), y: -124, sym: "\u26A1", size: 40, phase: 3.1 }
      ];
      sparkOffsets.forEach((sp) => {
        const popT = clamp((localF - 9) / 10, 0, 1);
        const bob = Math.sin(localF * 0.32 + sp.phase) * 8;
        ctx.save();
        ctx.globalAlpha = popT * (1 - headExitE);
        ctx.translate(sp.x, sp.y + bob);
        ctx.rotate(Math.sin(localF * 0.18 + sp.phase) * 0.15);
        ctx.font = `900 ${sp.size}px ${FONT}`;
        ctx.fillStyle = "#FDE047";
        ctx.fillText(sp.sym, 0, 0);
        ctx.restore();
      });
      ctx.restore();
    }
  }
}

// src/video/engine/scenes/MarketChronoBoardScene.ts
function drawCalmCommoditiesCard(ctx, x, y, w, h, data, thresholdPct, localF, enterFrame, light = false, minimal = false) {
  if (localF < enterFrame) return;
  const p = getCardEnterProgress(localF, enterFrame, 16);
  const e = easeOutCubic(p);
  ctx.save();
  ctx.globalAlpha = clamp(p * 1.6, 0, 1);
  ctx.translate(0, lerp(36, 0, e));
  if (light) {
    ctx.shadowColor = "rgba(15, 23, 42, 0.08)";
    ctx.shadowBlur = 18;
    ctx.shadowOffsetY = 6;
    ctx.fillStyle = "#FFFFFF";
  } else {
    ctx.fillStyle = "rgba(255, 255, 255, 0.04)";
  }
  roundRect(ctx, x, y, w, h, 14);
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.shadowOffsetY = 0;
  ctx.strokeStyle = light ? "#CBD5E1" : "rgba(148, 163, 184, 0.24)";
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.fillStyle = light ? "#64748B" : "#64748B";
  roundRect(ctx, x, y + 18, 6, h - 36, 3);
  ctx.fill();
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.font = `900 34px ${FONT}`;
  ctx.fillStyle = light ? "#0F172A" : "#E2E8F0";
  ctx.fillText("\u5927\u5B97\u5546\u54C1\u5E73\u7A33\u8FD0\u884C \xB7 \u65E0\u663E\u8457\u5F02\u52A8", x + 28, minimal ? y + 64 : y + 66);
  if (!minimal) {
    ctx.font = `700 22px ${MONO}, ${FONT}`;
    ctx.fillStyle = light ? "#475569" : "#94A3B8";
    ctx.fillText(
      `\u5168\u76D1\u6D4B\u6C60\u6DA8\u8DCC\u5E45\u5747\u5904\u4E8E \xB1${thresholdPct.toFixed(1)}% \u9608\u503C\u4EE5\u5185`,
      x + 28,
      y + 114
    );
  }
  const previewItems = data.commodityWatchlist.slice(0, 4);
  if (previewItems.length > 0) {
    const pillGap = 14;
    const pillW = Math.floor((w - 56 - pillGap * (previewItems.length - 1)) / previewItems.length);
    const pillY = minimal ? y + 118 : y + 154;
    const pillH = minimal ? 88 : 66;
    previewItems.forEach((item, idx) => {
      const px = x + 28 + idx * (pillW + pillGap);
      ctx.fillStyle = light ? "#F8FAFC" : "rgba(7, 11, 18, 0.78)";
      roundRect(ctx, px, pillY, pillW, pillH, 10);
      ctx.fill();
      ctx.strokeStyle = light ? "#E2E8F0" : "rgba(255, 255, 255, 0.08)";
      ctx.lineWidth = 1;
      ctx.stroke();
      if (minimal) {
        ctx.textAlign = "center";
        ctx.textBaseline = "top";
        ctx.font = `700 19px ${FONT}`;
        ctx.fillStyle = light ? "#334155" : "#CBD5E1";
        ctx.fillText(item.name, px + pillW / 2, pillY + 15, pillW - 14);
        const sign = item.changePct >= 0 ? "+" : "";
        ctx.font = `900 26px ${MONO}`;
        ctx.fillStyle = light ? item.changePct >= 0 ? "#DC2626" : "#059669" : item.changePct >= 0 ? "#F87171" : "#34D399";
        ctx.fillText(`${sign}${item.changePct.toFixed(2)}%`, px + pillW / 2, pillY + 46, pillW - 14);
      } else {
        ctx.textAlign = "left";
        ctx.textBaseline = "middle";
        ctx.font = `700 21px ${FONT}`;
        ctx.fillStyle = light ? "#1E293B" : "#CBD5E1";
        ctx.fillText(item.name, px + 14, pillY + pillH / 2);
        const sign = item.changePct >= 0 ? "+" : "";
        ctx.textAlign = "right";
        ctx.font = `800 22px ${MONO}`;
        ctx.fillStyle = light ? item.changePct >= 0 ? "#DC2626" : "#059669" : item.changePct >= 0 ? "#F87171" : "#34D399";
        ctx.fillText(`${sign}${item.changePct.toFixed(2)}%`, px + pillW - 14, pillY + pillH / 2);
      }
    });
  }
  ctx.restore();
}
var BRUSH_FONT = '"Ma Shan Zheng", "ZCOOL QingKe HuangYou", "Noto Sans SC", "PingFang SC", sans-serif';
function drawCompactPolishedCommodityCard(ctx, x, y, w, h, data, thresholdPct, localF, enterFrame, activeGlow) {
  if (localF < enterFrame) return;
  const p = getCardEnterProgress(localF, enterFrame, 16);
  const e = easeOutCubic(p);
  ctx.save();
  ctx.globalAlpha = clamp(p * 1.6, 0, 1);
  ctx.translate(0, lerp(30, 0, e));
  if (activeGlow) {
    ctx.shadowColor = "rgba(245, 158, 11, 0.25)";
    ctx.shadowBlur = 22;
  }
  const bg = ctx.createLinearGradient(x, y, x, y + h);
  bg.addColorStop(0, activeGlow ? "#12192A" : "#0B111E");
  bg.addColorStop(1, "#050810");
  ctx.fillStyle = bg;
  roundRect(ctx, x, y, w, h, 14);
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.strokeStyle = activeGlow ? "#F59E0B" : "rgba(255, 255, 255, 0.14)";
  ctx.lineWidth = activeGlow ? 2 : 1.2;
  ctx.stroke();
  const rim = ctx.createLinearGradient(x + 18, y, x + w - 18, y);
  rim.addColorStop(0, "rgba(255,255,255,0)");
  rim.addColorStop(0.5, activeGlow ? "rgba(251, 191, 36, 0.38)" : "rgba(255,255,255,0.16)");
  rim.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = rim;
  ctx.fillRect(x + 18, y + 1, w - 36, 1.5);
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.font = `900 38px ${FONT}`;
  ctx.fillStyle = "#FBBF24";
  ctx.fillText(data.commodityHeadline, x + 22, y + 30, w - 236);
  ctx.textAlign = "right";
  ctx.font = `700 22px ${MONO}, ${FONT}`;
  ctx.fillStyle = "#94A3B8";
  ctx.fillText(`\xB1${thresholdPct.toFixed(1)}% \u5E73\u7A33\u8FC7\u6EE4`, x + w - 20, y + 30);
  const previewItems = data.commodityWatchlist.slice(0, 4);
  if (previewItems.length > 0) {
    const gapX = 16;
    const gapY = 12;
    const tileW = Math.floor((w - 44 - gapX) / 2);
    const tileH = 86;
    const gridTop = y + 60;
    previewItems.forEach((item, idx) => {
      const col = idx % 2;
      const row = Math.floor(idx / 2);
      const tx = x + 22 + col * (tileW + gapX);
      const ty = gridTop + row * (tileH + gapY);
      const isUp = item.changePct >= 0;
      const accentRgb = isUp ? "239, 68, 68" : "16, 185, 129";
      const numCol = isUp ? "#F87171" : "#34D399";
      const tileBg = ctx.createLinearGradient(tx, ty, tx + tileW, ty);
      tileBg.addColorStop(0, "rgba(8, 13, 24, 0.96)");
      tileBg.addColorStop(1, `rgba(${accentRgb}, 0.11)`);
      ctx.fillStyle = tileBg;
      roundRect(ctx, tx, ty, tileW, tileH, 11);
      ctx.fill();
      ctx.strokeStyle = `rgba(${accentRgb}, 0.34)`;
      ctx.lineWidth = 1.4;
      ctx.stroke();
      ctx.fillStyle = isUp ? "#EF4444" : "#10B981";
      roundRect(ctx, tx + 2, ty + 14, 5, tileH - 28, 2.5);
      ctx.fill();
      const pctBadgeW = 168;
      const pctBadgeH = 56;
      const pctBadgeX = tx + tileW - pctBadgeW - 14;
      const pctBadgeY = ty + (tileH - pctBadgeH) / 2;
      ctx.fillStyle = `rgba(${accentRgb}, 0.16)`;
      roundRect(ctx, pctBadgeX, pctBadgeY, pctBadgeW, pctBadgeH, 9);
      ctx.fill();
      ctx.strokeStyle = `rgba(${accentRgb}, 0.42)`;
      ctx.lineWidth = 1.2;
      ctx.stroke();
      const sign = isUp ? "+" : "";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.font = `900 40px ${MONO}`;
      ctx.fillStyle = numCol;
      ctx.fillText(
        `${sign}${item.changePct.toFixed(2)}%`,
        pctBadgeX + pctBadgeW / 2,
        pctBadgeY + pctBadgeH / 2 + 1,
        pctBadgeW - 14
      );
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.font = `900 33px ${FONT}`;
      ctx.fillStyle = "#F8FAFC";
      ctx.fillText(item.name, tx + 20, ty + tileH / 2 + 1, pctBadgeX - tx - 32);
    });
  }
  const textReveal = easeOutCubic(clamp((localF - enterFrame - 2) / 14, 0, 1));
  if (textReveal > 0) {
    ctx.save();
    ctx.globalAlpha *= textReveal;
    ctx.translate(0, lerp(16, 0, textReveal));
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    ctx.font = `600 35px ${FONT}`;
    ctx.fillStyle = "#F1F5F9";
    drawWrappedText(ctx, data.commodityReason, x + 22, y + 258, w - 44, 50);
    ctx.restore();
  }
  ctx.restore();
}
function drawBaselinePlusAnomaliesCommodityCard(ctx, x, y, w, h, data, thresholdPct, localF, enterFrame, activeGlow) {
  if (localF < enterFrame) return;
  const p = getCardEnterProgress(localF, enterFrame, 16);
  const e = easeOutCubic(p);
  ctx.save();
  ctx.globalAlpha = clamp(p * 1.6, 0, 1);
  ctx.translate(0, lerp(30, 0, e));
  if (activeGlow) {
    ctx.shadowColor = "rgba(245, 158, 11, 0.25)";
    ctx.shadowBlur = 22;
  }
  const bg = ctx.createLinearGradient(x, y, x, y + h);
  bg.addColorStop(0, activeGlow ? "#12192A" : "#0B111E");
  bg.addColorStop(1, "#050810");
  ctx.fillStyle = bg;
  roundRect(ctx, x, y, w, h, 14);
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.strokeStyle = activeGlow ? "#F59E0B" : "rgba(255, 255, 255, 0.14)";
  ctx.lineWidth = activeGlow ? 2 : 1.2;
  ctx.stroke();
  const rim = ctx.createLinearGradient(x + 18, y, x + w - 18, y);
  rim.addColorStop(0, "rgba(255,255,255,0)");
  rim.addColorStop(0.5, activeGlow ? "rgba(251, 191, 36, 0.38)" : "rgba(255,255,255,0.16)");
  rim.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = rim;
  ctx.fillRect(x + 18, y + 1, w - 36, 1.5);
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.font = `900 35px ${FONT}`;
  ctx.fillStyle = "#FBBF24";
  ctx.fillText(data.commodityHeadline, x + 22, y + 29, w - 300);
  ctx.textAlign = "right";
  ctx.font = `700 20px ${MONO}, ${FONT}`;
  ctx.fillStyle = "#94A3B8";
  ctx.fillText(`\u91D1\u6CB9\u5E38\u9A7B \xB7 \u5176\u4ED6\u2265${thresholdPct.toFixed(1)}%\u663E\u5F02\u52A8`, x + w - 20, y + 29);
  const baselineIds = new Set(data.baselineCommodityIds ?? ["gold", "crude-oil"]);
  const baselineItems = data.commodityWatchlist.filter((item) => baselineIds.has(item.id)).slice(0, 2);
  const extraAnomalies = data.commodityWatchlist.filter((item) => !baselineIds.has(item.id) && Math.abs(item.changePct) >= thresholdPct).sort((a, b) => Math.abs(b.changePct) - Math.abs(a.changePct)).slice(0, 2);
  const drawCommodityTile = (tx, ty, tw, th, item, isAnomalyBadge, sparkPoints) => {
    const isUp = item.changePct >= 0;
    const accentRgb = isUp ? "239, 68, 68" : "16, 185, 129";
    const numCol = isUp ? "#F87171" : "#34D399";
    const tileBg = ctx.createLinearGradient(tx, ty, tx + tw, ty);
    tileBg.addColorStop(0, isAnomalyBadge ? "rgba(22, 18, 12, 0.96)" : "rgba(8, 13, 24, 0.96)");
    tileBg.addColorStop(1, `rgba(${accentRgb}, ${isAnomalyBadge ? 0.16 : 0.1})`);
    ctx.fillStyle = tileBg;
    roundRect(ctx, tx, ty, tw, th, 11);
    ctx.fill();
    ctx.strokeStyle = isAnomalyBadge ? "rgba(250, 204, 21, 0.62)" : `rgba(${accentRgb}, 0.32)`;
    ctx.lineWidth = isAnomalyBadge ? 1.8 : 1.3;
    ctx.stroke();
    ctx.fillStyle = isAnomalyBadge ? "#FACC15" : isUp ? "#EF4444" : "#10B981";
    roundRect(ctx, tx + 2, ty + 14, 5, th - 28, 2.5);
    ctx.fill();
    const pctBadgeW = isAnomalyBadge && sparkPoints ? 164 : 152;
    const pctBadgeH = 54;
    const pctBadgeX = tx + tw - pctBadgeW - 14;
    const pctBadgeY = ty + (th - pctBadgeH) / 2;
    ctx.fillStyle = `rgba(${accentRgb}, 0.16)`;
    roundRect(ctx, pctBadgeX, pctBadgeY, pctBadgeW, pctBadgeH, 9);
    ctx.fill();
    ctx.strokeStyle = `rgba(${accentRgb}, 0.44)`;
    ctx.lineWidth = 1.2;
    ctx.stroke();
    const sign = isUp ? "+" : "";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = `900 36px ${MONO}`;
    ctx.fillStyle = numCol;
    ctx.fillText(
      `${sign}${item.changePct.toFixed(2)}%`,
      pctBadgeX + pctBadgeW / 2,
      pctBadgeY + pctBadgeH / 2 + 1,
      pctBadgeW - 12
    );
    let textMaxRight = pctBadgeX - 16;
    if (isAnomalyBadge && sparkPoints && sparkPoints.length >= 2 && tw > 620) {
      const sparkW = 240;
      const sparkH = th - 22;
      const sparkX = pctBadgeX - sparkW - 18;
      const sparkY = ty + 11;
      textMaxRight = sparkX - 18;
      ctx.fillStyle = "rgba(5, 8, 16, 0.78)";
      roundRect(ctx, sparkX, sparkY, sparkW, sparkH, 8);
      ctx.fill();
      ctx.strokeStyle = "rgba(255, 255, 255, 0.1)";
      ctx.lineWidth = 1;
      ctx.stroke();
      let minV = 0;
      let maxV = 0;
      for (const v of sparkPoints) {
        if (v < minV) minV = v;
        if (v > maxV) maxV = v;
      }
      const span = Math.max(0.8, maxV - minV);
      const padMin = minV - span * 0.16;
      const padMax = maxV + span * 0.16;
      const sx0 = sparkX + 10;
      const sw0 = sparkW - 20;
      const syTop = sparkY + 8;
      const syBot = sparkY + sparkH - 8;
      const mapSY = (v) => lerp(syBot, syTop, clamp((v - padMin) / (padMax - padMin), 0, 1));
      const zeroY = mapSY(0);
      ctx.strokeStyle = "rgba(255, 255, 255, 0.22)";
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(sx0, zeroY);
      ctx.lineTo(sx0 + sw0, zeroY);
      ctx.stroke();
      ctx.setLineDash([]);
      const drawProg = clamp((localF - enterFrame - 4) / 26, 0, 1);
      const endIdx = Math.max(1, Math.floor(drawProg * (sparkPoints.length - 1)));
      ctx.strokeStyle = numCol;
      ctx.lineWidth = 2.4;
      ctx.lineJoin = "round";
      ctx.lineCap = "round";
      ctx.beginPath();
      for (let i = 0; i <= endIdx; i++) {
        const px = sx0 + i / (sparkPoints.length - 1) * sw0;
        const py = mapSY(sparkPoints[i]);
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.stroke();
    }
    let nameX = tx + 18;
    if (isAnomalyBadge) {
      const badgeW = 66;
      const badgeH = 30;
      const badgeY = ty + (th - badgeH) / 2;
      ctx.fillStyle = "#FACC15";
      roundRect(ctx, nameX, badgeY, badgeW, badgeH, 6);
      ctx.fill();
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.font = `900 20px ${FONT}`;
      ctx.fillStyle = "#090D16";
      ctx.fillText("\u5F02\u52A8", nameX + badgeW / 2, badgeY + badgeH / 2 + 1);
      nameX += badgeW + 12;
    }
    const availNameW = Math.max(80, textMaxRight - nameX);
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    if (item.priceText) {
      ctx.font = `900 29px ${FONT}`;
      ctx.fillStyle = "#F8FAFC";
      ctx.fillText(item.name, nameX, ty + th * 0.36, availNameW);
      ctx.font = `700 21px ${MONO}, ${FONT}`;
      ctx.fillStyle = "#94A3B8";
      ctx.fillText(item.priceText, nameX, ty + th * 0.72, availNameW);
    } else {
      ctx.font = `900 31px ${FONT}`;
      ctx.fillStyle = "#F8FAFC";
      ctx.fillText(item.name, nameX, ty + th / 2 + 1, availNameW);
    }
  };
  const innerW = w - 44;
  const gapX = 14;
  const row1Y = y + 58;
  const row1H = 86;
  const halfW = Math.floor((innerW - gapX) / 2);
  baselineItems.forEach((item, idx) => {
    const isAlsoAnomaly = Math.abs(item.changePct) >= thresholdPct;
    drawCommodityTile(x + 22 + idx * (halfW + gapX), row1Y, halfW, row1H, item, isAlsoAnomaly);
  });
  const row2Y = row1Y + row1H + 12;
  const row2H = 90;
  if (extraAnomalies.length === 1) {
    const item = extraAnomalies[0];
    const chart = data.commodityCharts[item.id];
    drawCommodityTile(x + 22, row2Y, innerW, row2H, item, true, chart?.points);
  } else if (extraAnomalies.length >= 2) {
    extraAnomalies.forEach((item, idx) => {
      drawCommodityTile(x + 22 + idx * (halfW + gapX), row2Y, halfW, row2H, item, true);
    });
  } else {
    ctx.fillStyle = "rgba(8, 13, 24, 0.85)";
    roundRect(ctx, x + 22, row2Y, innerW, row2H, 11);
    ctx.fill();
    ctx.strokeStyle = "rgba(255, 255, 255, 0.08)";
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = `700 26px ${FONT}`;
    ctx.fillStyle = "#94A3B8";
    ctx.fillText(
      `\u5176\u4F59\u5927\u5B97 / \u52A0\u5BC6\u54C1\u79CD\uFF08\u5929\u7136\u6C14 / \u94DC / \u6BD4\u7279\u5E01\uFF09\u5747\u5728 \xB1${thresholdPct.toFixed(1)}% \u5185\u5E73\u7A33\u8FD0\u884C`,
      x + 22 + innerW / 2,
      row2Y + row2H / 2,
      innerW - 24
    );
  }
  const textReveal = easeOutCubic(clamp((localF - enterFrame - 2) / 14, 0, 1));
  if (textReveal > 0) {
    ctx.save();
    ctx.globalAlpha *= textReveal;
    ctx.translate(0, lerp(14, 0, textReveal));
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    ctx.font = `600 32px ${FONT}`;
    ctx.fillStyle = "#F1F5F9";
    drawWrappedText(ctx, data.commodityReason, x + 22, y + 260, w - 44, 44);
    ctx.restore();
  }
  ctx.restore();
}
function drawAnimatedBrushHeroTitle(ctx, width, heroTitle, localF, light, customCenterY = 82, customFontSize = 92, customRibbonW = 910) {
  const enterT = clamp(localF / 18, 0, 1);
  const slamScale = lerp(1.26, 1, easeOutBack(enterT));
  const breatheScale = 1 + 0.012 * Math.sin(localF * 0.075);
  const scale = slamScale * breatheScale;
  const ribbonT = easeOutCubic(clamp(localF / 12, 0, 1));
  const match = heroTitle.match(/^(\d+月\d+[号日]?)(.+)$/);
  const leftPart = match ? match[1] : heroTitle;
  const rightPart = match ? match[2] : "";
  const centerX = width / 2;
  const centerY = customCenterY;
  ctx.save();
  ctx.translate(centerX, centerY);
  const ribbonW = customRibbonW * ribbonT;
  const ribbonHalfW = ribbonW / 2;
  ctx.save();
  ctx.globalAlpha = clamp(localF / 8, 0, 1);
  ctx.transform(1, -0.024, -0.14, 1, 0, 0);
  ctx.fillStyle = light ? "#DC2626" : "#B91C1C";
  ctx.beginPath();
  ctx.moveTo(-ribbonHalfW - 24, -44);
  ctx.lineTo(ribbonHalfW + 16, -50);
  ctx.lineTo(ribbonHalfW + 32, -16);
  ctx.lineTo(ribbonHalfW + 10, 14);
  ctx.lineTo(ribbonHalfW + 26, 50);
  ctx.lineTo(-ribbonHalfW + 10, 52);
  ctx.lineTo(-ribbonHalfW - 34, 18);
  ctx.lineTo(-ribbonHalfW - 14, -12);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = light ? "#0F172A" : "#090D16";
  ctx.beginPath();
  ctx.moveTo(-ribbonHalfW - 10, -48);
  ctx.lineTo(ribbonHalfW + 22, -44);
  ctx.lineTo(ribbonHalfW + 10, -4);
  ctx.lineTo(ribbonHalfW + 24, 38);
  ctx.lineTo(-ribbonHalfW - 18, 42);
  ctx.lineTo(-ribbonHalfW - 4, 2);
  ctx.closePath();
  ctx.fill();
  if (ribbonT > 0.6) {
    const splatAlpha = clamp((ribbonT - 0.6) / 0.4, 0, 1);
    ctx.globalAlpha *= splatAlpha;
    ctx.fillStyle = "#EF4444";
    ctx.beginPath();
    ctx.arc(-ribbonHalfW - 38, -28, 5, 0, Math.PI * 2);
    ctx.arc(ribbonHalfW + 40, 26, 5.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#FACC15";
    ctx.beginPath();
    ctx.arc(ribbonHalfW + 34, -36, 4, 0, Math.PI * 2);
    ctx.arc(-ribbonHalfW - 28, 36, 3.8, 0, Math.PI * 2);
    ctx.fill();
  }
  const lineGrad = ctx.createLinearGradient(-ribbonHalfW, 0, ribbonHalfW, 0);
  lineGrad.addColorStop(0, "rgba(239, 68, 68, 0)");
  lineGrad.addColorStop(0.2, "#EF4444");
  lineGrad.addColorStop(0.55, "#FACC15");
  lineGrad.addColorStop(0.85, "#EF4444");
  lineGrad.addColorStop(1, "rgba(239, 68, 68, 0)");
  ctx.fillStyle = lineGrad;
  ctx.fillRect(-ribbonHalfW, 42, ribbonW, 5);
  ctx.restore();
  if (!light) {
    for (let i = 0; i < 14; i++) {
      const pPhase = (localF * 0.028 + i * 0.071) % 1;
      const px = lerp(-420, 420, i * 73 % 100 / 100) + Math.sin(localF * 0.1 + i) * 14;
      const py = lerp(38, -50, pPhase);
      const pAlpha = Math.sin(pPhase * Math.PI) * 0.88;
      ctx.fillStyle = i % 3 === 0 ? `rgba(250, 204, 21, ${pAlpha})` : i % 3 === 1 ? `rgba(248, 113, 113, ${pAlpha})` : `rgba(255, 255, 255, ${pAlpha * 0.72})`;
      ctx.beginPath();
      ctx.arc(px, py, lerp(4.4, 1.5, pPhase), 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.scale(scale, scale);
  ctx.transform(1, -0.02, -0.14, 1, 0, 0);
  ctx.globalAlpha = clamp(localF / 7, 0, 1);
  const fontSize = customFontSize;
  ctx.font = `900 ${fontSize}px ${BRUSH_FONT}`;
  ctx.textBaseline = "middle";
  ctx.textAlign = "left";
  const gapW = rightPart ? 14 : 0;
  const leftW = ctx.measureText(leftPart).width;
  const rightW = rightPart ? ctx.measureText(rightPart).width : 0;
  const totalW = leftW + gapW + rightW;
  const startX = -totalW / 2;
  const drawStyledBrushText = (txt, tx, topCol, midCol, botCol, glowCol) => {
    ctx.lineJoin = "round";
    ctx.miterLimit = 2;
    ctx.fillStyle = "#000000";
    ctx.strokeStyle = "#000000";
    ctx.lineWidth = 13;
    ctx.strokeText(txt, tx + 4, 6);
    ctx.fillText(txt, tx + 4, 6);
    ctx.shadowColor = glowCol;
    ctx.shadowBlur = 22;
    ctx.lineWidth = 10;
    ctx.strokeStyle = "#05070B";
    ctx.strokeText(txt, tx, 0);
    ctx.shadowBlur = 0;
    const grad = ctx.createLinearGradient(0, -fontSize * 0.48, 0, fontSize * 0.48);
    grad.addColorStop(0, topCol);
    grad.addColorStop(0.52, midCol);
    grad.addColorStop(1, botCol);
    ctx.fillStyle = grad;
    ctx.fillText(txt, tx, 0);
    const sweepCycle = localF % 84 / 84;
    if (sweepCycle < 0.45) {
      const sheenX = lerp(-totalW * 0.65, totalW * 0.65, sweepCycle / 0.45);
      const sheenGrad = ctx.createLinearGradient(sheenX - 42, -35, sheenX + 42, 35);
      sheenGrad.addColorStop(0, "rgba(255, 255, 255, 0)");
      sheenGrad.addColorStop(0.5, "rgba(255, 255, 255, 0.72)");
      sheenGrad.addColorStop(1, "rgba(255, 255, 255, 0)");
      ctx.fillStyle = sheenGrad;
      ctx.fillText(txt, tx, 0);
    }
  };
  drawStyledBrushText(
    leftPart,
    startX,
    "#FFFFFF",
    "#F8FAFC",
    "#CBD5E1",
    "rgba(255, 255, 255, 0.35)"
  );
  if (rightPart) {
    drawStyledBrushText(
      rightPart,
      startX + leftW + gapW,
      "#FEF9C3",
      "#FACC15",
      "#EA580C",
      "rgba(250, 204, 21, 0.48)"
    );
  }
  if (localF >= 6 && localF < 16) {
    ctx.globalAlpha = lerp(0.42, 0, (localF - 6) / 10);
    ctx.fillStyle = "#FFFFFF";
    ctx.fillText(leftPart, startX, 0);
    if (rightPart) ctx.fillText(rightPart, startX + leftW + gapW, 0);
  }
  ctx.restore();
}
function renderCenteredCompactPctBoard(rc, data) {
  const { ctx, frame, localFrame: localF, timeline, episode } = rc;
  const { width, height, totalFrames } = timeline;
  const timing = resolveMarketBoardTiming(data.timing);
  ctx.fillStyle = "#000000";
  ctx.fillRect(0, 0, width, height);
  ctx.strokeStyle = "rgba(255, 255, 255, 0.022)";
  ctx.lineWidth = 1;
  for (let gx = 0; gx <= width; gx += 60) {
    ctx.beginPath();
    ctx.moveTo(gx, 0);
    ctx.lineTo(gx, height);
    ctx.stroke();
  }
  for (let gy = 0; gy <= height; gy += 60) {
    ctx.beginPath();
    ctx.moveTo(0, gy);
    ctx.lineTo(width, gy);
    ctx.stroke();
  }
  const progress = clamp(frame / Math.max(1, totalFrames - 1), 0, 1);
  ctx.fillStyle = "rgba(255, 255, 255, 0.14)";
  ctx.fillRect(0, 8, width, 4);
  ctx.fillStyle = "#FACC15";
  ctx.fillRect(0, 8, Math.max(12, width * progress), 4);
  const activeStage = localF >= timing.a50Start ? 3 : localF >= timing.commodityStart ? 2 : localF >= timing.asiaStart ? 1 : 0;
  const padX = Math.max(84, data.safeMarginX ?? 92);
  const fullW = width - padX * 2;
  const colGap = 20;
  const colW = Math.floor((fullW - colGap) / 2);
  const xLeft = padX;
  const xRight = padX + colW + colGap;
  const thresholdPct = data.anomalyThresholdPct ?? 2.5;
  const baselineIds = new Set(data.baselineCommodityIds ?? ["gold", "crude-oil"]);
  const baselineCommodities = data.commodityWatchlist.filter((item) => baselineIds.has(item.id)).slice(0, 2);
  const extraAnomalies = data.commodityWatchlist.filter((item) => !baselineIds.has(item.id) && Math.abs(item.changePct) >= thresholdPct).sort((a, b) => Math.abs(b.changePct) - Math.abs(a.changePct)).slice(0, 2);
  const mastheadH = data.heroTimestamp ? 168 : 124;
  const labelH = 38;
  const idxCardH = 166;
  const comCardH = 152;
  const anomalyRowH = extraAnomalies.length > 0 ? 114 : 0;
  const anomalyGap = extraAnomalies.length > 0 ? 14 : 0;
  const a50CardH = 162;
  const groupGap = 32;
  const totalBlockH = mastheadH + 40 + (labelH + idxCardH) + groupGap + (labelH + idxCardH) + groupGap + (labelH + comCardH + anomalyGap + anomalyRowH) + groupGap + (labelH + a50CardH);
  const startY = Math.max(190, Math.round((height - totalBlockH) / 2) - 34);
  const usY = startY + mastheadH + 40;
  const asiaY = usY + labelH + idxCardH + groupGap;
  const comY = asiaY + labelH + idxCardH + groupGap;
  const a50Y = comY + labelH + comCardH + anomalyGap + anomalyRowH + groupGap;
  const spotYs = [
    usY + labelH + idxCardH / 2,
    asiaY + labelH + idxCardH / 2,
    comY + labelH + comCardH / 2,
    a50Y + labelH + a50CardH / 2
  ];
  const spotColors = [
    "rgba(250, 204, 21, 0.08)",
    "rgba(250, 204, 21, 0.08)",
    "rgba(250, 204, 21, 0.08)",
    "rgba(250, 204, 21, 0.12)"
  ];
  const aura = ctx.createRadialGradient(
    width / 2,
    spotYs[activeStage],
    40,
    width / 2,
    spotYs[activeStage],
    520
  );
  aura.addColorStop(0, spotColors[activeStage]);
  aura.addColorStop(1, "rgba(0, 0, 0, 0)");
  ctx.fillStyle = aura;
  ctx.fillRect(0, 0, width, height);
  const heroTitle = data.centeredHeroTitle ?? episode.title;
  drawAnimatedBrushHeroTitle(
    ctx,
    width,
    heroTitle,
    localF,
    false,
    startY + 56,
    72,
    Math.min(780, fullW - 12)
  );
  if (data.heroTimestamp) {
    const tsAlpha = easeOutCubic(clamp((localF - 4) / 10, 0, 1));
    ctx.save();
    ctx.globalAlpha = tsAlpha;
    const tsY = startY + 138;
    ctx.font = `700 24px ${MONO}, ${FONT}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const tsText = data.heroTimestamp;
    const textW = ctx.measureText(tsText).width;
    const tickW = 36;
    const tickGap = 18;
    ctx.fillStyle = "rgba(250, 204, 21, 0.52)";
    ctx.fillRect(width / 2 - textW / 2 - tickGap - tickW, tsY - 1, tickW, 2);
    ctx.fillRect(width / 2 + textW / 2 + tickGap, tsY - 1, tickW, 2);
    ctx.fillStyle = "#FEF08A";
    ctx.fillText(tsText, width / 2, tsY);
    ctx.restore();
  }
  const drawGroupHeader = (gy, title, enterFrame, isActive, rightHint) => {
    if (localF < enterFrame) return;
    const p = easeOutCubic(clamp((localF - enterFrame) / 12, 0, 1));
    ctx.save();
    ctx.globalAlpha = p;
    ctx.translate(0, lerp(12, 0, p));
    ctx.fillStyle = isActive ? "#FACC15" : "rgba(250, 204, 21, 0.65)";
    roundRect(ctx, xLeft, gy + 11, 8, 16, 4);
    ctx.fill();
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.font = `800 26px ${FONT}`;
    ctx.fillStyle = isActive ? "#FEF08A" : "#CBD5E1";
    ctx.fillText(title, xLeft + 18, gy + 19);
    const titleW = ctx.measureText(title).width;
    const ruleStart = xLeft + 18 + titleW + 18;
    let ruleEnd = xLeft + fullW;
    if (rightHint) {
      ctx.font = `600 20px ${FONT}`;
      ctx.textAlign = "right";
      ctx.fillStyle = "#94A3B8";
      ctx.fillText(rightHint, xLeft + fullW, gy + 19);
      ruleEnd = xLeft + fullW - ctx.measureText(rightHint).width - 16;
    }
    if (ruleEnd > ruleStart + 16) {
      ctx.fillStyle = isActive ? "rgba(250, 204, 21, 0.34)" : "rgba(255, 255, 255, 0.12)";
      ctx.fillRect(ruleStart, gy + 18, ruleEnd - ruleStart, 1.5);
    }
    ctx.restore();
  };
  const drawPctTile = (opts) => {
    const {
      tx,
      ty,
      tw,
      th,
      name,
      changePct,
      pendingLabel,
      enterFrame,
      slideFrom,
      activeGlow,
      anomalyBadge = false,
      horizontalCompact = false
    } = opts;
    if (localF < enterFrame) return;
    const p = getCardEnterProgress(localF, enterFrame, 15);
    const e = easeOutCubic(p);
    ctx.save();
    ctx.globalAlpha = clamp(p * 1.5, 0, 1);
    const dx = slideFrom === "left" ? lerp(-24, 0, e) : slideFrom === "right" ? lerp(24, 0, e) : 0;
    const dy = slideFrom === "up" ? lerp(22, 0, e) : 0;
    ctx.translate(dx, dy);
    const isPending = Boolean(pendingLabel && pendingLabel.trim().length > 0);
    const isUp = changePct >= 0;
    const isBigMove = !isPending && Math.abs(changePct) >= thresholdPct;
    const accentRgb = isPending ? "148, 163, 184" : isUp ? "239, 68, 68" : "16, 185, 129";
    const pctColor = isPending ? "#94A3B8" : isUp ? "#F87171" : "#34D399";
    if (activeGlow || anomalyBadge) {
      ctx.shadowColor = anomalyBadge ? "rgba(250, 204, 21, 0.24)" : isBigMove ? `rgba(${accentRgb}, 0.22)` : "rgba(255, 255, 255, 0.08)";
      ctx.shadowBlur = 22;
    }
    const bg = ctx.createLinearGradient(tx, ty, tx, ty + th);
    bg.addColorStop(0, activeGlow ? "#111622" : "#0B0F19");
    bg.addColorStop(1, "#06080F");
    ctx.fillStyle = bg;
    roundRect(ctx, tx, ty, tw, th, 16);
    ctx.fill();
    ctx.shadowBlur = 0;
    if (!isPending) {
      const wash = ctx.createLinearGradient(tx, ty, tx + tw, ty + th);
      wash.addColorStop(0, "rgba(0, 0, 0, 0)");
      wash.addColorStop(1, `rgba(${accentRgb}, ${isBigMove ? 0.16 : 0.08})`);
      ctx.fillStyle = wash;
      roundRect(ctx, tx, ty, tw, th, 16);
      ctx.fill();
    }
    ctx.strokeStyle = anomalyBadge ? "rgba(250, 204, 21, 0.68)" : activeGlow ? `rgba(${accentRgb}, 0.48)` : "rgba(255, 255, 255, 0.13)";
    ctx.lineWidth = anomalyBadge || activeGlow ? 1.8 : 1.2;
    ctx.stroke();
    ctx.fillStyle = anomalyBadge ? "#FACC15" : isPending ? "#475569" : isUp ? "#EF4444" : "#10B981";
    roundRect(ctx, tx + 3, ty + 20, 5, th - 40, 2.5);
    ctx.fill();
    const rim = ctx.createLinearGradient(tx + 20, ty, tx + tw - 20, ty);
    rim.addColorStop(0, "rgba(255,255,255,0)");
    rim.addColorStop(0.5, anomalyBadge ? "rgba(250, 204, 21, 0.45)" : "rgba(255,255,255,0.18)");
    rim.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = rim;
    ctx.fillRect(tx + 20, ty + 1, tw - 40, 1.5);
    const sign = isUp ? "+" : "";
    const pctText = isPending ? pendingLabel : `${sign}${changePct.toFixed(2)}%`;
    if (horizontalCompact) {
      let cursorX = tx + 26;
      if (anomalyBadge) {
        const bw = 66;
        const bh = 32;
        const by = ty + (th - bh) / 2;
        ctx.fillStyle = "#FACC15";
        roundRect(ctx, cursorX, by, bw, bh, 7);
        ctx.fill();
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.font = `900 20px ${FONT}`;
        ctx.fillStyle = "#090D16";
        ctx.fillText("\u5F02\u52A8", cursorX + bw / 2, by + bh / 2 + 1);
        cursorX += bw + 16;
      }
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.font = `800 34px ${FONT}`;
      ctx.fillStyle = "#F8FAFC";
      ctx.fillText(name, cursorX, ty + th / 2 + 1, tw * 0.46);
      ctx.textAlign = "right";
      ctx.textBaseline = "middle";
      ctx.font = `900 54px ${MONO}`;
      ctx.fillStyle = pctColor;
      ctx.fillText(pctText, tx + tw - 102, ty + th / 2 + 2);
      if (!isPending) {
        drawAnimatedTrendArrow(
          ctx,
          tx + tw - 54,
          ty + th / 2,
          isUp,
          localF,
          enterFrame * 0.03 + 0.17,
          62
        );
      }
    } else {
      let titleX = tx + 26;
      const titleY = ty + 40;
      if (anomalyBadge) {
        const bw = 58;
        const bh = 28;
        ctx.fillStyle = "#FACC15";
        roundRect(ctx, titleX, titleY - bh / 2, bw, bh, 6);
        ctx.fill();
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.font = `900 18px ${FONT}`;
        ctx.fillStyle = "#090D16";
        ctx.fillText("\u5F02\u52A8", titleX + bw / 2, titleY + 1);
        titleX += bw + 10;
      }
      const rightArrowReserve = isPending ? 24 : 112;
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.font = `800 30px ${FONT}`;
      ctx.fillStyle = "#E2E8F0";
      ctx.fillText(name, titleX, titleY, tw - (titleX - tx) - rightArrowReserve);
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.font = isPending ? `800 44px ${FONT}` : `900 58px ${MONO}`;
      ctx.fillStyle = pctColor;
      ctx.fillText(pctText, tx + 26, ty + th * 0.68, tw - 26 - rightArrowReserve);
      if (!isPending) {
        drawAnimatedTrendArrow(
          ctx,
          tx + tw - 58,
          ty + th * 0.52,
          isUp,
          localF,
          (tx * 17e-4 + ty * 11e-4) % 1,
          74
        );
      }
    }
    ctx.restore();
  };
  const drawAnimatedTrendArrow = (c, cx, cy, isUp, f, phaseSeed, boxSize) => {
    const dir = isUp ? -1 : 1;
    const half = boxSize / 2;
    const rgb = isUp ? "239, 68, 68" : "16, 185, 129";
    const brightColor = isUp ? "#FF5A5F" : "#34D399";
    const coreColor = isUp ? "#FCA5A5" : "#A7F3D0";
    const pulse = 0.5 + 0.5 * Math.sin(f * 0.22 + phaseSeed * Math.PI * 2);
    c.save();
    const boxBg = c.createLinearGradient(cx, cy - half, cx, cy + half);
    if (isUp) {
      boxBg.addColorStop(0, `rgba(${rgb}, ${0.22 + pulse * 0.1})`);
      boxBg.addColorStop(1, `rgba(${rgb}, 0.06)`);
    } else {
      boxBg.addColorStop(0, `rgba(${rgb}, 0.06)`);
      boxBg.addColorStop(1, `rgba(${rgb}, ${0.22 + pulse * 0.1})`);
    }
    c.fillStyle = boxBg;
    roundRect(c, cx - half, cy - half, boxSize, boxSize, Math.round(boxSize * 0.24));
    c.fill();
    c.strokeStyle = `rgba(${rgb}, ${0.34 + pulse * 0.26})`;
    c.lineWidth = 1.6;
    c.stroke();
    c.save();
    roundRect(c, cx - half + 2, cy - half + 2, boxSize - 4, boxSize - 4, Math.round(boxSize * 0.22));
    c.clip();
    for (let k = 0; k < 2; k++) {
      const flow = (f * 0.042 + phaseSeed + k * 0.5) % 1;
      const travelY = lerp(-dir * (half + 12), dir * (half + 12), flow);
      const chevronAlpha = Math.sin(flow * Math.PI) * 0.42;
      const cw = boxSize * 0.25;
      const ch = boxSize * 0.13;
      c.strokeStyle = `rgba(${rgb}, ${chevronAlpha})`;
      c.lineWidth = 3.2;
      c.lineCap = "round";
      c.lineJoin = "round";
      c.beginPath();
      c.moveTo(cx - cw, cy + travelY - dir * ch);
      c.lineTo(cx, cy + travelY + dir * ch);
      c.lineTo(cx + cw, cy + travelY - dir * ch);
      c.stroke();
    }
    const surgeWave = Math.sin(f * 0.22 + phaseSeed * Math.PI * 2);
    const arrowOffsetY = dir * surgeWave * (boxSize * 0.1);
    const ay = cy + arrowOffsetY;
    const stemHalf = boxSize * 0.22;
    const headW = boxSize * 0.24;
    const headH = boxSize * 0.2;
    c.shadowColor = `rgba(${rgb}, ${0.55 + pulse * 0.35})`;
    c.shadowBlur = 14;
    const shaftGrad = c.createLinearGradient(
      cx,
      ay - dir * stemHalf,
      cx,
      ay + dir * stemHalf
    );
    shaftGrad.addColorStop(0, `rgba(${rgb}, 0.28)`);
    shaftGrad.addColorStop(0.55, brightColor);
    shaftGrad.addColorStop(1, coreColor);
    c.strokeStyle = shaftGrad;
    c.lineWidth = Math.max(4.5, boxSize * 0.082);
    c.lineCap = "round";
    c.beginPath();
    c.moveTo(cx, ay - dir * stemHalf);
    c.lineTo(cx, ay + dir * (stemHalf - 3));
    c.stroke();
    c.strokeStyle = brightColor;
    c.lineWidth = Math.max(5.2, boxSize * 0.09);
    c.lineJoin = "round";
    c.lineCap = "round";
    c.beginPath();
    c.moveTo(cx - headW, ay + dir * (stemHalf - headH));
    c.lineTo(cx, ay + dir * (stemHalf + 2));
    c.lineTo(cx + headW, ay + dir * (stemHalf - headH));
    c.stroke();
    c.shadowBlur = 0;
    c.strokeStyle = coreColor;
    c.lineWidth = 2;
    c.beginPath();
    c.moveTo(cx - headW * 0.55, ay + dir * (stemHalf - headH * 0.55));
    c.lineTo(cx, ay + dir * (stemHalf + 1));
    c.lineTo(cx + headW * 0.55, ay + dir * (stemHalf - headH * 0.55));
    c.stroke();
    c.restore();
    c.restore();
  };
  drawGroupHeader(usY, "\u7F8E\u80A1\u9694\u591C", timing.usStart, activeStage === 0);
  drawPctTile({
    tx: xLeft,
    ty: usY + labelH,
    tw: colW,
    th: idxCardH,
    name: data.usIndices[0].name,
    changePct: data.usIndices[0].changePct,
    pendingLabel: data.usIndices[0].pendingLabel,
    enterFrame: timing.usStart,
    slideFrom: "left",
    activeGlow: activeStage === 0
  });
  drawPctTile({
    tx: xRight,
    ty: usY + labelH,
    tw: colW,
    th: idxCardH,
    name: data.usIndices[1].name,
    changePct: data.usIndices[1].changePct,
    pendingLabel: data.usIndices[1].pendingLabel,
    enterFrame: timing.usStart + 4,
    slideFrom: "right",
    activeGlow: activeStage === 0
  });
  drawGroupHeader(asiaY, "\u4E9A\u592A\u65E9\u76D8", timing.asiaStart, activeStage === 1);
  drawPctTile({
    tx: xLeft,
    ty: asiaY + labelH,
    tw: colW,
    th: idxCardH,
    name: data.asiaIndices[0].name,
    changePct: data.asiaIndices[0].changePct,
    pendingLabel: data.asiaIndices[0].pendingLabel,
    enterFrame: timing.asiaStart,
    slideFrom: "left",
    activeGlow: activeStage === 1
  });
  drawPctTile({
    tx: xRight,
    ty: asiaY + labelH,
    tw: colW,
    th: idxCardH,
    name: data.asiaIndices[1].name,
    changePct: data.asiaIndices[1].changePct,
    pendingLabel: data.asiaIndices[1].pendingLabel,
    enterFrame: timing.asiaStart + 4,
    slideFrom: "right",
    activeGlow: activeStage === 1
  });
  drawGroupHeader(
    comY,
    "\u5927\u5B97\u5546\u54C1",
    timing.commodityStart,
    activeStage === 2,
    extraAnomalies.length > 0 ? "\u542B\u5F02\u52A8\u54C1\u79CD" : void 0
  );
  baselineCommodities.forEach((item, idx) => {
    const isAlsoAnomaly = Math.abs(item.changePct) >= thresholdPct;
    drawPctTile({
      tx: idx === 0 ? xLeft : xRight,
      ty: comY + labelH,
      tw: colW,
      th: comCardH,
      name: item.name,
      changePct: item.changePct,
      enterFrame: timing.commodityStart + idx * 4,
      slideFrom: idx === 0 ? "left" : "right",
      activeGlow: activeStage === 2,
      anomalyBadge: isAlsoAnomaly
    });
  });
  if (extraAnomalies.length === 1) {
    drawPctTile({
      tx: xLeft,
      ty: comY + labelH + comCardH + anomalyGap,
      tw: fullW,
      th: anomalyRowH,
      name: extraAnomalies[0].name,
      changePct: extraAnomalies[0].changePct,
      enterFrame: timing.commodityStart + 8,
      slideFrom: "up",
      activeGlow: activeStage === 2,
      anomalyBadge: true,
      horizontalCompact: true
    });
  } else if (extraAnomalies.length >= 2) {
    extraAnomalies.forEach((item, idx) => {
      drawPctTile({
        tx: idx === 0 ? xLeft : xRight,
        ty: comY + labelH + comCardH + anomalyGap,
        tw: colW,
        th: anomalyRowH,
        name: item.name,
        changePct: item.changePct,
        enterFrame: timing.commodityStart + 8 + idx * 4,
        slideFrom: idx === 0 ? "left" : "right",
        activeGlow: activeStage === 2,
        anomalyBadge: true
      });
    });
  }
  drawGroupHeader(a50Y, "A\u80A1\u98CE\u5411\u6807", timing.a50Start, activeStage === 3);
  if (localF >= timing.a50Start) {
    const p = getCardEnterProgress(localF, timing.a50Start, 16);
    const e = easeOutCubic(p);
    const tx = xLeft;
    const ty = a50Y + labelH;
    const tw = fullW;
    const th = a50CardH;
    const a50Pct = data.a50Hero.changePct;
    const isUp = a50Pct >= 0;
    const pctColor = a50Pct === 0 ? "#FACC15" : isUp ? "#F87171" : "#34D399";
    const sign = isUp ? "+" : "";
    ctx.save();
    ctx.globalAlpha = clamp(p * 1.5, 0, 1);
    ctx.translate(0, lerp(28, 0, e));
    if (activeStage === 3) {
      ctx.shadowColor = "rgba(250, 204, 21, 0.24)";
      ctx.shadowBlur = 26;
    }
    const heroBg = ctx.createLinearGradient(tx, ty, tx + tw, ty + th);
    heroBg.addColorStop(0, "#131620");
    heroBg.addColorStop(1, "#080A10");
    ctx.fillStyle = heroBg;
    roundRect(ctx, tx, ty, tw, th, 18);
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.strokeStyle = activeStage === 3 ? "#FACC15" : "rgba(250, 204, 21, 0.42)";
    ctx.lineWidth = activeStage === 3 ? 2.2 : 1.5;
    ctx.stroke();
    const topRim = ctx.createLinearGradient(tx + 24, ty, tx + tw - 24, ty);
    topRim.addColorStop(0, "rgba(250, 204, 21, 0)");
    topRim.addColorStop(0.5, "rgba(250, 204, 21, 0.65)");
    topRim.addColorStop(1, "rgba(250, 204, 21, 0)");
    ctx.fillStyle = topRim;
    ctx.fillRect(tx + 24, ty + 1, tw - 48, 2);
    ctx.fillStyle = "#FACC15";
    roundRect(ctx, tx + 3, ty + 22, 6, th - 44, 3);
    ctx.fill();
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.font = `900 38px ${FONT}`;
    ctx.fillStyle = "#FFFFFF";
    ctx.fillText(data.a50Hero.name, tx + 32, ty + th * 0.39);
    ctx.font = `600 22px ${MONO}, ${FONT}`;
    ctx.fillStyle = "#94A3B8";
    ctx.fillText("SGX \u5BCC\u65F6A50\u671F\u6307 \xB7 \u5B9E\u65F6\u6DA8\u8DCC\u5E45", tx + 32, ty + th * 0.71);
    ctx.textAlign = "right";
    ctx.textBaseline = "middle";
    ctx.font = `900 68px ${MONO}`;
    ctx.fillStyle = pctColor;
    ctx.fillText(`${sign}${a50Pct.toFixed(2)}%`, tx + tw - 120, ty + th * 0.52);
    drawAnimatedTrendArrow(
      ctx,
      tx + tw - 62,
      ty + th * 0.5,
      isUp,
      localF,
      0.42,
      80
    );
    ctx.restore();
  }
}
function renderMarketChronoBoardScene(rc, data) {
  if (data.boardLayout === "centered_compact_pct" || data.hideIntradayCharts) {
    renderCenteredCompactPctBoard(rc, data);
    return;
  }
  const { ctx, frame, localFrame: localF, timeline, episode } = rc;
  const { width, height, totalFrames } = timeline;
  const timing = resolveMarketBoardTiming(data.timing);
  const isLight = data.theme === "light";
  const minimalHeader = Boolean(data.minimalHeader || data.centeredHeroTitle);
  const safeInset = Boolean(data.safeInset);
  const polished = Boolean(data.polished || safeInset);
  ctx.fillStyle = isLight ? "#FFFFFF" : minimalHeader || safeInset ? "#000000" : "#090D14";
  ctx.fillRect(0, 0, width, height);
  ctx.strokeStyle = isLight ? "rgba(15, 23, 42, 0.035)" : "rgba(255, 255, 255, 0.026)";
  ctx.lineWidth = 1;
  for (let gx = 0; gx <= width; gx += 60) {
    ctx.beginPath();
    ctx.moveTo(gx, 0);
    ctx.lineTo(gx, height);
    ctx.stroke();
  }
  for (let gy = 0; gy <= height; gy += 60) {
    ctx.beginPath();
    ctx.moveTo(0, gy);
    ctx.lineTo(width, gy);
    ctx.stroke();
  }
  if (safeInset) {
    const activeStage = localF >= timing.a50Start ? 3 : localF >= timing.commodityStart ? 2 : localF >= timing.asiaStart ? 1 : 0;
    const spotYTargets = [367, 750, 1073, 1455];
    const spotColors = [
      "rgba(56, 189, 248, 0.12)",
      "rgba(52, 211, 153, 0.12)",
      "rgba(245, 158, 11, 0.12)",
      "rgba(251, 191, 36, 0.16)"
    ];
    const spotY = spotYTargets[activeStage];
    const aura = ctx.createRadialGradient(width / 2, spotY, 40, width / 2, spotY, 560);
    aura.addColorStop(0, spotColors[activeStage]);
    aura.addColorStop(1, "rgba(0, 0, 0, 0)");
    ctx.fillStyle = aura;
    ctx.fillRect(0, 0, width, height);
    const padX = data.safeMarginX ?? 36;
    const fullW2 = width - padX * 2;
    const gap2 = 16;
    const colW2 = (fullW2 - gap2) / 2;
    const xLeft2 = padX;
    const xRight2 = padX + colW2 + gap2;
    const progress = clamp(frame / Math.max(1, totalFrames - 1), 0, 1);
    ctx.fillStyle = "rgba(255, 255, 255, 0.16)";
    ctx.fillRect(0, 8, width, 5);
    ctx.fillStyle = "#FACC15";
    ctx.fillRect(0, 8, Math.max(12, width * progress), 5);
    const heroTitle = data.centeredHeroTitle ?? episode.title;
    const ribbonW = Math.min(890, fullW2 - 20);
    if (data.heroTimestamp) {
      drawAnimatedBrushHeroTitle(ctx, width, heroTitle, localF, false, 70, 66, ribbonW);
      const tsAlpha = easeOutCubic(clamp((localF - 4) / 10, 0, 1));
      ctx.save();
      ctx.globalAlpha = tsAlpha;
      ctx.font = `800 23px ${MONO}, ${FONT}`;
      const tsText = data.heroTimestamp;
      const textW = ctx.measureText(tsText).width;
      const pillW = Math.min(fullW2 - 24, textW + 52);
      const pillH = 36;
      const pillX = (width - pillW) * 0.5;
      const pillY = 114;
      ctx.fillStyle = "rgba(7, 10, 18, 0.94)";
      roundRect(ctx, pillX, pillY, pillW, pillH, 18);
      ctx.fill();
      ctx.strokeStyle = "rgba(250, 204, 21, 0.52)";
      ctx.lineWidth = 1.4;
      ctx.stroke();
      ctx.fillStyle = "#FACC15";
      ctx.beginPath();
      ctx.arc(pillX + 20, pillY + pillH * 0.5, 4.8, 0, Math.PI * 2);
      ctx.fill();
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillStyle = "#FEF08A";
      ctx.fillText(tsText, pillX + 34, pillY + pillH * 0.5 + 1);
      ctx.restore();
    } else {
      drawAnimatedBrushHeroTitle(ctx, width, heroTitle, localF, false, 104, 76, ribbonW);
    }
    const showAxisBounds = Boolean(data.showAxisBounds);
    const hideAvgLine = Boolean(data.hideAvgLine);
    const usActive = activeStage === 0;
    drawCleanIndexCard(ctx, xLeft2, 158, colW2, 182, data.usIndices[0], localF, timing.usStart, "left", {
      light: false,
      polished: true,
      activeGlow: usActive,
      showAxisBounds,
      hideAvgLine
    });
    drawCleanIndexCard(ctx, xRight2, 158, colW2, 182, data.usIndices[1], localF, timing.usStart + 4, "right", {
      light: false,
      polished: true,
      activeGlow: usActive,
      showAxisBounds,
      hideAvgLine
    });
    drawTypewriterSummaryStrip(
      ctx,
      xLeft2,
      350,
      fullW2,
      186,
      "#FBBF24",
      data.usHeadline,
      data.usReason,
      localF,
      timing.usStart + 4,
      timing.usStart + 4,
      timing.usStart + 4,
      40,
      35,
      void 0,
      false,
      true,
      usActive,
      true,
      50
    );
    const asiaActive = activeStage === 1;
    drawCleanIndexCard(ctx, xLeft2, 550, colW2, 182, data.asiaIndices[0], localF, timing.asiaStart, "left", {
      light: false,
      polished: true,
      activeGlow: asiaActive,
      showAxisBounds,
      hideAvgLine
    });
    drawCleanIndexCard(ctx, xRight2, 550, colW2, 182, data.asiaIndices[1], localF, timing.asiaStart + 4, "right", {
      light: false,
      polished: true,
      activeGlow: asiaActive,
      showAxisBounds,
      hideAvgLine
    });
    drawTypewriterSummaryStrip(
      ctx,
      xLeft2,
      742,
      fullW2,
      186,
      "#34D399",
      data.asiaHeadline,
      data.asiaReason,
      localF,
      timing.asiaStart + 4,
      timing.asiaStart + 4,
      timing.asiaStart + 4,
      40,
      35,
      void 0,
      false,
      true,
      asiaActive,
      true,
      50
    );
    const comActive = activeStage === 2;
    const thresholdPct2 = data.anomalyThresholdPct ?? 2.5;
    if (data.commodityDisplayMode === "baseline_plus_anomalies") {
      drawBaselinePlusAnomaliesCommodityCard(
        ctx,
        xLeft2,
        942,
        fullW2,
        362,
        data,
        thresholdPct2,
        localF,
        timing.commodityStart,
        comActive
      );
    } else {
      const anomalies2 = selectAnomalousCommodities(data.commodityWatchlist, thresholdPct2);
      const anomCharts2 = anomalies2.map((a) => data.commodityCharts[a.id]).filter((c) => Boolean(c));
      if (anomCharts2.length >= 2) {
        drawCleanIndexCard(ctx, xLeft2, 942, colW2, 362, anomCharts2[0], localF, timing.commodityStart, "left", {
          light: false,
          polished: true,
          activeGlow: comActive,
          showAxisBounds,
          hideAvgLine
        });
        drawCleanIndexCard(ctx, xRight2, 942, colW2, 362, anomCharts2[1], localF, timing.commodityStart + 4, "right", {
          light: false,
          polished: true,
          activeGlow: comActive,
          showAxisBounds,
          hideAvgLine
        });
      } else if (anomCharts2.length === 1) {
        drawCleanIndexCard(ctx, xLeft2, 942, fullW2, 362, anomCharts2[0], localF, timing.commodityStart, "up", {
          light: false,
          polished: true,
          activeGlow: comActive,
          showAxisBounds,
          hideAvgLine
        });
      } else {
        drawCompactPolishedCommodityCard(
          ctx,
          xLeft2,
          942,
          fullW2,
          362,
          data,
          thresholdPct2,
          localF,
          timing.commodityStart,
          comActive
        );
      }
    }
    drawCleanIndexCard(ctx, xLeft2, 1318, fullW2, 468, data.a50Hero, localF, timing.a50Start, "bottom", {
      accentColorOverride: "#FBBF24",
      heroShapeNote: data.a50Hero.intradayShapeNote,
      heroInstantReveal: true,
      light: false,
      polished: true,
      activeGlow: activeStage === 3,
      showAxisBounds,
      hideAvgLine
    });
    return;
  }
  if (minimalHeader) {
    const progress = clamp(frame / Math.max(1, totalFrames - 1), 0, 1);
    ctx.fillStyle = isLight ? "rgba(15, 23, 42, 0.08)" : "rgba(255, 255, 255, 0.14)";
    ctx.fillRect(56, 18, width - 112, 4);
    ctx.fillStyle = isLight ? "#C8342A" : "#FACC15";
    ctx.fillRect(56, 18, Math.max(12, (width - 112) * progress), 4);
    const heroTitle = data.centeredHeroTitle ?? episode.title;
    drawAnimatedBrushHeroTitle(ctx, width, heroTitle, localF, isLight);
  } else {
    drawHeaderProgress(ctx, {
      frame,
      totalFrames,
      width,
      seriesTitle: episode.seriesTitle,
      tag: data.headerTag ?? "MARKETS \xB7 \u6DA8\u8DCC\u5E45\u4E0E\u5168\u5929\u5206\u65F6",
      dark: !isLight
    });
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    ctx.font = `700 24px ${MONO}, ${FONT}`;
    ctx.fillStyle = isLight ? "#475569" : "#94A3B8";
    ctx.fillText(data.sectionLabel, 40, 112);
  }
  const colW = 488;
  const gap = 24;
  const xLeft = 40;
  const xRight = 40 + colW + gap;
  const fullW = width - 80;
  const yShift = minimalHeader ? 12 : 0;
  const usStripAccent = isLight ? "#B45309" : "#FBBF24";
  const asiaStripAccent = isLight ? "#047857" : "#34D399";
  const comStripAccent = isLight ? "#C2410C" : "#F59E0B";
  const a50Accent = isLight ? "#B45309" : "#FBBF24";
  drawCleanIndexCard(
    ctx,
    xLeft,
    148 + yShift,
    colW,
    260 - (minimalHeader ? 6 : 0),
    data.usIndices[0],
    localF,
    timing.usStart,
    "left",
    { light: isLight, polished }
  );
  drawCleanIndexCard(
    ctx,
    xRight,
    148 + yShift,
    colW,
    260 - (minimalHeader ? 6 : 0),
    data.usIndices[1],
    localF,
    timing.usStart + 4,
    "right",
    { light: isLight, polished }
  );
  drawTypewriterSummaryStrip(
    ctx,
    xLeft,
    418 + (minimalHeader ? 6 : 0),
    fullW,
    minimalHeader ? 162 : 168,
    usStripAccent,
    data.usHeadline,
    data.usReason,
    localF,
    timing.usHeadlineFrame,
    timing.usTypeStart,
    timing.usTypeEnd,
    41,
    33,
    timing.asiaStart,
    isLight,
    polished
  );
  drawCleanIndexCard(
    ctx,
    xLeft,
    598,
    colW,
    248,
    data.asiaIndices[0],
    localF,
    timing.asiaStart,
    "left",
    { light: isLight, polished }
  );
  drawCleanIndexCard(
    ctx,
    xRight,
    598,
    colW,
    248,
    data.asiaIndices[1],
    localF,
    timing.asiaStart + 4,
    "right",
    { light: isLight, polished }
  );
  drawTypewriterSummaryStrip(
    ctx,
    xLeft,
    856,
    fullW,
    148,
    asiaStripAccent,
    data.asiaHeadline,
    data.asiaReason,
    localF,
    timing.asiaStart + 10,
    timing.asiaTypeStart,
    timing.asiaTypeEnd,
    39,
    32,
    void 0,
    isLight,
    polished
  );
  const thresholdPct = data.anomalyThresholdPct ?? 2.5;
  const anomalies = selectAnomalousCommodities(data.commodityWatchlist, thresholdPct);
  const anomCharts = anomalies.map((a) => data.commodityCharts[a.id]).filter((c) => Boolean(c));
  if (anomCharts.length >= 2) {
    drawCleanIndexCard(
      ctx,
      xLeft,
      1014,
      colW,
      240,
      anomCharts[0],
      localF,
      timing.commodityStart,
      "left",
      { light: isLight, polished }
    );
    drawCleanIndexCard(
      ctx,
      xRight,
      1014,
      colW,
      240,
      anomCharts[1],
      localF,
      timing.commodityStart + 4,
      "right",
      { light: isLight, polished }
    );
  } else if (anomCharts.length === 1) {
    drawCleanIndexCard(
      ctx,
      xLeft,
      1014,
      fullW,
      240,
      anomCharts[0],
      localF,
      timing.commodityStart,
      "up",
      { light: isLight, polished }
    );
  } else {
    drawCalmCommoditiesCard(
      ctx,
      xLeft,
      1014,
      fullW,
      240,
      data,
      thresholdPct,
      localF,
      timing.commodityStart,
      isLight,
      minimalHeader
    );
  }
  drawTypewriterSummaryStrip(
    ctx,
    xLeft,
    1264,
    fullW,
    148,
    comStripAccent,
    data.commodityHeadline,
    data.commodityReason,
    localF,
    timing.commodityStart + 10,
    timing.commodityTypeStart,
    timing.commodityTypeEnd,
    39,
    32,
    void 0,
    isLight,
    polished
  );
  drawCleanIndexCard(ctx, xLeft, 1420, fullW, 462, data.a50Hero, localF, timing.a50Start, "bottom", {
    accentColorOverride: a50Accent,
    heroShapeNote: data.a50Hero.intradayShapeNote,
    heroNoteStartFrame: timing.a50NoteStart,
    heroNoteEndFrame: timing.a50NoteEnd,
    light: isLight,
    polished
  });
}

// src/video/engine/scenes/MarketChronoBoardV2Scene.ts
function renderMarketChronoBoardV2Scene(rc, data) {
  const { ctx, frame, timeline, style } = rc;
  const { width, height, totalFrames } = timeline;
  const { tokens, layout } = style;
  const styledData = {
    ...data,
    theme: tokens.mode,
    safeInset: data.safeInset ?? layout.safeInset.left >= 30
  };
  renderMarketChronoBoardScene(rc, styledData);
  ctx.save();
  if (tokens.backdropStyle === "paper_grain") {
    ctx.globalCompositeOperation = "multiply";
    ctx.fillStyle = tokens.canvasBg;
    ctx.fillRect(0, 0, width, height);
    ctx.globalCompositeOperation = "source-over";
  } else if (tokens.backdropStyle === "crimson_radar") {
    const edgeGrad = ctx.createRadialGradient(
      width * 0.5,
      height * 0.5,
      width * 0.25,
      width * 0.5,
      height * 0.5,
      height * 0.62
    );
    edgeGrad.addColorStop(0, "rgba(239, 68, 68, 0)");
    edgeGrad.addColorStop(1, "rgba(127, 29, 29, 0.26)");
    ctx.fillStyle = edgeGrad;
    ctx.fillRect(0, 0, width, height);
  } else if (tokens.backdropStyle === "radial_glow") {
    drawStyleBackdrop(ctx, 0, 0, style);
  }
  const padL = Math.max(12, Math.round(layout.safeInset.left * 0.45));
  const padT = Math.max(18, Math.round(layout.safeInset.top * 0.45));
  ctx.strokeStyle = tokens.borderStrong;
  ctx.lineWidth = 2;
  ctx.globalAlpha = 0.42;
  roundRect(ctx, padL, padT, width - padL * 2, height - padT * 2 - 20, tokens.cardRadius);
  ctx.stroke();
  ctx.globalAlpha = 1;
  const progress = clamp(frame / Math.max(1, totalFrames - 1), 0, 1);
  ctx.fillStyle = tokens.progressBg;
  ctx.fillRect(0, 8, width, 5);
  ctx.fillStyle = tokens.progressFill;
  ctx.fillRect(0, 8, Math.max(14, width * progress), 5);
  ctx.restore();
}

// src/video/engine/scenes/TextSummaryBoardScene.ts
var sheetCanvasCache = /* @__PURE__ */ new WeakMap();
var KINSOKU_NO_START = /* @__PURE__ */ new Set([
  "\uFF0C",
  "\u3002",
  "\uFF1B",
  "\uFF1A",
  "\u3001",
  "\uFF01",
  "\uFF1F",
  "\uFF09",
  "\u300B",
  "\u300D",
  "\u3011",
  "\u201D",
  "\u2019",
  ",",
  ".",
  ";",
  ":",
  "!",
  "?",
  ")"
]);
function wrapLinesKinsoku(ctx, text, maxWidth) {
  const rawLines = wrapLines(ctx, text, maxWidth);
  if (rawLines.length <= 1) return rawLines;
  const out = [...rawLines];
  for (let i = 1; i < out.length; i++) {
    while (out[i].length > 0 && KINSOKU_NO_START.has(out[i][0])) {
      const ch = out[i][0];
      if (ctx.measureText(out[i - 1] + ch).width <= maxWidth * 1.035) {
        out[i - 1] += ch;
        out[i] = out[i].slice(1);
      } else if (out[i - 1].length > 2) {
        const moved = out[i - 1][out[i - 1].length - 1];
        out[i - 1] = out[i - 1].slice(0, -1);
        out[i] = moved + out[i];
        break;
      } else {
        break;
      }
    }
  }
  return out.filter((l) => l.length > 0);
}
function splitPrefixedWrappedLines(wrappedLines, prefixLen, prefixColor, bodyColor, bodyBold = false, highlightAnomalies = false, anomalyThresholdPct = 2.5) {
  let consumed = 0;
  return wrappedLines.map((line) => {
    const lineLen = line.length;
    const rawSegs = [];
    if (consumed < prefixLen) {
      const prefixRemaining = prefixLen - consumed;
      const takePrefix = Math.min(prefixRemaining, lineLen);
      if (takePrefix > 0) {
        rawSegs.push({
          text: line.slice(0, takePrefix),
          color: prefixColor,
          bold: true
        });
      }
      if (takePrefix < lineLen) {
        rawSegs.push({
          text: line.slice(takePrefix),
          color: bodyColor,
          bold: bodyBold
        });
      }
    } else {
      rawSegs.push({
        text: line,
        color: bodyColor,
        bold: bodyBold
      });
    }
    consumed += lineLen;
    if (!highlightAnomalies) {
      return rawSegs;
    }
    const out = [];
    const pctRe = /([+-]?\d+(?:\.\d+)?%)/g;
    for (const seg of rawSegs) {
      if (seg.color === prefixColor && seg.bold && seg.text.endsWith("\uFF1A")) {
        out.push(seg);
        continue;
      }
      let last = 0;
      let m;
      pctRe.lastIndex = 0;
      while ((m = pctRe.exec(seg.text)) !== null) {
        const numVal = parseFloat(m[1].replace("%", ""));
        if (Number.isFinite(numVal) && Math.abs(numVal) >= anomalyThresholdPct) {
          if (m.index > last) {
            out.push({ ...seg, text: seg.text.slice(last, m.index) });
          }
          out.push({
            text: m[1],
            color: numVal >= 0 ? "#F87171" : "#34D399",
            bold: true,
            extraBold: true
          });
          last = m.index + m[1].length;
        }
      }
      if (last < seg.text.length) {
        out.push({ ...seg, text: seg.text.slice(last) });
      }
    }
    return out;
  });
}
function measureSingleSheetLayout(ctx, width, height, data) {
  const isMinimalWhiteGold = data.minimalStyle === "white_gold";
  const padX = data.safeMarginX ?? (isMinimalWhiteGold ? 82 : 34);
  const fullW = width - padX * 2;
  const hasNoteHeader = Boolean(data.noteHeader);
  const headerBlockH = hasNoteHeader ? isMinimalWhiteGold ? 106 : data.noteHeader?.subtitle ? 162 : 128 : 0;
  const safeTop = hasNoteHeader ? (isMinimalWhiteGold ? 74 : 46) + headerBlockH : isMinimalWhiteGold ? 80 : 58;
  const safeBottom = height - (isMinimalWhiteGold ? 132 : 112);
  const availableH = safeBottom - safeTop;
  const threshold = data.anomalyThresholdPct ?? 2.5;
  const maxBodyFS = isMinimalWhiteGold ? 48 : 39;
  const minBodyFS = isMinimalWhiteGold ? 28 : 24;
  for (let bodyFS = maxBodyFS; bodyFS >= minBodyFS; bodyFS--) {
    const lineH = Math.round(bodyFS * (isMinimalWhiteGold ? 1.5 : 1.46));
    const titleFS = bodyFS + (isMinimalWhiteGold ? 7 : 6);
    const titleH = titleFS + (isMinimalWhiteGold ? 22 : 16);
    const baseItemGap = isMinimalWhiteGold ? 18 : 13;
    const baseSectionGap = isMinimalWhiteGold ? 40 : 28;
    const measuredRaw = [];
    let minRequiredH = 0;
    data.sections.forEach((sec, secIdx) => {
      const rightReserve = hasNoteHeader || isMinimalWhiteGold || secIdx === 0 ? 0 : 28;
      const maxTextW = fullW - rightReserve;
      let contentOnlyH = titleH;
      let gapCount = 0;
      let extraPad = 0;
      const items = [];
      if (sec.rows && sec.rows.length > 0) {
        ctx.font = `700 ${bodyFS}px ${FONT}`;
        for (const r of sec.rows) {
          const prefix = `${r.label}\uFF1A`;
          const fullText = `${prefix}${r.text}`;
          const lines = hasNoteHeader || isMinimalWhiteGold ? wrapLinesKinsoku(ctx, fullText, maxTextW) : wrapLines(ctx, fullText, maxTextW);
          let prefixCol;
          let bodyCol;
          let bodyBold;
          if (isMinimalWhiteGold) {
            const isGold = r.tone === "gold" || r.tone === "warn";
            prefixCol = "#FACC15";
            bodyCol = isGold ? "#FEF08A" : "#FFFFFF";
            bodyBold = isGold;
          } else if (hasNoteHeader) {
            if (r.tone === "gold") {
              prefixCol = "#FACC15";
              bodyCol = "#FEF08A";
              bodyBold = true;
            } else if (r.tone === "warn") {
              prefixCol = "#F87171";
              bodyCol = "#FECACA";
              bodyBold = true;
            } else if (r.tone === "good") {
              prefixCol = "#34D399";
              bodyCol = "#D1FAE5";
              bodyBold = true;
            } else if (r.tone === "cyan") {
              prefixCol = "#38BDF8";
              bodyCol = "#FFFFFF";
              bodyBold = false;
            } else {
              prefixCol = "#CBD5E1";
              bodyCol = "#FFFFFF";
              bodyBold = false;
            }
          } else {
            const isFocus = r.tone === "gold" || r.tone === "warn";
            prefixCol = isFocus ? "#FDE047" : "#CBD5E1";
            bodyCol = isFocus ? "#FEF9C3" : "#FFFFFF";
            bodyBold = isFocus;
          }
          const segLines = splitPrefixedWrappedLines(
            lines,
            prefix.length,
            prefixCol,
            bodyCol,
            bodyBold,
            isMinimalWhiteGold ? false : Boolean(r.highlightAnomalies),
            threshold
          );
          const h = Math.max(1, lines.length) * lineH;
          items.push({ kind: "row", lines: segLines, height: h });
          contentOnlyH += h;
          gapCount++;
        }
      }
      if (sec.bullets && sec.bullets.length > 0) {
        const bulletIndent = isMinimalWhiteGold ? 30 : 26;
        ctx.font = `700 ${bodyFS}px ${FONT}`;
        for (const b of sec.bullets) {
          const lines = hasNoteHeader || isMinimalWhiteGold ? wrapLinesKinsoku(ctx, b.text, maxTextW - bulletIndent) : wrapLines(ctx, b.text, maxTextW - bulletIndent);
          const bulletCol = isMinimalWhiteGold ? b.tone === "gold" ? "#FEF08A" : "#FFFFFF" : hasNoteHeader ? b.tone === "gold" ? "#FEF08A" : b.tone === "warn" ? "#FECACA" : b.tone === "good" ? "#D1FAE5" : "#FFFFFF" : "#FFFFFF";
          const segLines = lines.map((l) => [
            {
              text: l,
              color: bulletCol,
              bold: isMinimalWhiteGold ? b.tone === "gold" : hasNoteHeader && (b.tone === "gold" || b.tone === "warn" || b.tone === "good")
            }
          ]);
          const h = Math.max(1, lines.length) * lineH;
          items.push({ kind: "bullet", lines: segLines, height: h });
          contentOnlyH += h;
          gapCount++;
        }
      }
      if (sec.analysis) {
        if (isMinimalWhiteGold) {
          const paragraphs = sec.analysis.text.split("\n").map((p) => p.trim()).filter((p) => p.length > 0);
          ctx.font = `700 ${bodyFS}px ${FONT}`;
          paragraphs.forEach((para, pIdx) => {
            const fullText = pIdx === 0 && sec.analysis?.label ? `${sec.analysis.label}\uFF1A${para}` : para;
            const lines = wrapLinesKinsoku(ctx, fullText, maxTextW);
            const segLines = lines.map((l) => [
              {
                text: l,
                color: "#FFFFFF",
                bold: false
              }
            ]);
            const h = Math.max(1, lines.length) * lineH;
            items.push({ kind: "analysis", lines: segLines, height: h });
            contentOnlyH += h;
            gapCount++;
          });
        } else {
          const prefix = sec.analysis.label ? `${sec.analysis.label}\uFF1A` : "";
          const fullText = `${prefix}${sec.analysis.text}`;
          ctx.font = `800 ${bodyFS}px ${FONT}`;
          const lines = hasNoteHeader ? wrapLinesKinsoku(ctx, fullText, maxTextW - 22) : wrapLines(ctx, fullText, maxTextW - 18);
          const segLines = splitPrefixedWrappedLines(
            lines,
            prefix.length,
            "#FACC15",
            "#FEF08A",
            true
          );
          const h = Math.max(1, lines.length) * lineH;
          items.push({ kind: "analysis", lines: segLines, height: h });
          contentOnlyH += h;
          extraPad += 6;
          gapCount++;
        }
      }
      const effectiveGaps = Math.max(0, gapCount - 1);
      const secBaseH = contentOnlyH + extraPad + effectiveGaps * baseItemGap;
      measuredRaw.push({
        title: isMinimalWhiteGold ? sec.title : `${sec.title}\uFF1A`,
        titleColor: isMinimalWhiteGold ? "#FACC15" : hasNoteHeader && sec.accentColor ? sec.accentColor : "#FACC15",
        items,
        gapCount: effectiveGaps,
        extraPad,
        baseContentH: secBaseH
      });
      minRequiredH += secBaseH + (secIdx < data.sections.length - 1 ? baseSectionGap : 0);
    });
    if (minRequiredH <= availableH || bodyFS === minBodyFS) {
      const spare = Math.max(0, availableH - minRequiredH);
      const totalItemGaps = measuredRaw.reduce((acc, s) => acc + s.gapCount, 0);
      const numSecGaps = Math.max(1, measuredRaw.length - 1);
      const bonusPerItem = totalItemGaps > 0 ? Math.min(8, Math.floor(spare * 0.55 / totalItemGaps)) : 0;
      const usedByItems = bonusPerItem * totalItemGaps;
      const remainingForSections = Math.max(0, spare - usedByItems);
      const bonusPerSec = Math.min(34, Math.floor(remainingForSections * 0.72 / numSecGaps));
      const usedBySecs = bonusPerSec * numSecGaps;
      const topOffset = Math.min(36, Math.floor((spare - usedByItems - usedBySecs) * 0.45));
      const finalItemGap = baseItemGap + bonusPerItem;
      const finalSecGap = baseSectionGap + bonusPerSec;
      let cursorY = safeTop + topOffset;
      const positioned = measuredRaw.map((raw) => {
        let itemY = titleH;
        const laidOutItems = raw.items.map((it) => {
          const pad = it.kind === "analysis" && !isMinimalWhiteGold ? 6 : 0;
          const yOffset = itemY + pad;
          itemY += it.height + pad + finalItemGap;
          return {
            kind: it.kind,
            lines: it.lines,
            yOffset,
            height: it.height
          };
        });
        const totalH = Math.max(titleH, itemY - finalItemGap);
        const outSec = {
          title: raw.title,
          titleColor: raw.titleColor,
          items: laidOutItems,
          totalH,
          y: cursorY
        };
        cursorY += totalH + finalSecGap;
        return outSec;
      });
      return {
        bodyFS,
        titleFS,
        lineH,
        padX,
        startY: safeTop + topOffset,
        headerBlockH,
        sectionGap: finalSecGap,
        sections: positioned
      };
    }
  }
  return {
    bodyFS: 30,
    titleFS: 36,
    lineH: 44,
    padX: 34,
    startY: 58,
    headerBlockH: 0,
    sectionGap: 28,
    sections: []
  };
}
function drawStaticSummarySheet(ctx, width, height, data) {
  ctx.fillStyle = "#000000";
  ctx.fillRect(0, 0, width, height);
  const plan = measureSingleSheetLayout(ctx, width, height, data);
  const fullW = width - plan.padX * 2;
  const hasNoteHeader = Boolean(data.noteHeader);
  const isMinimalWhiteGold = data.minimalStyle === "white_gold";
  if (data.noteHeader) {
    const nh = data.noteHeader;
    if (isMinimalWhiteGold) {
      const topY = 74;
      ctx.textAlign = "left";
      ctx.textBaseline = "top";
      ctx.font = `900 54px ${FONT}`;
      ctx.fillStyle = "#FFFFFF";
      ctx.fillText(nh.title, plan.padX, topY, fullW);
      const lineY = topY + 78;
      ctx.fillStyle = "#FACC15";
      ctx.fillRect(plan.padX, lineY, 120, 4);
      ctx.fillStyle = "rgba(255, 255, 255, 0.16)";
      ctx.fillRect(plan.padX + 128, lineY + 1.5, Math.max(0, fullW - 128), 1.5);
    } else {
      const accent = nh.accentColor || "#FACC15";
      const topY = 44;
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.font = `800 22px ${FONT}`;
      const tagW = Math.min(fullW, ctx.measureText(nh.tag).width + 32);
      ctx.fillStyle = `${accent}24`;
      roundRect(ctx, plan.padX, topY, tagW, 36, 8);
      ctx.fill();
      ctx.strokeStyle = `${accent}88`;
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.fillStyle = accent;
      ctx.fillText(nh.tag, plan.padX + 16, topY + 19);
      ctx.textBaseline = "top";
      ctx.font = `900 46px ${FONT}`;
      ctx.fillStyle = "#FFFFFF";
      ctx.fillText(nh.title, plan.padX, topY + 46, fullW);
      let lineY = topY + 104;
      if (nh.subtitle) {
        ctx.font = `700 25px ${FONT}`;
        ctx.fillStyle = "#94A3B8";
        ctx.fillText(nh.subtitle, plan.padX, topY + 104, fullW);
        lineY = topY + 142;
      }
      const ruleGrad = ctx.createLinearGradient(plan.padX, 0, plan.padX + fullW, 0);
      ruleGrad.addColorStop(0, accent);
      ruleGrad.addColorStop(0.55, `${accent}55`);
      ruleGrad.addColorStop(1, "rgba(255, 255, 255, 0.08)");
      ctx.fillStyle = ruleGrad;
      ctx.fillRect(plan.padX, lineY, fullW, 2.5);
    }
  }
  plan.sections.forEach((sec, secIdx) => {
    ctx.fillStyle = isMinimalWhiteGold ? "#FACC15" : hasNoteHeader ? sec.titleColor : "#FACC15";
    roundRect(ctx, plan.padX, sec.y + 4, 6, plan.titleFS - 2, 3);
    ctx.fill();
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    ctx.font = `900 ${plan.titleFS}px ${FONT}`;
    ctx.fillStyle = isMinimalWhiteGold ? "#FACC15" : sec.titleColor;
    ctx.fillText(sec.title, plan.padX + 18, sec.y);
    for (const item of sec.items) {
      const itemY = sec.y + item.yOffset;
      if (item.kind === "bullet") {
        const bulletIndent = isMinimalWhiteGold ? 30 : 26;
        ctx.fillStyle = isMinimalWhiteGold ? "#FACC15" : hasNoteHeader ? sec.titleColor : "#FACC15";
        ctx.beginPath();
        ctx.arc(plan.padX + 10, itemY + plan.lineH * 0.44, isMinimalWhiteGold ? 6 : 5.5, 0, Math.PI * 2);
        ctx.fill();
        item.lines.forEach((segs, lIdx) => {
          let curX = plan.padX + bulletIndent;
          const ly = itemY + lIdx * plan.lineH;
          for (const seg of segs) {
            ctx.font = `${seg.extraBold ? 900 : seg.bold ? 800 : 700} ${plan.bodyFS}px ${FONT}`;
            ctx.fillStyle = seg.color;
            ctx.fillText(seg.text, curX, ly);
            curX += ctx.measureText(seg.text).width;
          }
        });
      } else if (item.kind === "analysis") {
        if (isMinimalWhiteGold) {
          item.lines.forEach((segs, lIdx) => {
            let curX = plan.padX;
            const ly = itemY + lIdx * plan.lineH;
            for (const seg of segs) {
              ctx.font = `${seg.extraBold ? 900 : seg.bold ? 800 : 700} ${plan.bodyFS}px ${FONT}`;
              ctx.fillStyle = seg.color;
              ctx.fillText(seg.text, curX, ly);
              curX += ctx.measureText(seg.text).width;
            }
          });
        } else {
          ctx.fillStyle = "rgba(250, 204, 21, 0.09)";
          roundRect(
            ctx,
            plan.padX,
            itemY - 6,
            fullW - (hasNoteHeader || secIdx === 0 ? 0 : 28),
            item.height + 12,
            8
          );
          ctx.fill();
          ctx.fillStyle = "#FACC15";
          roundRect(ctx, plan.padX, itemY - 6, 4, item.height + 12, 2);
          ctx.fill();
          item.lines.forEach((segs, lIdx) => {
            let curX = plan.padX + 16;
            const ly = itemY + lIdx * plan.lineH;
            for (const seg of segs) {
              ctx.font = `${seg.extraBold ? 900 : seg.bold ? 800 : 700} ${plan.bodyFS}px ${FONT}`;
              ctx.fillStyle = seg.color;
              ctx.fillText(seg.text, curX, ly);
              curX += ctx.measureText(seg.text).width;
            }
          });
        }
      } else {
        item.lines.forEach((segs, lIdx) => {
          let curX = plan.padX;
          const ly = itemY + lIdx * plan.lineH;
          for (const seg of segs) {
            ctx.font = `${seg.extraBold ? 900 : seg.bold ? 800 : 700} ${plan.bodyFS}px ${FONT}`;
            ctx.fillStyle = seg.color;
            ctx.fillText(seg.text, curX, ly);
            const segW = ctx.measureText(seg.text).width;
            if (seg.extraBold) {
              ctx.fillStyle = seg.color;
              ctx.fillRect(curX, ly + plan.bodyFS + 4, segW, 3);
            }
            curX += segW;
          }
        });
      }
    }
    if (secIdx < plan.sections.length - 1) {
      const divY = sec.y + sec.totalH + Math.floor(plan.sectionGap * 0.5);
      ctx.fillStyle = "rgba(255, 255, 255, 0.14)";
      ctx.fillRect(plan.padX, divY, fullW, 1);
    }
  });
}
function getOrBuildSummarySheet(width, height, data) {
  if (typeof document === "undefined") return null;
  const cached = sheetCanvasCache.get(data);
  if (cached && cached.width === width && cached.height === height) {
    return cached;
  }
  const off = document.createElement("canvas");
  off.width = width;
  off.height = height;
  const offCtx = off.getContext("2d");
  if (!offCtx) return null;
  drawStaticSummarySheet(offCtx, width, height, data);
  sheetCanvasCache.set(data, off);
  return off;
}
function renderTextSummaryBoardScene(rc, data) {
  const { ctx, frame, localFrame: localF, shot, timeline } = rc;
  const { width, height, totalFrames } = timeline;
  ctx.fillStyle = "#000000";
  ctx.fillRect(0, 0, width, height);
  const enterT = easeOutCubic(clamp(localF / 16, 0, 1));
  let slideX = Math.round(lerp(width * 0.85, 0, enterT));
  let sheetAlpha = clamp(localF / 7, 0.15, 1);
  if (data.slideOut) {
    const exitFrames = 12;
    const exitStart = Math.max(20, shot.durationFrames - exitFrames);
    if (localF >= exitStart) {
      const p = clamp((localF - exitStart) / exitFrames, 0, 1);
      const exitEased = p * p * p;
      slideX = Math.round(lerp(0, -width * 0.9, exitEased));
      sheetAlpha = clamp(1 - exitEased * 0.85, 0.12, 1);
    }
  }
  const sheet = getOrBuildSummarySheet(width, height, data);
  ctx.save();
  ctx.globalAlpha = sheetAlpha;
  ctx.translate(slideX, 0);
  if (sheet) {
    ctx.drawImage(sheet, 0, 0);
  } else {
    drawStaticSummarySheet(ctx, width, height, data);
  }
  ctx.restore();
  const progress = clamp(frame / Math.max(1, totalFrames - 1), 0, 1);
  ctx.fillStyle = "rgba(255, 255, 255, 0.16)";
  ctx.fillRect(0, 8, width, 5);
  ctx.fillStyle = "#FACC15";
  ctx.fillRect(0, 8, Math.max(14, width * progress), 5);
}

// src/video/engine/scenes/TextSummaryBoardV2Scene.ts
function splitAnomalySegments(wrappedLines, prefixLen, prefixColor, bodyColor, upColor, downColor, bodyBold, highlightAnomalies, thresholdPct) {
  let consumed = 0;
  return wrappedLines.map((line) => {
    const lineLen = line.length;
    const rawSegs = [];
    if (consumed < prefixLen) {
      const takePrefix = Math.min(prefixLen - consumed, lineLen);
      if (takePrefix > 0) {
        rawSegs.push({ text: line.slice(0, takePrefix), color: prefixColor, bold: true });
      }
      if (takePrefix < lineLen) {
        rawSegs.push({ text: line.slice(takePrefix), color: bodyColor, bold: bodyBold });
      }
    } else {
      rawSegs.push({ text: line, color: bodyColor, bold: bodyBold });
    }
    consumed += lineLen;
    if (!highlightAnomalies) return rawSegs;
    const out = [];
    const pctRe = /([+-]?\d+(?:\.\d+)?%)/g;
    for (const seg of rawSegs) {
      if (seg.color === prefixColor && seg.bold && seg.text.endsWith("\uFF1A")) {
        out.push(seg);
        continue;
      }
      let last = 0;
      let m;
      pctRe.lastIndex = 0;
      while ((m = pctRe.exec(seg.text)) !== null) {
        const numVal = parseFloat(m[1].replace("%", ""));
        if (Number.isFinite(numVal) && Math.abs(numVal) >= thresholdPct) {
          if (m.index > last) {
            out.push({ ...seg, text: seg.text.slice(last, m.index) });
          }
          out.push({
            text: m[1],
            color: numVal >= 0 ? upColor : downColor,
            bold: true,
            extraBold: true
          });
          last = m.index + m[1].length;
        }
      }
      if (last < seg.text.length) {
        out.push({ ...seg, text: seg.text.slice(last) });
      }
    }
    return out;
  });
}
function renderTextSummaryBoardV2Scene(rc, data) {
  const { ctx, frame, localFrame: localF, timeline, style } = rc;
  const { width, height, totalFrames } = timeline;
  const { tokens, layout } = style;
  drawStyleBackdrop(ctx, width, height, style);
  const motion = computeStyleMotionProgress(localF, 0, style);
  const slideX = style.motion.enterStyle === "snap_cut" ? Math.round(lerp(width * 0.25, 0, motion.eased)) : Math.round(lerp(width * 0.65, 0, motion.eased));
  const padX = Math.max(24, layout.safeInset.left);
  const padRight = Math.max(24, layout.safeInset.right);
  const fullW = width - padX - padRight;
  const topY = Math.max(44, layout.safeInset.top);
  const bottomY = height - Math.max(80, layout.safeInset.bottom);
  const availableH = Math.max(400, bottomY - topY);
  const threshold = data.anomalyThresholdPct ?? 2.5;
  ctx.save();
  ctx.globalAlpha = clamp(motion.alpha, 0.12, 1);
  ctx.translate(slideX, Math.round(motion.offsetY * 0.35));
  let cursorY = topY;
  if (data.title && layout.headerStyle !== "none") {
    ctx.fillStyle = tokens.surfaceCard;
    roundRect(ctx, padX, cursorY, fullW, 88, tokens.cardRadius);
    ctx.fill();
    ctx.strokeStyle = tokens.borderSubtle;
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.fillStyle = tokens.accentPrimary;
    roundRect(ctx, padX, cursorY + 14, 7, 60, 4);
    ctx.fill();
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.font = `900 36px ${tokens.fontDisplay}`;
    ctx.fillStyle = tokens.textPrimary;
    ctx.fillText(data.title, padX + 24, cursorY + 36, fullW - 44);
    if (data.subtitleCue || style.label) {
      ctx.font = `700 20px ${tokens.fontMono}, ${tokens.fontBody}`;
      ctx.fillStyle = tokens.accentSecondary;
      ctx.fillText(
        data.subtitleCue ?? `${style.label} \xB7 ${style.packKey}`,
        padX + 24,
        cursorY + 68,
        fullW - 44
      );
    }
    cursorY += 108;
  }
  const sections = data.sections ?? [];
  const sectionCount = Math.max(1, sections.length);
  const remainingH = Math.max(300, bottomY - cursorY);
  const densityScale = layout.density === "compact" ? 0.92 : layout.density === "spacious" ? 1.06 : 1;
  const bodyFS = Math.max(22, Math.min(34, Math.round(remainingH / (sectionCount * 7.8) * densityScale)));
  const lineH = Math.round(bodyFS * 1.42);
  const titleFS = bodyFS + 5;
  const sectionGap = layout.density === "compact" ? 16 : 22;
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  for (let sIdx = 0; sIdx < sections.length; sIdx++) {
    const sec = sections[sIdx];
    const secTop = cursorY;
    const innerPad = 22;
    const contentW = fullW - innerPad * 2;
    const accent = tokens.mode === "light" ? tokens.accentPrimary : sec.accentColor || tokens.accentPrimary;
    const renderedBlocks = [];
    for (const row of sec.rows ?? []) {
      const prefix = `${row.label}\uFF1A`;
      ctx.font = `700 ${bodyFS}px ${tokens.fontBody}`;
      const wrapped = wrapLines(ctx, `${prefix}${row.text}`, contentW);
      renderedBlocks.push({
        kind: "row",
        lines: splitAnomalySegments(
          wrapped,
          prefix.length,
          tokens.accentGold,
          tokens.textPrimary,
          tokens.marketUp,
          tokens.marketDown,
          false,
          Boolean(row.highlightAnomalies),
          threshold
        )
      });
    }
    for (const b of sec.bullets ?? []) {
      ctx.font = `700 ${bodyFS}px ${tokens.fontBody}`;
      const wrapped = wrapLines(ctx, b.text, contentW - 26);
      renderedBlocks.push({
        kind: "bullet",
        lines: splitAnomalySegments(
          wrapped,
          0,
          tokens.accentGold,
          tokens.textPrimary,
          tokens.marketUp,
          tokens.marketDown,
          false,
          false,
          threshold
        )
      });
    }
    if (sec.analysis) {
      const prefix = `${sec.analysis.label}\uFF1A`;
      ctx.font = `800 ${bodyFS}px ${tokens.fontBody}`;
      const wrapped = wrapLines(ctx, `${prefix}${sec.analysis.text}`, contentW - 22);
      renderedBlocks.push({
        kind: "analysis",
        lines: splitAnomalySegments(
          wrapped,
          prefix.length,
          tokens.accentPrimary,
          tokens.textSecondary,
          tokens.marketUp,
          tokens.marketDown,
          true,
          false,
          threshold
        )
      });
    }
    const totalLines = renderedBlocks.reduce((acc, blk) => acc + blk.lines.length, 0);
    const blockH = Math.min(
      Math.max(120, 56 + totalLines * lineH + renderedBlocks.length * 10 + 18),
      Math.max(140, availableH / sectionCount)
    );
    ctx.fillStyle = tokens.surfaceCard;
    roundRect(ctx, padX, secTop, fullW, blockH, tokens.cardRadius);
    ctx.fill();
    ctx.strokeStyle = tokens.borderSubtle;
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.fillStyle = accent;
    roundRect(ctx, padX, secTop + 16, 6, Math.max(24, blockH - 32), 3);
    ctx.fill();
    ctx.font = `900 ${titleFS}px ${tokens.fontDisplay}`;
    ctx.fillStyle = accent;
    ctx.fillText(sec.title, padX + innerPad, secTop + 16, contentW);
    let itemY = secTop + 16 + titleFS + 12;
    for (const blk of renderedBlocks) {
      if (itemY + lineH > secTop + blockH - 8) break;
      if (blk.kind === "bullet") {
        ctx.fillStyle = tokens.accentPrimary;
        ctx.beginPath();
        ctx.arc(padX + innerPad + 8, itemY + lineH * 0.42, 4.5, 0, Math.PI * 2);
        ctx.fill();
      } else if (blk.kind === "analysis") {
        ctx.fillStyle = tokens.surfaceElevated;
        roundRect(ctx, padX + innerPad, itemY - 4, contentW, blk.lines.length * lineH + 8, 8);
        ctx.fill();
      }
      for (const segs of blk.lines) {
        if (itemY + lineH > secTop + blockH - 6) break;
        let curX = padX + innerPad + (blk.kind === "bullet" ? 22 : blk.kind === "analysis" ? 12 : 0);
        for (const seg of segs) {
          ctx.font = `${seg.extraBold ? 900 : seg.bold ? 800 : 700} ${bodyFS}px ${tokens.fontBody}`;
          ctx.fillStyle = seg.color;
          ctx.fillText(seg.text, curX, itemY);
          const segW = ctx.measureText(seg.text).width;
          if (seg.extraBold) {
            ctx.fillStyle = seg.color;
            ctx.fillRect(curX, itemY + bodyFS + 3, segW, 3);
          }
          curX += segW;
        }
        itemY += lineH;
      }
      itemY += 8;
    }
    cursorY = secTop + blockH + sectionGap;
    if (cursorY >= bottomY) break;
  }
  ctx.restore();
  const progress = clamp(frame / Math.max(1, totalFrames - 1), 0, 1);
  ctx.fillStyle = tokens.progressBg;
  ctx.fillRect(0, 8, width, 5);
  ctx.fillStyle = tokens.progressFill;
  ctx.fillRect(0, 8, Math.max(14, width * progress), 5);
}

// src/video/engine/scenes/v3BrandChrome.ts
var V3_COLORS = {
  bg: "#070A10",
  bgSurface: "#0D131F",
  bgCard: "rgba(15, 22, 36, 0.86)",
  border: "rgba(148, 163, 184, 0.18)",
  borderStrong: "rgba(255, 255, 255, 0.24)",
  textPrimary: "#F8FAFC",
  textSecondary: "#CBD5E1",
  textMuted: "#94A3B8",
  upRed: "#F87171",
  upRedDeep: "#DC2626",
  downGreen: "#34D399",
  downGreenDeep: "#059669",
  brandGold: "#FBBF24",
  brandGoldLight: "#FEF08A",
  infoCyan: "#38BDF8",
  warnOrange: "#FB923C",
  warnOrangeDeep: "#EA580C"
};
function resolveV3ToneColor(tone) {
  switch (tone) {
    case "up":
      return V3_COLORS.upRed;
    case "down":
      return V3_COLORS.downGreen;
    case "gold":
      return V3_COLORS.brandGold;
    case "cyan":
      return V3_COLORS.infoCyan;
    case "warn":
      return V3_COLORS.warnOrange;
  }
}
function resolvePriceColor(changePct) {
  return changePct >= 0 ? V3_COLORS.upRed : V3_COLORS.downGreen;
}
var V3_SAFE_ZONE = {
  left: 48,
  rightFull: 1032,
  /** Width keeping critical content cleanly away from bottom-right engagement icons */
  safeRight: 968,
  top: 114,
  bottom: 1556,
  bottomPlatformCurtainY: 1580,
  rightRailX: 936,
  rightRailStartY: 860
};
function drawV3ObsidianBackdrop(ctx, width, height, accentColor = V3_COLORS.brandGold) {
  ctx.fillStyle = V3_COLORS.bg;
  ctx.fillRect(0, 0, width, height);
  const topGlow = ctx.createRadialGradient(width * 0.5, 140, 20, width * 0.5, 220, 760);
  topGlow.addColorStop(0, `${accentColor}16`);
  topGlow.addColorStop(0.55, `${accentColor}05`);
  topGlow.addColorStop(1, "rgba(7, 10, 16, 0)");
  ctx.fillStyle = topGlow;
  ctx.fillRect(0, 0, width, 960);
  ctx.save();
  ctx.strokeStyle = "rgba(255, 255, 255, 0.028)";
  ctx.lineWidth = 1;
  for (let gx = 48; gx < width; gx += 72) {
    ctx.beginPath();
    ctx.moveTo(gx, 0);
    ctx.lineTo(gx, height);
    ctx.stroke();
  }
  for (let gy = 108; gy < height; gy += 72) {
    ctx.beginPath();
    ctx.moveTo(0, gy);
    ctx.lineTo(width, gy);
    ctx.stroke();
  }
  ctx.restore();
}
function drawV3TopChrome(rc, chapterTag, accentColor = V3_COLORS.brandGold) {
  const { ctx, frame, shot, timeline, episode } = rc;
  const { width, shots } = timeline;
  const padX = V3_SAFE_ZONE.left;
  const barY = 44;
  const barH = 5;
  const gap = 8;
  const segCount = Math.max(1, shots.length);
  const segW = (width - padX * 2 - gap * (segCount - 1)) / segCount;
  ctx.save();
  for (let i = 0; i < segCount; i++) {
    const s = shots[i];
    const sx = padX + i * (segW + gap);
    ctx.fillStyle = "rgba(255, 255, 255, 0.16)";
    roundRect(ctx, sx, barY, segW, barH, 3);
    ctx.fill();
    let fillFrac = 0;
    if (frame > s.endFrame) {
      fillFrac = 1;
    } else if (frame >= s.startFrame) {
      fillFrac = clamp((frame - s.startFrame + 1) / Math.max(1, s.durationFrames), 0, 1);
    }
    if (fillFrac > 0) {
      ctx.fillStyle = s.id === shot.id ? accentColor : "rgba(248, 250, 252, 0.72)";
      roundRect(ctx, sx, barY, Math.max(4, segW * fillFrac), barH, 3);
      ctx.fill();
    }
  }
  const rowY = 82;
  ctx.fillStyle = V3_COLORS.brandGold;
  roundRect(ctx, padX, rowY - 12, 8, 24, 3);
  ctx.fill();
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.font = `900 24px ${FONT}`;
  ctx.fillStyle = V3_COLORS.textPrimary;
  ctx.fillText(episode.seriesTitle || "\u76D8\u524D\u4E00\u6863", padX + 18, rowY);
  ctx.font = `800 20px ${MONO}, ${FONT}`;
  const tagW = ctx.measureText(chapterTag).width + 26;
  const tagX = width - padX - tagW;
  ctx.fillStyle = `${accentColor}22`;
  roundRect(ctx, tagX, rowY - 17, tagW, 34, 8);
  ctx.fill();
  ctx.strokeStyle = `${accentColor}66`;
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.textAlign = "center";
  ctx.fillStyle = accentColor;
  ctx.fillText(chapterTag, tagX + tagW / 2, rowY + 1);
  ctx.restore();
}
function drawV3SafeFooterWatermark(ctx, width, text = "\u76D8\u524D\u4E00\u6863 \xB7 \u5B9E\u76D8\u6838\u9A8C \xB7 \u5BA2\u89C2\u89C4\u5F8B\u68B3\u7406\uFF08\u4E0D\u6784\u6210\u6295\u8D44\u5EFA\u8BAE\uFF09") {
  ctx.save();
  ctx.fillStyle = "rgba(255, 255, 255, 0.08)";
  ctx.fillRect(V3_SAFE_ZONE.left, 1584, width - V3_SAFE_ZONE.left * 2, 1);
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  ctx.font = `600 19px ${FONT}`;
  ctx.fillStyle = "rgba(148, 163, 184, 0.48)";
  ctx.fillText(text, V3_SAFE_ZONE.left, 1600);
  ctx.restore();
}
function drawV3SceneEntrySweep(ctx, width, height, localF, accentColor) {
  if (localF >= 8) return;
  const t = easeOutCubic(clamp(localF / 8, 0, 1));
  ctx.save();
  ctx.fillStyle = `rgba(7, 10, 16, ${(1 - t) * 0.65})`;
  ctx.fillRect(0, 0, width, height);
  const lineY = t * height;
  const grad = ctx.createLinearGradient(0, lineY - 24, 0, lineY + 24);
  grad.addColorStop(0, `${accentColor}00`);
  grad.addColorStop(0.5, `${accentColor}88`);
  grad.addColorStop(1, `${accentColor}00`);
  ctx.fillStyle = grad;
  ctx.fillRect(0, lineY - 24, width, 48);
  ctx.restore();
}

// src/video/engine/scenes/V3AShareAnchorScene.ts
function renderV3AShareAnchorScene(rc, data) {
  const { ctx, localFrame: localF, timeline } = rc;
  const { width, height } = timeline;
  drawV3ObsidianBackdrop(ctx, width, height, V3_COLORS.brandGold);
  drawV3TopChrome(rc, data.headerTag, V3_COLORS.brandGold);
  const padX = V3_SAFE_ZONE.left;
  const topFullW = width - padX * 2;
  const lowerSafeW = 880;
  const a50Col = resolvePriceColor(data.a50Hero.changePct);
  const heroY = 132;
  const heroH = 564;
  drawCleanIndexCard(ctx, padX, heroY, topFullW, heroH, data.a50Hero, localF, 2, "up", {
    accentColorOverride: a50Col,
    heroShapeNote: data.a50Hero.intradayShapeNote,
    heroNoteStartFrame: 26,
    heroNoteEndFrame: 66,
    light: false
  });
  if (localF >= 14 && data.a50Hero.rangeBadge) {
    const bp = easeOutCubic(clamp((localF - 14) / 12, 0, 1));
    ctx.save();
    ctx.globalAlpha = bp;
    ctx.font = `800 20px ${MONO}, ${FONT}`;
    const bw = ctx.measureText(data.a50Hero.rangeBadge).width + 28;
    const bx = padX + topFullW - bw - 36;
    const by = heroY + 114;
    ctx.fillStyle = "rgba(251, 191, 36, 0.18)";
    roundRect(ctx, bx, by, bw, 34, 8);
    ctx.fill();
    ctx.strokeStyle = "rgba(251, 191, 36, 0.55)";
    ctx.lineWidth = 1.4;
    ctx.stroke();
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = V3_COLORS.brandGoldLight;
    ctx.fillText(data.a50Hero.rangeBadge, bx + bw / 2, by + 18);
    ctx.restore();
  }
  const windStart = 44;
  if (localF >= windStart) {
    const headP = easeOutCubic(clamp((localF - windStart) / 12, 0, 1));
    ctx.save();
    ctx.globalAlpha = headP;
    ctx.fillStyle = V3_COLORS.brandGold;
    roundRect(ctx, padX, 728, 8, 30, 4);
    ctx.fill();
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.font = `900 29px ${FONT}`;
    ctx.fillStyle = V3_COLORS.textPrimary;
    ctx.fillText(data.windvanesHeading, padX + 20, 743);
    ctx.restore();
    const wGap = 16;
    const wCardW = (lowerSafeW - wGap * 2) / 3;
    const wCardY = 774;
    const wCardH = 296;
    data.windvanes.forEach((item, idx) => {
      const enterF = windStart + 6 + idx * 10;
      if (localF < enterF) return;
      const p = easeOutCubic(clamp((localF - enterF) / 14, 0, 1));
      const cx = padX + idx * (wCardW + wGap);
      const toneColor = resolveV3ToneColor(item.tone);
      ctx.save();
      ctx.globalAlpha = p;
      ctx.translate(0, lerp(36, 0, p));
      ctx.fillStyle = "rgba(13, 19, 31, 0.9)";
      roundRect(ctx, cx, wCardY, wCardW, wCardH, 16);
      ctx.fill();
      ctx.strokeStyle = `${toneColor}55`;
      ctx.lineWidth = 1.6;
      ctx.stroke();
      ctx.fillStyle = toneColor;
      roundRect(ctx, cx + 18, wCardY, wCardW - 36, 6, 3);
      ctx.fill();
      ctx.font = `700 18px ${MONO}`;
      const codeW = ctx.measureText(item.code).width + 18;
      ctx.fillStyle = "rgba(255, 255, 255, 0.07)";
      roundRect(ctx, cx + 18, wCardY + 24, codeW, 28, 6);
      ctx.fill();
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillStyle = V3_COLORS.textMuted;
      ctx.fillText(item.code, cx + 18 + codeW / 2, wCardY + 38);
      ctx.textAlign = "left";
      ctx.font = `900 28px ${FONT}`;
      ctx.fillStyle = V3_COLORS.textPrimary;
      ctx.fillText(item.name, cx + 18, wCardY + 84);
      ctx.font = `900 46px ${MONO}`;
      ctx.fillStyle = toneColor;
      ctx.fillText(item.valueText, cx + 18, wCardY + 156);
      ctx.fillStyle = "rgba(255, 255, 255, 0.08)";
      ctx.fillRect(cx + 18, wCardY + 206, wCardW - 36, 1);
      ctx.font = `700 21px ${FONT}`;
      ctx.fillStyle = V3_COLORS.textSecondary;
      ctx.fillText(item.statusNote, cx + 18, wCardY + 246);
      ctx.restore();
    });
  }
  const yestStart = 88;
  if (localF >= yestStart) {
    const p = easeOutCubic(clamp((localF - yestStart) / 14, 0, 1));
    const boxY = 1096;
    const boxH = 148;
    ctx.save();
    ctx.globalAlpha = p;
    ctx.translate(lerp(-40, 0, p), 0);
    ctx.fillStyle = "rgba(15, 23, 42, 0.88)";
    roundRect(ctx, padX, boxY, lowerSafeW, boxH, 16);
    ctx.fill();
    ctx.strokeStyle = "rgba(148, 163, 184, 0.22)";
    ctx.lineWidth = 1.4;
    ctx.stroke();
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.font = `800 22px ${FONT}`;
    ctx.fillStyle = V3_COLORS.textMuted;
    ctx.fillText(data.yesterdayHeading, padX + 24, boxY + 34);
    const stats = data.yesterdayStats;
    const statGap = 16;
    const statW = (lowerSafeW - 48 - statGap * Math.max(0, stats.length - 1)) / Math.max(1, stats.length);
    stats.forEach((st, idx) => {
      const sx = padX + 24 + idx * (statW + statGap);
      const sy = boxY + 58;
      const sh = 70;
      const toneColor = resolveV3ToneColor(st.tone);
      ctx.fillStyle = `${toneColor}16`;
      roundRect(ctx, sx, sy, statW, sh, 12);
      ctx.fill();
      ctx.strokeStyle = `${toneColor}44`;
      ctx.lineWidth = 1.2;
      ctx.stroke();
      ctx.textAlign = "left";
      ctx.font = `800 24px ${FONT}`;
      ctx.fillStyle = V3_COLORS.textPrimary;
      ctx.fillText(st.label, sx + 18, sy + sh / 2);
      ctx.textAlign = "right";
      ctx.font = `900 32px ${MONO}`;
      ctx.fillStyle = toneColor;
      ctx.fillText(st.value, sx + statW - 18, sy + sh / 2 + 1);
    });
    ctx.restore();
  }
  const clockStart = 114;
  if (localF >= clockStart) {
    const p = easeOutCubic(clamp((localF - clockStart) / 16, 0, 1));
    const boxY = 1268;
    const boxH = 266;
    ctx.save();
    ctx.globalAlpha = p;
    ctx.translate(0, lerp(36, 0, p));
    ctx.fillStyle = "rgba(13, 19, 31, 0.92)";
    roundRect(ctx, padX, boxY, lowerSafeW, boxH, 18);
    ctx.fill();
    ctx.strokeStyle = "rgba(251, 191, 36, 0.36)";
    ctx.lineWidth = 1.6;
    ctx.stroke();
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.font = `900 26px ${FONT}`;
    ctx.fillStyle = V3_COLORS.brandGold;
    ctx.fillText(data.clockHeading, padX + 24, boxY + 38);
    const nodes = data.clockNodes;
    const railY = boxY + 112;
    const firstX = padX + 130;
    const lastX = padX + lowerSafeW - 130;
    ctx.strokeStyle = "rgba(255, 255, 255, 0.14)";
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(firstX, railY);
    ctx.lineTo(lastX, railY);
    ctx.stroke();
    const beamT = easeOutCubic(clamp((localF - clockStart - 6) / 36, 0, 1));
    const beamGrad = ctx.createLinearGradient(firstX, 0, lastX, 0);
    beamGrad.addColorStop(0, V3_COLORS.infoCyan);
    beamGrad.addColorStop(0.5, V3_COLORS.brandGold);
    beamGrad.addColorStop(1, V3_COLORS.upRed);
    ctx.strokeStyle = beamGrad;
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(firstX, railY);
    ctx.lineTo(lerp(firstX, lastX, beamT), railY);
    ctx.stroke();
    nodes.forEach((node, idx) => {
      const frac = nodes.length <= 1 ? 0.5 : idx / (nodes.length - 1);
      const nx = lerp(firstX, lastX, frac);
      const lit = beamT >= frac - 0.04;
      const pulse = lit ? 0.5 + 0.5 * Math.sin((localF - idx * 8) * 0.18) : 0;
      if (lit) {
        ctx.fillStyle = `rgba(251, 191, 36, ${0.18 + pulse * 0.2})`;
        ctx.beginPath();
        ctx.arc(nx, railY, 22 + pulse * 6, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = lit ? V3_COLORS.brandGold : "#334155";
      ctx.beginPath();
      ctx.arc(nx, railY, 12, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#070A10";
      ctx.beginPath();
      ctx.arc(nx, railY, 5, 0, Math.PI * 2);
      ctx.fill();
      ctx.textAlign = "center";
      ctx.font = `900 30px ${MONO}`;
      ctx.fillStyle = lit ? V3_COLORS.brandGoldLight : V3_COLORS.textMuted;
      ctx.fillText(node.time, nx, railY + 48);
      ctx.font = `700 22px ${FONT}`;
      ctx.fillStyle = lit ? V3_COLORS.textPrimary : V3_COLORS.textMuted;
      ctx.fillText(node.label, nx, railY + 90);
    });
    ctx.restore();
  }
  drawV3SafeFooterWatermark(ctx, width);
  drawV3SceneEntrySweep(ctx, width, height, localF, V3_COLORS.brandGold);
}

// src/video/engine/scenes/V3ActionCheatsheetScene.ts
function renderV3ActionCheatsheetScene(rc, data) {
  const { ctx, localFrame: localF, timeline } = rc;
  const { width, height } = timeline;
  drawV3ObsidianBackdrop(ctx, width, height, V3_COLORS.brandGold);
  drawV3TopChrome(rc, data.headerTag, V3_COLORS.brandGold);
  const padX = V3_SAFE_ZONE.left;
  const topFullW = width - padX * 2;
  const lowerSafeW = 880;
  const chartBoxY = 130;
  const chartBoxH = 656;
  ctx.save();
  ctx.fillStyle = "rgba(13, 19, 31, 0.9)";
  roundRect(ctx, padX, chartBoxY, topFullW, chartBoxH, 22);
  ctx.fill();
  ctx.strokeStyle = "rgba(251, 191, 36, 0.34)";
  ctx.lineWidth = 1.8;
  ctx.stroke();
  ctx.fillStyle = V3_COLORS.brandGold;
  roundRect(ctx, padX + 24, chartBoxY + 26, 8, 34, 4);
  ctx.fill();
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.font = `900 32px ${FONT}`;
  ctx.fillStyle = V3_COLORS.textPrimary;
  ctx.fillText(data.scenarioTitle, padX + 44, chartBoxY + 43);
  ctx.textAlign = "right";
  ctx.font = `700 20px ${FONT}`;
  ctx.fillStyle = V3_COLORS.textMuted;
  ctx.fillText("\u7EA2\u7EBF=\u653E\u91CF\u4FEE\u590D \xB7 \u7EFF\u7EBF=\u7F29\u91CF\u56DE\u843D", padX + topFullW - 26, chartBoxY + 44);
  const plotX = padX + 46;
  const plotW = topFullW - 92;
  const plotTop = chartBoxY + 114;
  const plotBot = chartBoxY + chartBoxH - 76;
  const allVals = [...data.scenarioBase, ...data.scenarioSteady, ...data.scenarioWeak, 0];
  const minVal = Math.min(...allVals) - 0.35;
  const maxVal = Math.max(...allVals) + 0.4;
  const timeLabels = data.scenarioTimeLabels;
  const pivotIdx = 1;
  const totalCols = Math.max(2, timeLabels.length - 1);
  const mapX = (idx) => plotX + idx / totalCols * plotW;
  const mapY = (v) => lerp(plotBot, plotTop, clamp((v - minVal) / Math.max(0.5, maxVal - minVal), 0, 1));
  const zeroY = mapY(0);
  ctx.strokeStyle = "rgba(255, 255, 255, 0.22)";
  ctx.lineWidth = 1.5;
  ctx.setLineDash([7, 6]);
  ctx.beginPath();
  ctx.moveTo(plotX, zeroY);
  ctx.lineTo(plotX + plotW, zeroY);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.textAlign = "left";
  ctx.textBaseline = "bottom";
  ctx.font = `700 18px ${MONO}`;
  ctx.fillStyle = "rgba(148, 163, 184, 0.78)";
  ctx.fillText("0.0% \u6628\u6536\u5E73\u76D8\u7EBF", plotX + 4, zeroY - 6);
  const pivotX = mapX(pivotIdx);
  ctx.strokeStyle = "rgba(251, 191, 36, 0.55)";
  ctx.lineWidth = 2;
  ctx.setLineDash([6, 6]);
  ctx.beginPath();
  ctx.moveTo(pivotX, plotTop - 16);
  ctx.lineTo(pivotX, plotBot + 10);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.font = `900 22px ${FONT}`;
  const pivW = ctx.measureText(data.pivotLabel).width + 28;
  ctx.fillStyle = "rgba(251, 191, 36, 0.22)";
  roundRect(ctx, pivotX - pivW / 2, plotTop - 44, pivW, 36, 10);
  ctx.fill();
  ctx.strokeStyle = V3_COLORS.brandGold;
  ctx.lineWidth = 1.4;
  ctx.stroke();
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = V3_COLORS.brandGoldLight;
  ctx.fillText(data.pivotLabel, pivotX, plotTop - 26);
  ctx.font = `800 21px ${MONO}`;
  ctx.textBaseline = "top";
  timeLabels.forEach((lbl, idx) => {
    ctx.textAlign = idx === 0 ? "left" : idx === timeLabels.length - 1 ? "right" : "center";
    ctx.fillStyle = idx === pivotIdx ? V3_COLORS.brandGold : V3_COLORS.textMuted;
    ctx.fillText(lbl, mapX(idx), plotBot + 22);
  });
  const baseT = easeOutCubic(clamp((localF - 6) / 26, 0, 1));
  const b0x = mapX(0);
  const b0y = mapY(data.scenarioBase[0]);
  const b1x = mapX(pivotIdx);
  const b1y = mapY(data.scenarioBase[1]);
  if (baseT > 0.01) {
    ctx.strokeStyle = V3_COLORS.infoCyan;
    ctx.lineWidth = 6;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(b0x, b0y);
    ctx.lineTo(lerp(b0x, b1x, baseT), lerp(b0y, b1y, baseT));
    ctx.stroke();
    ctx.font = `800 21px ${FONT}`;
    const openW = ctx.measureText(data.openingLabel).width + 24;
    ctx.fillStyle = "rgba(56, 189, 248, 0.2)";
    roundRect(ctx, b0x, b0y + 18, openW, 34, 8);
    ctx.fill();
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = "#BAE6FD";
    ctx.fillText(data.openingLabel, b0x + openW / 2, b0y + 35);
  }
  if (localF >= 26) {
    const pulse = 0.5 + 0.5 * Math.sin((localF - 26) * 0.22);
    ctx.fillStyle = `rgba(251, 191, 36, ${0.22 + pulse * 0.2})`;
    ctx.beginPath();
    ctx.arc(b1x, b1y, 18 + pulse * 8, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = V3_COLORS.brandGold;
    ctx.beginPath();
    ctx.arc(b1x, b1y, 9, 0, Math.PI * 2);
    ctx.fill();
  }
  const drawBranch = (points, color, label, t, labelOffsetY) => {
    if (t <= 0.01 || points.length < 2) return;
    const coords = points.map((v, i) => ({
      x: mapX(pivotIdx + i),
      y: mapY(v)
    }));
    const segs = coords.length - 1;
    const maxFloat = t * segs;
    const full = Math.floor(maxFloat);
    const frac = maxFloat - full;
    const tip = full >= segs ? coords[segs] : {
      x: lerp(coords[full].x, coords[full + 1].x, frac),
      y: lerp(coords[full].y, coords[full + 1].y, frac)
    };
    ctx.save();
    ctx.shadowColor = `${color}88`;
    ctx.shadowBlur = 14;
    ctx.strokeStyle = color;
    ctx.lineWidth = 6;
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(coords[0].x, coords[0].y);
    for (let i = 1; i <= full; i++) {
      ctx.lineTo(coords[i].x, coords[i].y);
    }
    ctx.lineTo(tip.x, tip.y);
    ctx.stroke();
    ctx.shadowBlur = 0;
    ctx.fillStyle = "#FFFFFF";
    ctx.beginPath();
    ctx.arc(tip.x, tip.y, 7, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = color;
    ctx.lineWidth = 3;
    ctx.stroke();
    if (t >= 0.65) {
      const lp = easeOutCubic(clamp((t - 0.65) / 0.35, 0, 1));
      ctx.globalAlpha = lp;
      ctx.font = `900 23px ${FONT}`;
      const lw = ctx.measureText(label).width + 28;
      const lx = Math.min(plotX + plotW - lw, coords[coords.length - 1].x - lw + 4);
      const ly = clamp(coords[coords.length - 1].y + labelOffsetY, plotTop + 8, plotBot - 44);
      ctx.fillStyle = `${color}28`;
      roundRect(ctx, lx, ly, lw, 40, 10);
      ctx.fill();
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.8;
      ctx.stroke();
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillStyle = "#FFFFFF";
      ctx.fillText(label, lx + lw / 2, ly + 20);
    }
    ctx.restore();
  };
  const steadyT = easeOutCubic(clamp((localF - 32) / 36, 0, 1));
  drawBranch(data.scenarioSteady, V3_COLORS.upRed, data.steadyBranchLabel, steadyT, -52);
  const weakT = easeOutCubic(clamp((localF - 46) / 36, 0, 1));
  drawBranch(data.scenarioWeak, V3_COLORS.downGreen, data.weakBranchLabel, weakT, 14);
  ctx.restore();
  const sheetStart = 76;
  if (localF >= sheetStart) {
    const sp = easeOutCubic(clamp((localF - sheetStart) / 16, 0, 1));
    const cardY = 816;
    const cardH = 724;
    ctx.save();
    ctx.globalAlpha = sp;
    ctx.translate(0, lerp(42, 0, sp));
    const cardGrad = ctx.createLinearGradient(padX, cardY, padX + lowerSafeW, cardY + cardH);
    cardGrad.addColorStop(0, "rgba(18, 25, 40, 0.96)");
    cardGrad.addColorStop(1, "rgba(11, 16, 28, 0.98)");
    ctx.fillStyle = cardGrad;
    roundRect(ctx, padX, cardY, lowerSafeW, cardH, 22);
    ctx.fill();
    ctx.strokeStyle = "rgba(251, 191, 36, 0.58)";
    ctx.lineWidth = 2.2;
    ctx.stroke();
    const bLen = 22;
    ctx.strokeStyle = V3_COLORS.brandGold;
    ctx.lineWidth = 4;
    const corners = [
      [padX + 12, cardY + 12, 1, 1],
      [padX + lowerSafeW - 12, cardY + 12, -1, 1],
      [padX + 12, cardY + cardH - 12, 1, -1],
      [padX + lowerSafeW - 12, cardY + cardH - 12, -1, -1]
    ];
    for (const [cx, cy, dx, dy] of corners) {
      ctx.beginPath();
      ctx.moveTo(cx, cy + dy * bLen);
      ctx.lineTo(cx, cy);
      ctx.lineTo(cx + dx * bLen, cy);
      ctx.stroke();
    }
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.font = `900 32px ${FONT}`;
    ctx.fillStyle = V3_COLORS.brandGoldLight;
    ctx.fillText(data.cheatsheetTitle, padX + 30, cardY + 52);
    const cuePulse = localF >= 136 ? 0.5 + 0.5 * Math.sin((localF - 136) * 0.2) : 0;
    ctx.font = `900 21px ${FONT}`;
    const cueW = ctx.measureText(data.saveCue).width + 30;
    const cueX = padX + lowerSafeW - cueW - 28;
    ctx.fillStyle = `rgba(251, 191, 36, ${0.22 + cuePulse * 0.16})`;
    roundRect(ctx, cueX, cardY + 32, cueW, 40, 10);
    ctx.fill();
    ctx.strokeStyle = V3_COLORS.brandGold;
    ctx.lineWidth = 1.6;
    ctx.stroke();
    ctx.textAlign = "center";
    ctx.fillStyle = V3_COLORS.brandGoldLight;
    ctx.fillText(data.saveCue, cueX + cueW / 2, cardY + 53);
    ctx.fillStyle = "rgba(251, 191, 36, 0.22)";
    ctx.fillRect(padX + 28, cardY + 90, lowerSafeW - 56, 1.5);
    const rowH = 148;
    const rowGap = 16;
    data.checklist.slice(0, 3).forEach((item, idx) => {
      const rEnter = sheetStart + 10 + idx * 14;
      const rp = easeOutCubic(clamp((localF - rEnter) / 14, 0, 1));
      if (rp <= 0) return;
      const ry = cardY + 112 + idx * (rowH + rowGap);
      const toneColor = resolveV3ToneColor(item.tone);
      ctx.save();
      ctx.globalAlpha = rp;
      ctx.translate(lerp(-32, 0, rp), 0);
      ctx.fillStyle = "rgba(255, 255, 255, 0.045)";
      roundRect(ctx, padX + 26, ry, lowerSafeW - 52, rowH, 16);
      ctx.fill();
      ctx.strokeStyle = `${toneColor}55`;
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.fillStyle = toneColor;
      roundRect(ctx, padX + 42, ry + 22, 54, 46, 10);
      ctx.fill();
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.font = `900 26px ${MONO}`;
      ctx.fillStyle = "#070A10";
      ctx.fillText(item.num, padX + 69, ry + 46);
      ctx.font = `900 24px ${FONT}`;
      const tagW = ctx.measureText(item.tag).width + 26;
      ctx.fillStyle = `${toneColor}22`;
      roundRect(ctx, padX + 108, ry + 24, tagW, 42, 9);
      ctx.fill();
      ctx.fillStyle = toneColor;
      ctx.fillText(item.tag, padX + 108 + tagW / 2, ry + 45);
      ctx.textAlign = "left";
      ctx.textBaseline = "top";
      ctx.font = `700 25px ${FONT}`;
      ctx.fillStyle = V3_COLORS.textPrimary;
      drawWrappedText(ctx, item.text, padX + 42, ry + 80, lowerSafeW - 108, 34);
      ctx.restore();
    });
    const closeEnter = sheetStart + 54;
    const cp = easeOutCubic(clamp((localF - closeEnter) / 14, 0, 1));
    if (cp > 0) {
      ctx.save();
      ctx.globalAlpha = cp;
      ctx.fillStyle = "rgba(251, 191, 36, 0.14)";
      roundRect(ctx, padX + 26, cardY + cardH - 110, lowerSafeW - 52, 82, 14);
      ctx.fill();
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.font = `900 27px ${FONT}`;
      ctx.fillStyle = V3_COLORS.brandGoldLight;
      ctx.fillText(data.closingLine, padX + lowerSafeW / 2, cardY + cardH - 78);
      ctx.font = `600 18px ${FONT}`;
      ctx.fillStyle = V3_COLORS.textMuted;
      ctx.fillText(
        data.disclaimer || "\u4EE5\u4E0A\u4E3A\u9694\u591C\u6570\u636E\u4E0E\u5386\u53F2\u8282\u594F\u5BA2\u89C2\u63A8\u6F14\uFF0C\u4E0D\u6784\u6210\u5177\u4F53\u4E70\u5356\u5EFA\u8BAE",
        padX + lowerSafeW / 2,
        cardY + cardH - 44
      );
      ctx.restore();
    }
    ctx.restore();
  }
  drawV3SafeFooterWatermark(ctx, width);
  drawV3SceneEntrySweep(ctx, width, height, localF, V3_COLORS.brandGold);
}

// src/video/engine/scenes/V3ConflictHookScene.ts
function renderV3ConflictHookScene(rc, data) {
  const { ctx, localFrame: localF, shot, timeline } = rc;
  const { width, height } = timeline;
  drawV3ObsidianBackdrop(ctx, width, height, V3_COLORS.brandGold);
  const leftGlow = ctx.createRadialGradient(240, 760, 20, 240, 760, 520);
  leftGlow.addColorStop(0, "rgba(52, 211, 153, 0.16)");
  leftGlow.addColorStop(1, "rgba(7, 10, 16, 0)");
  ctx.fillStyle = leftGlow;
  ctx.fillRect(0, 320, width, 860);
  const rightGlow = ctx.createRadialGradient(840, 620, 20, 840, 620, 480);
  rightGlow.addColorStop(0, "rgba(251, 191, 36, 0.18)");
  rightGlow.addColorStop(1, "rgba(7, 10, 16, 0)");
  ctx.fillStyle = rightGlow;
  ctx.fillRect(0, 260, width, 860);
  const curve = data.backdropCurve;
  if (curve && curve.length >= 2) {
    const plotX = V3_SAFE_ZONE.left;
    const plotW = width - V3_SAFE_ZONE.left * 2;
    const plotTop = 490;
    const plotBot = 980;
    let minV = 0;
    let maxV = 0.5;
    let minIdx = 0;
    for (let i = 0; i < curve.length; i++) {
      if (curve[i] < minV) {
        minV = curve[i];
        minIdx = i;
      }
      if (curve[i] > maxV) maxV = curve[i];
    }
    const span = Math.max(1.5, maxV - minV);
    const padMin = minV - span * 0.18;
    const padMax = maxV + span * 0.22;
    const mapX = (idx) => plotX + idx / (curve.length - 1) * plotW;
    const mapY = (v) => lerp(plotBot, plotTop, clamp((v - padMin) / (padMax - padMin), 0, 1));
    ctx.save();
    ctx.fillStyle = "rgba(13, 19, 31, 0.62)";
    roundRect(ctx, plotX, plotTop - 20, plotW, plotBot - plotTop + 44, 22);
    ctx.fill();
    ctx.strokeStyle = "rgba(148, 163, 184, 0.14)";
    ctx.lineWidth = 1.5;
    ctx.stroke();
    const zeroY = mapY(0);
    ctx.strokeStyle = "rgba(255, 255, 255, 0.22)";
    ctx.lineWidth = 1.5;
    ctx.setLineDash([8, 8]);
    ctx.beginPath();
    ctx.moveTo(plotX + 20, zeroY);
    ctx.lineTo(plotX + plotW - 20, zeroY);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.font = `700 20px ${MONO}`;
    ctx.textAlign = "left";
    ctx.textBaseline = "bottom";
    ctx.fillStyle = "rgba(148, 163, 184, 0.72)";
    ctx.fillText("0.00% \u5E73\u76D8\u7EBF", plotX + 24, zeroY - 8);
    const drawProg = easeOutCubic(clamp((localF - 2) / 42, 0, 1));
    const maxFloat = drawProg * (curve.length - 1);
    const fullIdx = Math.floor(maxFloat);
    const frac = maxFloat - fullIdx;
    const tipX = fullIdx >= curve.length - 1 ? mapX(curve.length - 1) : mapX(fullIdx + frac);
    const tipVal = fullIdx >= curve.length - 1 ? curve[curve.length - 1] : lerp(curve[fullIdx], curve[fullIdx + 1], frac);
    const tipY = mapY(tipVal);
    if (drawProg > 0.01) {
      const areaGrad = ctx.createLinearGradient(0, plotTop, 0, plotBot);
      areaGrad.addColorStop(0, "rgba(251, 191, 36, 0.18)");
      areaGrad.addColorStop(0.55, "rgba(52, 211, 153, 0.22)");
      areaGrad.addColorStop(1, "rgba(52, 211, 153, 0.02)");
      ctx.fillStyle = areaGrad;
      ctx.beginPath();
      ctx.moveTo(mapX(0), plotBot + 8);
      for (let i = 0; i <= fullIdx; i++) {
        ctx.lineTo(mapX(i), mapY(curve[i]));
      }
      ctx.lineTo(tipX, tipY);
      ctx.lineTo(tipX, plotBot + 8);
      ctx.closePath();
      ctx.fill();
      const strokeGrad = ctx.createLinearGradient(plotX, 0, plotX + plotW, 0);
      strokeGrad.addColorStop(0, V3_COLORS.downGreen);
      strokeGrad.addColorStop(0.45, V3_COLORS.downGreen);
      strokeGrad.addColorStop(0.78, V3_COLORS.brandGold);
      strokeGrad.addColorStop(1, V3_COLORS.brandGoldLight);
      ctx.shadowColor = "rgba(251, 191, 36, 0.45)";
      ctx.shadowBlur = 18;
      ctx.strokeStyle = strokeGrad;
      ctx.lineWidth = 6;
      ctx.lineJoin = "round";
      ctx.lineCap = "round";
      ctx.beginPath();
      for (let i = 0; i <= fullIdx; i++) {
        const px = mapX(i);
        const py = mapY(curve[i]);
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.lineTo(tipX, tipY);
      ctx.stroke();
      ctx.shadowBlur = 0;
      ctx.fillStyle = "rgba(251, 191, 36, 0.35)";
      ctx.beginPath();
      ctx.arc(tipX, tipY, 16, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#FFFFFF";
      ctx.beginPath();
      ctx.arc(tipX, tipY, 7, 0, Math.PI * 2);
      ctx.fill();
    }
    if (data.backdropLowLabel && maxFloat >= minIdx) {
      const lowP = easeOutBack(clamp((maxFloat - minIdx) / 6, 0, 1));
      const lx = clamp(mapX(minIdx), plotX + 165, plotX + plotW - 180);
      const ly = Math.min(plotBot - 38, mapY(minV) + 12);
      ctx.save();
      ctx.globalAlpha = clamp(lowP, 0, 1);
      ctx.translate(lx, ly);
      ctx.scale(lerp(0.85, 1, clamp(lowP, 0, 1)), lerp(0.85, 1, clamp(lowP, 0, 1)));
      ctx.font = `900 25px ${FONT}`;
      const lw = ctx.measureText(data.backdropLowLabel).width + 34;
      ctx.fillStyle = "rgba(5, 150, 105, 0.92)";
      roundRect(ctx, -lw / 2, -24, lw, 48, 12);
      ctx.fill();
      ctx.strokeStyle = "#6EE7B7";
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillStyle = "#FFFFFF";
      ctx.fillText(data.backdropLowLabel, 0, 1);
      ctx.restore();
    }
    if (data.backdropCloseLabel && drawProg >= 0.88) {
      const closeP = easeOutBack(clamp((drawProg - 0.88) / 0.12, 0, 1));
      const cx = plotX + plotW - 160;
      const cy = Math.max(plotTop + 34, mapY(curve[curve.length - 1]) - 54);
      ctx.save();
      ctx.globalAlpha = clamp(closeP, 0, 1);
      ctx.translate(cx, cy);
      ctx.font = `900 26px ${FONT}`;
      const cw = ctx.measureText(data.backdropCloseLabel).width + 34;
      ctx.fillStyle = "rgba(251, 191, 36, 0.96)";
      roundRect(ctx, -cw / 2, -24, cw, 48, 12);
      ctx.fill();
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillStyle = "#090D14";
      ctx.fillText(data.backdropCloseLabel, 0, 1);
      ctx.restore();
    }
    ctx.restore();
  }
  drawV3TopChrome(rc, data.dateLabel, V3_COLORS.brandGold);
  const badgeT = easeOutCubic(clamp(localF / 10, 0, 1));
  ctx.save();
  ctx.globalAlpha = badgeT;
  ctx.font = `900 24px ${FONT}`;
  const sbW = ctx.measureText(data.seriesBadge).width + 32;
  ctx.fillStyle = V3_COLORS.brandGold;
  roundRect(ctx, V3_SAFE_ZONE.left, 138, sbW, 44, 10);
  ctx.fill();
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = "#090D14";
  ctx.fillText(data.seriesBadge, V3_SAFE_ZONE.left + sbW / 2, 161);
  const moodX = V3_SAFE_ZONE.left + sbW + 14;
  ctx.font = `800 23px ${FONT}`;
  const moodW = ctx.measureText(data.moodLabel).width + 30;
  ctx.fillStyle = "rgba(251, 146, 60, 0.16)";
  roundRect(ctx, moodX, 138, moodW, 44, 10);
  ctx.fill();
  ctx.strokeStyle = "rgba(251, 146, 60, 0.55)";
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.fillStyle = V3_COLORS.warnOrange;
  ctx.fillText(data.moodLabel, moodX + moodW / 2, 161);
  ctx.restore();
  const line1T = easeOutBack(clamp((localF - 4) / 14, 0, 1));
  ctx.save();
  ctx.globalAlpha = clamp(line1T, 0, 1);
  ctx.translate(V3_SAFE_ZONE.left, 256);
  ctx.scale(lerp(1.12, 1, clamp(line1T, 0, 1)), lerp(1.12, 1, clamp(line1T, 0, 1)));
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.font = `900 76px ${FONT}`;
  ctx.fillStyle = V3_COLORS.textPrimary;
  ctx.fillText(data.headlineLine1, 0, 0);
  ctx.restore();
  const line2T = easeOutBack(clamp((localF - 10) / 14, 0, 1));
  ctx.save();
  ctx.globalAlpha = clamp(line2T, 0, 1);
  ctx.translate(V3_SAFE_ZONE.left, 356);
  ctx.scale(lerp(1.18, 1, clamp(line2T, 0, 1)), lerp(1.18, 1, clamp(line2T, 0, 1)));
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.font = `900 84px ${FONT}`;
  if (data.accentWord && data.headlineLine2.includes(data.accentWord)) {
    const [prefix, suffix] = data.headlineLine2.split(data.accentWord);
    let curX = 0;
    if (prefix) {
      ctx.fillStyle = V3_COLORS.textPrimary;
      ctx.fillText(prefix, curX, 0);
      curX += ctx.measureText(prefix).width;
    }
    const accentW = ctx.measureText(data.accentWord).width;
    ctx.fillStyle = "rgba(251, 191, 36, 0.22)";
    roundRect(ctx, curX - 8, -48, accentW + 16, 96, 14);
    ctx.fill();
    ctx.fillStyle = V3_COLORS.brandGold;
    ctx.fillText(data.accentWord, curX, 0);
    curX += accentW;
    if (suffix) {
      ctx.fillStyle = V3_COLORS.textPrimary;
      ctx.fillText(suffix, curX, 0);
    }
  } else {
    ctx.fillStyle = V3_COLORS.brandGold;
    ctx.fillText(data.headlineLine2, 0, 0);
  }
  ctx.restore();
  const kpiX = V3_SAFE_ZONE.left;
  const kpiW = 876;
  const kpiH = 136;
  const kpiGap = 20;
  const kpiStartY = 1068;
  data.metrics.forEach((m, idx) => {
    const enterF = 18 + idx * 8;
    if (localF < enterF) return;
    const p = easeOutCubic(clamp((localF - enterF) / 14, 0, 1));
    const cardY = kpiStartY + idx * (kpiH + kpiGap);
    const toneColor = resolveV3ToneColor(m.tone);
    ctx.save();
    ctx.globalAlpha = p;
    ctx.translate(lerp(-70, 0, p), 0);
    ctx.fillStyle = "rgba(13, 19, 31, 0.9)";
    roundRect(ctx, kpiX, cardY, kpiW, kpiH, 18);
    ctx.fill();
    ctx.strokeStyle = `${toneColor}66`;
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.fillStyle = toneColor;
    roundRect(ctx, kpiX, cardY + 18, 9, kpiH - 36, 4);
    ctx.fill();
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.font = `900 32px ${FONT}`;
    ctx.fillStyle = V3_COLORS.textPrimary;
    ctx.fillText(m.label, kpiX + 30, cardY + (m.sublabel ? 48 : kpiH / 2));
    if (m.sublabel) {
      ctx.font = `600 23px ${FONT}`;
      ctx.fillStyle = V3_COLORS.textMuted;
      ctx.fillText(m.sublabel, kpiX + 30, cardY + 94);
    }
    ctx.textAlign = "right";
    ctx.font = `900 56px ${MONO}, ${FONT}`;
    ctx.fillStyle = toneColor;
    ctx.fillText(m.value, kpiX + kpiW - 28, cardY + kpiH / 2 + 2);
    ctx.restore();
  });
  drawV3SafeFooterWatermark(ctx, width);
  const remaining = shot.durationFrames - 1 - localF;
  if (remaining < 6) {
    const wipeT = easeOutCubic(clamp((6 - remaining) / 6, 0, 1));
    ctx.fillStyle = `rgba(7, 10, 16, ${wipeT * 0.72})`;
    ctx.fillRect(0, 0, width, height);
  }
}

// src/video/engine/scenes/V3EditorialStoryScene.ts
function renderV3EditorialStoryScene(rc, data) {
  const { ctx, localFrame: localF, shot, timeline, assets } = rc;
  const { width, height } = timeline;
  const accent = resolveV3ToneColor(data.accentTone);
  const progress = clamp(localF / Math.max(1, shot.durationFrames - 1), 0, 1);
  let shakeX = 0;
  let shakeY = 0;
  if (data.variant === "vs_split_cards") {
    const dt = localF - 122;
    if (dt >= 0 && dt < 12) {
      const mag = (1 - dt / 12) * 7;
      shakeX = Math.sin(dt * 3.1) * mag;
      shakeY = Math.cos(dt * 2.5) * mag;
    }
  }
  ctx.save();
  ctx.translate(shakeX, shakeY);
  const img = assets.imagesBySrc[data.imageSrc];
  const zoom = lerp(1.03, 1.11, easeOutCubic(progress));
  const panY = lerp(-0.02, 0.03, progress);
  drawCroppedCoverImage(
    ctx,
    img,
    0,
    0,
    width,
    height,
    { x: 0, y: 0, w: 1, h: 1 },
    zoom,
    0,
    panY,
    true
  );
  const scrim = ctx.createLinearGradient(0, 0, 0, height);
  scrim.addColorStop(0, "rgba(7, 10, 16, 0.92)");
  scrim.addColorStop(0.24, "rgba(7, 10, 16, 0.72)");
  scrim.addColorStop(0.42, "rgba(7, 10, 16, 0.42)");
  scrim.addColorStop(0.68, "rgba(7, 10, 16, 0.74)");
  scrim.addColorStop(0.84, "rgba(7, 10, 16, 0.94)");
  scrim.addColorStop(1, "rgba(7, 10, 16, 0.98)");
  ctx.fillStyle = scrim;
  ctx.fillRect(0, 0, width, height);
  drawV3TopChrome(rc, data.headerTag, accent);
  const padX = V3_SAFE_ZONE.left;
  const topFullW = width - padX * 2;
  const lowerSafeW = 880;
  const headP = easeOutCubic(clamp(localF / 14, 0, 1));
  ctx.save();
  ctx.globalAlpha = headP;
  ctx.translate(0, lerp(-18, 0, headP));
  ctx.font = `900 23px ${FONT}`;
  const kickerW = ctx.measureText(data.kicker).width + 32;
  ctx.fillStyle = `${accent}26`;
  roundRect(ctx, padX, 134, kickerW, 40, 10);
  ctx.fill();
  ctx.strokeStyle = `${accent}88`;
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = accent;
  ctx.fillText(data.kicker, padX + kickerW / 2, 155);
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  ctx.font = `900 58px ${FONT}`;
  ctx.fillStyle = V3_COLORS.textPrimary;
  const nextY = drawWrappedText(ctx, data.headline, padX, 192, topFullW, 70);
  ctx.font = `700 26px ${FONT}`;
  ctx.fillStyle = V3_COLORS.textSecondary;
  drawWrappedText(ctx, data.subheadline, padX, nextY + 6, topFullW, 36);
  ctx.restore();
  if (data.variant === "macro_gauge" && data.macroMeter) {
    renderMacroGaugeVariant(ctx, data.macroMeter, localF, padX, lowerSafeW);
  } else if (data.variant === "vs_split_cards" && data.vsSplit) {
    renderVsSplitVariant(ctx, data.vsSplit, localF, padX, lowerSafeW);
  } else if (data.variant === "catalyst_chain" && data.catalystChain) {
    renderCatalystChainVariant(ctx, data.catalystChain, localF, padX, lowerSafeW);
  }
  const takeP = easeOutCubic(clamp((localF - 24) / 14, 0, 1));
  if (takeP > 0) {
    const dockY = 1390;
    const dockH = 144;
    ctx.save();
    ctx.globalAlpha = takeP;
    ctx.translate(0, lerp(28, 0, takeP));
    ctx.fillStyle = "rgba(13, 19, 31, 0.94)";
    roundRect(ctx, padX, dockY, lowerSafeW, dockH, 16);
    ctx.fill();
    ctx.strokeStyle = `${accent}77`;
    ctx.lineWidth = 1.8;
    ctx.stroke();
    ctx.fillStyle = accent;
    roundRect(ctx, padX, dockY + 18, 8, dockH - 36, 4);
    ctx.fill();
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    ctx.font = `800 21px ${FONT}`;
    ctx.fillStyle = accent;
    ctx.fillText("\u76D8\u524D\u8981\u70B9\u63D0\u70BC", padX + 24, dockY + 16);
    ctx.font = `800 27px ${FONT}`;
    ctx.fillStyle = V3_COLORS.textPrimary;
    drawWrappedText(ctx, data.bottomTakeaway, padX + 24, dockY + 52, lowerSafeW - 44, 38);
    ctx.restore();
  }
  drawV3SafeFooterWatermark(
    ctx,
    width,
    data.disclaimer || "\u76D8\u524D\u4E00\u6863 \xB7 \u5B8F\u89C2\u4E0E\u884C\u4E1A\u8109\u7EDC\u68B3\u7406\uFF08\u4E0D\u6784\u6210\u6295\u8D44\u5EFA\u8BAE\uFF09"
  );
  drawV3SceneEntrySweep(ctx, width, height, localF, accent);
  ctx.restore();
}
function renderMacroGaugeVariant(ctx, meter, localF, padX, safeW) {
  const barEnter = easeOutCubic(clamp((localF - 10) / 16, 0, 1));
  if (barEnter > 0) {
    const cardY = 486;
    const cardH = 318;
    ctx.save();
    ctx.globalAlpha = barEnter;
    ctx.translate(0, lerp(34, 0, barEnter));
    ctx.fillStyle = "rgba(13, 19, 31, 0.88)";
    roundRect(ctx, padX, cardY, safeW, cardH, 20);
    ctx.fill();
    ctx.strokeStyle = "rgba(251, 146, 60, 0.45)";
    ctx.lineWidth = 1.8;
    ctx.stroke();
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    ctx.font = `900 28px ${FONT}`;
    ctx.fillStyle = V3_COLORS.textSecondary;
    ctx.fillText(meter.label, padX + 28, cardY + 26);
    const valProg = easeOutCubic(clamp((localF - 18) / 42, 0, 1));
    const curVal = lerp(meter.startValue, meter.endValue, valProg);
    const exceeded = curVal > meter.expectationValue;
    ctx.textAlign = "right";
    ctx.font = `900 72px ${MONO}`;
    ctx.fillStyle = exceeded ? V3_COLORS.warnOrange : V3_COLORS.brandGold;
    ctx.fillText(`${curVal.toFixed(1)}${meter.unit}`, padX + safeW - 28, cardY + 18);
    const trackX = padX + 28;
    const trackY = cardY + 132;
    const trackW = safeW - 56;
    const trackH = 34;
    const minScale = Math.min(2, meter.startValue - 0.5);
    const maxScale = Math.max(3.6, meter.endValue + 0.3);
    const toTrackX = (v) => trackX + clamp((v - minScale) / (maxScale - minScale), 0, 1) * trackW;
    ctx.fillStyle = "rgba(255, 255, 255, 0.08)";
    roundRect(ctx, trackX, trackY, trackW, trackH, 10);
    ctx.fill();
    const fillW = Math.max(12, toTrackX(curVal) - trackX);
    const fillGrad = ctx.createLinearGradient(trackX, 0, trackX + fillW, 0);
    fillGrad.addColorStop(0, V3_COLORS.brandGold);
    fillGrad.addColorStop(1, exceeded ? V3_COLORS.warnOrange : V3_COLORS.brandGoldLight);
    ctx.fillStyle = fillGrad;
    roundRect(ctx, trackX, trackY, fillW, trackH, 10);
    ctx.fill();
    const expX = toTrackX(meter.expectationValue);
    ctx.strokeStyle = V3_COLORS.textPrimary;
    ctx.lineWidth = 3;
    ctx.setLineDash([6, 5]);
    ctx.beginPath();
    ctx.moveTo(expX, trackY - 14);
    ctx.lineTo(expX, trackY + trackH + 14);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.textAlign = "center";
    ctx.textBaseline = "bottom";
    ctx.font = `800 20px ${FONT}`;
    ctx.fillStyle = V3_COLORS.brandGoldLight;
    ctx.fillText(meter.expectationLabel, expX, trackY - 18);
    ctx.fillStyle = "rgba(251, 146, 60, 0.14)";
    roundRect(ctx, padX + 28, cardY + 206, safeW - 56, 86, 12);
    ctx.fill();
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    ctx.font = `900 25px ${FONT}`;
    ctx.fillStyle = V3_COLORS.warnOrange;
    ctx.fillText(meter.statusTitle, padX + 46, cardY + 218);
    ctx.font = `600 22px ${FONT}`;
    ctx.fillStyle = V3_COLORS.textSecondary;
    ctx.fillText(meter.statusDetail, padX + 46, cardY + 254);
    ctx.restore();
  }
  const rowStart = 58;
  if (localF >= rowStart) {
    const p = easeOutCubic(clamp((localF - rowStart) / 16, 0, 1));
    const rowY = 834;
    const rowH = 524;
    const leftW = 368;
    const gap = 18;
    const rightW = safeW - leftW - gap;
    ctx.save();
    ctx.globalAlpha = p;
    ctx.fillStyle = "rgba(13, 19, 31, 0.9)";
    roundRect(ctx, padX, rowY, leftW, rowH, 20);
    ctx.fill();
    ctx.strokeStyle = "rgba(251, 191, 36, 0.35)";
    ctx.lineWidth = 1.6;
    ctx.stroke();
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    ctx.font = `900 26px ${FONT}`;
    ctx.fillStyle = V3_COLORS.brandGold;
    ctx.fillText(meter.gaugeLabel, padX + leftW / 2, rowY + 28);
    const cx = padX + leftW / 2;
    const cy = rowY + 240;
    const radius = 112;
    const gaugeT = easeOutCubic(clamp((localF - rowStart - 8) / 38, 0, 1));
    const curPct = meter.gaugePct * gaugeT;
    ctx.strokeStyle = "rgba(255, 255, 255, 0.1)";
    ctx.lineWidth = 22;
    ctx.beginPath();
    ctx.arc(cx, cy, radius, Math.PI * 0.75, Math.PI * 2.25);
    ctx.stroke();
    const startAngle = Math.PI * 0.75;
    const endAngle = startAngle + Math.PI * 1.5 * (curPct / 100);
    const arcGrad = ctx.createLinearGradient(cx - radius, cy, cx + radius, cy);
    arcGrad.addColorStop(0, V3_COLORS.brandGold);
    arcGrad.addColorStop(1, V3_COLORS.warnOrange);
    ctx.strokeStyle = arcGrad;
    ctx.lineWidth = 22;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.arc(cx, cy, radius, startAngle, endAngle);
    ctx.stroke();
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = `900 62px ${MONO}`;
    ctx.fillStyle = V3_COLORS.textPrimary;
    ctx.fillText(`${Math.round(curPct)}%`, cx, cy - 4);
    ctx.font = `700 20px ${FONT}`;
    ctx.fillStyle = V3_COLORS.textMuted;
    ctx.fillText("\u5229\u7387\u7EF4\u6301\u9AD8\u4F4D\u9884\u671F", cx, cy + 46);
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    ctx.font = `700 23px ${FONT}`;
    ctx.fillStyle = V3_COLORS.textSecondary;
    drawWrappedText(ctx, meter.gaugeSubtitle, cx, rowY + 402, leftW - 44, 32);
    const rx = padX + leftW + gap;
    ctx.fillStyle = "rgba(13, 19, 31, 0.9)";
    roundRect(ctx, rx, rowY, rightW, rowH, 20);
    ctx.fill();
    ctx.strokeStyle = "rgba(52, 211, 153, 0.34)";
    ctx.lineWidth = 1.6;
    ctx.stroke();
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    ctx.font = `900 26px ${FONT}`;
    ctx.fillStyle = V3_COLORS.textPrimary;
    ctx.fillText("\u9AD8\u4F30\u503C\u79D1\u6280\u80A1\u76D8\u4E2D\u627F\u538B", rx + 26, rowY + 28);
    ctx.font = `700 20px ${FONT}`;
    ctx.fillStyle = V3_COLORS.textMuted;
    ctx.fillText("A\u80A1\u7EA2\u6DA8\u7EFF\u8DCC\u8272\u7CFB \xB7 \u9694\u591C\u6CE2\u52A8\u6620\u5C04", rx + 26, rowY + 66);
    const tickers = meter.affectedTickers.slice(0, 4);
    const tGap = 14;
    const tH = 88;
    tickers.forEach((tk, idx) => {
      const tkEnter = rowStart + 14 + idx * 8;
      const tp = easeOutCubic(clamp((localF - tkEnter) / 12, 0, 1));
      if (tp <= 0) return;
      const ty = rowY + 112 + idx * (tH + tGap);
      const col = resolveV3ToneColor(tk.tone);
      ctx.save();
      ctx.globalAlpha = tp;
      ctx.translate(lerp(28, 0, tp), 0);
      ctx.fillStyle = `${col}16`;
      roundRect(ctx, rx + 24, ty, rightW - 48, tH, 14);
      ctx.fill();
      ctx.strokeStyle = `${col}55`;
      ctx.lineWidth = 1.4;
      ctx.stroke();
      ctx.fillStyle = col;
      roundRect(ctx, rx + 24, ty + 14, 7, tH - 28, 4);
      ctx.fill();
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.font = `900 29px ${FONT}`;
      ctx.fillStyle = V3_COLORS.textPrimary;
      ctx.fillText(tk.label, rx + 46, ty + tH / 2);
      ctx.textAlign = "right";
      ctx.font = `900 36px ${MONO}`;
      ctx.fillStyle = col;
      ctx.fillText(tk.value, rx + rightW - 42, ty + tH / 2 + 1);
      ctx.restore();
    });
    ctx.restore();
  }
}
function renderVsSplitVariant(ctx, vs, localF, padX, safeW) {
  const dropEnter = easeOutCubic(clamp((localF - 8) / 14, 0, 1));
  if (dropEnter > 0) {
    const cardY = 472;
    const cardH = 264;
    ctx.save();
    ctx.globalAlpha = dropEnter;
    ctx.translate(0, lerp(30, 0, dropEnter));
    ctx.fillStyle = "rgba(13, 19, 31, 0.9)";
    roundRect(ctx, padX, cardY, safeW, cardH, 20);
    ctx.fill();
    ctx.strokeStyle = "rgba(251, 146, 60, 0.45)";
    ctx.lineWidth = 1.6;
    ctx.stroke();
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    ctx.font = `900 28px ${FONT}`;
    ctx.fillStyle = V3_COLORS.textPrimary;
    ctx.fillText(vs.dropTitle, padX + 26, cardY + 24);
    const animT = easeOutCubic(clamp((localF - 16) / 36, 0, 1));
    const curDrop = Math.round(lerp(0, vs.dropPct, animT));
    ctx.textAlign = "right";
    ctx.font = `900 54px ${MONO}`;
    ctx.fillStyle = V3_COLORS.downGreen;
    ctx.fillText(`${curDrop}%`, padX + safeW - 26, cardY + 18);
    const trackX = padX + 26;
    const trackY = cardY + 104;
    const trackW = safeW - 52;
    const trackH = 42;
    ctx.fillStyle = "rgba(255, 255, 255, 0.08)";
    roundRect(ctx, trackX, trackY, trackW, trackH, 10);
    ctx.fill();
    const shrinkFrac = lerp(1, Math.max(0.25, 1 + vs.dropPct / 100), animT);
    const barGrad = ctx.createLinearGradient(trackX, 0, trackX + trackW * shrinkFrac, 0);
    barGrad.addColorStop(0, V3_COLORS.infoCyan);
    barGrad.addColorStop(1, V3_COLORS.downGreen);
    ctx.fillStyle = barGrad;
    roundRect(ctx, trackX, trackY, trackW * shrinkFrac, trackH, 10);
    ctx.fill();
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    ctx.font = `800 23px ${MONO}, ${FONT}`;
    ctx.fillStyle = V3_COLORS.downGreen;
    ctx.fillText(`\u73B0\u4EF7 ${vs.dropEndLabel}`, trackX, trackY + 56);
    ctx.textAlign = "right";
    ctx.fillStyle = V3_COLORS.textMuted;
    ctx.fillText(`\u524D\u671F\u9AD8\u4F4D ${vs.dropStartLabel}`, trackX + trackW, trackY + 56);
    ctx.textAlign = "left";
    ctx.font = `700 23px ${FONT}`;
    ctx.fillStyle = V3_COLORS.textSecondary;
    ctx.fillText(vs.dropDetail, trackX, cardY + 210);
    ctx.restore();
  }
  const splitStart = 52;
  if (localF >= splitStart) {
    const lp = easeOutCubic(clamp((localF - splitStart) / 14, 0, 1));
    const rp = easeOutCubic(clamp((localF - (splitStart + 12)) / 14, 0, 1));
    const cardY = 766;
    const cardH = 582;
    const gap = 22;
    const colW = (safeW - gap) / 2;
    const leftCol = resolveV3ToneColor(vs.leftCard.tone);
    ctx.save();
    ctx.globalAlpha = lp;
    ctx.translate(lerp(-45, 0, lp), 0);
    ctx.fillStyle = "rgba(13, 19, 31, 0.92)";
    roundRect(ctx, padX, cardY, colW, cardH, 20);
    ctx.fill();
    ctx.strokeStyle = `${leftCol}88`;
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.fillStyle = `${leftCol}24`;
    roundRect(ctx, padX + 24, cardY + 26, 200, 38, 10);
    ctx.fill();
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = `900 21px ${FONT}`;
    ctx.fillStyle = leftCol;
    ctx.fillText(vs.leftCard.badge, padX + 124, cardY + 45);
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    ctx.font = `900 34px ${FONT}`;
    ctx.fillStyle = V3_COLORS.textPrimary;
    drawWrappedText(ctx, vs.leftCard.title, padX + 24, cardY + 90, colW - 48, 44);
    ctx.font = `900 68px ${MONO}`;
    ctx.fillStyle = leftCol;
    ctx.fillText(vs.leftCard.metric, padX + 24, cardY + 216);
    ctx.fillStyle = "rgba(255, 255, 255, 0.1)";
    ctx.fillRect(padX + 24, cardY + 318, colW - 48, 1);
    ctx.font = `700 24px ${FONT}`;
    ctx.fillStyle = V3_COLORS.textSecondary;
    drawWrappedText(ctx, vs.leftCard.detail, padX + 24, cardY + 344, colW - 48, 36);
    ctx.restore();
    if (rp > 0) {
      const rx = padX + colW + gap;
      const rightCol = resolveV3ToneColor(vs.rightCard.tone);
      ctx.save();
      ctx.globalAlpha = rp;
      ctx.translate(lerp(45, 0, rp), 0);
      ctx.fillStyle = "rgba(13, 19, 31, 0.92)";
      roundRect(ctx, rx, cardY, colW, cardH, 20);
      ctx.fill();
      ctx.strokeStyle = `${rightCol}88`;
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.fillStyle = `${rightCol}24`;
      roundRect(ctx, rx + 24, cardY + 26, 200, 38, 10);
      ctx.fill();
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.font = `900 21px ${FONT}`;
      ctx.fillStyle = rightCol;
      ctx.fillText(vs.rightCard.badge, rx + 124, cardY + 45);
      ctx.textAlign = "left";
      ctx.textBaseline = "top";
      ctx.font = `900 34px ${FONT}`;
      ctx.fillStyle = V3_COLORS.textPrimary;
      drawWrappedText(ctx, vs.rightCard.title, rx + 24, cardY + 90, colW - 48, 44);
      ctx.font = `900 68px ${MONO}`;
      ctx.fillStyle = rightCol;
      ctx.fillText(vs.rightCard.metric, rx + 24, cardY + 216);
      ctx.fillStyle = "rgba(255, 255, 255, 0.1)";
      ctx.fillRect(rx + 24, cardY + 318, colW - 48, 1);
      ctx.font = `700 24px ${FONT}`;
      ctx.fillStyle = V3_COLORS.textSecondary;
      drawWrappedText(ctx, vs.rightCard.detail, rx + 24, cardY + 344, colW - 48, 36);
      ctx.restore();
    }
    if (rp > 0.2) {
      const vsp = easeOutBack(clamp((localF - (splitStart + 18)) / 12, 0, 1));
      const vcx = padX + safeW / 2;
      const vcy = cardY + 252;
      ctx.save();
      ctx.translate(vcx, vcy);
      ctx.scale(vsp, vsp);
      ctx.fillStyle = "#070A10";
      ctx.beginPath();
      ctx.arc(0, 0, 42, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = V3_COLORS.brandGold;
      ctx.lineWidth = 3.5;
      ctx.stroke();
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.font = `900 32px ${MONO}`;
      ctx.fillStyle = V3_COLORS.brandGold;
      ctx.fillText("VS", 0, 2);
      ctx.restore();
    }
    const stampStart = 120;
    if (localF >= stampStart && vs.stampText) {
      const sp = easeOutBack(clamp((localF - stampStart) / 10, 0, 1));
      const scale = lerp(2.2, 1, clamp(sp, 0, 1));
      ctx.save();
      ctx.globalAlpha = clamp(sp * 1.4, 0, 1);
      ctx.translate(padX + safeW / 2, cardY + cardH - 76);
      ctx.rotate(-0.07);
      ctx.scale(scale, scale);
      ctx.font = `900 40px ${FONT}`;
      const sw = ctx.measureText(vs.stampText).width + 58;
      ctx.fillStyle = "rgba(234, 88, 12, 0.94)";
      roundRect(ctx, -sw / 2, -38, sw, 76, 14);
      ctx.fill();
      ctx.strokeStyle = "#FED7AA";
      ctx.lineWidth = 3.5;
      ctx.stroke();
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillStyle = "#FFFFFF";
      ctx.fillText(vs.stampText, 0, 2);
      ctx.restore();
    }
  }
}
function renderCatalystChainVariant(ctx, cat, localF, padX, safeW) {
  const cardH = 208;
  const cardGap = 18;
  cat.events.slice(0, 2).forEach((ev, idx) => {
    const enterF = 10 + idx * 24;
    if (localF < enterF) return;
    const p = easeOutCubic(clamp((localF - enterF) / 14, 0, 1));
    const cardY = 472 + idx * (cardH + cardGap);
    const toneColor = resolveV3ToneColor(ev.tone);
    ctx.save();
    ctx.globalAlpha = p;
    ctx.translate(lerp(idx === 0 ? -44 : 44, 0, p), 0);
    ctx.fillStyle = "rgba(13, 19, 31, 0.9)";
    roundRect(ctx, padX, cardY, safeW, cardH, 20);
    ctx.fill();
    ctx.strokeStyle = `${toneColor}66`;
    ctx.lineWidth = 1.8;
    ctx.stroke();
    ctx.fillStyle = toneColor;
    roundRect(ctx, padX + 20, cardY + 22, 66, 66, 14);
    ctx.fill();
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = `900 32px ${MONO}`;
    ctx.fillStyle = "#070A10";
    ctx.fillText(ev.indexLabel, padX + 53, cardY + 56);
    ctx.font = `800 20px ${FONT}`;
    const tw = ctx.measureText(ev.timeTag).width + 24;
    ctx.fillStyle = `${toneColor}22`;
    roundRect(ctx, padX + 104, cardY + 22, tw, 32, 8);
    ctx.fill();
    ctx.fillStyle = toneColor;
    ctx.fillText(ev.timeTag, padX + 104 + tw / 2, cardY + 38);
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    ctx.font = `900 32px ${FONT}`;
    ctx.fillStyle = V3_COLORS.textPrimary;
    ctx.fillText(ev.title, padX + 104, cardY + 62);
    const maxDetailW = ev.highlightMetric ? safeW - 310 : safeW - 130;
    ctx.font = `700 23px ${FONT}`;
    ctx.fillStyle = V3_COLORS.textSecondary;
    drawWrappedText(ctx, ev.detail, padX + 104, cardY + 108, maxDetailW, 34);
    if (ev.highlightMetric) {
      const hm = ev.highlightMetric;
      const cntT = easeOutCubic(clamp((localF - enterF - 8) / 36, 0, 1));
      const val = Math.round(lerp(hm.startValue, hm.endValue, cntT));
      ctx.fillStyle = `${toneColor}1A`;
      roundRect(ctx, padX + safeW - 208, cardY + 36, 186, 136, 14);
      ctx.fill();
      ctx.strokeStyle = `${toneColor}66`;
      ctx.lineWidth = 1.4;
      ctx.stroke();
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.font = `800 19px ${FONT}`;
      ctx.fillStyle = V3_COLORS.textMuted;
      ctx.fillText(hm.label, padX + safeW - 115, cardY + 68);
      ctx.font = `900 44px ${MONO}, ${FONT}`;
      ctx.fillStyle = toneColor;
      ctx.fillText(`${val}${hm.suffix}`, padX + safeW - 115, cardY + 124);
    }
    ctx.restore();
  });
  const chainStart = 68;
  if (localF >= chainStart) {
    const cp = easeOutCubic(clamp((localF - chainStart) / 14, 0, 1));
    const boxY = 932;
    const boxH = 292;
    ctx.save();
    ctx.globalAlpha = cp;
    ctx.fillStyle = "rgba(13, 19, 31, 0.9)";
    roundRect(ctx, padX, boxY, safeW, boxH, 20);
    ctx.fill();
    ctx.strokeStyle = "rgba(56, 189, 248, 0.36)";
    ctx.lineWidth = 1.6;
    ctx.stroke();
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    ctx.font = `900 26px ${FONT}`;
    ctx.fillStyle = V3_COLORS.infoCyan;
    ctx.fillText(cat.chainLabel, padX + 26, boxY + 24);
    const nodes = cat.chainNodes.slice(0, 5);
    const nGap = 12;
    const nW = (safeW - 52 - nGap * (nodes.length - 1)) / nodes.length;
    const nY = boxY + 78;
    const nH = 184;
    nodes.forEach((node, idx) => {
      const nodeEnter = chainStart + 8 + idx * 10;
      const np = easeOutBack(clamp((localF - nodeEnter) / 12, 0, 1));
      const nx = padX + 26 + idx * (nW + nGap);
      const toneColor = resolveV3ToneColor(node.tone);
      const isLit = localF >= nodeEnter;
      ctx.save();
      ctx.globalAlpha = isLit ? clamp(np, 0, 1) : 0.25;
      ctx.translate(nx + nW / 2, nY + nH / 2);
      const sc = isLit ? lerp(0.86, 1, clamp(np, 0, 1)) : 0.92;
      ctx.scale(sc, sc);
      ctx.translate(-(nx + nW / 2), -(nY + nH / 2));
      ctx.fillStyle = isLit ? `${toneColor}22` : "rgba(255, 255, 255, 0.04)";
      roundRect(ctx, nx, nY, nW, nH, 14);
      ctx.fill();
      ctx.strokeStyle = isLit ? toneColor : "rgba(255, 255, 255, 0.1)";
      ctx.lineWidth = isLit ? 2 : 1;
      ctx.stroke();
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.font = `900 24px ${MONO}`;
      ctx.fillStyle = toneColor;
      ctx.fillText(node.idx, nx + nW / 2, nY + 42);
      ctx.fillStyle = toneColor;
      ctx.beginPath();
      ctx.arc(nx + nW / 2, nY + 76, 4, 0, Math.PI * 2);
      ctx.fill();
      ctx.font = `900 25px ${FONT}`;
      ctx.fillStyle = V3_COLORS.textPrimary;
      drawWrappedText(ctx, node.name, nx + nW / 2, nY + 104, nW - 14, 32);
      ctx.restore();
    });
    ctx.restore();
  }
  const cautStart = 112;
  if (localF >= cautStart && cat.cautionBanner) {
    const p = easeOutCubic(clamp((localF - cautStart) / 14, 0, 1));
    ctx.save();
    ctx.globalAlpha = p;
    ctx.fillStyle = "rgba(251, 146, 60, 0.14)";
    roundRect(ctx, padX, 1248, safeW, 114, 14);
    ctx.fill();
    ctx.strokeStyle = "rgba(251, 146, 60, 0.5)";
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    ctx.font = `800 23px ${FONT}`;
    ctx.fillStyle = V3_COLORS.warnOrange;
    drawWrappedText(ctx, cat.cautionBanner, padX + 24, 1268, safeW - 48, 34);
    ctx.restore();
  }
}

// src/video/engine/scenes/V3MarketPulseScene.ts
function renderV3MarketPulseScene(rc, data) {
  const { ctx, localFrame: localF, timeline } = rc;
  const { width, height } = timeline;
  drawV3ObsidianBackdrop(ctx, width, height, V3_COLORS.infoCyan);
  drawV3TopChrome(rc, data.headerTag, V3_COLORS.infoCyan);
  const padX = V3_SAFE_ZONE.left;
  const topFullW = width - padX * 2;
  const lowerSafeW = 880;
  const usTagP = easeOutCubic(clamp(localF / 12, 0, 1));
  ctx.save();
  ctx.globalAlpha = usTagP;
  ctx.fillStyle = V3_COLORS.infoCyan;
  roundRect(ctx, padX, 130, 8, 32, 4);
  ctx.fill();
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.font = `900 30px ${FONT}`;
  ctx.fillStyle = V3_COLORS.textPrimary;
  ctx.fillText("\u9694\u591C\u7F8E\u80A1 \xB7 \u76D8\u4E2D\u5267\u70C8\u9707\u8361", padX + 20, 146);
  ctx.textAlign = "right";
  ctx.font = `700 21px ${FONT}`;
  ctx.fillStyle = V3_COLORS.textMuted;
  ctx.fillText("\u7EA2\u6DA8\u7EFF\u8DCC \xB7 \u6DA8\u8DCC\u5E45 + \u5B9E\u76D8\u5206\u65F6", padX + topFullW, 147);
  ctx.restore();
  const usGap = 18;
  const usCardW = (topFullW - usGap) / 2;
  const usCardY = 178;
  const usCardH = 336;
  data.usIndices.forEach((item, idx) => {
    const cx = padX + idx * (usCardW + usGap);
    const enterF = 4 + idx * 8;
    const priceCol = resolvePriceColor(item.changePct);
    drawCleanIndexCard(ctx, cx, usCardY, usCardW, usCardH, item, localF, enterF, idx === 0 ? "left" : "right", {
      accentColorOverride: priceCol,
      light: false
    });
    const extremeBadge = data.usExtremeBadges?.[idx];
    if (extremeBadge && localF >= enterF + 22) {
      const bp = easeOutCubic(clamp((localF - (enterF + 22)) / 10, 0, 1));
      ctx.save();
      ctx.globalAlpha = bp;
      ctx.font = `800 20px ${MONO}, ${FONT}`;
      const bw = ctx.measureText(extremeBadge).width + 22;
      const bx = cx + usCardW - bw - 18;
      const by = usCardY + usCardH - 68;
      ctx.fillStyle = "rgba(5, 150, 105, 0.92)";
      roundRect(ctx, bx, by, bw, 32, 8);
      ctx.fill();
      ctx.strokeStyle = "rgba(110, 231, 183, 0.85)";
      ctx.lineWidth = 1.2;
      ctx.stroke();
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillStyle = "#FFFFFF";
      ctx.fillText(extremeBadge, bx + bw / 2, by + 16);
      ctx.restore();
    }
  });
  drawTypewriterSummaryStrip(
    ctx,
    padX,
    528,
    topFullW,
    126,
    V3_COLORS.brandGold,
    data.usHeadline,
    data.usReason,
    localF,
    16,
    22,
    62,
    25,
    23,
    82,
    false
  );
  const asiaStart = 72;
  if (localF >= asiaStart) {
    const asiaTagP = easeOutCubic(clamp((localF - asiaStart) / 12, 0, 1));
    ctx.save();
    ctx.globalAlpha = asiaTagP;
    ctx.fillStyle = V3_COLORS.brandGold;
    roundRect(ctx, padX, 682, 8, 32, 4);
    ctx.fill();
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.font = `900 30px ${FONT}`;
    ctx.fillStyle = V3_COLORS.textPrimary;
    ctx.fillText("\u4ECA\u6668\u4E9A\u592A \xB7 \u5F00\u76D8\u5206\u5316\u627F\u538B", padX + 20, 698);
    ctx.restore();
    const asiaGap = 16;
    const asiaCardW = (lowerSafeW - asiaGap) / 2;
    const asiaCardY = 730;
    const asiaCardH = 326;
    data.asiaIndices.forEach((item, idx) => {
      const cx = padX + idx * (asiaCardW + asiaGap);
      const enterF = asiaStart + 4 + idx * 8;
      const priceCol = resolvePriceColor(item.changePct);
      drawCleanIndexCard(
        ctx,
        cx,
        asiaCardY,
        asiaCardW,
        asiaCardH,
        item,
        localF,
        enterF,
        idx === 0 ? "left" : "right",
        {
          accentColorOverride: priceCol,
          light: false
        }
      );
    });
    drawTypewriterSummaryStrip(
      ctx,
      padX,
      1070,
      lowerSafeW,
      126,
      V3_COLORS.infoCyan,
      data.asiaHeadline,
      data.asiaReason,
      localF,
      asiaStart + 14,
      asiaStart + 20,
      asiaStart + 58,
      25,
      23,
      asiaStart + 76,
      false
    );
  }
  const comStart = 132;
  if (localF >= comStart) {
    const p = easeOutCubic(clamp((localF - comStart) / 16, 0, 1));
    const threshold = data.anomalyThresholdPct ?? 2.5;
    const anomalous = data.commodityWatchlist.filter((c) => Math.abs(c.changePct) >= threshold);
    const boxY = 1222;
    const boxH = 310;
    ctx.save();
    ctx.globalAlpha = p;
    ctx.translate(0, lerp(44, 0, p));
    ctx.fillStyle = "rgba(15, 23, 42, 0.88)";
    roundRect(ctx, padX, boxY, lowerSafeW, boxH, 18);
    ctx.fill();
    ctx.strokeStyle = anomalous.length > 0 ? "rgba(251, 146, 60, 0.55)" : "rgba(148, 163, 184, 0.24)";
    ctx.lineWidth = 1.6;
    ctx.stroke();
    const badgeColor = anomalous.length > 0 ? V3_COLORS.warnOrange : V3_COLORS.textMuted;
    ctx.fillStyle = anomalous.length > 0 ? "rgba(251, 146, 60, 0.18)" : "rgba(148, 163, 184, 0.14)";
    roundRect(ctx, padX + 20, boxY + 18, 224, 34, 8);
    ctx.fill();
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = `800 20px ${FONT}`;
    ctx.fillStyle = anomalous.length > 0 ? V3_COLORS.warnOrange : V3_COLORS.textSecondary;
    ctx.fillText(
      anomalous.length > 0 ? `\u5927\u5B97\u5F02\u52A8 \u2265 \xB1${threshold}%` : `\u5927\u5B97\u65E0\u5F02\u52A8 \xB7 \u667A\u80FD\u6298\u53E0`,
      padX + 20 + 112,
      boxY + 35
    );
    ctx.textAlign = "left";
    ctx.font = `700 22px ${FONT}`;
    ctx.fillStyle = V3_COLORS.textSecondary;
    ctx.fillText(data.commodityCollapsedLabel, padX + 258, boxY + 35);
    const items = data.commodityWatchlist.slice(0, 4);
    const cols = 2;
    const cellGapX = 16;
    const cellGapY = 14;
    const cellW = (lowerSafeW - 40 - cellGapX) / cols;
    const cellH = 104;
    items.forEach((c, idx) => {
      const colIdx = idx % cols;
      const rowIdx = Math.floor(idx / cols);
      const cellX = padX + 20 + colIdx * (cellW + cellGapX);
      const cellY = boxY + 68 + rowIdx * (cellH + cellGapY);
      const isAnom = Math.abs(c.changePct) >= threshold;
      const priceCol = resolvePriceColor(c.changePct);
      ctx.fillStyle = isAnom ? "rgba(251, 146, 60, 0.12)" : "rgba(255, 255, 255, 0.035)";
      roundRect(ctx, cellX, cellY, cellW, cellH, 12);
      ctx.fill();
      ctx.strokeStyle = isAnom ? `${V3_COLORS.warnOrange}88` : "rgba(255, 255, 255, 0.08)";
      ctx.lineWidth = 1.2;
      ctx.stroke();
      ctx.fillStyle = priceCol;
      roundRect(ctx, cellX, cellY + 14, 5, cellH - 28, 3);
      ctx.fill();
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.font = `900 26px ${FONT}`;
      ctx.fillStyle = V3_COLORS.textPrimary;
      ctx.fillText(c.name, cellX + 18, cellY + 34);
      ctx.font = `600 18px ${MONO}`;
      ctx.fillStyle = badgeColor;
      ctx.fillText(c.priceText, cellX + 18, cellY + 72);
      ctx.textAlign = "right";
      ctx.font = `900 32px ${MONO}`;
      ctx.fillStyle = priceCol;
      const sign = c.changePct >= 0 ? "+" : "";
      ctx.fillText(`${sign}${c.changePct.toFixed(2)}%`, cellX + cellW - 18, cellY + 36);
      ctx.font = `600 19px ${FONT}`;
      ctx.fillStyle = V3_COLORS.textMuted;
      ctx.fillText(c.note, cellX + cellW - 18, cellY + 74);
    });
    ctx.restore();
  }
  drawV3SafeFooterWatermark(ctx, width);
  drawV3SceneEntrySweep(ctx, width, height, localF, V3_COLORS.infoCyan);
}

// src/video/engine/scenes/VerdictScenarioScene.ts
function renderVerdictScenarioScene(rc, data) {
  const { ctx, frame, localFrame: localF, timeline, episode } = rc;
  const { width, height, totalFrames } = timeline;
  ctx.fillStyle = "#0D1016";
  ctx.fillRect(0, 0, width, height);
  drawHeaderProgress(ctx, {
    frame,
    totalFrames,
    width,
    seriesTitle: episode.seriesTitle,
    tag: data.headerTag ?? "SUMMARY \xB7 \u5BA2\u89C2\u89C4\u5F8B",
    dark: true
  });
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  ctx.font = `900 58px ${FONT}`;
  ctx.fillStyle = "#FFFFFF";
  ctx.fillText(data.title, 56, 134);
  const colT = easeOutCubic(clamp(localF / 18, 0, 1));
  ctx.save();
  ctx.globalAlpha = colT;
  ctx.fillStyle = "rgba(255,255,255,0.12)";
  ctx.fillRect(56, 228, width - 112, 1.5);
  ctx.font = `900 30px ${FONT}`;
  ctx.fillStyle = "#F87171";
  ctx.fillText(data.bullsHeading ?? "\u25B2 \u5BA2\u89C2\u652F\u6491\u7EBF\u7D22", 56, 254);
  data.bulls.forEach((b, idx) => {
    ctx.font = `700 28px ${FONT}`;
    ctx.fillStyle = "#F8FAFC";
    drawWrappedText(ctx, `0${idx + 1}  ${b}`, 56, 314 + idx * 96, 446, 38);
  });
  ctx.fillStyle = "rgba(255,255,255,0.12)";
  ctx.fillRect(width / 2, 250, 1.5, 368);
  ctx.font = `900 30px ${FONT}`;
  ctx.fillStyle = "#34D399";
  ctx.fillText(data.bearsHeading ?? "\u25BC \u5BA2\u89C2\u627F\u538B\u98CE\u9669", width / 2 + 28, 254);
  data.bears.forEach((b, idx) => {
    ctx.font = `700 28px ${FONT}`;
    ctx.fillStyle = "#E2E8F0";
    drawWrappedText(ctx, `0${idx + 1}  ${b}`, width / 2 + 28, 314 + idx * 96, 446, 38);
  });
  ctx.restore();
  const fx = 86;
  const fw = 908;
  const fTop = 758;
  const fBot = 1272;
  const allVals = [0, ...data.scenarioBase, ...data.scenarioSteady, ...data.scenarioWeak];
  const rawMin = Math.min(...allVals);
  const rawMax = Math.max(...allVals);
  const rawSpan = Math.max(1.6, rawMax - rawMin);
  const yMin = rawMin - rawSpan * 0.24;
  const yMax = rawMax + rawSpan * 0.26;
  const ySpan = Math.max(0.1, yMax - yMin);
  const pctToY = (pct) => lerp(fBot, fTop, clamp((pct - yMin) / ySpan, 0, 1));
  ctx.save();
  ctx.fillStyle = "rgba(255,255,255,0.12)";
  ctx.fillRect(56, 646, width - 112, 1.5);
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  ctx.font = `800 28px ${FONT}`;
  ctx.fillStyle = "#FBBF24";
  ctx.fillText(data.scenarioHeading, 56, 676);
  const zeroY = pctToY(0);
  ctx.strokeStyle = "rgba(255,255,255,0.22)";
  ctx.setLineDash([8, 6]);
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(fx, zeroY);
  ctx.lineTo(fx + fw, zeroY);
  ctx.stroke();
  ctx.setLineDash([]);
  const zeroLabelBelow = zeroY < fTop + 34;
  ctx.textAlign = "left";
  ctx.textBaseline = zeroLabelBelow ? "top" : "bottom";
  ctx.font = `600 22px ${MONO}`;
  ctx.fillStyle = "#94A3B8";
  ctx.fillText("\u5E73\u76D8 0%", fx, zeroLabelBelow ? zeroY + 8 : zeroY - 10);
  const pathProg = easeOutCubic(clamp((localF - 20) / 88, 0.05, 1));
  const timeLabels = data.scenarioTimeLabels;
  const labelDenom = Math.max(1, timeLabels.length - 1);
  const xAt = (idx) => fx + clamp(idx, 0, labelDenom) / labelDenom * fw;
  const baseFrac = clamp(pathProg / 0.28, 0, 1);
  const x0 = xAt(0);
  const y0 = pctToY(data.scenarioBase[0]);
  const x1 = xAt(1);
  const y1 = pctToY(data.scenarioBase[1]);
  ctx.strokeStyle = "#E2E8F0";
  ctx.lineWidth = 6;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(x0, y0);
  ctx.lineTo(lerp(x0, x1, baseFrac), lerp(y0, y1, baseFrac));
  ctx.stroke();
  ctx.fillStyle = "#E2E8F0";
  ctx.beginPath();
  ctx.arc(x0, y0, 7, 0, Math.PI * 2);
  ctx.fill();
  const openLabelBelow = y0 < fTop + 44;
  ctx.textAlign = "left";
  ctx.textBaseline = openLabelBelow ? "top" : "bottom";
  ctx.font = `700 23px ${FONT}`;
  ctx.fillStyle = "#E2E8F0";
  ctx.fillText(data.openingLabel, x0, openLabelBelow ? y0 + 18 : y0 - 18);
  if (pathProg > 0.28) {
    const branchProg = clamp((pathProg - 0.28) / 0.72, 0, 1);
    const drawBranch = (vals, color, dashed) => {
      if (vals.length === 0) {
        return { endX: x1, endY: y1 };
      }
      const exactIdx = branchProg * Math.max(0, vals.length - 1);
      const maxI = Math.floor(exactIdx);
      const frac = exactIdx - maxI;
      const pts = [];
      for (let i = 0; i <= maxI; i++) {
        pts.push({ x: xAt(i + 1), y: pctToY(vals[i]) });
      }
      if (maxI < vals.length - 1) {
        const nx = lerp(xAt(maxI + 1), xAt(maxI + 2), frac);
        const ny = pctToY(lerp(vals[maxI], vals[maxI + 1], frac));
        pts.push({ x: nx, y: ny });
      }
      ctx.save();
      ctx.strokeStyle = color;
      ctx.lineWidth = dashed ? 4.5 : 5.5;
      if (dashed) ctx.setLineDash([10, 8]);
      ctx.lineJoin = "round";
      ctx.beginPath();
      pts.forEach((p, idx) => {
        if (idx === 0) ctx.moveTo(p.x, p.y);
        else ctx.lineTo(p.x, p.y);
      });
      ctx.stroke();
      ctx.setLineDash([]);
      const tip = pts[pts.length - 1];
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(tip.x, tip.y, 7, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      return { endX: tip.x, endY: tip.y };
    };
    const steadyTip = drawBranch(data.scenarioSteady, "#FBBF24", false);
    const weakTip = drawBranch(data.scenarioWeak, "#34D399", true);
    if (branchProg > 0.7) {
      const lAlpha = clamp((branchProg - 0.7) / 0.3, 0, 1);
      const steadyAbove = steadyTip.endY <= weakTip.endY;
      const steadyLabelY = clamp(
        steadyAbove ? steadyTip.endY - 18 : steadyTip.endY + 18,
        fTop + 26,
        fBot - 26
      );
      const weakLabelY = clamp(
        steadyAbove ? weakTip.endY + 18 : weakTip.endY - 18,
        fTop + 26,
        fBot - 26
      );
      ctx.save();
      ctx.globalAlpha = lAlpha;
      ctx.textAlign = "right";
      ctx.font = `800 24px ${FONT}`;
      ctx.textBaseline = steadyAbove ? "bottom" : "top";
      ctx.fillStyle = "#FBBF24";
      ctx.fillText(data.steadyBranchLabel, steadyTip.endX, steadyLabelY);
      ctx.textBaseline = steadyAbove ? "top" : "bottom";
      ctx.fillStyle = "#34D399";
      ctx.fillText(data.weakBranchLabel, weakTip.endX, weakLabelY);
      ctx.restore();
    }
    ctx.fillStyle = "#F87171";
    ctx.beginPath();
    ctx.arc(x1, y1, 10, 0, Math.PI * 2);
    ctx.fill();
    const pRing = 18 + 6 * Math.sin(localF * 0.24);
    ctx.strokeStyle = "rgba(248, 113, 113, 0.72)";
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.arc(x1, y1, pRing, 0, Math.PI * 2);
    ctx.stroke();
    const pivotAbove = y1 > fBot - 52;
    ctx.textAlign = x1 - fx < 170 ? "left" : "right";
    ctx.textBaseline = pivotAbove ? "bottom" : "top";
    ctx.font = `800 23px ${FONT}`;
    ctx.fillStyle = "#FCA5A5";
    ctx.fillText(
      data.pivotLabel,
      x1 - fx < 170 ? x1 + 14 : x1 - 12,
      pivotAbove ? y1 - 24 : y1 + 26
    );
  }
  timeLabels.forEach((lbl, idx) => {
    const px = xAt(idx);
    ctx.textAlign = idx === 0 ? "left" : idx === timeLabels.length - 1 ? "right" : "center";
    ctx.textBaseline = "top";
    ctx.font = `700 22px ${MONO}`;
    ctx.fillStyle = "#94A3B8";
    ctx.fillText(lbl, px, fBot + 16);
  });
  ctx.restore();
  const vT = easeOutCubic(clamp((localF - 74) / 18, 0, 1));
  ctx.save();
  ctx.globalAlpha = vT;
  ctx.fillStyle = "rgba(251, 191, 36, 0.09)";
  roundRect(ctx, 56, 1408, width - 112, 330, 18);
  ctx.fill();
  ctx.strokeStyle = "rgba(251, 191, 36, 0.5)";
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = `900 48px ${FONT}`;
  ctx.fillStyle = "#FFFFFF";
  ctx.fillText(data.verdictHeadline, width / 2, 1492);
  ctx.font = `800 34px ${FONT}`;
  ctx.fillStyle = "#FBBF24";
  ctx.fillText(data.verdictAction, width / 2, 1580);
  ctx.font = `600 26px ${FONT}`;
  ctx.fillStyle = "#94A3B8";
  ctx.fillText(
    data.disclaimer ?? "\u5BA2\u89C2\u5E02\u573A\u89C4\u5F8B\u68B3\u7406 \xB7 \u4EC5\u4F9B\u4FE1\u606F\u53C2\u8003\uFF0C\u4E0D\u6784\u6210\u4EFB\u4F55\u6295\u8D44\u5EFA\u8BAE",
    width / 2,
    1672
  );
  ctx.restore();
}

// src/video/engine/scenes/index.ts
function buildDefaultSceneRegistry() {
  const reg = createSceneRegistry();
  reg.register({
    kind: "hook_live_video",
    version: 1,
    label: "\u771F\u4EBA\u5B9E\u62CD\u6781\u901F\u5F00\u5C4F\u94A9\u5B50 v1",
    frozen: true,
    supportsDynamicStyle: false,
    render: renderHookLiveVideoScene
  });
  reg.register({
    kind: "market_chrono_board",
    version: 1,
    label: "\u5168\u7403\u5B9E\u76D8\u5F00\u76D8\u65F6\u5E8F\u770B\u677F v1\uFF08\u5386\u53F2\u9501\u5B9A\uFF09",
    frozen: true,
    supportsDynamicStyle: false,
    render: renderMarketChronoBoardScene
  });
  reg.register({
    kind: "market_chrono_board",
    version: 2,
    label: "\u5168\u7403\u5B9E\u76D8\u5F00\u76D8\u65F6\u5E8F\u770B\u677F v2\uFF08\u52A8\u6001\u98CE\u683C\u9A71\u52A8\uFF09",
    frozen: false,
    supportsDynamicStyle: true,
    render: renderMarketChronoBoardV2Scene
  });
  reg.register({
    kind: "event_flow_funnel",
    version: 1,
    label: "Vox \u6696\u767D\u8D44\u91D1\u4F20\u5BFC\u6F0F\u6597 v1",
    frozen: true,
    supportsDynamicStyle: false,
    render: renderEventFlowFunnelScene
  });
  reg.register({
    kind: "event_dual_spotlight",
    version: 1,
    label: "\u5DE5\u7A0B\u84DD\u56FE\u53CC\u7126\u805A\u5149\u5207\u5206 v1",
    frozen: true,
    supportsDynamicStyle: false,
    render: renderEventDualSpotlightScene
  });
  reg.register({
    kind: "event_timeline",
    version: 1,
    label: "\u4EA7\u4E1A\u50AC\u5316\u65F6\u95F4\u8F74 v1",
    frozen: true,
    supportsDynamicStyle: false,
    render: renderEventTimelineScene
  });
  reg.register({
    kind: "verdict_scenario",
    version: 1,
    label: "\u5BA2\u89C2\u591A\u7A7A\u4E0E10:00\u53CC\u60C5\u666F\u63A8\u6F14 v1",
    frozen: true,
    supportsDynamicStyle: false,
    render: renderVerdictScenarioScene
  });
  reg.register({
    kind: "animated_poster_stage",
    version: 1,
    label: "\u6D77\u62A5\u539F\u751F\u5207\u7247\u805A\u5149\u52A8\u6548\u821E\u53F0 v1",
    frozen: true,
    supportsDynamicStyle: false,
    render: renderAnimatedPosterStageScene
  });
  reg.register({
    kind: "v3_conflict_hook",
    version: 1,
    label: "V3 \u51B2\u7A81\u6570\u636E\u94A9\u5B50 v1",
    frozen: true,
    supportsDynamicStyle: false,
    render: renderV3ConflictHookScene
  });
  reg.register({
    kind: "v3_market_pulse",
    version: 1,
    label: "V3 \u5168\u7403\u5E02\u573A\u8109\u51B2\u770B\u677F v1",
    frozen: true,
    supportsDynamicStyle: false,
    render: renderV3MarketPulseScene
  });
  reg.register({
    kind: "v3_ashare_anchor",
    version: 1,
    label: "V3 A50\u4E0E\u98CE\u5411\u6807\u951A\u70B9 v1",
    frozen: true,
    supportsDynamicStyle: false,
    render: renderV3AShareAnchorScene
  });
  reg.register({
    kind: "v3_editorial_story",
    version: 1,
    label: "V3 \u8D22\u7ECF\u7F16\u8F91\u90E8\u6DF1\u5EA6\u4E8B\u4EF6\u5361 v1",
    frozen: true,
    supportsDynamicStyle: false,
    render: renderV3EditorialStoryScene
  });
  reg.register({
    kind: "v3_action_cheatsheet",
    version: 1,
    label: "V3 \u5B9E\u64CD\u6838\u5BF9\u6E05\u5355 v1",
    frozen: true,
    supportsDynamicStyle: false,
    render: renderV3ActionCheatsheetScene
  });
  reg.register({
    kind: "text_summary_board",
    version: 1,
    label: "\u672B\u5C4F\u7EAF\u9ED1\u7EAF\u6587\u5B57\u4E00\u56FE\u5168\u666F\u6C47\u603B v1\uFF08\u5386\u53F2\u9501\u5B9A\uFF09",
    frozen: true,
    supportsDynamicStyle: false,
    render: renderTextSummaryBoardScene
  });
  reg.register({
    kind: "text_summary_board",
    version: 2,
    label: "\u672B\u5C4F\u7EAF\u6587\u5B57\u4E00\u56FE\u5168\u666F\u6C47\u603B v2\uFF08\u52A8\u6001\u98CE\u683C\u9A71\u52A8\uFF09",
    frozen: false,
    supportsDynamicStyle: true,
    render: renderTextSummaryBoardV2Scene
  });
  return reg;
}
var defaultSceneRegistry = buildDefaultSceneRegistry();

// src/video/engine/recipes.ts
var BUILTIN_PIPELINE_RECIPES = [
  {
    id: "morning-brief-classic",
    version: 1,
    label: "\u76D8\u524D\u4E00\u89C8 \xB7 \u7ECF\u51786\u5E55\u7248",
    description: "2.6s \u771F\u4EBA\u5B9E\u62CD\u94A9\u5B50 + \u6309\u5F00\u76D8\u65F6\u5E8F\u5168\u7403\u770B\u677F + \u4E09\u5927\u4E8B\u4EF6\u6A21\u677F + 10:00 \u91CF\u80FD\u53CC\u60C5\u666F\u63A8\u6F14\u3002",
    category: "morning-brief",
    defaultTags: ["\u76D8\u524D\u4E00\u89C8", "\u5168\u7403\u5E02\u573A", "A50"],
    defaultStylePack: "obsidian-terminal@1",
    defaultAudioMood: "tense_pulse",
    defaultBpm: 112,
    scenes: [
      {
        idPrefix: "01-hook",
        kind: "hook_live_video",
        rendererVersion: 1,
        durationFrames: 78,
        role: "2.6\u79D2\u6781\u901F\u5F00\u5C4F\u94A9\u5B50"
      },
      {
        idPrefix: "02-market-board",
        kind: "market_chrono_board",
        rendererVersion: 1,
        durationFrames: 420,
        role: "\u5168\u7403\u5B9E\u76D8\u5F00\u76D8\u65F6\u5E8F\u770B\u677F"
      },
      {
        idPrefix: "03-event-funnel",
        kind: "event_flow_funnel",
        rendererVersion: 1,
        durationFrames: 150,
        role: "\u4E8B\u4EF601 \xB7 \u5B8F\u89C2/\u8D44\u91D1\u4F20\u5BFC\u6F0F\u6597"
      },
      {
        idPrefix: "04-event-spotlight",
        kind: "event_dual_spotlight",
        rendererVersion: 1,
        durationFrames: 150,
        role: "\u4E8B\u4EF602 \xB7 \u666F\u6C14\u4E0E\u98CE\u9669\u53CC\u7126\u5BF9\u7167"
      },
      {
        idPrefix: "05-event-timeline",
        kind: "event_timeline",
        rendererVersion: 1,
        durationFrames: 150,
        role: "\u4E8B\u4EF603 \xB7 \u4EA7\u4E1A\u50AC\u5316\u65F6\u95F4\u8F74"
      },
      {
        idPrefix: "06-verdict",
        kind: "verdict_scenario",
        rendererVersion: 1,
        durationFrames: 240,
        role: "\u5BA2\u89C2\u591A\u7A7A\u4E0E10:00\u53CC\u60C5\u666F\u63A8\u6F14"
      }
    ]
  },
  {
    id: "morning-brief-v4",
    version: 1,
    label: "\u76D8\u524D\u4E00\u89C8 \xB7 V4\u7CBE\u4FEE\u6C47\u603B\u7248",
    description: "2.6s \u6781\u901F\u94A9\u5B50 + \u5927\u5B57\u53F7\u6DA8\u8DCC\u5E45\u5206\u65F6\u770B\u677F + 2\u5E55\u6838\u5FC3\u4E8B\u4EF6 + \u672B\u5C4F\u6574\u9875\u6ED1\u5165\u7EAF\u6587\u5B57\u5168\u666F\u6C47\u603B\u3002",
    category: "morning-brief",
    defaultTags: ["\u76D8\u524D\u4E00\u89C8", "\u7EAF\u6587\u5B57\u6C47\u603B", "V4\u7CBE\u4FEE"],
    defaultStylePack: "obsidian-terminal@1",
    defaultAudioMood: "cinema_impact",
    defaultBpm: 122,
    allowNoHook: false,
    scenes: [
      {
        idPrefix: "01-hook",
        kind: "hook_live_video",
        rendererVersion: 1,
        durationFrames: 78,
        role: "2.6\u79D2\u6781\u901F\u5F00\u5C4F\u94A9\u5B50"
      },
      {
        idPrefix: "02-market-board",
        kind: "market_chrono_board",
        rendererVersion: 2,
        durationFrames: 420,
        role: "\u52A8\u6001\u98CE\u683C\u5316\u5168\u7403\u76D8\u524D\u770B\u677F"
      },
      {
        idPrefix: "03-event-funnel",
        kind: "event_flow_funnel",
        rendererVersion: 1,
        durationFrames: 150,
        role: "\u6838\u5FC3\u4E3B\u7EBF01 \xB7 \u8D44\u91D1\u4E0E\u5B8F\u89C2\u4F20\u5BFC"
      },
      {
        idPrefix: "04-event-spotlight",
        kind: "event_dual_spotlight",
        rendererVersion: 1,
        durationFrames: 150,
        role: "\u6838\u5FC3\u4E3B\u7EBF02 \xB7 \u771F\u5047\u666F\u6C14\u5BF9\u7167"
      },
      {
        idPrefix: "05-text-summary",
        kind: "text_summary_board",
        rendererVersion: 2,
        durationFrames: 240,
        role: "\u672B\u5C4F\u4E00\u56FE\u5168\u666F\u7EAF\u6587\u5B57\u6C47\u603B"
      }
    ]
  },
  {
    id: "breaking-geopolitics",
    version: 1,
    label: "\u7A81\u53D1\u4E13\u9898 \xB7 \u5730\u7F18\u4E0E\u5B89\u5168\u7B80\u62A5",
    description: "\u9002\u7528\u4E8E\u4F0A\u6717\u5C40\u52BF\u3001\u80FD\u6E90\u5B89\u5168\u3001\u5730\u7F18\u7A81\u53D1\u4E8B\u4EF6\uFF0C\u9ED8\u8BA4\u642D\u8F7D\u6697\u7EEF\u7EA2\u8B66\u62A5\u98CE\u683C\u5305\u4E0E\u5927\u5B97/\u4F20\u5BFC\u62C6\u89E3\u3002",
    category: "geopolitics",
    defaultTags: ["\u5730\u7F18\u653F\u6CBB", "\u5B89\u5168", "\u5927\u5B97\u5546\u54C1", "\u7A81\u53D1\u4E13\u9898"],
    defaultStylePack: "alert-crimson@1",
    defaultAudioMood: "cinema_impact",
    defaultBpm: 120,
    allowNoHook: false,
    scenes: [
      {
        idPrefix: "01-alert-hook",
        kind: "hook_live_video",
        rendererVersion: 1,
        durationFrames: 78,
        role: "2.6\u79D2\u7A81\u53D1\u6001\u52BF\u5F00\u5C4F"
      },
      {
        idPrefix: "02-global-reaction",
        kind: "market_chrono_board",
        rendererVersion: 2,
        durationFrames: 420,
        role: "\u5168\u7403\u80A1\u6307\u4E0E\u539F\u6CB9/\u9EC4\u91D1\u907F\u9669\u53CD\u5E94\u770B\u677F"
      },
      {
        idPrefix: "03-impact-chain",
        kind: "event_flow_funnel",
        rendererVersion: 1,
        durationFrames: 150,
        role: "\u5730\u7F18\u98CE\u9669\u5411\u80FD\u6E90/\u822A\u8FD0/\u8D44\u4EA7\u4F20\u5BFC\u94FE"
      },
      {
        idPrefix: "04-timeline",
        kind: "event_timeline",
        rendererVersion: 1,
        durationFrames: 150,
        role: "\u5C40\u52BF\u6F14\u8FDB\u5173\u952E\u65F6\u95F4\u8282\u70B9"
      },
      {
        idPrefix: "05-summary-sheet",
        kind: "text_summary_board",
        rendererVersion: 2,
        durationFrames: 240,
        role: "\u6838\u5FC3\u89C2\u5BDF\u6E05\u5355\u4E0E\u98CE\u9669\u5E94\u5BF9\u6C47\u603B"
      }
    ]
  },
  {
    id: "morning-brief-v5",
    version: 1,
    label: "\u76D8\u524D\u4E00\u89C8 \xB7 V5\u7EAF\u51C0\u62C6\u89E3\u7248\uFF08\u672A\u6765\u9ED8\u8BA4\uFF09",
    description: "\u53BB\u5F00\u5C4F\u771F\u4EBA\u76F4\u5165\u5B9E\u76D8\u76D8\u524D\u4E00\u89C8\uFF08\u7CBE\u786E\u65F6\u5206+1:1\u5B9E\u76D8\u5206\u65F6\uFF09\u2192 3\u7EC4\u300C\u539F\u56FE\u7EAF\u51C0\u6ED1\u5165/\u6ED1\u51FA + \u72EC\u7ACB\u6DF1\u5EA6\u5206\u6790\u7B14\u8BB0\u300D\u2192 \u5B8F\u89C2\u5E95\u76D8\u4E0E\u5927\u76D8\u5B9A\u8C03\u7EC8\u7AE0\u3002",
    category: "morning-brief",
    defaultTags: ["\u76D8\u524D\u4E00\u89C8", "V5\u67B6\u6784", "\u5B9E\u76D8\u5206\u65F6", "\u5206\u4E8B\u4EF6\u6DF1\u5EA6\u7B14\u8BB0", "\u5B8F\u89C2\u5B9A\u8C03"],
    defaultStylePack: "obsidian-terminal@1",
    defaultAudioMood: "cinema_impact",
    defaultBpm: 122,
    allowNoHook: true,
    scenes: [
      {
        idPrefix: "01-market-board",
        kind: "market_chrono_board",
        rendererVersion: 1,
        durationFrames: 420,
        role: "\u76F4\u63A5\u5F00\u5C4F \xB7 \u5168\u7403\u5B9E\u65F6\u76D8\u524D\u4E00\u89C8\uFF08\u7CBE\u786E\u65F6\u5206 + 1:1\u5B9E\u76D8\u5206\u65F6\uFF09"
      },
      {
        idPrefix: "02-poster-event1",
        kind: "animated_poster_stage",
        rendererVersion: 1,
        durationFrames: 150,
        role: "\u4E8B\u4EF601\u539F\u56FE \xB7 \u7EAF\u51C0\u6ED1\u5165/\u9759\u505C/\u6ED1\u51FA\uFF08\u65E0\u906E\u6321\u65E0\u753B\u6846\uFF09"
      },
      {
        idPrefix: "03-note-event1",
        kind: "text_summary_board",
        rendererVersion: 1,
        durationFrames: 180,
        role: "\u4E8B\u4EF601\u6DF1\u5EA6\u7B14\u8BB0 \xB7 \u4E8B\u5B9E/\u6838\u5FC3\u5B9A\u8C03/\u5F02\u5E38\u6392\u96F7/\u673A\u4F1A\u4E0E\u5165\u573A\u8282\u594F"
      },
      {
        idPrefix: "04-poster-event2",
        kind: "animated_poster_stage",
        rendererVersion: 1,
        durationFrames: 150,
        role: "\u4E8B\u4EF602\u539F\u56FE \xB7 \u7EAF\u51C0\u6ED1\u5165/\u9759\u505C/\u6ED1\u51FA"
      },
      {
        idPrefix: "05-note-event2",
        kind: "text_summary_board",
        rendererVersion: 1,
        durationFrames: 180,
        role: "\u4E8B\u4EF602\u6DF1\u5EA6\u7B14\u8BB0 \xB7 \u4E8B\u5B9E/\u6838\u5FC3\u5B9A\u8C03/\u5F02\u5E38\u6392\u96F7/\u673A\u4F1A\u4E0E\u5165\u573A\u8282\u594F"
      },
      {
        idPrefix: "06-poster-event3",
        kind: "animated_poster_stage",
        rendererVersion: 1,
        durationFrames: 150,
        role: "\u4E8B\u4EF603\u539F\u56FE \xB7 \u7EAF\u51C0\u6ED1\u5165/\u9759\u505C/\u6ED1\u51FA"
      },
      {
        idPrefix: "07-note-event3",
        kind: "text_summary_board",
        rendererVersion: 1,
        durationFrames: 180,
        role: "\u4E8B\u4EF603\u6DF1\u5EA6\u7B14\u8BB0 \xB7 \u4E8B\u5B9E/\u6838\u5FC3\u5B9A\u8C03/\u5F02\u5E38\u6392\u96F7/\u673A\u4F1A\u4E0E\u5165\u573A\u8282\u594F"
      },
      {
        idPrefix: "08-macro-finale",
        kind: "text_summary_board",
        rendererVersion: 1,
        durationFrames: 180,
        role: "\u7EC8\u7AE0 \xB7 \u4EC5\u5B8F\u89C2\u5173\u8054\u4E0E\u7EFC\u5408\u5927\u76D8\u5B9A\u8C03\uFF08\u4E0D\u542B\u4E09\u4E8B\u4EF6\u7F57\u5217\uFF09"
      }
    ]
  }
];
function listBuiltinRecipes() {
  return BUILTIN_PIPELINE_RECIPES.map((r) => structuredClone(r));
}

// src/video/engine/freeze.ts
import crypto from "node:crypto";
function canonicalStringify(value) {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalStringify(item)).join(",")}]`;
  }
  const obj = value;
  const keys = Object.keys(obj).filter((k) => obj[k] !== void 0).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalStringify(obj[k])}`).join(",")}}`;
}
function computeManifestContentHash(manifest) {
  const clone = { ...manifest };
  delete clone.freezeLock;
  return crypto.createHash("sha256").update(canonicalStringify(clone)).digest("hex");
}
function isEpisodeFrozen(manifest) {
  return Boolean(manifest && (manifest.metadata?.status === "frozen" || manifest.freezeLock));
}
function freezeEpisodeManifest(manifest, deps) {
  const styleReg = deps.styleRegistry ?? defaultStylePackRegistry;
  const resolvedStyleRef = getDefaultStylePackRefForEpisode(manifest);
  const resolvedStyleDef = styleReg.resolveRef(resolvedStyleRef);
  const lockedStylePack = formatStylePackKey(resolvedStyleDef.id, resolvedStyleDef.version);
  const lockedRenderers = {};
  const pinnedScenes = manifest.scenes.map((scene) => {
    const version = scene.rendererVersion ?? 1;
    deps.sceneRegistry.resolve(scene.kind, version);
    if (scene.stylePack) {
      styleReg.resolveRef(scene.stylePack);
    }
    lockedRenderers[scene.id] = formatSceneRendererKey(scene.kind, version);
    return {
      ...scene,
      rendererVersion: version
    };
  });
  const baseFrozen = {
    ...structuredClone(manifest),
    stylePack: manifest.stylePack ? lockedStylePack : void 0,
    scenes: pinnedScenes,
    metadata: {
      ...manifest.metadata ?? {},
      status: "frozen"
    }
  };
  delete baseFrozen.freezeLock;
  const manifestSha256 = computeManifestContentHash(baseFrozen);
  const freezeLock = {
    frozenAt: deps.frozenAt ?? (/* @__PURE__ */ new Date()).toISOString(),
    manifestSha256,
    engineSchemaVersion: manifest.schemaVersion || 1,
    lockedStylePack,
    lockedRenderers
  };
  return {
    ...baseFrozen,
    freezeLock
  };
}
function verifyFrozenEpisodeIntegrity(manifest, deps) {
  const styleReg = deps.styleRegistry ?? defaultStylePackRegistry;
  const actualHash = computeManifestContentHash(manifest);
  const issues = [];
  if (manifest.metadata?.status !== "frozen" && !manifest.freezeLock) {
    return {
      ok: true,
      actualHash,
      issues: []
    };
  }
  if (!manifest.freezeLock) {
    issues.push({
      code: "FROZEN_LOCK_MISSING",
      message: `Episode "${manifest.id}" is marked status="frozen" but is missing its freezeLock signature.`
    });
    return { ok: false, actualHash, issues };
  }
  const lock = manifest.freezeLock;
  if (lock.manifestSha256 !== actualHash) {
    issues.push({
      code: "FROZEN_HASH_MISMATCH",
      message: `Frozen episode "${manifest.id}" failed SHA-256 integrity check (expected ${lock.manifestSha256.slice(0, 12)}..., got ${actualHash.slice(0, 12)}...). Fork a new draft instead of mutating a frozen archive.`
    });
  }
  if (!styleReg.has(lock.lockedStylePack)) {
    issues.push({
      code: "FROZEN_STYLE_PACK_MISSING",
      message: `Frozen episode "${manifest.id}" requires StylePack "${lock.lockedStylePack}", which is missing from StylePackRegistry.`
    });
  }
  for (const [sceneId, rendererKey] of Object.entries(lock.lockedRenderers)) {
    const parsed = parseSceneRendererKey(rendererKey);
    if (!parsed || !deps.sceneRegistry.has(parsed.kind, parsed.version)) {
      issues.push({
        code: "FROZEN_RENDERER_MISSING",
        message: `Frozen scene "${sceneId}" requires renderer "${rendererKey}", which is not registered in SceneRegistry.`
      });
    }
    const matchingScene = manifest.scenes.find((s) => s.id === sceneId);
    if (!matchingScene) {
      issues.push({
        code: "FROZEN_RENDERER_DRIFT",
        message: `Frozen lock references scene "${sceneId}" that no longer exists in manifest.scenes.`
      });
    } else {
      const actualKey = formatSceneRendererKey(matchingScene.kind, matchingScene.rendererVersion ?? 1);
      if (actualKey !== rendererKey) {
        issues.push({
          code: "FROZEN_RENDERER_DRIFT",
          message: `Frozen scene "${sceneId}" drifted from locked renderer "${rendererKey}" to "${actualKey}".`
        });
      }
    }
  }
  return {
    ok: issues.length === 0,
    expectedHash: lock.manifestSha256,
    actualHash,
    issues
  };
}
function forkEpisodeManifest(source, options) {
  const cloned = structuredClone(source);
  delete cloned.freezeLock;
  return {
    ...cloned,
    id: options.newId,
    date: options.newDate,
    title: options.newTitle ?? `${options.newDate} ${source.seriesTitle || source.title}`,
    stylePack: options.stylePack ?? cloned.stylePack,
    metadata: {
      ...cloned.metadata ?? {},
      status: "draft",
      forkedFrom: source.id,
      createdAt: (/* @__PURE__ */ new Date()).toISOString()
    }
  };
}

// server.ts
var execFileAsync = promisify(execFile);
var PORT = Number(process.env.PORT || 3e3);
var EPISODE_ID_RE = /^[A-Za-z0-9_-]+$/;
var episodesRootDir = path3.resolve(process.cwd(), "episodes");
var previewsRootDir = path3.join(episodesRootDir, "_previews");
var assetsRootDir = path3.resolve(process.cwd(), "assets");
var ALLOWED_TTS_VOICES = /* @__PURE__ */ new Set(["Charon", "Kore", "Puck", "Fenrir", "Aoede", "Zephyr"]);
function sendBufferWithRange(req, res, buf, contentType, filename) {
  const total = buf.length;
  res.setHeader("Content-Type", contentType);
  res.setHeader("Accept-Ranges", "bytes");
  res.setHeader("Cache-Control", "no-store");
  if (filename) {
    res.setHeader("Content-Disposition", `inline; filename="${filename}"`);
  }
  const rangeHeader = req.headers.range;
  if (rangeHeader && rangeHeader.startsWith("bytes=")) {
    const parts = rangeHeader.replace(/^bytes=/, "").split("-");
    const start = parts[0] ? parseInt(parts[0], 10) : 0;
    const end = parts[1] ? Math.min(total - 1, parseInt(parts[1], 10)) : total - 1;
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start > end || start >= total) {
      res.status(416).setHeader("Content-Range", `bytes */${total}`).end();
      return;
    }
    const chunk = buf.subarray(start, end + 1);
    res.status(206);
    res.setHeader("Content-Range", `bytes ${start}-${end}/${total}`);
    res.setHeader("Content-Length", String(chunk.length));
    res.send(chunk);
    return;
  }
  res.setHeader("Content-Length", String(total));
  res.send(buf);
}
function getMobilePreviewPath(previewKey) {
  return path3.join(previewsRootDir, `${previewKey}.mp4`);
}
var videoDimCache = /* @__PURE__ */ new Map();
function probeVideoDimensions(filePath, mtimeMs) {
  const cached = videoDimCache.get(filePath);
  if (cached && Math.floor(cached.mtimeMs) === Math.floor(mtimeMs)) {
    return { width: cached.width, height: cached.height };
  }
  try {
    const out = spawnSync2(
      "ffprobe",
      [
        "-v",
        "error",
        "-select_streams",
        "v:0",
        "-show_entries",
        "stream=width,height",
        "-of",
        "csv=p=0:s=x",
        filePath
      ],
      { encoding: "utf-8", timeout: 4e3, windowsHide: true }
    );
    const match = (out.stdout || "").trim().match(/^(\d+)x(\d+)$/);
    if (match) {
      const width = Number(match[1]);
      const height = Number(match[2]);
      if (width > 0 && height > 0) {
        videoDimCache.set(filePath, { mtimeMs, width, height });
        return { width, height };
      }
    }
  } catch {
  }
  return null;
}
var cachedFfmpegBinary;
function probeFfmpegBinary(candidate) {
  try {
    const res = spawnSync2(candidate, ["-version"], {
      stdio: "ignore",
      timeout: 5e3,
      windowsHide: true
    });
    return !res.error && res.status === 0;
  } catch {
    return false;
  }
}
function resolveFfmpegBinary() {
  if (cachedFfmpegBinary !== void 0) {
    return cachedFfmpegBinary;
  }
  const candidates = [];
  const envPath = process.env.FFMPEG_PATH?.trim();
  if (envPath) {
    candidates.push(envPath);
  }
  candidates.push("ffmpeg");
  if (process.platform === "win32") {
    candidates.push("ffmpeg.exe");
  }
  if (fs3.existsSync("/usr/bin/ffmpeg")) {
    candidates.push("/usr/bin/ffmpeg");
  }
  for (const candidate of candidates) {
    if (probeFfmpegBinary(candidate)) {
      cachedFfmpegBinary = candidate;
      return cachedFfmpegBinary;
    }
  }
  cachedFfmpegBinary = null;
  return null;
}
function isValidEpisodeId(id) {
  return EPISODE_ID_RE.test(id);
}
function getEpisodeManifestPath(id) {
  return path3.join(episodesRootDir, id, "episode.json");
}
function getEpisodeVoiceoverPath(id) {
  return path3.join(episodesRootDir, id, "voiceover.wav");
}
function loadEpisodeManifest(id) {
  if (!isValidEpisodeId(id)) return null;
  const manifestPath = getEpisodeManifestPath(id);
  if (!fs3.existsSync(manifestPath)) return null;
  const raw = fs3.readFileSync(manifestPath, "utf-8");
  return JSON.parse(raw);
}
function buildEpisodeAudioPcmWithOptionalVoice(episodeId, episode, includeVoice = true, sampleRate = 44100) {
  const bgm = synthesizeEpisodeAudioPcm(episode, sampleRate);
  if (!includeVoice) return bgm;
  const voPath = getEpisodeVoiceoverPath(episodeId);
  if (!fs3.existsSync(voPath)) return bgm;
  try {
    const wavBytes = new Uint8Array(fs3.readFileSync(voPath));
    const decoded = decodeWavToMonoFloat32(wavBytes);
    const duckingDb = episode.audio?.duckingDb ?? -13;
    return mixVoiceoverIntoStereoPcm(bgm, decoded.samples, decoded.sampleRate, duckingDb);
  } catch (err) {
    console.warn(`Failed to mix voiceover for ${episodeId}, falling back to pure BGM:`, err);
    return bgm;
  }
}
function isValidEpisodeManifestBody(body) {
  if (!body || typeof body !== "object") return false;
  const obj = body;
  const spec = obj.spec;
  if (!spec || typeof spec !== "object") return false;
  if (typeof spec.width !== "number" || !Number.isFinite(spec.width) || spec.width <= 0 || typeof spec.height !== "number" || !Number.isFinite(spec.height) || spec.height <= 0 || typeof spec.fps !== "number" || !Number.isFinite(spec.fps) || spec.fps <= 0) {
    return false;
  }
  if (!Array.isArray(obj.scenes) || obj.scenes.length === 0) return false;
  for (const scene of obj.scenes) {
    if (!scene || typeof scene !== "object") return false;
    const s = scene;
    if (typeof s.id !== "string" || !s.id.trim() || typeof s.kind !== "string" || typeof s.durationFrames !== "number" || !Number.isFinite(s.durationFrames) || s.durationFrames <= 0) {
      return false;
    }
  }
  return true;
}
var sessions = /* @__PURE__ */ new Map();
setInterval(() => {
  const now = Date.now();
  for (const [id, sess] of sessions.entries()) {
    if (now - sess.createdAt > 20 * 60 * 1e3) {
      fs3.rmSync(sess.dir, { recursive: true, force: true });
      sessions.delete(id);
    }
  }
}, 5 * 60 * 1e3).unref();
async function startServer() {
  const app = express();
  app.use(express.json({ limit: "80mb" }));
  void warmCloudUploaders();
  app.use("/episodes", express.static(episodesRootDir));
  app.use("/assets", express.static(assetsRootDir));
  app.get("/api/health", (_req, res) => {
    const ffmpegBin = resolveFfmpegBinary();
    res.json({
      ok: true,
      ffmpeg: Boolean(ffmpegBin),
      ffmpegPath: ffmpegBin ?? null,
      ttsConfigured: Boolean(process.env.GEMINI_API_KEY?.trim())
    });
  });
  app.get("/api/runtime-info", (req, res) => {
    const envAppUrl = (process.env.APP_URL || "").trim().replace(/\/+$/, "");
    const proto = req.headers["x-forwarded-proto"]?.split(",")[0]?.trim() || req.protocol;
    const host = req.headers["x-forwarded-host"]?.split(",")[0]?.trim() || req.get("host") || "";
    const requestOrigin = host ? `${proto}://${host}` : "";
    const baseUrl = envAppUrl || requestOrigin;
    const sharedAppUrl = baseUrl.includes("://ais-dev-") ? baseUrl.replace("://ais-dev-", "://ais-pre-") : baseUrl;
    const tunnel = mobileTunnel.getSnapshot();
    res.json({
      appUrl: baseUrl,
      sharedAppUrl,
      requestOrigin,
      tunnelUrl: tunnel.url,
      tunnel,
      ffmpegAvailable: Boolean(resolveFfmpegBinary())
    });
  });
  app.get("/api/mobile-tunnel/status", (_req, res) => {
    res.json(mobileTunnel.getSnapshot());
  });
  app.post("/api/mobile-tunnel/start", async (req, res) => {
    const force = req.query.force === "1" || req.body?.force === true;
    const snapshot = await mobileTunnel.start(PORT, force);
    res.json(snapshot);
  });
  app.post("/api/mobile-tunnel/stop", (_req, res) => {
    res.json(mobileTunnel.stop());
  });
  app.get("/api/runtime-info/check-share", async (req, res) => {
    const envAppUrl = (process.env.APP_URL || "").trim().replace(/\/+$/, "");
    const proto = req.headers["x-forwarded-proto"]?.split(",")[0]?.trim() || req.protocol;
    const host = req.headers["x-forwarded-host"]?.split(",")[0]?.trim() || req.get("host") || "";
    const requestOrigin = host ? `${proto}://${host}` : "";
    const baseUrl = envAppUrl || requestOrigin;
    const defaultSharedUrl = baseUrl.includes("://ais-dev-") ? baseUrl.replace("://ais-dev-", "://ais-pre-") : baseUrl;
    let targetOrigin = defaultSharedUrl;
    const requestedOrigin = typeof req.query.origin === "string" ? req.query.origin.trim().replace(/\/+$/, "") : "";
    if (requestedOrigin) {
      try {
        const parsed = new URL(requestedOrigin);
        const h = parsed.hostname.toLowerCase();
        const isPrivate = parsed.protocol !== "https:" || h === "localhost" || h.endsWith(".local") || h.endsWith(".internal") || /^(\d{1,3}\.){3}\d{1,3}$/.test(h) || h.includes(":");
        if (!isPrivate) {
          targetOrigin = parsed.origin;
        }
      } catch {
      }
    }
    if (!targetOrigin || !targetOrigin.startsWith("http")) {
      res.json({ sharedAppUrl: targetOrigin, reachable: false, mode: "unreachable", statusCode: 0 });
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4500);
    try {
      const probeRes = await fetch(`${targetOrigin}/api/health`, {
        method: "GET",
        redirect: "manual",
        signal: controller.signal
      });
      const location = probeRes.headers.get("location") || "";
      if (probeRes.status === 200) {
        res.json({
          sharedAppUrl: targetOrigin,
          reachable: true,
          mode: "public_open",
          statusCode: 200
        });
        return;
      }
      if ((probeRes.status === 301 || probeRes.status === 302 || probeRes.status === 307) && (location.includes("__cookie_check") || location.includes("applet-auth-bridge") || location.includes("accounts.google.com"))) {
        res.json({
          sharedAppUrl: targetOrigin,
          reachable: false,
          mode: "auth_gated",
          statusCode: probeRes.status
        });
        return;
      }
      res.json({
        sharedAppUrl: targetOrigin,
        reachable: false,
        mode: probeRes.status === 404 ? "not_published" : "unreachable",
        statusCode: probeRes.status
      });
    } catch {
      res.json({
        sharedAppUrl: targetOrigin,
        reachable: false,
        mode: "unreachable",
        statusCode: 0
      });
    } finally {
      clearTimeout(timer);
    }
  });
  app.get("/api/mobile-preview/:key/status", (req, res) => {
    const key = String(req.params.key || "").trim();
    if (!isValidEpisodeId(key)) {
      res.status(400).json({ error: "Invalid preview key" });
      return;
    }
    const filePath = getMobilePreviewPath(key);
    if (!fs3.existsSync(filePath)) {
      res.json({ ready: false, key, cloudChannels: [] });
      return;
    }
    const stat = fs3.statSync(filePath);
    const dims = probeVideoDimensions(filePath, stat.mtimeMs);
    const cachedBundle = getCachedCloudShareBundle(key, stat.mtimeMs, filePath);
    res.json({
      ready: true,
      key,
      sizeBytes: stat.size,
      width: dims?.width ?? null,
      height: dims?.height ?? null,
      updatedAt: stat.mtime.toISOString(),
      playerPath: `/m/${encodeURIComponent(key)}`,
      videoUrl: `/api/mobile-preview/${encodeURIComponent(key)}/video.mp4?v=${Math.floor(stat.mtimeMs)}`,
      downloadUrl: `/api/mobile-preview/${encodeURIComponent(key)}/download`,
      cloudChannels: cachedBundle?.channels ?? [],
      cloudErrors: cachedBundle?.errors ?? {},
      pendingBackups: Boolean(cachedBundle?.pendingBackups)
    });
  });
  app.get("/m/:key", (req, res) => {
    const key = String(req.params.key || "").trim();
    if (!isValidEpisodeId(key)) {
      res.status(400).send("Invalid preview key");
      return;
    }
    const filePath = getMobilePreviewPath(key);
    if (!fs3.existsSync(filePath)) {
      if (key.startsWith("ep_")) {
        res.redirect(302, `/?mobile=1&episode=${encodeURIComponent(key.slice(3))}`);
      } else if (key.startsWith("mode_")) {
        res.redirect(302, `/?mobile=1&mode=${encodeURIComponent(key.slice(5))}`);
      } else {
        res.redirect(302, "/?mobile=1");
      }
      return;
    }
    const stat = fs3.statSync(filePath);
    let title = "QuantReel \u5168\u5C4F\u5BA1\u7247";
    let fps = 30;
    if (key.startsWith("ep_")) {
      const ep = loadEpisodeManifest(key.slice(3));
      if (ep) {
        title = ep.title || ep.id;
        fps = ep.spec?.fps || 30;
      }
    } else if (key === "mode_1120_v2") {
      title = "11.20 \u76D8\u524D\u98CE\u5411\uFF08v2 \u7CBE\u4FEE\u7206\u6B3E\u7248\uFF09";
    } else if (key === "mode_1120_intel") {
      title = "11.20 \u76D8\u524D\u98CE\u5411\uFF08v1 \u5B58\u6863\u7248\uFF09";
    } else if (key === "mode_morning_brief") {
      title = "11.19 \u76D8\u524D\u65E9\u62A5";
    } else if (key === "mode_1117_close") {
      title = "11.17 \u6536\u76D8\u8D44\u91D1\u6D41\u5411\u590D\u523B";
    }
    const dims = probeVideoDimensions(filePath, stat.mtimeMs);
    const html = renderStandaloneMobilePlayerHtml({
      title,
      videoUrl: `/api/mobile-preview/${encodeURIComponent(key)}/video.mp4?v=${Math.floor(stat.mtimeMs)}`,
      downloadUrl: `/api/mobile-preview/${encodeURIComponent(key)}/download`,
      fps,
      sizeBytes: stat.size,
      width: dims?.width,
      height: dims?.height
    });
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.setHeader("Cache-Control", "no-store");
    res.send(html);
  });
  app.get("/api/mobile-preview/:key/video.mp4", (req, res) => {
    const key = String(req.params.key || "").trim();
    if (!isValidEpisodeId(key)) {
      res.status(400).json({ error: "Invalid preview key" });
      return;
    }
    const filePath = getMobilePreviewPath(key);
    if (!fs3.existsSync(filePath)) {
      res.status(404).json({ error: "Mobile preview MP4 not yet rendered" });
      return;
    }
    res.setHeader("Content-Type", "video/mp4");
    res.setHeader("Content-Disposition", `inline; filename="${key}_preview.mp4"`);
    res.setHeader("Cache-Control", "no-cache");
    res.sendFile(filePath);
  });
  app.get("/api/mobile-preview/:key/download", (req, res) => {
    const key = String(req.params.key || "").trim();
    if (!isValidEpisodeId(key)) {
      res.status(400).json({ error: "Invalid preview key" });
      return;
    }
    const filePath = getMobilePreviewPath(key);
    if (!fs3.existsSync(filePath)) {
      res.status(404).json({ error: "Mobile preview MP4 not yet rendered" });
      return;
    }
    res.download(filePath, `${key}_mobile_preview.mp4`);
  });
  app.post("/api/mobile-preview/:key/publish-cloud", async (req, res) => {
    const key = String(req.params.key || "").trim();
    if (!isValidEpisodeId(key)) {
      res.status(400).json({ error: "Invalid preview key" });
      return;
    }
    const filePath = getMobilePreviewPath(key);
    if (!fs3.existsSync(filePath)) {
      res.status(404).json({ error: "\u8BF7\u5148\u751F\u6210\u624B\u673A\u9AD8\u6E05 MP4 \u7F13\u5B58\u540E\u518D\u53D1\u5E03\u4E91\u7AEF\u626B\u7801\u94FE\u63A5" });
      return;
    }
    const force = req.body?.force === true;
    try {
      const bundle = await publishMp4ToCloudChannels(key, filePath, force, true);
      res.json({
        ok: true,
        ...bundle
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : "\u4E91\u7AEF\u76F4\u8FDE\u901A\u9053\u53D1\u5E03\u5931\u8D25";
      res.status(502).json({ error: message });
    }
  });
  app.post(
    "/api/mobile-preview/:key/upload-mp4",
    express.raw({ type: ["application/octet-stream", "video/mp4"], limit: "120mb" }),
    async (req, res) => {
      const key = String(req.params.key || "").trim();
      if (!isValidEpisodeId(key)) {
        res.status(400).json({ error: "Invalid preview key" });
        return;
      }
      const bodyBuf = Buffer.isBuffer(req.body) ? req.body : null;
      if (!bodyBuf || bodyBuf.length < 1024) {
        res.status(400).json({ error: "Uploaded MP4 payload is empty or invalid" });
        return;
      }
      const muxAudio = req.query.muxAudio === "1";
      const shouldPublish = req.query.publish !== "0";
      const episodeId = typeof req.query.episodeId === "string" ? req.query.episodeId.trim() : "";
      const track = typeof req.query.track === "string" ? req.query.track.trim() : "1120_v2";
      try {
        fs3.mkdirSync(previewsRootDir, { recursive: true });
        const destPath = getMobilePreviewPath(key);
        if (!muxAudio) {
          const tmpPath = `${destPath}.${crypto2.randomBytes(4).toString("hex")}.tmp`;
          fs3.writeFileSync(tmpPath, bodyBuf);
          fs3.renameSync(tmpPath, destPath);
        } else {
          const ffmpegBin = resolveFfmpegBinary();
          if (!ffmpegBin) {
            res.status(503).json({ error: "FFmpeg binary not available for audio mux" });
            return;
          }
          const tmpDir = fs3.mkdtempSync(path3.join(os2.tmpdir(), "quantreel-fastmux-"));
          try {
            const rawMp4 = path3.join(tmpDir, "video.mp4");
            const wavPath = path3.join(tmpDir, "audio.wav");
            const outMp4 = path3.join(tmpDir, "out.mp4");
            fs3.writeFileSync(rawMp4, bodyBuf);
            let pcm;
            if (episodeId && isValidEpisodeId(episodeId)) {
              const ep = loadEpisodeManifest(episodeId);
              if (ep) {
                pcm = buildEpisodeAudioPcmWithOptionalVoice(episodeId, ep, true, 44100);
              }
            }
            if (!pcm) {
              pcm = track === "1120_v2" ? synthesizeIntelV2TrackPcm(44100) : track === "1120" ? synthesizeIntelTrackPcm(44100) : synthesizeTrackPcm(44100);
            }
            fs3.writeFileSync(wavPath, Buffer.from(encodeStereoWav(pcm)));
            await execFileAsync(ffmpegBin, [
              "-y",
              "-i",
              rawMp4,
              "-i",
              wavPath,
              "-map",
              "0:v:0",
              "-map",
              "1:a:0",
              "-c:v",
              "copy",
              "-c:a",
              "aac",
              "-b:a",
              "128k",
              "-movflags",
              "+faststart",
              "-shortest",
              outMp4
            ]);
            fs3.copyFileSync(outMp4, destPath);
          } finally {
            fs3.rmSync(tmpDir, { recursive: true, force: true });
          }
        }
        const stat = fs3.statSync(destPath);
        const dims = probeVideoDimensions(destPath, stat.mtimeMs);
        let bundle = null;
        if (shouldPublish) {
          bundle = await publishMp4ToCloudChannels(key, destPath, true, true);
        }
        res.json({
          ok: true,
          key,
          sizeBytes: stat.size,
          width: dims?.width ?? null,
          height: dims?.height ?? null,
          downloadUrl: `/api/mobile-preview/${encodeURIComponent(key)}/download`,
          channels: bundle?.channels ?? [],
          errors: bundle?.errors ?? {},
          pendingBackups: Boolean(bundle?.pendingBackups)
        });
      } catch (err) {
        const message = err instanceof Error ? err.message : "\u9AD8\u901F MP4 \u4E0A\u4F20\u4E0E\u53D1\u5E03\u5931\u8D25";
        res.status(500).json({ error: message });
      }
    }
  );
  app.get("/api/episodes", (_req, res) => {
    try {
      if (!fs3.existsSync(episodesRootDir)) {
        res.json({ episodes: [] });
        return;
      }
      const entries = fs3.readdirSync(episodesRootDir, { withFileTypes: true });
      const episodes = [];
      for (const entry of entries) {
        if (!entry.isDirectory() || entry.name.startsWith("_") || !isValidEpisodeId(entry.name)) {
          continue;
        }
        const manifestPath = getEpisodeManifestPath(entry.name);
        if (!fs3.existsSync(manifestPath)) continue;
        try {
          const raw = fs3.readFileSync(manifestPath, "utf-8");
          const episode = JSON.parse(raw);
          if (!isValidEpisodeManifestBody(episode)) continue;
          const tl = compileEpisodeTimeline(episode);
          const episodeId = episode.id || entry.name;
          const hookScene = episode.scenes.find((s) => s.kind === "hook_live_video");
          const firstPosterScene = episode.scenes.find(
            (s) => s.kind === "animated_poster_stage" || s.kind === "v3_editorial_story"
          );
          const hasNarration = episode.scenes.some(
            (s) => typeof s.narration === "string" && s.narration.trim().length > 0
          );
          const hasVoiceover = fs3.existsSync(getEpisodeVoiceoverPath(episodeId));
          episodes.push({
            id: episodeId,
            date: episode.date || entry.name,
            title: episode.title || entry.name,
            seriesTitle: episode.seriesTitle || "",
            description: episode.description || "",
            totalFrames: tl.totalFrames,
            durationSec: tl.durationSec,
            fps: tl.fps,
            bpm: tl.bpm,
            width: tl.width,
            height: tl.height,
            shotCount: tl.shots.length,
            hookId: hookScene?.kind === "hook_live_video" ? hookScene.data.hookId : void 0,
            posterSrc: hookScene?.kind === "hook_live_video" ? hookScene.data.posterSrc : firstPosterScene && (firstPosterScene.kind === "animated_poster_stage" || firstPosterScene.kind === "v3_editorial_story") ? firstPosterScene.data.imageSrc : void 0,
            hasNarration,
            hasVoiceover,
            versionTag: episode.metadata?.versionTag,
            status: episode.metadata?.status ?? (episode.freezeLock ? "frozen" : "draft"),
            category: episode.metadata?.category,
            tags: episode.metadata?.tags,
            stylePack: episode.stylePack,
            recipeId: episode.metadata?.recipeId
          });
        } catch {
        }
      }
      episodes.sort((a, b) => {
        const byDate = b.date.localeCompare(a.date);
        return byDate !== 0 ? byDate : b.id.localeCompare(a.id);
      });
      res.json({ episodes });
    } catch (err) {
      const message = err instanceof Error ? err.message : "Failed to list episodes";
      res.status(500).json({ error: message });
    }
  });
  app.get("/api/pipeline/catalog", (_req, res) => {
    res.json({
      scenes: defaultSceneRegistry.list(),
      stylePacks: defaultStylePackRegistry.list(),
      recipes: listBuiltinRecipes()
    });
  });
  app.get("/api/episodes/:id", (req, res) => {
    const id = String(req.params.id || "");
    if (!isValidEpisodeId(id)) {
      res.status(400).json({ error: "Invalid episode id" });
      return;
    }
    try {
      const episode = loadEpisodeManifest(id);
      if (!episode) {
        res.status(404).json({ error: `Episode "${id}" not found` });
        return;
      }
      res.json(episode);
    } catch (err) {
      const message = err instanceof Error ? err.message : "Failed to read episode";
      res.status(500).json({ error: message });
    }
  });
  app.post("/api/episodes/:id", (req, res) => {
    const id = String(req.params.id || "");
    if (!isValidEpisodeId(id)) {
      res.status(400).json({ error: "Invalid episode id" });
      return;
    }
    if (!isValidEpisodeManifestBody(req.body)) {
      res.status(400).json({ error: "Invalid EpisodeManifest payload" });
      return;
    }
    try {
      const existing = loadEpisodeManifest(id);
      if (isEpisodeFrozen(existing)) {
        res.status(409).json({
          code: "FROZEN_EPISODE_PROTECTED",
          error: `\u5267\u96C6 "${id}" \u5DF2\u51BB\u7ED3\u5F52\u6863\uFF0C\u7981\u6B62\u76F4\u63A5\u8986\u5199\u3002\u8BF7\u8C03\u7528 /api/episodes/${id}/fork \u6D3E\u751F\u65B0\u8349\u7A3F\u3002`
        });
        return;
      }
      const targetDir = path3.join(episodesRootDir, id);
      fs3.mkdirSync(targetDir, { recursive: true });
      const manifest = {
        ...req.body,
        id
      };
      fs3.writeFileSync(
        path3.join(targetDir, "episode.json"),
        `${JSON.stringify(manifest, null, 2)}
`,
        "utf-8"
      );
      res.json({ ok: true, id });
    } catch (err) {
      const message = err instanceof Error ? err.message : "Failed to save episode";
      res.status(500).json({ error: message });
    }
  });
  app.post("/api/episodes/:id/freeze", (req, res) => {
    const id = String(req.params.id || "");
    if (!isValidEpisodeId(id)) {
      res.status(400).json({ error: "Invalid episode id" });
      return;
    }
    try {
      const existing = loadEpisodeManifest(id);
      if (!existing) {
        res.status(404).json({ error: `Episode "${id}" not found` });
        return;
      }
      if (isEpisodeFrozen(existing)) {
        const check = verifyFrozenEpisodeIntegrity(existing, {
          sceneRegistry: defaultSceneRegistry,
          styleRegistry: defaultStylePackRegistry
        });
        res.json({ ok: check.ok, alreadyFrozen: true, id, freezeLock: existing.freezeLock, integrity: check });
        return;
      }
      const frozen = freezeEpisodeManifest(existing, {
        sceneRegistry: defaultSceneRegistry,
        styleRegistry: defaultStylePackRegistry
      });
      fs3.writeFileSync(
        getEpisodeManifestPath(id),
        `${JSON.stringify(frozen, null, 2)}
`,
        "utf-8"
      );
      res.json({ ok: true, id, freezeLock: frozen.freezeLock });
    } catch (err) {
      const message = err instanceof Error ? err.message : "Failed to freeze episode";
      res.status(500).json({ error: message });
    }
  });
  app.post("/api/episodes/:id/fork", (req, res) => {
    const sourceId = String(req.params.id || "");
    const newId = typeof req.body?.newId === "string" ? req.body.newId.trim() : "";
    const newDate = typeof req.body?.newDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(req.body.newDate) ? req.body.newDate : (/* @__PURE__ */ new Date()).toISOString().slice(0, 10);
    const stylePack = typeof req.body?.stylePack === "string" ? req.body.stylePack.trim() : void 0;
    if (!isValidEpisodeId(sourceId) || !isValidEpisodeId(newId)) {
      res.status(400).json({ error: "Invalid sourceId or newId" });
      return;
    }
    try {
      const source = loadEpisodeManifest(sourceId);
      if (!source) {
        res.status(404).json({ error: `Source episode "${sourceId}" not found` });
        return;
      }
      const targetPath = getEpisodeManifestPath(newId);
      if (fs3.existsSync(targetPath)) {
        res.status(409).json({ error: `Target episode "${newId}" already exists` });
        return;
      }
      const forked = forkEpisodeManifest(source, { newId, newDate, stylePack });
      fs3.mkdirSync(path3.dirname(targetPath), { recursive: true });
      fs3.writeFileSync(targetPath, `${JSON.stringify(forked, null, 2)}
`, "utf-8");
      res.json({ ok: true, id: newId, forkedFrom: sourceId, episode: forked });
    } catch (err) {
      const message = err instanceof Error ? err.message : "Failed to fork episode";
      res.status(500).json({ error: message });
    }
  });
  app.post("/api/episodes/:id/voiceover", async (req, res) => {
    const id = String(req.params.id || "");
    if (!isValidEpisodeId(id)) {
      res.status(400).json({ error: "Invalid episode id" });
      return;
    }
    const apiKey = process.env.GEMINI_API_KEY?.trim();
    if (!apiKey) {
      res.status(503).json({
        error: "\u670D\u52A1\u7AEF\u672A\u914D\u7F6E GEMINI_API_KEY\uFF0C\u6682\u65E0\u6CD5\u5408\u6210 AI \u4E3B\u64AD\u914D\u97F3\uFF08\u8BF7\u5728 AI Studio Secrets \u4E2D\u914D\u7F6E\u540E\u91CD\u8BD5\uFF09\u3002"
      });
      return;
    }
    const episode = loadEpisodeManifest(id);
    if (!episode) {
      res.status(404).json({ error: `Episode "${id}" not found` });
      return;
    }
    const tl = compileEpisodeTimeline(episode);
    const narratedShots = tl.shots.filter(
      (s) => typeof s.scene.narration === "string" && s.scene.narration.trim().length > 0
    );
    if (narratedShots.length === 0) {
      res.status(400).json({ error: "\u5F53\u524D\u5267\u96C6\u6CA1\u6709\u914D\u7F6E\u5206\u955C\u53E3\u64AD\u7A3F\uFF08narration\uFF09" });
      return;
    }
    const requestedVoice = typeof req.body?.voiceName === "string" ? req.body.voiceName.trim() : "Charon";
    const voiceName = ALLOWED_TTS_VOICES.has(requestedVoice) ? requestedVoice : "Charon";
    try {
      const ai = new GoogleGenAI({
        apiKey,
        httpOptions: { headers: { "User-Agent": "aistudio-build" } }
      });
      const masterRate = 24e3;
      const masterSamples = new Float32Array(Math.ceil(tl.durationSec * masterRate));
      for (const shot of narratedShots) {
        const script = shot.scene.narration.trim();
        const response = await ai.models.generateContent({
          model: "gemini-3.8-flash-lite-tts",
          contents: [{ parts: [{ text: script }] }],
          config: {
            responseModalities: ["AUDIO"],
            speechConfig: {
              voiceConfig: {
                prebuiltVoiceConfig: { voiceName }
              }
            },
            speechMetadata: {
              style: "\u5E72\u7EC3\u4E13\u4E1A\u3001\u8282\u594F\u660E\u5FEB\u7684\u4E2D\u6587\u8D22\u7ECF\u76D8\u524D\u65E9\u62A5\u4E3B\u64AD\uFF0C\u5410\u5B57\u6E05\u6670\u5229\u843D\uFF0C\u8BED\u901F\u7D27\u51D1\u81EA\u7136"
            }
          }
        });
        const base64Audio = response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
        if (!base64Audio) {
          throw new Error(`\u573A\u666F ${shot.id} \u914D\u97F3\u8FD4\u56DE\u7A7A\u97F3\u9891`);
        }
        const wavBuf = new Uint8Array(Buffer.from(base64Audio, "base64"));
        const decoded = decodeWavToMonoFloat32(wavBuf);
        const startOffsetSec = shot.startSec + 0.14;
        const shotDurationSec = Math.max(0.5, shot.endSec - shot.startSec);
        const maxClipDurSec = Math.max(0.5, shotDurationSec - 0.18);
        const startSample = Math.floor(startOffsetSec * masterRate);
        const maxWriteSamples = Math.min(
          Math.floor(maxClipDurSec * masterRate),
          masterSamples.length - startSample
        );
        const resampleRatio = decoded.sampleRate / masterRate;
        const srcFrames = Math.floor(decoded.samples.length / resampleRatio);
        const writeLen = Math.min(srcFrames, maxWriteSamples);
        const fadeSamples = Math.min(Math.floor(masterRate * 0.04), Math.floor(writeLen * 0.15));
        for (let i = 0; i < writeLen; i++) {
          const srcPos = i * resampleRatio;
          const idx = Math.floor(srcPos);
          const frac = srcPos - idx;
          const s0 = decoded.samples[idx] ?? 0;
          const s1 = decoded.samples[idx + 1] ?? s0;
          let sample = s0 + (s1 - s0) * frac;
          if (i >= writeLen - fadeSamples && fadeSamples > 0) {
            sample *= (writeLen - i) / fadeSamples;
          }
          const destIdx = startSample + i;
          if (destIdx >= 0 && destIdx < masterSamples.length) {
            masterSamples[destIdx] = Math.max(-1, Math.min(1, masterSamples[destIdx] + sample));
          }
        }
      }
      const masterWav = encodeMonoWav(masterSamples, masterRate);
      const outPath = getEpisodeVoiceoverPath(id);
      fs3.writeFileSync(outPath, Buffer.from(masterWav));
      res.json({
        ok: true,
        id,
        voiceName,
        clipCount: narratedShots.length,
        sizeBytes: masterWav.byteLength,
        mixedAudioUrl: `/api/audio/bgm.wav?episodeId=${encodeURIComponent(id)}&t=${Date.now()}`
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : "AI \u4E3B\u64AD\u914D\u97F3\u5408\u6210\u5931\u8D25";
      res.status(500).json({ error: message });
    }
  });
  app.get("/api/hooks", (_req, res) => {
    try {
      const hooksManifestPath = path3.join(assetsRootDir, "hooks", "manifest.json");
      if (!fs3.existsSync(hooksManifestPath)) {
        res.status(404).json({ error: "Hooks manifest not found" });
        return;
      }
      const raw = fs3.readFileSync(hooksManifestPath, "utf-8");
      res.json(JSON.parse(raw));
    } catch (err) {
      const message = err instanceof Error ? err.message : "Failed to load hooks manifest";
      res.status(500).json({ error: message });
    }
  });
  const wavBufferCache = /* @__PURE__ */ new Map();
  const setWavCache = (key, buf, filename) => {
    if (wavBufferCache.has(key)) wavBufferCache.delete(key);
    wavBufferCache.set(key, { buf, filename });
    if (wavBufferCache.size > 6) {
      const oldestKey = wavBufferCache.keys().next().value;
      if (oldestKey) wavBufferCache.delete(oldestKey);
    }
  };
  app.get("/api/audio/bgm.wav", (req, res) => {
    const episodeId = typeof req.query.episodeId === "string" ? req.query.episodeId.trim() : "";
    const includeVoice = req.query.includeVoice !== "0";
    if (episodeId) {
      if (!isValidEpisodeId(episodeId)) {
        res.status(400).json({ error: "Invalid episodeId" });
        return;
      }
      try {
        const epPath = getEpisodeManifestPath(episodeId);
        if (!fs3.existsSync(epPath)) {
          res.status(404).json({ error: `Episode "${episodeId}" not found` });
          return;
        }
        const voPath = getEpisodeVoiceoverPath(episodeId);
        const epMtime = fs3.statSync(epPath).mtimeMs;
        const voMtime = includeVoice && fs3.existsSync(voPath) ? fs3.statSync(voPath).mtimeMs : 0;
        const cacheKey2 = `ep:${episodeId}:${includeVoice ? 1 : 0}:${epMtime}:${voMtime}`;
        const cached2 = wavBufferCache.get(cacheKey2);
        if (cached2) {
          sendBufferWithRange(req, res, cached2.buf, "audio/wav", cached2.filename);
          return;
        }
        const episode = loadEpisodeManifest(episodeId);
        if (!episode) {
          res.status(404).json({ error: `Episode "${episodeId}" not found` });
          return;
        }
        const pcm2 = buildEpisodeAudioPcmWithOptionalVoice(episodeId, episode, includeVoice, 44100);
        const wavBuf2 = Buffer.from(encodeStereoWav(pcm2));
        const filename2 = `${episodeId}_editorial_mix.wav`;
        setWavCache(cacheKey2, wavBuf2, filename2);
        sendBufferWithRange(req, res, wavBuf2, "audio/wav", filename2);
        return;
      } catch (err) {
        const message = err instanceof Error ? err.message : "Failed to synthesize episode audio";
        res.status(500).json({ error: message });
        return;
      }
    }
    const track = String(req.query.track || "1120_v2");
    const cacheKey = `track:${track}`;
    const cached = wavBufferCache.get(cacheKey);
    if (cached) {
      sendBufferWithRange(req, res, cached.buf, "audio/wav", cached.filename);
      return;
    }
    const pcm = track === "1120_v2" ? synthesizeIntelV2TrackPcm(44100) : track === "1120" ? synthesizeIntelTrackPcm(44100) : synthesizeTrackPcm(44100);
    const wavBuf = Buffer.from(encodeStereoWav(pcm));
    const filename = track === "1120_v2" ? "1120_v2_112bpm_editorial.wav" : track === "1120" ? "1120_108bpm_editorial_mix.wav" : "1117_129.2bpm_bgm.wav";
    setWavCache(cacheKey, wavBuf, filename);
    sendBufferWithRange(req, res, wavBuf, "audio/wav", filename);
  });
  app.post("/api/export/init", (req, res) => {
    const {
      totalFrames = 900,
      width = 1080,
      height = 1920,
      fps = 30,
      track = "1120",
      episodeId,
      includeVoice = true,
      persistPreviewKey
    } = req.body ?? {};
    let validatedPreviewKey;
    if (typeof persistPreviewKey === "string" && persistPreviewKey.trim()) {
      const cleanKey = persistPreviewKey.trim();
      if (!isValidEpisodeId(cleanKey)) {
        res.status(400).json({ error: "Invalid persistPreviewKey" });
        return;
      }
      validatedPreviewKey = cleanKey;
    }
    let validatedEpisodeId;
    let resolvedFps = Number(fps) > 0 ? Number(fps) : 30;
    if (typeof episodeId === "string" && episodeId.trim()) {
      const cleanId = episodeId.trim();
      if (!isValidEpisodeId(cleanId)) {
        res.status(400).json({ error: "Invalid episodeId" });
        return;
      }
      const episode = loadEpisodeManifest(cleanId);
      if (!episode) {
        res.status(404).json({ error: `Episode "${cleanId}" not found` });
        return;
      }
      validatedEpisodeId = cleanId;
      if (!req.body?.fps && episode.spec?.fps > 0) {
        resolvedFps = episode.spec.fps;
      }
    }
    const sessionId = crypto2.randomUUID();
    const dir = fs3.mkdtempSync(path3.join(os2.tmpdir(), `quantreel-${sessionId}-`));
    sessions.set(sessionId, {
      dir,
      totalFrames: Number(totalFrames),
      width: Number(width),
      height: Number(height),
      fps: resolvedFps,
      track: String(track),
      episodeId: validatedEpisodeId,
      includeVoice: includeVoice !== false,
      persistPreviewKey: validatedPreviewKey,
      receivedFrames: 0,
      createdAt: Date.now()
    });
    res.json({ sessionId });
  });
  app.post("/api/export/:sessionId/frames", (req, res) => {
    const sess = sessions.get(req.params.sessionId);
    if (!sess) {
      res.status(404).json({ error: "Export session not found" });
      return;
    }
    const frames = req.body?.frames ?? [];
    for (const item of frames) {
      const base64 = item.dataUrl.replace(/^data:image\/\w+;base64,/, "");
      const buf = Buffer.from(base64, "base64");
      const fileName = `frame_${String(item.index).padStart(4, "0")}.jpg`;
      fs3.writeFileSync(path3.join(sess.dir, fileName), buf);
      sess.receivedFrames++;
    }
    res.json({ receivedFrames: sess.receivedFrames });
  });
  app.post("/api/export/:sessionId/finalize", async (req, res) => {
    const sess = sessions.get(req.params.sessionId);
    if (!sess) {
      res.status(404).json({ error: "Export session not found" });
      return;
    }
    const ffmpegBin = resolveFfmpegBinary();
    if (!ffmpegBin) {
      res.status(503).json({
        error: "FFmpeg binary not available on server; please use browser WebCodecs fallback."
      });
      return;
    }
    try {
      const wavPath = path3.join(sess.dir, "bgm.wav");
      const mp4Path = path3.join(sess.dir, "output.mp4");
      let pcm;
      if (sess.episodeId) {
        const episode = loadEpisodeManifest(sess.episodeId);
        if (!episode) {
          res.status(404).json({ error: `Episode "${sess.episodeId}" not found` });
          return;
        }
        pcm = buildEpisodeAudioPcmWithOptionalVoice(
          sess.episodeId,
          episode,
          sess.includeVoice !== false,
          44100
        );
      } else {
        pcm = sess.track === "1120_v2" ? synthesizeIntelV2TrackPcm(44100) : sess.track === "1120" ? synthesizeIntelTrackPcm(44100) : synthesizeTrackPcm(44100);
      }
      const wav = encodeStereoWav(pcm);
      fs3.writeFileSync(wavPath, Buffer.from(wav));
      const isMobileBake = Boolean(sess.persistPreviewKey);
      await execFileAsync(ffmpegBin, [
        "-y",
        "-framerate",
        String(sess.fps || 30),
        "-i",
        path3.join(sess.dir, "frame_%04d.jpg"),
        "-i",
        wavPath,
        "-vf",
        "scale=trunc(iw/2)*2:trunc(ih/2)*2",
        "-c:v",
        "libx264",
        "-profile:v",
        "high",
        "-level",
        "4.2",
        "-pix_fmt",
        "yuv420p",
        "-crf",
        isMobileBake ? "19" : "16",
        "-preset",
        isMobileBake ? "superfast" : "veryfast",
        "-x264-params",
        "aq-mode=2",
        "-c:a",
        "aac",
        "-b:a",
        isMobileBake ? "128k" : "192k",
        "-movflags",
        "+faststart",
        "-shortest",
        mp4Path
      ]);
      const stat = fs3.statSync(mp4Path);
      sess.mp4Path = mp4Path;
      let previewVideoUrl;
      if (sess.persistPreviewKey) {
        fs3.mkdirSync(previewsRootDir, { recursive: true });
        const destPath = getMobilePreviewPath(sess.persistPreviewKey);
        fs3.copyFileSync(mp4Path, destPath);
        previewVideoUrl = `/api/mobile-preview/${encodeURIComponent(sess.persistPreviewKey)}/video.mp4?v=${Date.now()}`;
      }
      res.json({
        ok: true,
        sizeBytes: stat.size,
        downloadUrl: `/api/export/${req.params.sessionId}/download`,
        ...previewVideoUrl ? { previewVideoUrl } : {}
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : "FFmpeg render failed";
      res.status(500).json({ error: message });
    }
  });
  app.get("/api/export/:sessionId/download", (req, res) => {
    const sess = sessions.get(req.params.sessionId);
    if (!sess?.mp4Path || !fs3.existsSync(sess.mp4Path)) {
      res.status(404).json({ error: "Rendered MP4 not found" });
      return;
    }
    const downloadName = sess.episodeId ? `${sess.episodeId}_morning_intel_final.mp4` : sess.track === "1120_v2" ? "1120_v2_morning_intel_final.mp4" : sess.track === "1120" ? "1120_morning_intel_final.mp4" : "1117_close_fund_flow_replica.mp4";
    res.download(sess.mp4Path, downloadName);
  });
  app.post(
    "/api/export/mux-audio",
    express.raw({ type: ["application/octet-stream", "video/mp4"], limit: "120mb" }),
    async (req, res) => {
      const bodyBuf = Buffer.isBuffer(req.body) ? req.body : null;
      if (!bodyBuf || bodyBuf.length < 1024) {
        res.status(400).json({ error: "Uploaded MP4 payload is empty or invalid" });
        return;
      }
      const ffmpegBin = resolveFfmpegBinary();
      if (!ffmpegBin) {
        res.status(503).json({ error: "FFmpeg binary not available for audio mux" });
        return;
      }
      const episodeId = typeof req.query.episodeId === "string" ? req.query.episodeId.trim() : "";
      const track = typeof req.query.track === "string" ? req.query.track.trim() : "1120_v2";
      const includeVoice = req.query.includeVoice !== "0";
      const tmpDir = fs3.mkdtempSync(path3.join(os2.tmpdir(), "quantreel-mux-"));
      try {
        const rawMp4 = path3.join(tmpDir, "video.mp4");
        const wavPath = path3.join(tmpDir, "audio.wav");
        const outMp4 = path3.join(tmpDir, "out.mp4");
        fs3.writeFileSync(rawMp4, bodyBuf);
        let pcm;
        if (episodeId && isValidEpisodeId(episodeId)) {
          const ep = loadEpisodeManifest(episodeId);
          if (ep) {
            pcm = buildEpisodeAudioPcmWithOptionalVoice(episodeId, ep, includeVoice, 44100);
          }
        }
        if (!pcm) {
          pcm = track === "1120_v2" ? synthesizeIntelV2TrackPcm(44100) : track === "1120" ? synthesizeIntelTrackPcm(44100) : synthesizeTrackPcm(44100);
        }
        fs3.writeFileSync(wavPath, Buffer.from(encodeStereoWav(pcm)));
        await execFileAsync(ffmpegBin, [
          "-y",
          "-i",
          rawMp4,
          "-i",
          wavPath,
          "-map",
          "0:v:0",
          "-map",
          "1:a:0",
          "-c:v",
          "copy",
          "-c:a",
          "aac",
          "-b:a",
          "192k",
          "-movflags",
          "+faststart",
          "-shortest",
          outMp4
        ]);
        const outBuf = fs3.readFileSync(outMp4);
        res.setHeader("Content-Type", "video/mp4");
        res.setHeader("Content-Length", String(outBuf.length));
        res.send(outBuf);
      } catch (err) {
        const message = err instanceof Error ? err.message : "\u97F3\u9891\u6781\u901F\u6DF7\u6D41\u5931\u8D25";
        res.status(500).json({ error: message });
      } finally {
        fs3.rmSync(tmpDir, { recursive: true, force: true });
      }
    }
  );
  app.use("/api", (_req, res) => {
    res.status(404).json({ error: "API route not found" });
  });
  app.use(
    "/api",
    (err, _req, res, _next) => {
      const message = err instanceof Error ? err.message : "Server API error";
      res.status(500).json({ error: message });
    }
  );
  if (process.env.NODE_ENV === "production") {
    const distDir = path3.resolve(process.cwd(), "dist");
    app.use(express.static(distDir));
    app.get("*", (_req, res) => {
      res.sendFile(path3.join(distDir, "index.html"));
    });
  } else {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true, allowedHosts: true },
      appType: "spa"
    });
    app.use(vite.middlewares);
  }
  app.listen(PORT, "0.0.0.0", () => {
    console.log(`QuantReel Studio listening on http://0.0.0.0:${PORT}`);
    if (process.env.DISABLE_AUTO_TUNNEL !== "true" && process.env.NODE_ENV !== "production") {
      void mobileTunnel.start(PORT);
    }
  });
}
startServer();
export {
  resolveFfmpegBinary
};
