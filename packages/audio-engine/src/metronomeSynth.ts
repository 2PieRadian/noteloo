import {
  applyBiquadInPlace,
  clamp,
  makeHighShelfCoeffs,
  makeHighpassCoeffs,
  makeLowpassCoeffs,
  makePeakingCoeffs,
  transparentPeakGuard,
} from './referenceGrandDsp.js';

export const METRONOME_BUFFER_DURATION_SEC = 0.18;
export const METRONOME_VARIANTS_PER_BEAT = 3;

export interface SynthesizedMetronomeHit {
  left: Float32Array;
  right: Float32Array;
  sampleRate: number;
}

interface ModalPartial {
  ratio: number;
  amp: number;
  decaySec: number;
}

const DOWNBEAT_MODES: readonly ModalPartial[] = [
  { ratio: 0.255, amp: 0.24, decaySec: 0.011 }, // Wooden housing / desk weight (~200 Hz)
  { ratio: 0.5, amp: 0.34, decaySec: 0.016 }, // Hollow chamber sub-octave (~392 Hz)
  { ratio: 1.0, amp: 0.85, decaySec: 0.022 }, // Primary rosewood cavity (~784 Hz)
  { ratio: 1.49, amp: 0.32, decaySec: 0.011 }, // Inharmonic wood-slit mode
  { ratio: 2.0, amp: 0.28, decaySec: 0.014 }, // Clear downbeat harmonic shimmer
  { ratio: 2.83, amp: 0.22, decaySec: 0.0055 }, // Hardwood knock overtone
  { ratio: 4.18, amp: 0.14, decaySec: 0.0026 }, // Crisp rosewood edge transient
];

const REGULAR_BEAT_MODES: readonly ModalPartial[] = [
  { ratio: 0.31, amp: 0.22, decaySec: 0.01 }, // Wooden housing weight (~162 Hz)
  { ratio: 0.5, amp: 0.3, decaySec: 0.014 }, // Hollow chamber sub-octave (~262 Hz)
  { ratio: 1.0, amp: 0.78, decaySec: 0.017 }, // Primary muted woodblock (~523 Hz)
  { ratio: 1.52, amp: 0.26, decaySec: 0.009 }, // Inharmonic wood-slit mode
  { ratio: 2.0, amp: 0.1, decaySec: 0.006 }, // Subtle upper warmth (restrained vs downbeat)
  { ratio: 2.88, amp: 0.18, decaySec: 0.0045 }, // Hardwood knock overtone
  { ratio: 4.25, amp: 0.1, decaySec: 0.0022 }, // Muted edge transient
];

interface EarlyReflectionTap {
  delaySecL: number;
  delaySecR: number;
  gain: number;
  polarityL: 1 | -1;
  polarityR: 1 | -1;
  dampingCutoffHz: number;
}

const STUDIO_EARLY_REFLECTIONS: readonly EarlyReflectionTap[] = [
  { delaySecL: 0.0043, delaySecR: 0.0058, gain: 0.105, polarityL: 1, polarityR: -1, dampingCutoffHz: 3200 },
  { delaySecL: 0.0089, delaySecR: 0.0074, gain: 0.088, polarityL: -1, polarityR: 1, dampingCutoffHz: 2800 },
  { delaySecL: 0.0132, delaySecR: 0.0156, gain: 0.072, polarityL: 1, polarityR: 1, dampingCutoffHz: 2450 },
  { delaySecL: 0.0198, delaySecR: 0.0181, gain: 0.058, polarityL: -1, polarityR: -1, dampingCutoffHz: 2150 },
  { delaySecL: 0.0264, delaySecR: 0.0291, gain: 0.044, polarityL: 1, polarityR: -1, dampingCutoffHz: 1850 },
  { delaySecL: 0.0342, delaySecR: 0.0318, gain: 0.033, polarityL: -1, polarityR: 1, dampingCutoffHz: 1600 },
  { delaySecL: 0.0415, delaySecR: 0.0448, gain: 0.023, polarityL: 1, polarityR: 1, dampingCutoffHz: 1400 },
];

function createPrng(seedInit: number): () => number {
  let state = seedInit >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return (state / 0xffffffff) * 2 - 1;
  };
}

/**
 * Synthesizes a single rich, stereo studio-woodblock metronome hit.
 * Uses damped acoustic modal synthesis, shaped wood-on-wood mallet transient,
 * subtle analog preamp saturation, midrange de-honk EQ, and stereo studio room air.
 */
export function synthesizeMetronomeHit(
  sampleRate: number,
  isDownbeat: boolean,
  variantIndex = 0,
): SynthesizedMetronomeHit {
  const safeRate = clamp(Math.round(sampleRate), 22050, 192000);
  const len = Math.max(512, Math.round(safeRate * METRONOME_BUFFER_DURATION_SEC));
  const variant = ((variantIndex % METRONOME_VARIANTS_PER_BEAT) + METRONOME_VARIANTS_PER_BEAT) %
    METRONOME_VARIANTS_PER_BEAT;

  const rand = createPrng((isDownbeat ? 0x9e3779b9 : 0x517cc1b7) ^ Math.imul(variant + 1, 0x85ebca6b));

  // Subtle organic round-robin micro-variations so repeated beats never feel robotic
  const detuneOffsets = [0, 0.0032, -0.0028];
  const brightnessOffsets = [1.0, 1.035, 0.968];
  const pitchScale = 1 + detuneOffsets[variant]!;
  const brightScale = brightnessOffsets[variant]!;

  const baseFreq = (isDownbeat ? 784.0 : 523.25) * pitchScale; // G5 downbeat, C5 regular beat
  const modes = isDownbeat ? DOWNBEAT_MODES : REGULAR_BEAT_MODES;

  // 1. Damped wooden modal body
  const dryBody = new Float32Array(len);
  const impactSettleTau = 0.0012;
  const onsetRiseTau = 0.00022;

  for (let m = 0; m < modes.length; m++) {
    const mode = modes[m]!;
    const modeFreq = baseFreq * mode.ratio;
    if (modeFreq >= safeRate * 0.45) continue;

    // Slight phase offset per mode from mallet strike position + tiny micro-variation
    let phase = m * 0.19 + rand() * 0.06;
    const modeAmp = mode.amp * (m >= 4 ? brightScale : 1);
    const tau = mode.decaySec;

    for (let i = 0; i < len; i++) {
      const t = i / safeRate;
      const env = (1 - Math.exp(-t / onsetRiseTau)) * Math.exp(-t / tau);
      if (env < 1e-5 && t > 0.01) break;

      // Natural 1.6% mallet contact compression settle over ~1.2 ms (non-chirping physical onset)
      const instFreq = modeFreq * (1 + 0.016 * Math.exp(-t / impactSettleTau));
      phase += (2 * Math.PI * instFreq) / safeRate;
      dryBody[i]! += Math.sin(phase) * env * modeAmp;
    }
  }

  // 2. Crisp wood-on-wood mallet contact transient (shaped impulse + filtered micro-grain)
  const transient = new Float32Array(len);
  const impulseSamples = Math.max(6, Math.round(safeRate * 0.00042));
  const noiseTau = isDownbeat ? 0.00135 : 0.0011;
  for (let i = 0; i < len; i++) {
    const t = i / safeRate;
    const impulse = i < impulseSamples ? Math.sin((Math.PI * i) / impulseSamples) * 0.65 : 0;
    const noiseEnv = (1 - Math.exp(-t / 0.00012)) * Math.exp(-t / noiseTau);
    if (noiseEnv < 1e-5 && i >= impulseSamples) break;
    transient[i] = impulse + rand() * noiseEnv * 0.85;
  }

  applyBiquadInPlace(transient, makeHighpassCoeffs(safeRate, 920, 0.7));
  applyBiquadInPlace(
    transient,
    makePeakingCoeffs(safeRate, isDownbeat ? 2550 : 2050, isDownbeat ? 5.5 : 4.5, 1.55),
  );
  applyBiquadInPlace(transient, makeLowpassCoeffs(safeRate, 5600, 0.75));

  const transientWeight = (isDownbeat ? 0.36 : 0.28) * brightScale;
  const mono = new Float32Array(len);
  for (let i = 0; i < len; i++) {
    const combined = dryBody[i]! + transient[i]! * transientWeight;
    // Gentle analog preamp warmth
    mono[i] = Math.tanh(combined * 1.35) / 1.35;
  }

  // 3. Studio wood EQ shaping (mahogany warmth, remove plastic nasal midrange, silky top)
  applyBiquadInPlace(mono, makeHighpassCoeffs(safeRate, 65, 0.7));
  applyBiquadInPlace(mono, makePeakingCoeffs(safeRate, 320, 2.0, 0.75));
  applyBiquadInPlace(mono, makePeakingCoeffs(safeRate, 1450, -2.1, 1.1));
  applyBiquadInPlace(mono, makeHighShelfCoeffs(safeRate, 6200, -2.2, 0.7));

  // 4. Stereo early reflections + subtle diffuse wooden room air
  const left = new Float32Array(len);
  const right = new Float32Array(len);

  // Direct center image
  for (let i = 0; i < len; i++) {
    left[i] = mono[i]!;
    right[i] = mono[i]!;
  }

  // Asymmetric early studio reflections with progressive wood-wall air absorption
  const tapBufL = new Float32Array(len);
  const tapBufR = new Float32Array(len);
  for (const tap of STUDIO_EARLY_REFLECTIONS) {
    const dL = Math.round(tap.delaySecL * safeRate);
    const dR = Math.round(tap.delaySecR * safeRate);
    const lpAlpha = clamp((2 * Math.PI * tap.dampingCutoffHz) / safeRate, 0.05, 0.65);

    let prevL = 0;
    for (let i = dL; i < len; i++) {
      const src = mono[i - dL]!;
      prevL += lpAlpha * (src - prevL);
      tapBufL[i]! += prevL * tap.gain * tap.polarityL;
    }

    let prevR = 0;
    for (let i = dR; i < len; i++) {
      const src = mono[i - dR]!;
      prevR += lpAlpha * (src - prevR);
      tapBufR[i]! += prevR * tap.gain * tap.polarityR;
    }
  }

  // Subtle diffuse studio air tail (22ms .. 155ms)
  const roomTailL = new Float32Array(len);
  const roomTailR = new Float32Array(len);
  const tailStart = Math.round(0.022 * safeRate);
  for (let i = tailStart; i < len; i++) {
    const tTail = (i - tailStart) / safeRate;
    const swell = 1 - Math.exp(-tTail / 0.012);
    const decay = Math.exp(-tTail / 0.038);
    const env = swell * decay * 0.032;
    roomTailL[i] = rand() * env;
    roomTailR[i] = rand() * env;
  }
  const roomHp = makeHighpassCoeffs(safeRate, 280, 0.65);
  const roomLp = makeLowpassCoeffs(safeRate, 2400, 0.65);
  applyBiquadInPlace(roomTailL, roomHp);
  applyBiquadInPlace(roomTailL, roomLp);
  applyBiquadInPlace(roomTailR, roomHp);
  applyBiquadInPlace(roomTailR, roomLp);

  for (let i = 0; i < len; i++) {
    left[i]! += tapBufL[i]! + roomTailL[i]!;
    right[i]! += tapBufR[i]! + roomTailR[i]!;
  }

  // 5. Smooth end-of-buffer fade-out & calibrated peak normalization
  const fadeSamples = Math.min(len, Math.round(safeRate * 0.016));
  const fadeStart = len - fadeSamples;
  let peak = 0;
  for (let i = 0; i < len; i++) {
    if (i >= fadeStart) {
      const w = 0.5 * (1 + Math.cos((Math.PI * (i - fadeStart)) / fadeSamples));
      left[i]! *= w;
      right[i]! *= w;
    }
    const maxSample = Math.max(Math.abs(left[i]!), Math.abs(right[i]!));
    if (maxSample > peak) peak = maxSample;
  }

  const targetPeak = isDownbeat ? 0.86 : 0.58;
  const scale = peak > 1e-6 ? targetPeak / peak : 1;
  for (let i = 0; i < len; i++) {
    left[i] = transparentPeakGuard(left[i]! * scale, 0.88, 0.96);
    right[i] = transparentPeakGuard(right[i]! * scale, 0.88, 0.96);
  }
  left[len - 1] = 0;
  right[len - 1] = 0;

  return { left, right, sampleRate: safeRate };
}

/**
 * Generates an AudioBuffer bank of round-robin downbeat & regular-beat stereo hits.
 */
export function buildMetronomeAudioBufferBank(rawCtx: AudioContext): {
  downbeats: AudioBuffer[];
  regularBeats: AudioBuffer[];
  sampleRate: number;
} {
  const sampleRate = rawCtx.sampleRate;
  const toAudioBuffer = (hit: SynthesizedMetronomeHit): AudioBuffer => {
    const buffer = rawCtx.createBuffer(2, hit.left.length, hit.sampleRate);
    buffer.getChannelData(0).set(hit.left);
    buffer.getChannelData(1).set(hit.right);
    return buffer;
  };

  const downbeats: AudioBuffer[] = [];
  const regularBeats: AudioBuffer[] = [];
  for (let v = 0; v < METRONOME_VARIANTS_PER_BEAT; v++) {
    downbeats.push(toAudioBuffer(synthesizeMetronomeHit(sampleRate, true, v)));
    regularBeats.push(toAudioBuffer(synthesizeMetronomeHit(sampleRate, false, v)));
  }

  return { downbeats, regularBeats, sampleRate };
}
