import * as Tone from 'tone';

export const CONCERT_GRAND_ANCHOR_MIDIS = [
  21, 26, 31, 36, 41, 46, 51, 56, 61, 66, 71, 76, 81, 86, 91, 96, 101, 106,
] as const;
const ANCHOR_MIDIS = CONCERT_GRAND_ANCHOR_MIDIS;

type VelocityLayer = 'soft' | 'forte';

export interface AnchorPcmPair {
  soft: Float32Array;
  forte: Float32Array;
}

export interface CachedPcmBank {
  sampleRate: number;
  notes: Map<number, AnchorPcmPair>;
  soundboardIrL: Float32Array;
  soundboardIrR: Float32Array;
}

interface ActiveVoice {
  midi: number;
  startedAt: number;
  releaseScheduledAt: number | null;
  peakGain: number;
  source: AudioBufferSourceNode;
  filter: BiquadFilterNode;
  gain: GainNode;
  panner: StereoPannerNode;
  disposed: boolean;
}

const pcmCacheBySampleRate = new Map<number, CachedPcmBank>();

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

function midiToFreq(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

/**
 * Models the Sitka spruce soundboard & bridge acoustic impedance curve:
 * attenuates inefficient ultra-low sub-bass fundamentals while adding warm wooden formants
 * and gentle high-frequency air rolloff.
 */
function soundboardResponse(freqHz: number): number {
  const rad = 0.28 + 0.72 * ((freqHz * freqHz) / (freqHz * freqHz + 95 * 95));
  const logF = Math.log2(Math.max(25, freqHz));
  const bump = (centerHz: number, widthOct: number, amount: number): number =>
    amount * Math.exp(-Math.pow((logF - Math.log2(centerHz)) / widthOct, 2));

  const body =
    1.0 +
    bump(115, 0.45, 0.30) +
    bump(210, 0.40, 0.22) +
    bump(355, 0.30, -0.14) +
    bump(540, 0.35, 0.16) +
    bump(890, 0.35, 0.14) +
    bump(1450, 0.30, -0.10) +
    bump(2250, 0.35, 0.10);

  const air = 1 / Math.pow(1 + Math.pow(freqHz / 6800, 2), 0.7);
  return rad * Math.max(0.4, body) * air;
}

/**
 * Synthesizes one anchor concert-grand note using stiff-string inharmonicity,
 * two-stage prompt/aftersound decay, unison choir detuning, and felt hammer impact modes.
 */
function synthesizeAnchorNotePcm(
  midi: number,
  layer: VelocityLayer,
  sampleRate: number,
): Float32Array {
  const normPitch = clamp((midi - 21) / 87, 0, 1);
  const f0 = midiToFreq(midi);
  const isForte = layer === 'forte';

  // Realistic register decay: ~7.2s in deep bass down to ~0.9s at top treble
  const baseTauAfter = 7.6 * Math.pow(0.032, Math.pow(normPitch, 1.08));
  const durationSec = clamp(baseTauAfter * 1.85 + 0.45, 0.7, 7.2);
  const len = Math.floor(durationSec * sampleRate);
  const out = new Float32Array(len);

  // Calibrated Steinway-like flexural stiffness B
  const B =
    0.000048 * Math.pow(2, (midi - 52) / 11.2) + 0.000095 * Math.exp(-(midi - 21) / 9);
  const strikeRatio = 1 / (7.2 + 3.2 * normPitch);
  const rolloff = (isForte ? 1.02 : 1.38) + (isForte ? 0.40 : 0.48) * normPitch;
  const maxEffectivePartial = isForte ? 24 - 16 * normPitch : 14 - 8.5 * normPitch;
  const baseTauPrompt = 0.40 * Math.pow(0.24, normPitch);

  // Bass has 1 wound string, tenor has 2, mid/treble have 3 unison strings
  const unisonCount = midi < 34 ? 1 : midi < 43 ? 2 : 3;
  const detuneCents =
    unisonCount === 1 ? [0] : unisonCount === 2 ? [-0.35, 0.38] : [0, 0.48, -0.42];

  const maxPartials = Math.min(isForte ? 26 : 16, Math.floor((sampleRate * 0.42) / f0));
  for (let n = 1; n <= maxPartials; n++) {
    const fn = n * f0 * Math.sqrt(1 + B * n * n);
    if (fn >= sampleRate * 0.42) break;

    const strikeWeight = 0.28 + 0.72 * Math.abs(Math.sin(Math.PI * n * strikeRatio));
    const feltFilter = Math.exp(-Math.pow(n / Math.max(2.5, maxEffectivePartial), 1.85));
    const sb = soundboardResponse(fn);
    const amp = (1 / Math.pow(n, rolloff)) * strikeWeight * feltFilter * sb;
    if (amp < 0.0015) continue;

    const tauAfter = baseTauAfter / (1 + 0.22 * Math.pow(n, 1.32));
    const tauPrompt = baseTauPrompt / (1 + 0.24 * n);
    // Golden-ratio phase dispersion prevents artificial phase-locked attack spikes
    const phi = (n * 2.3999632297) % (2 * Math.PI);

    // 1. Prompt sound (fast vertical energy transfer into soundboard)
    const promptAmp = amp * (isForte ? 0.40 : 0.26);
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

    // 2. Singing aftersound (horizontal polarization + unison string beating on core partials)
    const strings = n <= 4 ? unisonCount : 1;
    const afterAmp = (amp * (isForte ? 0.60 : 0.74)) / strings;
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

  // 3. Wooden hammer felt & keybed impact transient (no harsh white-noise hiss)
  const hammerLevel = isForte ? 0.125 : 0.038;
  const hammerModes = [
    { f: clamp(f0 * 0.85, 95, 260), tau: 0.0085, weight: 0.55 },
    { f: 220 + 650 * normPitch, tau: 0.0045, weight: 0.45 },
    { f: 700 + 1600 * normPitch, tau: 0.0024, weight: isForte ? 0.30 : 0.10 },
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

  // 4. Smooth raised-cosine felt compression attack (guarantees out[0] === 0, zero click)
  const attackSec = (isForte ? 0.0018 : 0.0052) * (1.25 - 0.5 * normPitch);
  const attackSamples = Math.min(len, Math.max(8, Math.round(sampleRate * attackSec)));
  for (let i = 0; i < attackSamples; i++) {
    out[i]! *= 0.5 * (1 - Math.cos((Math.PI * i) / attackSamples));
  }
  if (len > 0) out[0] = 0;

  // 5. Smooth end-of-buffer tail fade
  const tailSamples = Math.min(len, Math.round(sampleRate * 0.08));
  for (let i = 0; i < tailSamples; i++) {
    const idx = len - 1 - i;
    out[idx]! *= i / tailSamples;
  }

  // 6. Perceptual early-window RMS normalization with peak headroom protection
  const earlyN = Math.min(len, Math.round(sampleRate * 0.18));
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
  const targetRms = 0.16 * (1.06 - 0.18 * normPitch);
  const scale = Math.min(targetRms / rms, 0.72 / Math.max(0.001, peak));
  for (let i = 0; i < len; i++) {
    out[i]! *= scale;
  }

  return out;
}

/**
 * Generates a short (~125ms) stereo wooden soundboard & open-lid acoustic impulse response.
 */
function synthesizeSoundboardIr(sampleRate: number): { left: Float32Array; right: Float32Array } {
  const len = Math.max(256, Math.round(sampleRate * 0.125));
  const left = new Float32Array(len);
  const right = new Float32Array(len);

  // Deterministic pseudo-random helper for dense wooden diffusion
  let seed = 0x51a7e123;
  const nextRand = (): number => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return (seed / 0xffffffff) * 2 - 1;
  };

  // Early spruce soundboard & lid reflections (decorrelated L/R)
  const earlyTapCount = 24;
  for (let t = 0; t < earlyTapCount; t++) {
    const delayL = Math.round((0.0014 + t * 0.0018 + (t % 3) * 0.0004) * sampleRate);
    const delayR = Math.round((0.0019 + t * 0.0018 + ((t + 1) % 3) * 0.0005) * sampleRate);
    const amp = Math.exp(-t * 0.11) * 0.22;
    if (delayL < len) left[delayL]! += amp * (t % 2 === 0 ? 1 : -0.82);
    if (delayR < len) right[delayR]! += amp * (t % 2 === 0 ? -0.85 : 1);
  }

  // Smooth diffuse wooden body tail
  const tailStart = Math.round(0.006 * sampleRate);
  let lpL = 0;
  let lpR = 0;
  const lpAlpha = 0.24; // Warm wood damping (~2.2kHz)
  for (let i = tailStart; i < len; i++) {
    const env = Math.exp(-(i - tailStart) / (sampleRate * 0.028)) * 0.055;
    lpL = lpL + lpAlpha * (nextRand() * env - lpL);
    lpR = lpR + lpAlpha * (nextRand() * env - lpR);
    left[i]! += lpL;
    right[i]! += lpR;
  }

  // Normalize stereo IR energy so ConvolverNode (normalize=false) has predictable wet level
  let energy = 0;
  for (let i = 0; i < len; i++) {
    energy += left[i]! * left[i]! + right[i]! * right[i]!;
  }
  const norm = 1 / Math.max(0.001, Math.sqrt(energy * 0.5));
  const fadeSamples = Math.min(len, Math.round(sampleRate * 0.02));
  for (let i = 0; i < len; i++) {
    const fade = i > len - fadeSamples ? (len - i) / fadeSamples : 1;
    left[i]! *= norm * fade;
    right[i]! *= norm * fade;
  }

  return { left, right };
}

export function getConcertGrandPcmBank(sampleRate: number): CachedPcmBank {
  const existing = pcmCacheBySampleRate.get(sampleRate);
  if (existing) return existing;

  const notes = new Map<number, AnchorPcmPair>();
  for (const anchor of ANCHOR_MIDIS) {
    notes.set(anchor, {
      soft: synthesizeAnchorNotePcm(anchor, 'soft', sampleRate),
      forte: synthesizeAnchorNotePcm(anchor, 'forte', sampleRate),
    });
  }
  const ir = synthesizeSoundboardIr(sampleRate);
  const bank: CachedPcmBank = {
    sampleRate,
    notes,
    soundboardIrL: ir.left,
    soundboardIrR: ir.right,
  };
  pcmCacheBySampleRate.set(sampleRate, bank);
  return bank;
}

function findNearestAnchorMidi(midi: number): number {
  let best: number = ANCHOR_MIDIS[0];
  let bestDist = Math.abs(midi - best);
  for (let i = 1; i < ANCHOR_MIDIS.length; i++) {
    const candidate = ANCHOR_MIDIS[i]!;
    const dist = Math.abs(midi - candidate);
    if (dist < bestDist) {
      best = candidate;
      bestDist = dist;
    }
  }
  return best;
}

/**
 * Polyphonic acoustic Concert Grand Piano instrument built on Tone.getContext()
 * for both real-time MIDI playback/live input and deterministic Tone.Offline rendering.
 */
export class ConcertGrandInstrument {
  private readonly maxPolyphony = 56;
  private readonly outputGain: Tone.Gain;
  private readonly inputBus: GainNode;
  private readonly dryGain: GainNode;
  private readonly bodyWetGain: GainNode;
  private readonly bodyConvolver: ConvolverNode;
  private readonly bodyLowShelf: BiquadFilterNode;
  private readonly bodyMudDip: BiquadFilterNode;
  private readonly bodyAirFilter: BiquadFilterNode;
  private readonly compressor: DynamicsCompressorNode;

  private readonly audioBuffers = new Map<number, { soft: AudioBuffer; forte: AudioBuffer }>();
  private readonly activeVoices: ActiveVoice[] = [];
  private readonly heldLiveVoices = new Map<number, ActiveVoice>();
  private readonly sustainedLiveVoices = new Map<number, ActiveVoice>();
  private sustainDown = false;
  private disposed = false;

  constructor(destination: Tone.ToneAudioNode) {
    const ctx = Tone.getContext();
    const sr = ctx.sampleRate || 48000;
    const pcmBank = getConcertGrandPcmBank(sr);

    for (const [anchor, pair] of pcmBank.notes) {
      const softBuf = ctx.createBuffer(1, pair.soft.length, sr);
      softBuf.getChannelData(0).set(pair.soft);
      const forteBuf = ctx.createBuffer(1, pair.forte.length, sr);
      forteBuf.getChannelData(0).set(pair.forte);
      this.audioBuffers.set(anchor, { soft: softBuf, forte: forteBuf });
    }

    const irBuf = ctx.createBuffer(2, pcmBank.soundboardIrL.length, sr);
    irBuf.getChannelData(0).set(pcmBank.soundboardIrL);
    irBuf.getChannelData(1).set(pcmBank.soundboardIrR);

    this.inputBus = ctx.createGain();
    this.inputBus.gain.value = 1;

    this.dryGain = ctx.createGain();
    this.dryGain.gain.value = 0.86;

    this.bodyConvolver = ctx.createConvolver();
    this.bodyConvolver.normalize = false;
    this.bodyConvolver.buffer = irBuf;

    this.bodyWetGain = ctx.createGain();
    this.bodyWetGain.gain.value = 0.28;

    this.bodyLowShelf = ctx.createBiquadFilter();
    this.bodyLowShelf.type = 'lowshelf';
    this.bodyLowShelf.frequency.value = 135;
    this.bodyLowShelf.gain.value = 1.4;

    this.bodyMudDip = ctx.createBiquadFilter();
    this.bodyMudDip.type = 'peaking';
    this.bodyMudDip.frequency.value = 350;
    this.bodyMudDip.Q.value = 1.1;
    this.bodyMudDip.gain.value = -1.6;

    this.bodyAirFilter = ctx.createBiquadFilter();
    this.bodyAirFilter.type = 'lowpass';
    this.bodyAirFilter.frequency.value = 9500;
    this.bodyAirFilter.Q.value = 0.55;

    this.compressor = ctx.createDynamicsCompressor();
    this.compressor.threshold.value = -10;
    this.compressor.knee.value = 14;
    this.compressor.ratio.value = 3.2;
    this.compressor.attack.value = 0.005;
    this.compressor.release.value = 0.18;

    this.outputGain = new Tone.Gain(1).connect(destination);

    this.inputBus.connect(this.dryGain);
    this.dryGain.connect(this.bodyLowShelf);
    this.inputBus.connect(this.bodyConvolver);
    this.bodyConvolver.connect(this.bodyWetGain);
    this.bodyWetGain.connect(this.bodyLowShelf);

    this.bodyLowShelf.connect(this.bodyMudDip);
    this.bodyMudDip.connect(this.bodyAirFilter);
    this.bodyAirFilter.connect(this.compressor);
    Tone.connect(this.compressor, this.outputGain);
  }

  triggerAttackRelease(
    midi: number,
    durationSec: number,
    startTime: number,
    velocity: number,
  ): void {
    if (this.disposed) return;
    this.spawnVoice(midi, velocity, startTime, durationSec);
  }

  noteOn(midi: number, velocity: number, time = Tone.now()): void {
    if (this.disposed) return;
    const prevHeld = this.heldLiveVoices.get(midi);
    if (prevHeld) {
      this.dampVoice(prevHeld, time, 0.022);
      this.heldLiveVoices.delete(midi);
    }
    const prevSustained = this.sustainedLiveVoices.get(midi);
    if (prevSustained) {
      this.dampVoice(prevSustained, time, 0.022);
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

  releaseAll(time = Tone.now()): void {
    this.heldLiveVoices.clear();
    this.sustainedLiveVoices.clear();
    for (const voice of [...this.activeVoices]) {
      this.dampVoice(voice, time, 0.035);
    }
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
      this.inputBus.disconnect();
      this.dryGain.disconnect();
      this.bodyConvolver.disconnect();
      this.bodyWetGain.disconnect();
      this.bodyLowShelf.disconnect();
      this.bodyMudDip.disconnect();
      this.bodyAirFilter.disconnect();
      this.compressor.disconnect();
    } catch {
      // Ignore disconnect errors on torn-down audio contexts
    }
    this.outputGain.dispose();
  }

  private getDamperReleaseSec(midi: number): number {
    // Top treble keys (above F#6) on a concert grand have no dampers and ring naturally
    if (midi >= 90) return 0.72;
    if (midi < 42) return 0.11;
    if (midi < 72) return 0.075;
    return 0.055;
  }

  private spawnVoice(
    midi: number,
    velocity: number,
    startTime: number,
    durationSec: number | null,
  ): ActiveVoice | null {
    const ctx = Tone.getContext();
    const safeVel = clamp(velocity, 0.03, 1);
    const clampedMidi = clamp(midi, 12, 116);
    const anchorMidi = findNearestAnchorMidi(clampedMidi);
    const pair = this.audioBuffers.get(anchorMidi);
    if (!pair) return null;

    if (this.activeVoices.length >= this.maxPolyphony) {
      this.stealVoice(startTime);
    }

    const useForte = safeVel >= 0.48;
    const buffer = useForte ? pair.forte : pair.soft;
    const pitchRatio = Math.pow(2, (midi - anchorMidi) / 12);

    const f0 = midiToFreq(clampedMidi);
    const cutoffHz = clamp(
      f0 * (2.2 + Math.pow(safeVel, 1.15) * 14.5),
      420,
      13500,
    );
    const gainLevel = 0.98 * Math.pow(safeVel, 1.32);
    const pan = clamp(((clampedMidi - 21) / 87) * 0.72 - 0.36, -0.38, 0.38);

    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.playbackRate.value = pitchRatio;

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.Q.value = 0.65;
    filter.frequency.value = cutoffHz;

    const gain = ctx.createGain();
    gain.gain.value = gainLevel;
    gain.gain.setValueAtTime(gainLevel, startTime);

    const panner = ctx.createStereoPanner();
    panner.pan.value = pan;

    source.connect(filter);
    filter.connect(gain);
    gain.connect(panner);
    panner.connect(this.inputBus);

    const voice: ActiveVoice = {
      midi,
      startedAt: startTime,
      releaseScheduledAt: null,
      peakGain: gainLevel,
      source,
      filter,
      gain,
      panner,
      disposed: false,
    };

    const maxPlaySec = buffer.duration / pitchRatio;
    if (durationSec !== null) {
      // Undamped treble keys (>= MIDI 90) always ring gently past short staccato key-offs
      const effectiveHold = midi >= 90 ? Math.max(durationSec, 0.7) : Math.max(0.035, durationSec);
      const damperSec = this.getDamperReleaseSec(midi);
      const releaseAt = startTime + effectiveHold;
      const stopAt = Math.min(startTime + maxPlaySec, releaseAt + damperSec + 0.012);

      voice.releaseScheduledAt = releaseAt;
      if (releaseAt < startTime + maxPlaySec - 0.01) {
        gain.gain.setValueAtTime(gainLevel, releaseAt);
        gain.gain.exponentialRampToValueAtTime(0.0001, releaseAt + damperSec);
        gain.gain.linearRampToValueAtTime(0, releaseAt + damperSec + 0.005);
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
      param.exponentialRampToValueAtTime(0.0001, atTime + releaseSec);
      param.linearRampToValueAtTime(0, atTime + releaseSec + 0.006);
      voice.source.stop(atTime + releaseSec + 0.01);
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
    this.dampVoice(victim, atTime, 0.018);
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
