import * as Tone from 'tone';
import type { TrackGainPoint } from '@noteloo/shared';
import {
  CONCERT_GRAND_ANCHOR_MIDIS,
  SALAMANDER_ANCHOR_MIDIS,
  SALAMANDER_SAMPLE_MAP,
  findNearestInList,
  getDecodedConcertGrandSamples,
  prepareConcertGrandSamples,
  type AnchorPcmPair,
  type CachedPcmBank,
  type ConcertGrandPrepareOptions,
  type DecodedSamplePcm,
  type VoiceExpressionOptions,
} from './concertGrand.js';

type VelocityLayer = 'soft' | 'forte';

interface BiquadCoeffs {
  b0: number;
  b1: number;
  b2: number;
  a1: number;
  a2: number;
}

interface ActiveVoice {
  midi: number;
  startedAt: number;
  releaseScheduledAt: number | null;
  stoppedAt: number | null;
  peakGain: number;
  source: AudioBufferSourceNode;
  filter: BiquadFilterNode;
  gain: GainNode;
  panner: StereoPannerNode;
  disposed: boolean;
}

const richPcmCacheBySampleRate = new Map<number, CachedPcmBank>();
const richDecodedCacheBySr = new Map<number, Map<number, DecodedSamplePcm>>();
const richPreparePromiseBySr = new Map<number, Promise<boolean>>();

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

function midiToFreq(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

/**
 * Smooth soft-knee saturation transfer function: 1:1 linear up to `knee`,
 * then smoothly asymptotic via tanh strictly below `ceiling`.
 */
export function softLimitSample(x: number, knee: number, ceiling: number): number {
  const ax = Math.abs(x);
  if (ax <= knee) return x;
  const headroom = Math.max(1e-4, ceiling - knee);
  const shaped = knee + headroom * Math.tanh((ax - knee) / headroom);
  return x < 0 ? -shaped : shaped;
}

/**
 * Generates an odd-symmetric soft-ceiling WaveShaper curve for zero-clipping audio protection.
 */
export function createSoftCeilingCurve(
  knee = 0.62,
  ceiling = 0.94,
  length = 4097,
): Float32Array<ArrayBuffer> {
  const curve = new Float32Array(new ArrayBuffer(length * Float32Array.BYTES_PER_ELEMENT));
  for (let i = 0; i < length; i++) {
    const x = (i * 2) / (length - 1) - 1;
    curve[i] = softLimitSample(x, knee, ceiling);
  }
  return curve;
}

function makePeakingCoeffs(sampleRate: number, freqHz: number, gainDb: number, q: number): BiquadCoeffs {
  const f0 = clamp(freqHz, 20, sampleRate * 0.44);
  const A = Math.pow(10, gainDb / 40);
  const w0 = (2 * Math.PI * f0) / sampleRate;
  const alpha = Math.sin(w0) / (2 * Math.max(0.1, q));
  const b0 = 1 + alpha * A;
  const b1 = -2 * Math.cos(w0);
  const b2 = 1 - alpha * A;
  const a0 = 1 + alpha / A;
  const a1 = -2 * Math.cos(w0);
  const a2 = 1 - alpha / A;
  return { b0: b0 / a0, b1: b1 / a0, b2: b2 / a0, a1: a1 / a0, a2: a2 / a0 };
}

function makeLowShelfCoeffs(
  sampleRate: number,
  freqHz: number,
  gainDb: number,
  slope = 0.7,
): BiquadCoeffs {
  const f0 = clamp(freqHz, 20, sampleRate * 0.44);
  const A = Math.pow(10, gainDb / 40);
  const w0 = (2 * Math.PI * f0) / sampleRate;
  const cosw = Math.cos(w0);
  const sinw = Math.sin(w0);
  const alpha = (sinw / 2) * Math.sqrt(Math.max(0.01, (A + 1 / A) * (1 / slope - 1) + 2));
  const sqA = 2 * Math.sqrt(A) * alpha;
  const b0 = A * (A + 1 - (A - 1) * cosw + sqA);
  const b1 = 2 * A * (A - 1 - (A + 1) * cosw);
  const b2 = A * (A + 1 - (A - 1) * cosw - sqA);
  const a0 = A + 1 + (A - 1) * cosw + sqA;
  const a1 = -2 * (A - 1 + (A + 1) * cosw);
  const a2 = A + 1 + (A - 1) * cosw - sqA;
  return { b0: b0 / a0, b1: b1 / a0, b2: b2 / a0, a1: a1 / a0, a2: a2 / a0 };
}

function makeHighShelfCoeffs(
  sampleRate: number,
  freqHz: number,
  gainDb: number,
  slope = 0.7,
): BiquadCoeffs {
  const f0 = clamp(freqHz, 20, sampleRate * 0.44);
  const A = Math.pow(10, gainDb / 40);
  const w0 = (2 * Math.PI * f0) / sampleRate;
  const cosw = Math.cos(w0);
  const sinw = Math.sin(w0);
  const alpha = (sinw / 2) * Math.sqrt(Math.max(0.01, (A + 1 / A) * (1 / slope - 1) + 2));
  const sqA = 2 * Math.sqrt(A) * alpha;
  const b0 = A * (A + 1 + (A - 1) * cosw + sqA);
  const b1 = -2 * A * (A - 1 + (A + 1) * cosw);
  const b2 = A * (A + 1 + (A - 1) * cosw - sqA);
  const a0 = A + 1 - (A - 1) * cosw + sqA;
  const a1 = 2 * (A - 1 - (A + 1) * cosw);
  const a2 = A + 1 - (A - 1) * cosw - sqA;
  return { b0: b0 / a0, b1: b1 / a0, b2: b2 / a0, a1: a1 / a0, a2: a2 / a0 };
}

function applyBiquadInPlace(samples: Float32Array, c: BiquadCoeffs): void {
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  for (let i = 0; i < samples.length; i++) {
    const x = samples[i]!;
    const y = c.b0 * x + c.b1 * x1 + c.b2 * x2 - c.a1 * y1 - c.a2 * y2;
    x2 = x1;
    x1 = x;
    y2 = y1;
    y1 = y;
    samples[i] = y;
  }
}

/**
 * Estimates the real stretched piano string fundamental from the 2nd harmonic
 * in the early sustain window so bass fundamental body reinforcement never beats.
 */
function findStretchedF0(mono: Float32Array, sampleRate: number, f0Et: number): number {
  const start = Math.min(mono.length, Math.round(sampleRate * 0.04));
  const end = Math.min(mono.length, Math.round(sampleRate * 0.55));
  if (end - start < 256) return f0Et;

  const target = f0Et * 2;
  let bestFreq = target;
  let bestPower = -1;
  for (let k = -15; k <= 15; k++) {
    const f = target * (1 + k * 0.002);
    const w = (2 * Math.PI * f) / sampleRate;
    const coeff = 2 * Math.cos(w);
    let s1 = 0;
    let s2 = 0;
    for (let i = start; i < end; i++) {
      const s0 = mono[i]! + coeff * s1 - s2;
      s2 = s1;
      s1 = s0;
    }
    const power = s1 * s1 + s2 * s2 - coeff * s1 * s2;
    if (power > bestPower) {
      bestPower = power;
      bestFreq = f;
    }
  }
  return bestFreq * 0.5;
}

/**
 * Re-voices decoded Salamander samples into a warm, deep, non-punchy, non-clipping
 * Rich Grand Piano sample set while leaving the original Concert Grand cache untouched.
 */
function revoiceSalamanderSample(
  midi: number,
  pcm: DecodedSamplePcm,
  sampleRate: number,
): DecodedSamplePcm {
  const len = pcm.length;
  const channels = pcm.channels.map((ch) => new Float32Array(ch));
  if (len === 0 || channels.length === 0) {
    return { channels, length: len };
  }

  const normPitch = clamp((midi - 21) / 87, 0, 1);
  const f0 = midiToFreq(midi);

  // 1. Restore missing low-end fundamental body on bass strings (A0..B2)
  if (midi <= 47) {
    const mono = new Float32Array(len);
    const chCount = channels.length;
    for (let i = 0; i < len; i++) {
      let sum = 0;
      for (let c = 0; c < chCount; c++) sum += channels[c]![i]!;
      mono[i] = sum / chCount;
    }

    const trueF0 = findStretchedF0(mono, sampleRate, f0);
    const bodyAmt = midi <= 38 ? 0.44 : (0.44 * (48 - midi)) / 10;
    const dryScale = 1 - 0.14 * (bodyAmt / 0.44);
    const atk = Math.exp(-1 / (sampleRate * 0.014));
    const rel = Math.exp(-1 / (sampleRate * 0.16));
    const w1 = (2 * Math.PI * trueF0) / sampleRate;

    let env = 0;
    const bodyWave = new Float32Array(len);
    for (let i = 0; i < len; i++) {
      const ax = Math.abs(mono[i]!);
      const c = ax > env ? atk : rel;
      env = c * env + (1 - c) * ax;
      bodyWave[i] = env * bodyAmt * Math.sin(w1 * i);
    }

    const lowBodyEq = makePeakingCoeffs(sampleRate, Math.max(56, trueF0 * 2), 4.6, 0.85);
    const secondHarmonicTame =
      midi >= 33 ? makePeakingCoeffs(sampleRate, trueF0 * 2.25, -3.6, 0.9) : null;
    const stringTwangTilt = makeHighShelfCoeffs(sampleRate, Math.max(260, f0 * 3.1), -7.5, 0.65);

    for (const ch of channels) {
      for (let i = 0; i < len; i++) {
        ch[i] = ch[i]! * dryScale + bodyWave[i]!;
      }
      applyBiquadInPlace(ch, lowBodyEq);
      if (secondHarmonicTame) applyBiquadInPlace(ch, secondHarmonicTame);
      applyBiquadInPlace(ch, stringTwangTilt);
    }
  } else if (midi <= 71) {
    // 2. Mids (C3..B4): warm body, remove boxy/punchy 740Hz glare & upper hardness
    const midWarmth = makeLowShelfCoeffs(sampleRate, Math.max(125, f0 * 1.15), 2.2, 0.65);
    const midDePunch = makePeakingCoeffs(sampleRate, 740, -3.6, 0.72);
    const midSilk = makeHighShelfCoeffs(sampleRate, 1900, -4.2, 0.62);
    for (const ch of channels) {
      applyBiquadInPlace(ch, midWarmth);
      applyBiquadInPlace(ch, midDePunch);
      applyBiquadInPlace(ch, midSilk);
    }
  } else {
    // 3. Treble (C5..C8): warm singing fundamental, soft silky non-piercing highs
    const trebleBody = makePeakingCoeffs(sampleRate, Math.min(3400, f0), 2.8, 0.85);
    const biteTame = makePeakingCoeffs(sampleRate, 2600, -2.0, 0.75);
    const airSilk = makeHighShelfCoeffs(sampleRate, 3600, -4.5, 0.6);
    for (const ch of channels) {
      applyBiquadInPlace(ch, trebleBody);
      applyBiquadInPlace(ch, biteTame);
      applyBiquadInPlace(ch, airSilk);
    }
  }

  // 4. Smooth felt-hammer onset ramp (2.8ms bass -> 6.0ms treble) removes percussive punch
  const onsetSamples = Math.min(len, Math.max(16, Math.round(sampleRate * (0.0028 + 0.0032 * normPitch))));
  for (const ch of channels) {
    for (let i = 0; i < onsetSamples; i++) {
      ch[i]! *= 0.5 * (1 - Math.cos((Math.PI * i) / onsetSamples));
    }
    if (len > 0) ch[0] = 0;
  }

  // 5. Softly tame extreme initial hammer spikes on high notes so RMS balancing keeps treble singing
  const earlyStart = Math.min(len, Math.round(sampleRate * 0.012));
  const earlyEnd = Math.min(
    len,
    Math.max(earlyStart + 64, Math.round(sampleRate * (0.012 + 0.36 * (1 - 0.62 * normPitch)))),
  );
  let sumSq = 0;
  for (const ch of channels) {
    for (let i = earlyStart; i < earlyEnd; i++) {
      const v = ch[i]!;
      sumSq += v * v;
    }
  }
  const rms = Math.sqrt(sumSq / Math.max(1, (earlyEnd - earlyStart) * channels.length)) || 1e-4;
  const targetRms = 0.112 - 0.018 * normPitch;
  const preScale = targetRms / rms;

  let peak = 0;
  for (const ch of channels) {
    for (let i = 0; i < len; i++) {
      const scaled = softLimitSample(ch[i]! * preScale, 0.28, 0.39);
      ch[i] = scaled;
      const av = Math.abs(scaled);
      if (av > peak) peak = av;
    }
  }

  if (peak > 0.38) {
    const trim = 0.38 / peak;
    for (const ch of channels) {
      for (let i = 0; i < len; i++) ch[i]! *= trim;
    }
  }

  return { channels, length: len };
}

/**
 * Warm Sitka spruce & deep acoustic rim impedance curve for Rich Grand procedural fallback.
 */
function richSoundboardResponse(freqHz: number): number {
  const rad = 0.78 + 0.22 * ((freqHz * freqHz) / (freqHz * freqHz + 45 * 45));
  const logF = Math.log2(Math.max(24, freqHz));
  const bump = (centerHz: number, widthOct: number, amount: number): number =>
    amount * Math.exp(-Math.pow((logF - Math.log2(centerHz)) / widthOct, 2));

  const body =
    1.0 +
    bump(72, 0.55, 0.28) +
    bump(165, 0.45, 0.14) +
    bump(740, 0.42, -0.18) +
    bump(2100, 0.48, -0.16);

  const air = 1 / Math.pow(1 + Math.pow(freqHz / 4800, 2), 0.78);
  return rad * Math.max(0.42, body) * air;
}

function synthesizeRichAnchorNotePcm(
  midi: number,
  layer: VelocityLayer,
  sampleRate: number,
): Float32Array {
  const normPitch = clamp((midi - 21) / 87, 0, 1);
  const f0 = midiToFreq(midi);
  const isForte = layer === 'forte';

  const baseTauAfter = 8.4 * Math.pow(0.036, Math.pow(normPitch, 1.06));
  const durationSec = clamp(baseTauAfter * 1.9 + 0.5, 0.75, 7.6);
  const len = Math.floor(durationSec * sampleRate);
  const out = new Float32Array(len);

  const B =
    0.000042 * Math.pow(2, (midi - 52) / 11.4) + 0.000082 * Math.exp(-(midi - 21) / 9);
  const strikeRatio = 1 / (7.8 + 2.8 * normPitch);
  const rolloff = (isForte ? 1.38 : 1.72) + (isForte ? 0.42 : 0.48) * normPitch;
  const maxEffectivePartial = isForte ? 16 - 9 * normPitch : 11 - 5.5 * normPitch;
  const baseTauPrompt = 0.48 * Math.pow(0.26, normPitch);

  const unisonCount = midi < 34 ? 1 : midi < 43 ? 2 : 3;
  const detuneCents =
    unisonCount === 1 ? [0] : unisonCount === 2 ? [-0.3, 0.32] : [0, 0.42, -0.38];

  const maxPartials = Math.min(isForte ? 20 : 14, Math.floor((sampleRate * 0.42) / f0));
  for (let n = 1; n <= maxPartials; n++) {
    const fn = n * f0 * Math.sqrt(1 + B * n * n);
    if (fn >= sampleRate * 0.40) break;

    const strikeWeight = 0.34 + 0.66 * Math.abs(Math.sin(Math.PI * n * strikeRatio));
    const feltFilter = Math.exp(-Math.pow(n / Math.max(2.2, maxEffectivePartial), 1.9));
    const fundamentalWeight = n === 1 ? 1.38 - 0.24 * normPitch : n === 2 ? 1.12 : 1.0;
    const sb = richSoundboardResponse(fn);
    const amp = (1 / Math.pow(n, rolloff)) * strikeWeight * feltFilter * fundamentalWeight * sb;
    if (amp < 0.0012) continue;

    const tauAfter = baseTauAfter / (1 + 0.25 * Math.pow(n, 1.34));
    const tauPrompt = baseTauPrompt / (1 + 0.26 * n);
    const phi = (n * 2.3999632297) % (2 * Math.PI);

    const promptAmp = amp * (isForte ? 0.30 : 0.20);
    {
      const w = (2 * Math.PI * fn) / sampleRate;
      const r = Math.exp(-1 / (sampleRate * tauPrompt));
      const c1 = 2 * r * Math.cos(w);
      const r2 = r * r;
      let y2 = promptAmp * Math.sin(phi);
      let y1 = promptAmp * r * Math.sin(phi + w);
      out[0]! += y2;
      if (len > 1) out[1]! += y1;
      const active = Math.min(len, Math.ceil(tauPrompt * 7.5 * sampleRate));
      for (let i = 2; i < active; i++) {
        const y = c1 * y1 - r2 * y2;
        y2 = y1;
        y1 = y;
        out[i]! += y;
      }
    }

    const strings = n <= 4 ? unisonCount : 1;
    const afterAmp = (amp * (isForte ? 0.70 : 0.80)) / strings;
    for (let s = 0; s < strings; s++) {
      const fStr = fn * Math.pow(2, (detuneCents[s] ?? 0) / 1200);
      const w = (2 * Math.PI * fStr) / sampleRate;
      const r = Math.exp(-1 / (sampleRate * tauAfter));
      const c1 = 2 * r * Math.cos(w);
      const r2 = r * r;
      const phiStr = phi + s * 0.7;
      let y2 = afterAmp * Math.sin(phiStr);
      let y1 = afterAmp * r * Math.sin(phiStr + w);
      out[0]! += y2;
      if (len > 1) out[1]! += y1;
      const active = Math.min(len, Math.ceil(tauAfter * 7.5 * sampleRate));
      for (let i = 2; i < active; i++) {
        const y = c1 * y1 - r2 * y2;
        y2 = y1;
        y1 = y;
        out[i]! += y;
      }
    }
  }

  // Soft felt hammer thump (warm low-mid bloom, zero harsh 1-3kHz slap)
  const hammerLevel = isForte ? 0.048 : 0.018;
  const hammerModes = [
    { f: clamp(f0 * 0.85, 80, 180), tau: 0.009, weight: 0.58 },
    { f: 220 + 340 * normPitch, tau: 0.0055, weight: 0.32 },
  ];
  for (const hm of hammerModes) {
    const w = (2 * Math.PI * hm.f) / sampleRate;
    const r = Math.exp(-1 / (sampleRate * hm.tau));
    const c1 = 2 * r * Math.cos(w);
    const r2 = r * r;
    let y2 = 0;
    let y1 = Math.sin(w) * hammerLevel * hm.weight;
    const active = Math.min(len, Math.ceil(hm.tau * 7.5 * sampleRate));
    for (let i = 1; i < active; i++) {
      const y = c1 * y1 - r2 * y2;
      y2 = y1;
      y1 = y;
      out[i]! += y;
    }
  }

  const attackSec = (isForte ? 0.0032 : 0.0075) + 0.0025 * normPitch;
  const attackSamples = Math.min(len, Math.max(12, Math.round(sampleRate * attackSec)));
  for (let i = 0; i < attackSamples; i++) {
    out[i]! *= 0.5 * (1 - Math.cos((Math.PI * i) / attackSamples));
  }
  if (len > 0) out[0] = 0;

  const tailSamples = Math.min(len, Math.round(sampleRate * 0.09));
  for (let i = 0; i < tailSamples; i++) {
    const idx = len - 1 - i;
    out[idx]! *= i / tailSamples;
  }

  const earlyN = Math.min(len, Math.round(sampleRate * 0.22));
  let sumSq = 0;
  let peak = 0;
  for (let i = 0; i < earlyN; i++) {
    const v = out[i]!;
    sumSq += v * v;
    const av = Math.abs(v);
    if (av > peak) peak = av;
  }
  for (let i = earlyN; i < len; i++) {
    const av = Math.abs(out[i]!);
    if (av > peak) peak = av;
  }
  const rms = Math.sqrt(sumSq / Math.max(1, earlyN)) || 1;
  const targetRms = 0.114 * (1.04 - 0.16 * normPitch);
  const scale = Math.min(targetRms / rms, 0.38 / Math.max(0.001, peak));
  for (let i = 0; i < len; i++) {
    out[i]! *= scale;
  }

  return out;
}

function synthesizeWarmSoundboardIr(sampleRate: number): { left: Float32Array; right: Float32Array } {
  const len = Math.max(256, Math.round(sampleRate * 0.135));
  const left = new Float32Array(len);
  const right = new Float32Array(len);

  let seed = 0x62b8f341;
  const nextRand = (): number => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return (seed / 0xffffffff) * 2 - 1;
  };

  for (let t = 0; t < 24; t++) {
    const delayL = Math.round((0.0016 + t * 0.002 + (t % 3) * 0.0005) * sampleRate);
    const delayR = Math.round((0.0021 + t * 0.002 + ((t + 1) % 3) * 0.0005) * sampleRate);
    const amp = Math.exp(-t * 0.105) * 0.22;
    if (delayL < len) left[delayL]! += amp * (t % 2 === 0 ? 1 : -0.82);
    if (delayR < len) right[delayR]! += amp * (t % 2 === 0 ? -0.85 : 1);
  }

  const tailStart = Math.round(0.007 * sampleRate);
  let lpL = 0;
  let lpR = 0;
  const lpAlpha = 0.16;
  for (let i = tailStart; i < len; i++) {
    const env = Math.exp(-(i - tailStart) / (sampleRate * 0.032)) * 0.06;
    lpL = lpL + lpAlpha * (nextRand() * env - lpL);
    lpR = lpR + lpAlpha * (nextRand() * env - lpR);
    left[i]! += lpL;
    right[i]! += lpR;
  }

  let energy = 0;
  for (let i = 0; i < len; i++) {
    energy += left[i]! * left[i]! + right[i]! * right[i]!;
  }
  const norm = 1 / Math.max(0.001, Math.sqrt(energy * 0.5));
  const fadeSamples = Math.min(len, Math.round(sampleRate * 0.024));
  for (let i = 0; i < len; i++) {
    const fade = i > len - fadeSamples ? (len - i) / fadeSamples : 1;
    left[i]! *= norm * fade;
    right[i]! *= norm * fade;
  }

  return { left, right };
}

export function getRichGrandPcmBank(sampleRate: number): CachedPcmBank {
  const existing = richPcmCacheBySampleRate.get(sampleRate);
  if (existing) return existing;

  const notes = new Map<number, AnchorPcmPair>();
  for (const anchor of CONCERT_GRAND_ANCHOR_MIDIS) {
    notes.set(anchor, {
      soft: synthesizeRichAnchorNotePcm(anchor, 'soft', sampleRate),
      forte: synthesizeRichAnchorNotePcm(anchor, 'forte', sampleRate),
    });
  }
  const ir = synthesizeWarmSoundboardIr(sampleRate);
  const bank: CachedPcmBank = {
    sampleRate,
    notes,
    soundboardIrL: ir.left,
    soundboardIrR: ir.right,
  };
  richPcmCacheBySampleRate.set(sampleRate, bank);
  return bank;
}

/**
 * Prepares and re-voices the 30-zone Salamander sample buffers for Rich Grand Piano.
 * Shares raw MP3 fetches/decodes with Concert Grand to avoid duplicate downloads.
 */
export async function prepareRichGrandSamples(
  basePath = '/samples/concert-grand',
  options?: ConcertGrandPrepareOptions,
): Promise<boolean> {
  if (options?.signal?.aborted) {
    throw new DOMException('Sample loading canceled', 'AbortError');
  }
  const ctx = Tone.getContext();
  const sr = options?.sampleRate || ctx.sampleRate || 48000;
  const total = SALAMANDER_SAMPLE_MAP.length;
  const cachedForSr = richDecodedCacheBySr.get(sr);
  if (cachedForSr && cachedForSr.size === total) {
    options?.onProgress?.(total, total, {
      completed: total,
      total,
      cachedCount: total,
      fetchedCount: 0,
      bytesLoaded: 0,
    });
    return true;
  }

  const inflight = richPreparePromiseBySr.get(sr);
  if (inflight) return inflight;

  const task = (async () => {
    let lastBytes = 0;
    let lastCached = 0;
    const loaded = await prepareConcertGrandSamples(basePath, {
      sampleRate: sr,
      signal: options?.signal,
      onProgress: (done, tot, info) => {
        lastBytes = info?.bytesLoaded ?? lastBytes;
        lastCached = info?.cachedCount ?? lastCached;
        const scaled = Math.floor(done * 0.5);
        options?.onProgress?.(scaled, tot, {
          completed: scaled,
          total: tot,
          cachedCount: lastCached,
          fetchedCount: info?.fetchedCount ?? 0,
          bytesLoaded: lastBytes,
          currentSample: info?.currentSample,
        });
      },
    });
    if (!loaded) return false;
    const decoded = getDecodedConcertGrandSamples(sr);
    if (!decoded || decoded.size !== total) return false;

    const revoicedMap = new Map<number, DecodedSamplePcm>();
    let revoicedCount = 0;
    for (const [midi, pcm] of decoded) {
      if (options?.signal?.aborted) {
        throw new DOMException('Sample loading canceled', 'AbortError');
      }
      revoicedMap.set(midi, revoiceSalamanderSample(midi, pcm, sr));
      revoicedCount++;
      const scaled = Math.min(total, Math.round(total * 0.5 + revoicedCount * 0.5));
      options?.onProgress?.(scaled, total, {
        completed: scaled,
        total,
        cachedCount: lastCached,
        fetchedCount: total - lastCached,
        bytesLoaded: lastBytes,
        currentSample: `Re-voicing key ${revoicedCount}/${total}`,
      });
      // Yield every 3 keys so DSP re-voicing never blocks UI paints
      if (revoicedCount % 3 === 0) {
        await new Promise((r) => setTimeout(r, 0));
      }
    }
    richDecodedCacheBySr.set(sr, revoicedMap);
    return true;
  })();

  richPreparePromiseBySr.set(sr, task);
  try {
    return await task;
  } finally {
    richPreparePromiseBySr.delete(sr);
  }
}

/**
 * Polyphonic Rich Grand Piano instrument voiced for deep, non-breaking bass,
 * smooth non-punchy mids, soft singing treble, and zero earphone clipping at high volumes.
 */
export class RichGrandInstrument {
  private readonly maxPolyphony: number;
  private readonly outputGain: Tone.Gain;
  private readonly inputBus: GainNode;
  private readonly trackBuses = new Map<number, GainNode>();
  private readonly dryGain: GainNode;
  private readonly bodyWetGain: GainNode | null = null;
  private readonly bodyConvolver: ConvolverNode | null = null;
  private readonly subRumbleHighpass: BiquadFilterNode;
  private readonly bassWarmthShelf: BiquadFilterNode;
  private readonly lowMidBody: BiquadFilterNode;
  private readonly midDePunch: BiquadFilterNode;
  private readonly trebleSilkShelf: BiquadFilterNode;
  private readonly busCompressor: DynamicsCompressorNode;
  private readonly softClipper: WaveShaperNode;
  private readonly safetyLimiter: DynamicsCompressorNode;
  private readonly makeupGain: GainNode;

  readonly usingSamples: boolean;
  private readonly sampleBuffers = new Map<number, AudioBuffer>();
  private readonly synthBuffers = new Map<number, { soft: AudioBuffer; forte: AudioBuffer }>();
  private readonly activeVoices: ActiveVoice[] = [];
  private readonly heldLiveVoices = new Map<number, ActiveVoice>();
  private readonly sustainedLiveVoices = new Map<number, ActiveVoice>();
  private sustainDown = false;
  private noteReleaseSec = 0.42;
  private disposed = false;

  constructor(destination: Tone.ToneAudioNode, options?: { maxPolyphony?: number }) {
    this.maxPolyphony = Math.max(32, Math.min(256, options?.maxPolyphony ?? 64));
    const ctx = Tone.getContext();
    const sr = ctx.sampleRate || 48000;
    const revoicedSamples = richDecodedCacheBySr.get(sr);
    this.usingSamples = Boolean(
      revoicedSamples && revoicedSamples.size === SALAMANDER_SAMPLE_MAP.length,
    );

    if (this.usingSamples && revoicedSamples) {
      for (const [midi, pcm] of revoicedSamples) {
        const buf = ctx.createBuffer(pcm.channels.length, pcm.length, sr);
        for (let c = 0; c < pcm.channels.length; c++) {
          buf.getChannelData(c).set(pcm.channels[c]!);
        }
        this.sampleBuffers.set(midi, buf);
      }
    } else {
      const pcmBank = getRichGrandPcmBank(sr);
      for (const [anchor, pair] of pcmBank.notes) {
        const softBuf = ctx.createBuffer(1, pair.soft.length, sr);
        softBuf.getChannelData(0).set(pair.soft);
        const forteBuf = ctx.createBuffer(1, pair.forte.length, sr);
        forteBuf.getChannelData(0).set(pair.forte);
        this.synthBuffers.set(anchor, { soft: softBuf, forte: forteBuf });
      }

      const irBuf = ctx.createBuffer(2, pcmBank.soundboardIrL.length, sr);
      irBuf.getChannelData(0).set(pcmBank.soundboardIrL);
      irBuf.getChannelData(1).set(pcmBank.soundboardIrR);

      this.bodyConvolver = ctx.createConvolver();
      this.bodyConvolver.normalize = false;
      this.bodyConvolver.buffer = irBuf;

      this.bodyWetGain = ctx.createGain();
      this.bodyWetGain.gain.value = 0.24;
    }

    this.inputBus = ctx.createGain();
    this.inputBus.gain.value = 1;

    this.dryGain = ctx.createGain();
    this.dryGain.gain.value = this.usingSamples ? 1.0 : 0.88;

    // 24 Hz highpass preserves A0 (27.5Hz) & C1 (32.7Hz) while stripping DC/sub-rumble excursion
    this.subRumbleHighpass = ctx.createBiquadFilter();
    this.subRumbleHighpass.type = 'highpass';
    this.subRumbleHighpass.frequency.value = 24;
    this.subRumbleHighpass.Q.value = 0.65;

    this.bassWarmthShelf = ctx.createBiquadFilter();
    this.bassWarmthShelf.type = 'lowshelf';
    this.bassWarmthShelf.frequency.value = 92;
    this.bassWarmthShelf.gain.value = this.usingSamples ? 1.8 : 2.2;

    this.lowMidBody = ctx.createBiquadFilter();
    this.lowMidBody.type = 'peaking';
    this.lowMidBody.frequency.value = 210;
    this.lowMidBody.Q.value = 0.7;
    this.lowMidBody.gain.value = 1.0;

    this.midDePunch = ctx.createBiquadFilter();
    this.midDePunch.type = 'peaking';
    this.midDePunch.frequency.value = 850;
    this.midDePunch.Q.value = 0.75;
    this.midDePunch.gain.value = -1.6;

    this.trebleSilkShelf = ctx.createBiquadFilter();
    this.trebleSilkShelf.type = 'highshelf';
    this.trebleSilkShelf.frequency.value = 4200;
    this.trebleSilkShelf.gain.value = -2.0;

    // Release >= 160ms prevents compressor gain ripple distortion on low bass cycles
    this.busCompressor = ctx.createDynamicsCompressor();
    this.busCompressor.threshold.value = -18;
    this.busCompressor.knee.value = 16;
    this.busCompressor.ratio.value = 2.4;
    this.busCompressor.attack.value = 0.003;
    this.busCompressor.release.value = 0.16;

    this.softClipper = ctx.createWaveShaper();
    this.softClipper.curve = createSoftCeilingCurve(0.56, 0.94, 4097);
    this.softClipper.oversample = '2x';

    this.safetyLimiter = ctx.createDynamicsCompressor();
    this.safetyLimiter.threshold.value = -2.5;
    this.safetyLimiter.knee.value = 4;
    this.safetyLimiter.ratio.value = 14;
    this.safetyLimiter.attack.value = 0.0015;
    this.safetyLimiter.release.value = 0.14;

    this.makeupGain = ctx.createGain();
    this.makeupGain.gain.value = 1.06;

    this.outputGain = new Tone.Gain(1).connect(destination);

    this.inputBus.connect(this.dryGain);
    this.dryGain.connect(this.subRumbleHighpass);
    if (this.bodyConvolver && this.bodyWetGain) {
      this.inputBus.connect(this.bodyConvolver);
      this.bodyConvolver.connect(this.bodyWetGain);
      this.bodyWetGain.connect(this.subRumbleHighpass);
    }

    this.subRumbleHighpass.connect(this.bassWarmthShelf);
    this.bassWarmthShelf.connect(this.lowMidBody);
    this.lowMidBody.connect(this.midDePunch);
    this.midDePunch.connect(this.trebleSilkShelf);
    this.trebleSilkShelf.connect(this.busCompressor);
    this.busCompressor.connect(this.softClipper);
    this.softClipper.connect(this.safetyLimiter);
    this.safetyLimiter.connect(this.makeupGain);
    Tone.connect(this.makeupGain, this.outputGain);
  }

  triggerAttackRelease(
    midi: number,
    durationSec: number,
    startTime: number,
    velocity: number,
    expr?: VoiceExpressionOptions,
  ): void {
    if (this.disposed) return;
    this.spawnVoice(midi, velocity, startTime, durationSec, expr);
  }

  /**
   * Configures a per-track GainNode bus driven by MIDI CC 7 (Volume) and CC 11 (Expression).
   */
  setTrackGainSchedule(
    trackIndex: number,
    points: ReadonlyArray<TrackGainPoint>,
    startTimeOffset = 0,
    playbackRate = 1,
  ): void {
    if (this.disposed || points.length === 0) return;
    const ctx = Tone.getContext();
    let bus = this.trackBuses.get(trackIndex);
    if (!bus) {
      bus = ctx.createGain();
      bus.connect(this.inputBus);
      this.trackBuses.set(trackIndex, bus);
    }

    const initial = points[0]?.gain ?? 1;
    let activeGain = initial;
    for (const pt of points) {
      const rel = (pt.time - startTimeOffset) / playbackRate;
      if (rel <= 0) {
        activeGain = pt.gain;
      } else {
        break;
      }
    }

    bus.gain.setValueAtTime(activeGain, 0);
    let prevTime = 0;
    for (const pt of points) {
      const rel = (pt.time - startTimeOffset) / playbackRate;
      if (rel <= 0) continue;
      if (rel - prevTime > 0.25) {
        bus.gain.setValueAtTime(activeGain, Math.max(0, rel - 0.015));
      }
      bus.gain.linearRampToValueAtTime(pt.gain, rel);
      activeGain = pt.gain;
      prevTime = rel;
    }
  }

  noteOn(midi: number, velocity: number, time = Tone.now()): void {
    if (this.disposed) return;
    const prevHeld = this.heldLiveVoices.get(midi);
    if (prevHeld) {
      this.dampVoice(prevHeld, time, 0.032);
      this.heldLiveVoices.delete(midi);
    }
    const prevSustained = this.sustainedLiveVoices.get(midi);
    if (prevSustained) {
      this.dampVoice(prevSustained, time, 0.032);
      this.sustainedLiveVoices.delete(midi);
    }

    const voice = this.spawnVoice(midi, velocity, time, null);
    if (voice) {
      this.heldLiveVoices.set(midi, voice);
    }
  }

  noteOff(midi: number, time = Tone.now()): void {
    if (this.disposed) return;
    const voice = this.heldLiveVoices.get(midi);
    if (!voice) return;
    this.heldLiveVoices.delete(midi);

    if (this.sustainDown) {
      this.sustainedLiveVoices.set(midi, voice);
      return;
    }
    this.dampVoice(voice, time, this.getDamperReleaseSec(midi));
  }

  setSustain(down: boolean, time = Tone.now()): void {
    if (this.sustainDown && !down) {
      for (const [midi, voice] of this.sustainedLiveVoices) {
        this.dampVoice(voice, time, this.getDamperReleaseSec(midi));
      }
      this.sustainedLiveVoices.clear();
    }
    this.sustainDown = down;
  }

  setNoteRelease(releaseSec: number): void {
    this.noteReleaseSec = clamp(releaseSec, 0.05, 3.0);
  }

  releaseAll(time = Tone.now()): void {
    this.heldLiveVoices.clear();
    this.sustainedLiveVoices.clear();
    for (const voice of [...this.activeVoices]) {
      this.dampVoice(voice, time, 0.05);
    }
  }

  /** Disconnects completed voice subgraphs at offline render checkpoints to keep WebAudio fast. */
  pruneFinishedOfflineVoices(atTime: number): void {
    let write = 0;
    for (let i = 0; i < this.activeVoices.length; i++) {
      const v = this.activeVoices[i]!;
      if (!v.disposed && (v.stoppedAt === null || v.stoppedAt > atTime)) {
        this.activeVoices[write++] = v;
      } else if (!v.disposed) {
        v.disposed = true;
        try {
          v.source.disconnect();
          v.filter.disconnect();
          v.gain.disconnect();
          v.panner.disconnect();
        } catch {
          // Ignore disconnect errors
        }
      }
    }
    this.activeVoices.length = write;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    const now = Tone.now();
    this.heldLiveVoices.clear();
    this.sustainedLiveVoices.clear();
    for (const voice of [...this.activeVoices]) {
      this.disposeVoiceImmediate(voice, now);
    }
    this.activeVoices.length = 0;
    try {
      for (const bus of this.trackBuses.values()) {
        bus.disconnect();
      }
      this.trackBuses.clear();
      this.inputBus.disconnect();
      this.dryGain.disconnect();
      this.bodyConvolver?.disconnect();
      this.bodyWetGain?.disconnect();
      this.subRumbleHighpass.disconnect();
      this.bassWarmthShelf.disconnect();
      this.lowMidBody.disconnect();
      this.midDePunch.disconnect();
      this.trebleSilkShelf.disconnect();
      this.busCompressor.disconnect();
      this.softClipper.disconnect();
      this.safetyLimiter.disconnect();
      this.makeupGain.disconnect();
    } catch {
      // Ignore disconnect errors on torn-down audio contexts
    }
    this.outputGain.dispose();
  }

  private getDamperReleaseSec(midi: number): number {
    const base = clamp(this.noteReleaseSec, 0.05, 3.0);
    if (midi >= 88) return clamp(Math.max(0.62, base * 1.72), 0.28, 4.0);
    if (midi < 44) return clamp(base * 1.38, 0.08, 3.5);
    if (midi < 72) return clamp(base * 1.06, 0.06, 3.2);
    return clamp(base * 0.9, 0.05, 3.0);
  }

  private scheduleAcousticRelease(
    param: AudioParam,
    startGain: number,
    releaseAt: number,
    releaseSec: number,
  ): void {
    const safeStart = Math.max(0.0002, startGain);
    if (releaseSec <= 0.08) {
      param.exponentialRampToValueAtTime(0.0001, releaseAt + releaseSec);
      param.linearRampToValueAtTime(0, releaseAt + releaseSec + 0.006);
      return;
    }
    const clampTime = Math.min(0.075, releaseSec * 0.26);
    const clampTarget = Math.max(0.0002, safeStart * 0.45);
    param.exponentialRampToValueAtTime(clampTarget, releaseAt + clampTime);
    param.exponentialRampToValueAtTime(0.0001, releaseAt + releaseSec);
    param.linearRampToValueAtTime(0, releaseAt + releaseSec + 0.008);
  }

  private spawnVoice(
    midi: number,
    velocity: number,
    startTime: number,
    durationSec: number | null,
    expr?: VoiceExpressionOptions,
  ): ActiveVoice | null {
    const ctx = Tone.getContext();
    const safeVel = clamp(velocity, 0.015, 1);
    const softPedal = clamp(expr?.softPedal ?? 0, 0, 1);
    const releaseScale = clamp(expr?.releaseScale ?? 1, 0.5, 4.5);
    const clampedMidi = clamp(midi, 12, 116);
    const normPitch = clamp((clampedMidi - 21) / 87, 0, 1);

    let buffer: AudioBuffer | undefined;
    let anchorMidi: number;

    if (this.usingSamples) {
      anchorMidi = findNearestInList(clampedMidi, SALAMANDER_ANCHOR_MIDIS);
      buffer = this.sampleBuffers.get(anchorMidi);
    } else {
      anchorMidi = findNearestInList(clampedMidi, CONCERT_GRAND_ANCHOR_MIDIS);
      const pair = this.synthBuffers.get(anchorMidi);
      if (pair) {
        buffer = safeVel >= 0.48 ? pair.forte : pair.soft;
      }
    }

    if (!buffer) return null;

    if (this.activeVoices.length >= this.maxPolyphony) {
      this.stealVoice(startTime);
    }

    const registerBalance = 1.0 - 0.12 * Math.pow(normPitch, 1.9);
    let gainLevel = 0.68 * Math.pow(safeVel, 1.25) * registerBalance;

    // Warm pitch-calibrated lowpass keeps bass deep and high notes soft/silky
    const minCutoff = 760 + 1150 * Math.pow(normPitch, 1.15);
    const maxCutoff = 2600 + 4800 * Math.pow(normPitch, 1.35);
    const velCurve = Math.pow(safeVel, 1.35);
    let cutoffHz = clamp(minCutoff + velCurve * (maxCutoff - minCutoff), minCutoff, maxCutoff);

    if (softPedal > 0) {
      gainLevel *= 1 - 0.25 * softPedal;
      cutoffHz = Math.max(700, cutoffHz * (1 - 0.36 * softPedal));
    }

    let pan = clamp(normPitch * 0.42 - 0.21, -0.22, 0.22);
    if (expr?.panOffset !== undefined) {
      pan = clamp(pan * 0.4 + expr.panOffset * 0.6, -0.85, 0.85);
    }
    const pitchRatio = Math.pow(2, (midi - anchorMidi) / 12);

    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.playbackRate.value = pitchRatio;

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.Q.value = 0.48;
    filter.frequency.value = cutoffHz;

    const gain = ctx.createGain();
    const rawAttack = 0.0028 + 0.0042 * (1 - safeVel) + 0.0022 * softPedal;
    const effectiveHold = durationSec !== null ? Math.max(0.035, durationSec) : null;
    const attackRamp = effectiveHold !== null ? Math.min(rawAttack, effectiveHold * 0.35) : rawAttack;

    gain.gain.value = 0.0001;
    gain.gain.setValueAtTime(0.0001, startTime);
    gain.gain.linearRampToValueAtTime(gainLevel, startTime + attackRamp);

    const panner = ctx.createStereoPanner();
    panner.pan.value = pan;

    const targetBus =
      expr?.trackIndex !== undefined
        ? (this.trackBuses.get(expr.trackIndex) ?? this.inputBus)
        : this.inputBus;

    source.connect(filter);
    filter.connect(gain);
    gain.connect(panner);
    panner.connect(targetBus);

    const maxPlaySec = buffer.duration / pitchRatio;
    const voice: ActiveVoice = {
      midi,
      startedAt: startTime,
      releaseScheduledAt: null,
      stoppedAt: startTime + maxPlaySec,
      peakGain: gainLevel,
      source,
      filter,
      gain,
      panner,
      disposed: false,
    };

    if (effectiveHold !== null) {
      const damperSec = this.getDamperReleaseSec(midi) * releaseScale;
      const releaseAt = startTime + effectiveHold;
      const stopAt = Math.min(startTime + maxPlaySec, releaseAt + damperSec + 0.015);

      voice.releaseScheduledAt = releaseAt;
      voice.stoppedAt = stopAt;
      if (releaseAt < startTime + maxPlaySec - 0.01) {
        gain.gain.setValueAtTime(gainLevel, releaseAt);
        this.scheduleAcousticRelease(gain.gain, gainLevel, releaseAt, damperSec);
      }
      source.start(startTime);
      source.stop(stopAt);
    } else {
      source.start(startTime);
      source.stop(startTime + maxPlaySec);
    }

    if (!ctx.isOffline) {
      source.onended = () => {
        this.cleanupVoice(voice);
      };
    }

    this.activeVoices.push(voice);
    return voice;
  }

  private dampVoice(voice: ActiveVoice, atTime: number, releaseSec: number): void {
    if (voice.disposed) return;
    if (voice.startedAt > atTime) {
      this.disposeVoiceImmediate(voice, atTime);
      const idx = this.activeVoices.indexOf(voice);
      if (idx >= 0) this.activeVoices.splice(idx, 1);
      return;
    }
    if (voice.releaseScheduledAt !== null && voice.releaseScheduledAt <= atTime) return;
    voice.releaseScheduledAt = atTime;

    const param = voice.gain.gain;
    try {
      const anyParam = param as AudioParam & { cancelAndHoldAtTime?: (t: number) => void };
      if (typeof anyParam.cancelAndHoldAtTime === 'function') {
        anyParam.cancelAndHoldAtTime(atTime);
      } else {
        param.cancelScheduledValues(atTime);
        param.setValueAtTime(Math.max(0.0001, voice.peakGain * 0.7), atTime);
      }
      this.scheduleAcousticRelease(param, voice.peakGain * 0.7, atTime, releaseSec);
      voice.source.stop(atTime + releaseSec + 0.014);
    } catch {
      this.cleanupVoice(voice);
    }
  }

  private stealVoice(atTime: number): void {
    let victimIdx = 0;
    for (let i = 0; i < this.activeVoices.length; i++) {
      const v = this.activeVoices[i]!;
      if (v.releaseScheduledAt !== null) {
        victimIdx = i;
        break;
      }
    }
    const victim = this.activeVoices[victimIdx];
    if (!victim) return;
    this.heldLiveVoices.delete(victim.midi);
    this.sustainedLiveVoices.delete(victim.midi);
    this.dampVoice(victim, atTime, 0.024);
    this.activeVoices.splice(victimIdx, 1);
  }

  private disposeVoiceImmediate(voice: ActiveVoice, atTime: number): void {
    if (voice.disposed) return;
    voice.disposed = true;
    try {
      voice.source.stop(atTime);
    } catch {
      // Already stopped
    }
    try {
      voice.source.disconnect();
      voice.filter.disconnect();
      voice.gain.disconnect();
      voice.panner.disconnect();
    } catch {
      // Ignore disconnect errors
    }
  }

  private cleanupVoice(voice: ActiveVoice): void {
    if (voice.disposed) return;
    voice.disposed = true;
    const idx = this.activeVoices.indexOf(voice);
    if (idx >= 0) this.activeVoices.splice(idx, 1);
    if (this.heldLiveVoices.get(voice.midi) === voice) {
      this.heldLiveVoices.delete(voice.midi);
    }
    if (this.sustainedLiveVoices.get(voice.midi) === voice) {
      this.sustainedLiveVoices.delete(voice.midi);
    }
    try {
      voice.source.disconnect();
      voice.filter.disconnect();
      voice.gain.disconnect();
      voice.panner.disconnect();
    } catch {
      // Ignore disconnect errors
    }
  }
}
