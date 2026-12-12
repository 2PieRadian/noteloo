import * as Tone from 'tone';

export const CONCERT_GRAND_ANCHOR_MIDIS = [
  21, 26, 31, 36, 41, 46, 51, 56, 61, 66, 71, 76, 81, 86, 91, 96, 101, 106,
] as const;
const ANCHOR_MIDIS = CONCERT_GRAND_ANCHOR_MIDIS;

export const SALAMANDER_SAMPLE_MAP: ReadonlyArray<{ midi: number; file: string }> = [
  { midi: 21, file: 'A0.mp3' },
  { midi: 24, file: 'C1.mp3' },
  { midi: 27, file: 'Ds1.mp3' },
  { midi: 30, file: 'Fs1.mp3' },
  { midi: 33, file: 'A1.mp3' },
  { midi: 36, file: 'C2.mp3' },
  { midi: 39, file: 'Ds2.mp3' },
  { midi: 42, file: 'Fs2.mp3' },
  { midi: 45, file: 'A2.mp3' },
  { midi: 48, file: 'C3.mp3' },
  { midi: 51, file: 'Ds3.mp3' },
  { midi: 54, file: 'Fs3.mp3' },
  { midi: 57, file: 'A3.mp3' },
  { midi: 60, file: 'C4.mp3' },
  { midi: 63, file: 'Ds4.mp3' },
  { midi: 66, file: 'Fs4.mp3' },
  { midi: 69, file: 'A4.mp3' },
  { midi: 72, file: 'C5.mp3' },
  { midi: 75, file: 'Ds5.mp3' },
  { midi: 78, file: 'Fs5.mp3' },
  { midi: 81, file: 'A5.mp3' },
  { midi: 84, file: 'C6.mp3' },
  { midi: 87, file: 'Ds6.mp3' },
  { midi: 90, file: 'Fs6.mp3' },
  { midi: 93, file: 'A6.mp3' },
  { midi: 96, file: 'C7.mp3' },
  { midi: 99, file: 'Ds7.mp3' },
  { midi: 102, file: 'Fs7.mp3' },
  { midi: 105, file: 'A7.mp3' },
  { midi: 108, file: 'C8.mp3' },
];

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

interface DecodedSamplePcm {
  channels: Float32Array[];
  length: number;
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
const rawMp3BytesCache = new Map<number, ArrayBuffer>();
const decodedSampleCacheBySr = new Map<number, Map<number, DecodedSamplePcm>>();
let rawFetchPromise: Promise<boolean> | null = null;
const decodePromiseBySr = new Map<number, Promise<boolean>>();

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

function midiToFreq(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

/**
 * Models the Sitka spruce soundboard & bridge acoustic impedance curve
 * for the procedural fallback bank.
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

function synthesizeAnchorNotePcm(
  midi: number,
  layer: VelocityLayer,
  sampleRate: number,
): Float32Array {
  const normPitch = clamp((midi - 21) / 87, 0, 1);
  const f0 = midiToFreq(midi);
  const isForte = layer === 'forte';

  const baseTauAfter = 7.6 * Math.pow(0.032, Math.pow(normPitch, 1.08));
  const durationSec = clamp(baseTauAfter * 1.85 + 0.45, 0.7, 7.2);
  const len = Math.floor(durationSec * sampleRate);
  const out = new Float32Array(len);

  const B =
    0.000048 * Math.pow(2, (midi - 52) / 11.2) + 0.000095 * Math.exp(-(midi - 21) / 9);
  const strikeRatio = 1 / (7.2 + 3.2 * normPitch);
  const rolloff = (isForte ? 1.02 : 1.38) + (isForte ? 0.40 : 0.48) * normPitch;
  const maxEffectivePartial = isForte ? 24 - 16 * normPitch : 14 - 8.5 * normPitch;
  const baseTauPrompt = 0.40 * Math.pow(0.24, normPitch);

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
    const phi = (n * 2.3999632297) % (2 * Math.PI);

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

  const attackSec = (isForte ? 0.0018 : 0.0052) * (1.25 - 0.5 * normPitch);
  const attackSamples = Math.min(len, Math.max(8, Math.round(sampleRate * attackSec)));
  for (let i = 0; i < attackSamples; i++) {
    out[i]! *= 0.5 * (1 - Math.cos((Math.PI * i) / attackSamples));
  }
  if (len > 0) out[0] = 0;

  const tailSamples = Math.min(len, Math.round(sampleRate * 0.08));
  for (let i = 0; i < tailSamples; i++) {
    const idx = len - 1 - i;
    out[idx]! *= i / tailSamples;
  }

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

function synthesizeSoundboardIr(sampleRate: number): { left: Float32Array; right: Float32Array } {
  const len = Math.max(256, Math.round(sampleRate * 0.125));
  const left = new Float32Array(len);
  const right = new Float32Array(len);

  let seed = 0x51a7e123;
  const nextRand = (): number => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return (seed / 0xffffffff) * 2 - 1;
  };

  const earlyTapCount = 24;
  for (let t = 0; t < earlyTapCount; t++) {
    const delayL = Math.round((0.0014 + t * 0.0018 + (t % 3) * 0.0004) * sampleRate);
    const delayR = Math.round((0.0019 + t * 0.0018 + ((t + 1) % 3) * 0.0005) * sampleRate);
    const amp = Math.exp(-t * 0.11) * 0.22;
    if (delayL < len) left[delayL]! += amp * (t % 2 === 0 ? 1 : -0.82);
    if (delayR < len) right[delayR]! += amp * (t % 2 === 0 ? -0.85 : 1);
  }

  const tailStart = Math.round(0.006 * sampleRate);
  let lpL = 0;
  let lpR = 0;
  const lpAlpha = 0.24;
  for (let i = tailStart; i < len; i++) {
    const env = Math.exp(-(i - tailStart) / (sampleRate * 0.028)) * 0.055;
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

async function fetchRawSampleBytes(basePath = '/samples/concert-grand'): Promise<boolean> {
  if (rawMp3BytesCache.size === SALAMANDER_SAMPLE_MAP.length) return true;
  if (typeof fetch !== 'function' || typeof window === 'undefined') return false;
  if (rawFetchPromise) return rawFetchPromise;

  rawFetchPromise = (async () => {
    try {
      await Promise.all(
        SALAMANDER_SAMPLE_MAP.map(async ({ midi, file }) => {
          if (rawMp3BytesCache.has(midi)) return;
          const res = await fetch(`${basePath}/${file}`);
          if (!res.ok) throw new Error(`HTTP ${res.status} for ${file}`);
          const buf = await res.arrayBuffer();
          if (buf.byteLength < 1024) throw new Error(`Empty sample ${file}`);
          rawMp3BytesCache.set(midi, buf);
        }),
      );
      return rawMp3BytesCache.size === SALAMANDER_SAMPLE_MAP.length;
    } catch {
      return false;
    } finally {
      rawFetchPromise = null;
    }
  })();

  return rawFetchPromise;
}

/**
 * Fetches and decodes the 30-key stereo Yamaha C5 Salamander Concert Grand sample set
 * for the active Tone Web Audio context (live or OfflineAudioContext).
 * Returns false gracefully if samples cannot be fetched (e.g. non-browser test runners).
 */
export async function prepareConcertGrandSamples(
  basePath = '/samples/concert-grand',
): Promise<boolean> {
  const ctx = Tone.getContext();
  const sr = ctx.sampleRate || 48000;
  const cachedForSr = decodedSampleCacheBySr.get(sr);
  if (cachedForSr && cachedForSr.size === SALAMANDER_SAMPLE_MAP.length) {
    return true;
  }

  const inflight = decodePromiseBySr.get(sr);
  if (inflight) return inflight;

  const task = (async () => {
    const fetched = await fetchRawSampleBytes(basePath);
    if (!fetched) return false;

    try {
      const decodedMap = new Map<number, DecodedSamplePcm>();
      await Promise.all(
        SALAMANDER_SAMPLE_MAP.map(async ({ midi }) => {
          const bytes = rawMp3BytesCache.get(midi);
          if (!bytes) throw new Error(`Missing raw sample ${midi}`);
          const audioBuf = await ctx.decodeAudioData(bytes.slice(0));
          const channels: Float32Array[] = [];
          for (let c = 0; c < audioBuf.numberOfChannels; c++) {
            channels.push(new Float32Array(audioBuf.getChannelData(c)));
          }
          decodedMap.set(midi, { channels, length: audioBuf.length });
        }),
      );
      decodedSampleCacheBySr.set(sr, decodedMap);
      return true;
    } catch {
      return false;
    } finally {
      decodePromiseBySr.delete(sr);
    }
  })();

  decodePromiseBySr.set(sr, task);
  return task;
}

/**
 * Triggers background sample prefetch in browser UIs so playback/live keys start with zero wait.
 */
export function preloadConcertGrandSamples(basePath = '/samples/concert-grand'): void {
  void fetchRawSampleBytes(basePath);
}

function findNearestInList(midi: number, sortedMidis: readonly number[]): number {
  let best = sortedMidis[0]!;
  let bestDist = Math.abs(midi - best);
  for (let i = 1; i < sortedMidis.length; i++) {
    const candidate = sortedMidis[i]!;
    const dist = Math.abs(midi - candidate);
    if (dist < bestDist) {
      best = candidate;
      bestDist = dist;
    }
  }
  return best;
}

const SALAMANDER_ANCHOR_MIDIS = SALAMANDER_SAMPLE_MAP.map((s) => s.midi);

/**
 * Polyphonic Concert Grand Piano instrument using real 30-zone stereo Yamaha C5 Salamander
 * samples when available in the browser, with an automatic physical-model synthesis fallback.
 */
export class ConcertGrandInstrument {
  private readonly maxPolyphony = 64;
  private readonly outputGain: Tone.Gain;
  private readonly inputBus: GainNode;
  private readonly dryGain: GainNode;
  private readonly bodyWetGain: GainNode | null = null;
  private readonly bodyConvolver: ConvolverNode | null = null;
  private readonly warmthLowShelf: BiquadFilterNode;
  private readonly bodyPresence: BiquadFilterNode;
  private readonly singingPresence: BiquadFilterNode;
  private readonly airShelf: BiquadFilterNode;
  private readonly compressor: DynamicsCompressorNode;
  private readonly makeupGain: GainNode;

  private readonly usingSamples: boolean;
  private readonly sampleBuffers = new Map<number, AudioBuffer>();
  private readonly synthBuffers = new Map<number, { soft: AudioBuffer; forte: AudioBuffer }>();
  private readonly activeVoices: ActiveVoice[] = [];
  private readonly heldLiveVoices = new Map<number, ActiveVoice>();
  private readonly sustainedLiveVoices = new Map<number, ActiveVoice>();
  private sustainDown = false;
  private disposed = false;

  constructor(destination: Tone.ToneAudioNode) {
    const ctx = Tone.getContext();
    const sr = ctx.sampleRate || 48000;
    const decodedSamples = decodedSampleCacheBySr.get(sr);
    this.usingSamples = Boolean(
      decodedSamples && decodedSamples.size === SALAMANDER_SAMPLE_MAP.length,
    );

    if (this.usingSamples && decodedSamples) {
      for (const [midi, pcm] of decodedSamples) {
        const buf = ctx.createBuffer(pcm.channels.length, pcm.length, sr);
        for (let c = 0; c < pcm.channels.length; c++) {
          buf.getChannelData(c).set(pcm.channels[c]!);
        }
        this.sampleBuffers.set(midi, buf);
      }
    } else {
      const pcmBank = getConcertGrandPcmBank(sr);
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
      this.bodyWetGain.gain.value = 0.28;
    }

    this.inputBus = ctx.createGain();
    this.inputBus.gain.value = 1;

    this.dryGain = ctx.createGain();
    this.dryGain.gain.value = this.usingSamples ? 1.0 : 0.86;

    // Warm, full concert-hall grand piano mastering EQ
    this.warmthLowShelf = ctx.createBiquadFilter();
    this.warmthLowShelf.type = 'lowshelf';
    this.warmthLowShelf.frequency.value = 135;
    this.warmthLowShelf.gain.value = this.usingSamples ? 2.6 : 2.0;

    this.bodyPresence = ctx.createBiquadFilter();
    this.bodyPresence.type = 'peaking';
    this.bodyPresence.frequency.value = 285;
    this.bodyPresence.Q.value = 0.75;
    this.bodyPresence.gain.value = this.usingSamples ? 1.5 : 0.5;

    this.singingPresence = ctx.createBiquadFilter();
    this.singingPresence.type = 'peaking';
    this.singingPresence.frequency.value = 2500;
    this.singingPresence.Q.value = 0.7;
    this.singingPresence.gain.value = this.usingSamples ? 1.6 : 0.8;

    this.airShelf = ctx.createBiquadFilter();
    this.airShelf.type = 'highshelf';
    this.airShelf.frequency.value = 6200;
    this.airShelf.gain.value = this.usingSamples ? 1.2 : -1.0;

    this.compressor = ctx.createDynamicsCompressor();
    this.compressor.threshold.value = -13;
    this.compressor.knee.value = 16;
    this.compressor.ratio.value = 2.8;
    this.compressor.attack.value = 0.007;
    this.compressor.release.value = 0.22;

    this.makeupGain = ctx.createGain();
    this.makeupGain.gain.value = this.usingSamples ? 1.65 : 1.15;

    this.outputGain = new Tone.Gain(1).connect(destination);

    this.inputBus.connect(this.dryGain);
    this.dryGain.connect(this.warmthLowShelf);
    if (this.bodyConvolver && this.bodyWetGain) {
      this.inputBus.connect(this.bodyConvolver);
      this.bodyConvolver.connect(this.bodyWetGain);
      this.bodyWetGain.connect(this.warmthLowShelf);
    }

    this.warmthLowShelf.connect(this.bodyPresence);
    this.bodyPresence.connect(this.singingPresence);
    this.singingPresence.connect(this.airShelf);
    this.airShelf.connect(this.compressor);
    this.compressor.connect(this.makeupGain);
    Tone.connect(this.makeupGain, this.outputGain);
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
      this.dampVoice(prevHeld, time, 0.03);
      this.heldLiveVoices.delete(midi);
    }
    const prevSustained = this.sustainedLiveVoices.get(midi);
    if (prevSustained) {
      this.dampVoice(prevSustained, time, 0.03);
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
      this.dampVoice(voice, time, 0.045);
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
      this.bodyConvolver?.disconnect();
      this.bodyWetGain?.disconnect();
      this.warmthLowShelf.disconnect();
      this.bodyPresence.disconnect();
      this.singingPresence.disconnect();
      this.airShelf.disconnect();
      this.compressor.disconnect();
      this.makeupGain.disconnect();
    } catch {
      // Ignore disconnect errors on torn-down audio contexts
    }
    this.outputGain.dispose();
  }

  private getDamperReleaseSec(midi: number): number {
    // Top treble keys (above F#6) on a concert grand have no dampers and ring naturally
    if (midi >= 90) return 0.9;
    if (midi < 42) return 0.22;
    if (midi < 72) return 0.17;
    return 0.14;
  }

  private spawnVoice(
    midi: number,
    velocity: number,
    startTime: number,
    durationSec: number | null,
  ): ActiveVoice | null {
    const ctx = Tone.getContext();
    const safeVel = clamp(velocity, 0.04, 1);
    const clampedMidi = clamp(midi, 12, 116);
    const normPitch = clamp((clampedMidi - 21) / 87, 0, 1);

    let buffer: AudioBuffer | undefined;
    let anchorMidi: number;
    let gainLevel: number;
    let cutoffHz: number;
    let pan: number;

    const f0 = midiToFreq(clampedMidi);

    if (this.usingSamples) {
      anchorMidi = findNearestInList(clampedMidi, SALAMANDER_ANCHOR_MIDIS);
      buffer = this.sampleBuffers.get(anchorMidi);
      // Compensate natural mid/treble attenuation in Salamander recordings so melodies sing warmly
      const registerCompensation = 1.15 + 1.05 * Math.pow(normPitch, 0.72);
      gainLevel = 1.05 * Math.pow(safeVel, 1.25) * registerCompensation;
      // Soft notes stay velvety warm; mf/ff open completely to full acoustic spectrum
      cutoffHz = safeVel >= 0.65 ? 18500 : clamp(f0 * (3.6 + safeVel * 16), 750, 16500);
      // Preserve real stereo room mics with subtle left-bass to right-treble tilt
      pan = clamp(normPitch * 0.36 - 0.18, -0.2, 0.2);
    } else {
      anchorMidi = findNearestInList(clampedMidi, ANCHOR_MIDIS);
      const pair = this.synthBuffers.get(anchorMidi);
      if (pair) {
        buffer = safeVel >= 0.48 ? pair.forte : pair.soft;
      }
      gainLevel = 0.98 * Math.pow(safeVel, 1.32);
      cutoffHz = clamp(f0 * (2.2 + Math.pow(safeVel, 1.15) * 14.5), 420, 13500);
      pan = clamp(normPitch * 0.72 - 0.36, -0.38, 0.38);
    }

    if (!buffer) return null;

    if (this.activeVoices.length >= this.maxPolyphony) {
      this.stealVoice(startTime);
    }

    const pitchRatio = Math.pow(2, (midi - anchorMidi) / 12);

    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.playbackRate.value = pitchRatio;

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.Q.value = 0.55;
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
      const effectiveHold = midi >= 90 ? Math.max(durationSec, 0.85) : Math.max(0.04, durationSec);
      const damperSec = this.getDamperReleaseSec(midi);
      const releaseAt = startTime + effectiveHold;
      const stopAt = Math.min(startTime + maxPlaySec, releaseAt + damperSec + 0.015);

      voice.releaseScheduledAt = releaseAt;
      if (releaseAt < startTime + maxPlaySec - 0.01) {
        gain.gain.setValueAtTime(gainLevel, releaseAt);
        gain.gain.exponentialRampToValueAtTime(0.0001, releaseAt + damperSec);
        gain.gain.linearRampToValueAtTime(0, releaseAt + damperSec + 0.006);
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
      param.exponentialRampToValueAtTime(0.0001, atTime + releaseSec);
      param.linearRampToValueAtTime(0, atTime + releaseSec + 0.008);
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
