import { type ReferenceGrandConfig } from './referenceGrandConfig.js';

export interface VoiceSynthesisParams {
  clampedMidi: number;
  anchorMidi: number;
  pitchRatio: number;
  gainLevel: number;
  attackRampSec: number;
  cutoffAttackHz: number;
  cutoffSustainHz: number;
  filterDecaySec: number;
  registerFilter:
    | { kind: 'none' }
    | { kind: 'bass-peaking'; freqHz: number; gainDb: number; q: number }
    | { kind: 'treble-highpass'; freqHz: number; q: number };
  pan: number;
}

export interface BiquadCoeffs {
  b0: number;
  b1: number;
  b2: number;
  a1: number;
  a2: number;
}

export function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

export function midiToFrequency(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

/**
 * Transparent soft-knee peak guard: exact 1:1 linear below `knee`,
 * smoothly asymptotic strictly below `ceiling`.
 */
export function transparentPeakGuard(x: number, knee = 0.86, ceiling = 0.96): number {
  const ax = Math.abs(x);
  if (ax <= knee) return x;
  const headroom = Math.max(1e-4, ceiling - knee);
  const shaped = knee + headroom * Math.tanh((ax - knee) / headroom);
  return x < 0 ? -shaped : shaped;
}

export function createTransparentPeakGuardCurve(
  knee = 0.86,
  ceiling = 0.96,
  length = 4097,
): Float32Array<ArrayBuffer> {
  const curve = new Float32Array(new ArrayBuffer(length * Float32Array.BYTES_PER_ELEMENT));
  for (let i = 0; i < length; i++) {
    const x = (i * 2) / (length - 1) - 1;
    curve[i] = transparentPeakGuard(x, knee, ceiling);
  }
  return curve;
}

/**
 * Trims MP3 encoder leading silence cleanly without attenuating the hammer transient onset.
 */
export function trimMp3LeadingPadding(
  channels: Float32Array[],
  sampleRate: number,
): { channels: Float32Array[]; length: number } {
  const origLen = channels[0]?.length ?? 0;
  if (origLen === 0) return { channels, length: 0 };

  const scanLimit = Math.min(origLen, Math.round(sampleRate * 0.08));
  let peak = 0;
  for (let c = 0; c < channels.length; c++) {
    const ch = channels[c]!;
    for (let i = 0; i < scanLimit; i++) {
      const a = Math.abs(ch[i]!);
      if (a > peak) peak = a;
    }
  }
  if (peak <= 1e-4) return { channels, length: origLen };

  const thresh = Math.max(0.003, peak * 0.02);
  let onset = 0;
  for (let i = 0; i < scanLimit; i++) {
    let m = 0;
    for (let c = 0; c < channels.length; c++) {
      const a = Math.abs(channels[c]![i]!);
      if (a > m) m = a;
    }
    if (m >= thresh) {
      onset = i;
      break;
    }
  }

  // Step back ~0.6ms before detected threshold so zero transient energy is clipped,
  // and fade only over that tiny pre-onset lead-in (never over the attack peak).
  const preSamples = Math.round(sampleRate * 0.0006);
  const startIdx = Math.max(0, onset - preSamples);
  const trimmed = channels.map((ch) => new Float32Array(ch.subarray(startIdx)));
  const newLen = trimmed[0]!.length;

  const fadeSamples = Math.min(newLen, Math.max(6, Math.min(preSamples, Math.round(sampleRate * 0.0005))));
  for (let c = 0; c < trimmed.length; c++) {
    const ch = trimmed[c]!;
    for (let i = 0; i < fadeSamples; i++) {
      ch[i]! *= 0.5 * (1 - Math.cos((Math.PI * i) / fadeSamples));
    }
    if (newLen > 0) ch[0] = 0;
  }

  return { channels: trimmed, length: newLen };
}

/**
 * Computes register-aware voice gain, velocity-dependent brightness envelope,
 * hammer attack ramp, and optional register-specific tonal filter.
 */
export function computeReferenceVoiceParams(
  midi: number,
  velocity: number,
  activeVoiceCount: number,
  anchorMidis: readonly number[],
  cfg: ReferenceGrandConfig,
  options?: { softPedal?: number; panOffset?: number },
): VoiceSynthesisParams {
  const safeVel = clamp(velocity, 0.015, 1);
  const softPedal = clamp(options?.softPedal ?? 0, 0, 1);
  const clampedMidi = clamp(Math.round(midi), 21, 108);
  const normPitch = clamp((clampedMidi - 21) / 87, 0, 1);
  const f0 = midiToFrequency(clampedMidi);

  let anchorMidi = anchorMidis[0]!;
  let bestDist = Math.abs(clampedMidi - anchorMidi);
  for (let i = 1; i < anchorMidis.length; i++) {
    const cand = anchorMidis[i]!;
    const dist = Math.abs(clampedMidi - cand);
    if (dist < bestDist) {
      anchorMidi = cand;
      bestDist = dist;
    }
  }
  const pitchRatio = Math.pow(2, (midi - anchorMidi) / 12);

  // Subtle acoustic register balance: keeps deep bass from masking chords and upper treble delicate
  const bassTaper = clampedMidi < 45 ? 1 - 0.14 * ((45 - clampedMidi) / 24) : 1;
  const trebleTaper = clampedMidi > 78 ? 1 - 0.10 * ((clampedMidi - 78) / 30) : 1;
  const registerBalance = bassTaper * trebleTaper;

  // Polyphonic density headroom scaling (only engages gently above 6 simultaneous voices)
  const excessVoices = Math.max(0, activeVoiceCount - 6);
  const polyScale = 1 / Math.pow(1 + excessVoices * 0.032, 0.45);

  // Dynamic velocity curve
  const velAmp =
    cfg.velocityMinGain +
    (1 - cfg.velocityMinGain) * Math.pow(safeVel, cfg.velocityCurveExponent);

  let gainLevel =
    cfg.nominalVoiceGain * velAmp * registerBalance * polyScale * cfg.masterOutputGain;

  // Pitch-calibrated velocity brightness (always safely above f0 * 2.5)
  const minCutoff = Math.max(f0 * 2.65, 520 + f0 * 1.55);
  const maxCutoff = clamp(Math.max(6800, f0 * 15.0) * cfg.brightness, minCutoff, 18000);
  const velBright = Math.pow(safeVel, 1.25);

  let cutoffSustainHz = cfg.bypassVelocityFilter
    ? 18500
    : clamp(minCutoff + velBright * (maxCutoff - minCutoff), minCutoff, 18000);
  let cutoffAttackHz = cfg.bypassVelocityFilter
    ? 18500
    : safeVel >= 0.55
      ? clamp(cutoffSustainHz * (1 + 0.35 * (safeVel - 0.55) / 0.45), minCutoff, 18500)
      : clamp(cutoffSustainHz * (0.86 + 0.14 * (safeVel / 0.55)), minCutoff * 0.9, 18000);

  if (softPedal > 0) {
    gainLevel *= 1 - 0.22 * softPedal;
    const softCutScale = 1 - 0.32 * softPedal;
    cutoffSustainHz = Math.max(f0 * 2.2, cutoffSustainHz * softCutScale);
    cutoffAttackHz = Math.max(f0 * 2.2, cutoffAttackHz * softCutScale);
  }

  const filterDecaySec = 0.09 + 0.11 * (1 - normPitch);
  const attackRampSec =
    0.0009 + 0.0046 * Math.pow(1 - safeVel, 1.35) + 0.0020 * softPedal;

  // Register-aware tonal filter (subtle, targeted only where measured samples benefit)
  let registerFilter: VoiceSynthesisParams['registerFilter'] = { kind: 'none' };
  if (!cfg.bypassRegisterTonalShaping) {
    if (clampedMidi <= 47 && Math.abs(cfg.bassBalanceDb) > 0.05) {
      // Gentle dip on 2nd-harmonic / low-mid region (95..220 Hz) preserves fundamental while preventing mud
      registerFilter = {
        kind: 'bass-peaking',
        freqHz: clamp(f0 * 2.1, 95, 220),
        gainDb: cfg.bassBalanceDb,
        q: 0.78,
      };
    } else if (clampedMidi >= 66) {
      // Gentle sub-thud highpass well below treble fundamental removes mechanical keybed thud
      registerFilter = {
        kind: 'treble-highpass',
        freqHz: clamp(f0 * 0.22, 65, 165),
        q: 0.65,
      };
    }
  }

  // Preserve original AB stereo image; apply pan only if explicitly authored via MIDI CC 10
  const pan = options?.panOffset !== undefined ? clamp(options.panOffset * 0.75, -0.85, 0.85) : 0;

  return {
    clampedMidi,
    anchorMidi,
    pitchRatio,
    gainLevel,
    attackRampSec,
    cutoffAttackHz,
    cutoffSustainHz,
    filterDecaySec,
    registerFilter,
    pan,
  };
}

/**
 * Computes acoustic damper release duration by register.
 * Top treble keys (>= F#6, MIDI 90) have no dampers and ring out naturally.
 */
export function computeReferenceDamperReleaseSec(midi: number, baseReleaseSec: number): number {
  const base = clamp(baseReleaseSec, 0.05, 3.0);
  if (midi >= 90) return clamp(Math.max(0.65, base * 1.8), 0.28, 4.2);
  if (midi < 42) return clamp(base * 1.35, 0.08, 3.5);
  if (midi < 72) return base;
  return clamp(base * 0.88, 0.05, 3.0);
}

/**
 * Synthesizes a band-limited, pedal-responsive sympathetic string & soundboard
 * resonance impulse response (distinct from hall reverb; focused on 200-3200 Hz harmonic bloom).
 */
export function synthesizeSympatheticResonanceIr(sampleRate: number): {
  left: Float32Array;
  right: Float32Array;
} {
  const durationSec = 0.48;
  const len = Math.max(512, Math.round(sampleRate * durationSec));
  const left = new Float32Array(len);
  const right = new Float32Array(len);

  // Subtle wooden soundboard early modal reflections + harmonic string shimmer taps
  let seed = 0x7c3195a3;
  const nextRand = (): number => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return (seed / 0xffffffff) * 2 - 1;
  };

  // Early bridge/soundboard coupling taps (3ms .. 38ms)
  const tapCount = 18;
  for (let t = 0; t < tapCount; t++) {
    const dL = Math.round((0.0032 + t * 0.0021 + (t % 3) * 0.0005) * sampleRate);
    const dR = Math.round((0.0037 + t * 0.0021 + ((t + 1) % 3) * 0.0006) * sampleRate);
    const amp = Math.exp(-t * 0.14) * 0.16;
    if (dL < len) left[dL]! += amp * (t % 2 === 0 ? 1 : -0.84);
    if (dR < len) right[dR]! += amp * (t % 2 === 0 ? -0.86 : 1);
  }

  // Dense sympathetic string-bed tail (smoothly band-limited 220-3000 Hz, decays over ~140ms tau)
  const tailStart = Math.round(0.010 * sampleRate);
  let lpL = 0;
  let lpR = 0;
  let hpLPrevIn = 0;
  let hpRPrevIn = 0;
  let hpLPrevOut = 0;
  let hpRPrevOut = 0;
  const lpAlpha = clamp((2 * Math.PI * 2800) / sampleRate, 0.05, 0.5);
  const hpAlpha = Math.exp((-2 * Math.PI * 220) / sampleRate);

  for (let i = tailStart; i < len; i++) {
    const tSec = (i - tailStart) / sampleRate;
    const swell = 1 - Math.exp(-tSec / 0.018);
    const decay = Math.exp(-tSec / 0.145);
    const env = swell * decay * 0.045;

    const rawL = nextRand() * env;
    const rawR = nextRand() * env;

    lpL += lpAlpha * (rawL - lpL);
    lpR += lpAlpha * (rawR - lpR);

    const hpL = hpAlpha * (hpLPrevOut + lpL - hpLPrevIn);
    hpLPrevIn = lpL;
    hpLPrevOut = hpL;

    const hpR = hpAlpha * (hpRPrevOut + lpR - hpRPrevIn);
    hpRPrevIn = lpR;
    hpRPrevOut = hpR;

    left[i]! += hpL;
    right[i]! += hpR;
  }

  let energy = 0;
  for (let i = 0; i < len; i++) {
    energy += left[i]! * left[i]! + right[i]! * right[i]!;
  }
  const norm = 1 / Math.max(0.001, Math.sqrt(energy * 0.5));
  const fadeSamples = Math.min(len, Math.round(sampleRate * 0.04));
  for (let i = 0; i < len; i++) {
    const fade = i > len - fadeSamples ? (len - i) / fadeSamples : 1;
    left[i]! *= norm * fade;
    right[i]! *= norm * fade;
  }

  return { left, right };
}

export function makeLowpassCoeffs(sampleRate: number, freqHz: number, q = 0.5): BiquadCoeffs {
  const f0 = clamp(freqHz, 20, sampleRate * 0.45);
  const w0 = (2 * Math.PI * f0) / sampleRate;
  const alpha = Math.sin(w0) / (2 * Math.max(0.1, q));
  const cosw = Math.cos(w0);
  const b0 = (1 - cosw) / 2;
  const b1 = 1 - cosw;
  const b2 = (1 - cosw) / 2;
  const a0 = 1 + alpha;
  const a1 = -2 * cosw;
  const a2 = 1 - alpha;
  return { b0: b0 / a0, b1: b1 / a0, b2: b2 / a0, a1: a1 / a0, a2: a2 / a0 };
}

export function makeHighpassCoeffs(sampleRate: number, freqHz: number, q = 0.65): BiquadCoeffs {
  const f0 = clamp(freqHz, 15, sampleRate * 0.45);
  const w0 = (2 * Math.PI * f0) / sampleRate;
  const alpha = Math.sin(w0) / (2 * Math.max(0.1, q));
  const cosw = Math.cos(w0);
  const b0 = (1 + cosw) / 2;
  const b1 = -(1 + cosw);
  const b2 = (1 + cosw) / 2;
  const a0 = 1 + alpha;
  const a1 = -2 * cosw;
  const a2 = 1 - alpha;
  return { b0: b0 / a0, b1: b1 / a0, b2: b2 / a0, a1: a1 / a0, a2: a2 / a0 };
}

export function makePeakingCoeffs(
  sampleRate: number,
  freqHz: number,
  gainDb: number,
  q = 0.8,
): BiquadCoeffs {
  const f0 = clamp(freqHz, 20, sampleRate * 0.45);
  const A = Math.pow(10, gainDb / 40);
  const w0 = (2 * Math.PI * f0) / sampleRate;
  const alpha = Math.sin(w0) / (2 * Math.max(0.1, q));
  const cosw = Math.cos(w0);
  const b0 = 1 + alpha * A;
  const b1 = -2 * cosw;
  const b2 = 1 - alpha * A;
  const a0 = 1 + alpha / A;
  const a1 = -2 * cosw;
  const a2 = 1 - alpha / A;
  return { b0: b0 / a0, b1: b1 / a0, b2: b2 / a0, a1: a1 / a0, a2: a2 / a0 };
}

export function makeLowShelfCoeffs(
  sampleRate: number,
  freqHz: number,
  gainDb: number,
  slope = 0.7,
): BiquadCoeffs {
  const f0 = clamp(freqHz, 20, sampleRate * 0.45);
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

export function makeHighShelfCoeffs(
  sampleRate: number,
  freqHz: number,
  gainDb: number,
  slope = 0.7,
): BiquadCoeffs {
  const f0 = clamp(freqHz, 20, sampleRate * 0.45);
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

const roomReverbIrCache = new Map<string, { left: Float32Array; right: Float32Array }>();

/**
 * Generates and caches a deterministic stereo room reverb impulse response in < 2 ms,
 * avoiding Tone.Reverb's nested OfflineAudioContext overhead during offline exports.
 */
export function getCachedRoomReverbIr(
  sampleRate: number,
  decaySec: number,
  preDelaySec: number,
): { left: Float32Array; right: Float32Array } {
  const safeDecay = clamp(decaySec, 0.05, 6);
  const safePreDelay = clamp(preDelaySec, 0, 0.25);
  const key = `${sampleRate}:${safeDecay.toFixed(3)}:${safePreDelay.toFixed(4)}`;
  const cached = roomReverbIrCache.get(key);
  if (cached) return cached;

  const totalSec = safeDecay + safePreDelay;
  const len = Math.max(256, Math.round(sampleRate * totalSec));
  const preSamples = Math.min(len - 1, Math.round(sampleRate * safePreDelay));
  const left = new Float32Array(len);
  const right = new Float32Array(len);

  // Tone.Reverb uses exponentialApproachValueAtTime(0, preDelay, decay) -> timeConstant = decay / 6.9
  // (reaches -60 dB at `decay` seconds)
  const tauSamples = Math.max(1, (sampleRate * safeDecay) / 6.907755);
  const decayMult = Math.exp(-1 / tauSamples);

  let seedL = 0x1a2b3c4d;
  let seedR = 0x5e6f7a8b;
  const fadeSamples = Math.min(len - preSamples, Math.round(sampleRate * 0.02));
  let env = 1.0;

  for (let i = preSamples; i < len; i++) {
    seedL = (Math.imul(seedL, 1664525) + 1013904223) >>> 0;
    seedR = (Math.imul(seedR, 1664525) + 1013904223) >>> 0;
    const nL = (seedL / 0xffffffff) * 2 - 1;
    const nR = (seedR / 0xffffffff) * 2 - 1;
    const tailFade = i > len - fadeSamples ? (len - i) / Math.max(1, fadeSamples) : 1;
    const w = env * tailFade;
    left[i] = nL * w;
    right[i] = nR * w;
    env *= decayMult;
  }

  const ir = { left, right };
  roomReverbIrCache.set(key, ir);
  return ir;
}

export function applyBiquadInPlace(samples: Float32Array, c: BiquadCoeffs): void {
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
