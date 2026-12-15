import * as Tone from 'tone';
import type { TrackGainPoint } from '@noteloo/shared';
import {
  SALAMANDER_ANCHOR_MIDIS,
  SALAMANDER_SAMPLE_MAP,
  type ConcertGrandPrepareOptions,
  type DecodedSamplePcm,
  type VoiceExpressionOptions,
} from './concertGrand.js';
import {
  DEFAULT_REFERENCE_GRAND_CONFIG,
  resolveReferenceGrandConfig,
  type ReferenceGrandConfig,
} from './referenceGrandConfig.js';
import {
  clamp,
  computeReferenceDamperReleaseSec,
  computeReferenceVoiceParams,
  createTransparentPeakGuardCurve,
  midiToFrequency,
  synthesizeSympatheticResonanceIr,
  trimMp3LeadingPadding,
} from './referenceGrandDsp.js';

export type ReferenceGrandSampleStatus = 'unloaded' | 'ready' | 'unavailable-fallback';

export interface ReferenceGrandDiagnostics {
  usingSamples: boolean;
  sampleBankStatus: ReferenceGrandSampleStatus;
  sampleFallbackReason: string | null;
  activeVoiceCount: number;
  peakActiveVoices: number;
  maxPolyphony: number;
}

interface ActiveVoice {
  midi: number;
  startedAt: number;
  releaseScheduledAt: number | null;
  stoppedAt: number | null;
  peakGain: number;
  source: AudioBufferSourceNode;
  registerFilter: BiquadFilterNode | null;
  filter: BiquadFilterNode;
  gain: GainNode;
  panner: StereoPannerNode | null;
  disposed: boolean;
}

const rawRefMp3BytesCache = new Map<number, ArrayBuffer>();
const decodedRefSampleCacheBySr = new Map<number, Map<number, DecodedSamplePcm>>();
let rawRefFetchPromise: Promise<boolean> | null = null;
const decodeRefPromiseBySr = new Map<number, Promise<boolean>>();
let lastSampleStatus: ReferenceGrandSampleStatus = 'unloaded';
let lastSampleFailureReason: string | null = null;

const fallbackBankBySr = new Map<number, Map<number, Float32Array>>();

/**
 * Minimal neutral fallback PCM bank used ONLY when Salamander recordings cannot be loaded
 * (e.g. non-browser test runners or failed network fetch). Always reported explicitly.
 */
export function getReferenceGrandFallbackBank(sampleRate: number): Map<number, Float32Array> {
  const existing = fallbackBankBySr.get(sampleRate);
  if (existing) return existing;

  const bank = new Map<number, Float32Array>();
  for (const midi of SALAMANDER_ANCHOR_MIDIS) {
    const normPitch = clamp((midi - 21) / 87, 0, 1);
    const f0 = midiToFrequency(midi);
    const tau = 6.8 * Math.pow(0.035, Math.pow(normPitch, 1.06));
    const durationSec = clamp(tau * 1.7 + 0.45, 0.65, 6.8);
    const len = Math.floor(durationSec * sampleRate);
    const out = new Float32Array(len);

    const B = 0.000045 * Math.pow(2, (midi - 52) / 11.4);
    const maxPartials = Math.min(20, Math.floor((sampleRate * 0.42) / f0));
    const rolloff = 1.25 + 0.35 * normPitch;

    for (let n = 1; n <= maxPartials; n++) {
      const fn = n * f0 * Math.sqrt(1 + B * n * n);
      if (fn >= sampleRate * 0.42) break;
      const amp = (1 / Math.pow(n, rolloff)) * Math.exp(-Math.pow(n / (16 - 8 * normPitch), 1.8));
      if (amp < 0.0015) continue;

      const partialTau = tau / (1 + 0.22 * Math.pow(n, 1.3));
      const w = (2 * Math.PI * fn) / sampleRate;
      const r = Math.exp(-1 / (sampleRate * partialTau));
      const c1 = 2 * r * Math.cos(w);
      const r2 = r * r;
      const phi = (n * 2.3999632297) % (2 * Math.PI);
      let y2 = amp * Math.sin(phi);
      let y1 = amp * r * Math.sin(phi + w);
      out[0]! += y2;
      if (len > 1) out[1]! += y1;
      const active = Math.min(len, Math.ceil(partialTau * 7.5 * sampleRate));
      for (let i = 2; i < active; i++) {
        const y = c1 * y1 - r2 * y2;
        y2 = y1;
        y1 = y;
        out[i]! += y;
      }
    }

    const attackSamples = Math.min(len, Math.max(10, Math.round(sampleRate * 0.0025)));
    for (let i = 0; i < attackSamples; i++) {
      out[i]! *= 0.5 * (1 - Math.cos((Math.PI * i) / attackSamples));
    }
    if (len > 0) out[0] = 0;

    const tailSamples = Math.min(len, Math.round(sampleRate * 0.08));
    for (let i = 0; i < tailSamples; i++) {
      out[len - 1 - i]! *= i / tailSamples;
    }

    let peak = 0;
    for (let i = 0; i < len; i++) {
      const a = Math.abs(out[i]!);
      if (a > peak) peak = a;
    }
    const norm = 0.62 / Math.max(1e-4, peak);
    for (let i = 0; i < len; i++) {
      out[i]! *= norm;
    }

    bank.set(midi, out);
  }

  fallbackBankBySr.set(sampleRate, bank);
  return bank;
}

async function fetchRawReferenceSampleBytes(
  basePath = '/samples/concert-grand',
  options?: {
    signal?: AbortSignal;
    onFileFetched?: (completed: number, total: number, bytesLoaded: number, file: string) => void;
  },
): Promise<boolean> {
  if (rawRefMp3BytesCache.size === SALAMANDER_SAMPLE_MAP.length) return true;
  if (typeof fetch !== 'function' || typeof window === 'undefined') {
    lastSampleFailureReason = 'Browser fetch/window API unavailable in current runtime';
    return false;
  }
  if (rawRefFetchPromise) return rawRefFetchPromise;

  const total = SALAMANDER_SAMPLE_MAP.length;
  let completed = rawRefMp3BytesCache.size;
  let bytesLoaded = 0;

  rawRefFetchPromise = (async () => {
    try {
      await Promise.all(
        SALAMANDER_SAMPLE_MAP.map(async ({ midi, file }) => {
          if (rawRefMp3BytesCache.has(midi)) return;
          if (options?.signal?.aborted) {
            throw new DOMException('Sample loading canceled', 'AbortError');
          }
          const res = await fetch(`${basePath}/${file}`, options?.signal ? { signal: options.signal } : undefined);
          if (!res.ok) throw new Error(`HTTP ${res.status} for ${file}`);
          const buf = await res.arrayBuffer();
          if (buf.byteLength < 1024) throw new Error(`Empty sample ${file}`);
          rawRefMp3BytesCache.set(midi, buf);
          bytesLoaded += buf.byteLength;
          completed++;
          options?.onFileFetched?.(completed, total, bytesLoaded, file);
        }),
      );
      lastSampleFailureReason = null;
      return rawRefMp3BytesCache.size === SALAMANDER_SAMPLE_MAP.length;
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        throw err;
      }
      lastSampleFailureReason =
        err instanceof Error ? err.message : 'Failed to fetch Salamander samples';
      console.warn(
        `[reference-grand] Failed to fetch Salamander Grand Piano samples from "${basePath}": ${lastSampleFailureReason}`,
      );
      return false;
    } finally {
      rawRefFetchPromise = null;
    }
  })();

  return rawRefFetchPromise;
}

/**
 * Fetches and decodes the 30-zone stereo Yamaha C5 Salamander Grand Piano recordings
 * without altering their natural dynamics, RMS balance, or stereo perspective.
 */
export async function prepareReferenceGrandSamples(
  basePath = '/samples/concert-grand',
  options?: ConcertGrandPrepareOptions,
): Promise<boolean> {
  if (options?.signal?.aborted) {
    throw new DOMException('Sample loading canceled', 'AbortError');
  }
  const ctx = Tone.getContext();
  const sr = options?.sampleRate || ctx.sampleRate || 48000;
  const total = SALAMANDER_SAMPLE_MAP.length;
  const cachedForSr = decodedRefSampleCacheBySr.get(sr);
  if (cachedForSr && cachedForSr.size === total) {
    lastSampleStatus = 'ready';
    lastSampleFailureReason = null;
    options?.onProgress?.(total, total, {
      completed: total,
      total,
      cachedCount: total,
      fetchedCount: 0,
      bytesLoaded: 0,
    });
    return true;
  }

  const inflight = decodeRefPromiseBySr.get(sr);
  if (inflight) return inflight;

  const task = (async () => {
    const cachedRaw = rawRefMp3BytesCache.size;
    let totalBytesLoaded = 0;
    options?.onProgress?.(0, total, {
      completed: 0,
      total,
      cachedCount: cachedRaw,
      fetchedCount: 0,
      bytesLoaded: 0,
    });

    const fetched = await fetchRawReferenceSampleBytes(basePath, {
      signal: options?.signal,
      onFileFetched: (done, tot, bytes, file) => {
        totalBytesLoaded = bytes;
        const weighted = Math.floor(done * 0.5);
        options?.onProgress?.(weighted, tot, {
          completed: weighted,
          total: tot,
          cachedCount: cachedRaw,
          fetchedCount: done,
          bytesLoaded: bytes,
          currentSample: file,
        });
      },
    });
    if (!fetched) {
      lastSampleStatus = 'unavailable-fallback';
      return false;
    }

    try {
      const decodeCtx =
        sr !== (ctx.sampleRate || 48000) && typeof OfflineAudioContext !== 'undefined'
          ? new OfflineAudioContext(2, 1, sr)
          : ctx;
      const decodedMap = new Map<number, DecodedSamplePcm>();
      let decodedCount = 0;
      await Promise.all(
        SALAMANDER_SAMPLE_MAP.map(async ({ midi, file }) => {
          if (options?.signal?.aborted) {
            throw new DOMException('Sample loading canceled', 'AbortError');
          }
          const bytes = rawRefMp3BytesCache.get(midi);
          if (!bytes) throw new Error(`Missing raw sample ${midi}`);
          const audioBuf = await decodeCtx.decodeAudioData(bytes.slice(0));
          const rawChannels: Float32Array[] = [];
          for (let c = 0; c < audioBuf.numberOfChannels; c++) {
            rawChannels.push(new Float32Array(audioBuf.getChannelData(c)));
          }
          decodedMap.set(midi, trimMp3LeadingPadding(rawChannels, sr));
          decodedCount++;
          const weighted = Math.min(total, Math.round(total * 0.5 + decodedCount * 0.5));
          options?.onProgress?.(weighted, total, {
            completed: weighted,
            total,
            cachedCount: cachedRaw,
            fetchedCount: total - cachedRaw,
            bytesLoaded: totalBytesLoaded,
            currentSample: file,
          });
        }),
      );
      decodedRefSampleCacheBySr.set(sr, decodedMap);
      lastSampleStatus = 'ready';
      lastSampleFailureReason = null;
      return true;
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        throw err;
      }
      lastSampleStatus = 'unavailable-fallback';
      lastSampleFailureReason =
        err instanceof Error ? err.message : 'Failed to decode Salamander samples';
      console.warn(
        `[reference-grand] Failed to decode Salamander samples: ${lastSampleFailureReason}`,
      );
      return false;
    } finally {
      decodeRefPromiseBySr.delete(sr);
    }
  })();

  decodeRefPromiseBySr.set(sr, task);
  return task;
}

export function preloadReferenceGrandSamples(basePath = '/samples/concert-grand'): void {
  void fetchRawReferenceSampleBytes(basePath);
}

export function getReferenceGrandSampleStatus(): {
  status: ReferenceGrandSampleStatus;
  reason: string | null;
} {
  return { status: lastSampleStatus, reason: lastSampleFailureReason };
}

/**
 * Reference-quality Acoustic Grand Piano instrument built around the unprocessed
 * Yamaha C5 Salamander stereo recordings with minimal, transparent DSP:
 * - Natural velocity-dependent brightness envelope & hammer attack shaping
 * - Subtle register-aware tonal control (cleans bass mud & treble keybed thud)
 * - Polyphonic headroom management without broadband compression pumping
 * - Band-limited pedal-coupled sympathetic string & soundboard resonance
 * - Coherent original stereo imaging and transparent >0.86 peak protection
 */
export class ReferenceGrandInstrument {
  private config: ReferenceGrandConfig;
  private readonly maxPolyphony: number;
  private readonly outputGain: Tone.Gain;
  private readonly inputBus: GainNode;
  private readonly trackBuses = new Map<number, GainNode>();

  // Dry & bus EQ contour
  private readonly dryGain: GainNode;
  private readonly subRumbleHighpass: BiquadFilterNode;
  private readonly lowMidClarity: BiquadFilterNode;
  private readonly presenceTamer: BiquadFilterNode;
  private readonly trebleSmoothShelf: BiquadFilterNode;
  private readonly busSum: GainNode;

  // Band-limited sympathetic string & soundboard resonance
  private readonly resHighpass: BiquadFilterNode;
  private readonly resLowpass: BiquadFilterNode;
  private readonly resConvolver: ConvolverNode;
  private readonly resGain: GainNode;

  // Optional M/S stereo width matrix (wired only when stereoWidth != 1.0)
  private stereoSplitter: ChannelSplitterNode | null = null;
  private stereoMerger: ChannelMergerNode | null = null;
  private stereoWidthNodes: GainNode[] = [];

  // Transparent peak-only guard (1:1 linear below 0.86)
  private readonly peakGuard: WaveShaperNode;
  private readonly postGuardGain: GainNode;

  readonly usingSamples: boolean;
  readonly sampleBankStatus: ReferenceGrandSampleStatus;
  readonly sampleFallbackReason: string | null;

  private readonly sampleBuffers = new Map<number, AudioBuffer>();
  private readonly fallbackBuffers = new Map<number, AudioBuffer>();
  private readonly activeVoices: ActiveVoice[] = [];
  private readonly heldLiveVoices = new Map<number, ActiveVoice>();
  private readonly sustainedLiveVoices = new Map<number, ActiveVoice>();
  private peakActiveVoices = 0;
  private sustainDown = false;
  private noteReleaseSec: number;
  private disposed = false;

  constructor(
    destination: Tone.ToneAudioNode,
    options?: {
      maxPolyphony?: number;
      configOverrides?: Partial<ReferenceGrandConfig>;
    },
  ) {
    this.config = resolveReferenceGrandConfig({
      ...options?.configOverrides,
      ...(options?.maxPolyphony !== undefined ? { maxPolyphony: options.maxPolyphony } : {}),
    });
    this.maxPolyphony = Math.max(32, Math.min(256, this.config.maxPolyphony));
    this.noteReleaseSec = this.config.noteReleaseSec;

    const ctx = Tone.getContext();
    const sr = ctx.sampleRate || 48000;
    const decodedSamples = decodedRefSampleCacheBySr.get(sr);
    this.usingSamples = Boolean(
      decodedSamples && decodedSamples.size === SALAMANDER_SAMPLE_MAP.length,
    );

    if (this.usingSamples && decodedSamples) {
      this.sampleBankStatus = 'ready';
      this.sampleFallbackReason = null;
      for (const [midi, pcm] of decodedSamples) {
        const buf = ctx.createBuffer(pcm.channels.length, pcm.length, sr);
        for (let c = 0; c < pcm.channels.length; c++) {
          buf.getChannelData(c).set(pcm.channels[c]!);
        }
        this.sampleBuffers.set(midi, buf);
      }
    } else {
      this.sampleBankStatus = 'unavailable-fallback';
      this.sampleFallbackReason =
        lastSampleFailureReason ?? 'Salamander sample bank not decoded for active AudioContext';
      console.warn(
        `[ReferenceGrandInstrument] Intended Salamander sample bank is unavailable (${this.sampleFallbackReason}). Using neutral fallback synthesis.`,
      );
      const fallbackBank = getReferenceGrandFallbackBank(sr);
      for (const [midi, mono] of fallbackBank) {
        const buf = ctx.createBuffer(1, mono.length, sr);
        buf.getChannelData(0).set(mono);
        this.fallbackBuffers.set(midi, buf);
      }
    }

    this.inputBus = ctx.createGain();
    this.inputBus.gain.value = 1;

    this.dryGain = ctx.createGain();
    this.dryGain.gain.value = 1.0;

    // Gentle bus tonal contour (all subtle, wide-Q, bypassable)
    this.subRumbleHighpass = ctx.createBiquadFilter();
    this.subRumbleHighpass.type = 'highpass';
    this.subRumbleHighpass.frequency.value = this.config.bypassBusEq ? 10 : 24;
    this.subRumbleHighpass.Q.value = 0.65;

    this.lowMidClarity = ctx.createBiquadFilter();
    this.lowMidClarity.type = 'peaking';
    this.lowMidClarity.frequency.value = 285;
    this.lowMidClarity.Q.value = 0.72;
    this.lowMidClarity.gain.value = this.config.bypassBusEq
      ? 0
      : this.config.midrangeCharacterDb;

    this.presenceTamer = ctx.createBiquadFilter();
    this.presenceTamer.type = 'peaking';
    this.presenceTamer.frequency.value = 1850;
    this.presenceTamer.Q.value = 0.65;
    this.presenceTamer.gain.value = this.config.bypassBusEq
      ? 0
      : this.config.midrangeCharacterDb * 0.85;

    this.trebleSmoothShelf = ctx.createBiquadFilter();
    this.trebleSmoothShelf.type = 'highshelf';
    this.trebleSmoothShelf.frequency.value = 5200;
    this.trebleSmoothShelf.gain.value = this.config.bypassBusEq
      ? 0
      : this.config.trebleSoftnessDb;

    this.busSum = ctx.createGain();
    this.busSum.gain.value = 1.0;

    // Sympathetic string & soundboard resonance (band-limited 210..3400 Hz, pedal-coupled)
    this.resHighpass = ctx.createBiquadFilter();
    this.resHighpass.type = 'highpass';
    this.resHighpass.frequency.value = 210;
    this.resHighpass.Q.value = 0.7;

    this.resLowpass = ctx.createBiquadFilter();
    this.resLowpass.type = 'lowpass';
    this.resLowpass.frequency.value = 3400;
    this.resLowpass.Q.value = 0.65;

    const resIr = synthesizeSympatheticResonanceIr(sr);
    const resIrBuf = ctx.createBuffer(2, resIr.left.length, sr);
    resIrBuf.getChannelData(0).set(resIr.left);
    resIrBuf.getChannelData(1).set(resIr.right);

    this.resConvolver = ctx.createConvolver();
    this.resConvolver.normalize = false;
    this.resConvolver.buffer = resIrBuf;

    this.resGain = ctx.createGain();
    this.resGain.gain.value = this.computeTargetResonanceGain(false);

    // Transparent peak guard (exact 1:1 linear below peakGuardKnee, asymptotic < peakGuardCeiling)
    this.peakGuard = ctx.createWaveShaper();
    this.peakGuard.curve = this.config.bypassPeakProtection
      ? null
      : createTransparentPeakGuardCurve(this.config.peakGuardKnee, this.config.peakGuardCeiling, 4097);
    this.peakGuard.oversample = '2x';

    this.postGuardGain = ctx.createGain();
    this.postGuardGain.gain.value = 1.0;

    this.outputGain = new Tone.Gain(1).connect(destination);

    // Wire dry path
    this.inputBus.connect(this.dryGain);
    this.dryGain.connect(this.subRumbleHighpass);
    this.subRumbleHighpass.connect(this.lowMidClarity);
    this.lowMidClarity.connect(this.presenceTamer);
    this.presenceTamer.connect(this.trebleSmoothShelf);
    this.trebleSmoothShelf.connect(this.busSum);

    // Wire sympathetic resonance parallel bus
    this.inputBus.connect(this.resHighpass);
    this.resHighpass.connect(this.resLowpass);
    this.resLowpass.connect(this.resConvolver);
    this.resConvolver.connect(this.resGain);
    this.resGain.connect(this.busSum);

    // Wire optional stereo width or direct identity routing -> peakGuard -> output
    this.wireStereoStage(ctx);
    this.peakGuard.connect(this.postGuardGain);
    Tone.connect(this.postGuardGain, this.outputGain);
  }

  private wireStereoStage(ctx: ReturnType<typeof Tone.getContext>): void {
    this.busSum.disconnect();
    this.teardownStereoNodes();

    const width = clamp(this.config.stereoWidth, 0, 1.3);
    if (Math.abs(width - 1.0) <= 0.002) {
      this.busSum.connect(this.peakGuard);
      return;
    }

    // Exact M/S stereo width matrix: L' = 0.5*(1+w)*L + 0.5*(1-w)*R
    const sameGain = 0.5 * (1 + width);
    const crossGain = 0.5 * (1 - width);

    const splitter = ctx.createChannelSplitter(2);
    const merger = ctx.createChannelMerger(2);
    const gLL = ctx.createGain();
    const gRL = ctx.createGain();
    const gRR = ctx.createGain();
    const gLR = ctx.createGain();

    gLL.gain.value = sameGain;
    gRR.gain.value = sameGain;
    gRL.gain.value = crossGain;
    gLR.gain.value = crossGain;

    this.busSum.connect(splitter);
    splitter.connect(gLL, 0);
    splitter.connect(gRL, 1);
    splitter.connect(gRR, 1);
    splitter.connect(gLR, 0);

    gLL.connect(merger, 0, 0);
    gRL.connect(merger, 0, 0);
    gRR.connect(merger, 0, 1);
    gLR.connect(merger, 0, 1);

    merger.connect(this.peakGuard);

    this.stereoSplitter = splitter;
    this.stereoMerger = merger;
    this.stereoWidthNodes = [gLL, gRL, gRR, gLR];
  }

  private teardownStereoNodes(): void {
    try {
      this.stereoSplitter?.disconnect();
      this.stereoMerger?.disconnect();
      for (const n of this.stereoWidthNodes) n.disconnect();
    } catch {
      // Ignore disconnect errors
    }
    this.stereoSplitter = null;
    this.stereoMerger = null;
    this.stereoWidthNodes = [];
  }

  private computeTargetResonanceGain(pedalDown: boolean): number {
    if (this.config.bypassResonance || this.config.resonanceAmount <= 0) return 0;
    const base = this.config.resonanceAmount * 0.55;
    return pedalDown ? base * this.config.sustainResonanceBoost : base;
  }

  getConfig(): Readonly<ReferenceGrandConfig> {
    return this.config;
  }

  getDiagnostics(): ReferenceGrandDiagnostics {
    return {
      usingSamples: this.usingSamples,
      sampleBankStatus: this.sampleBankStatus,
      sampleFallbackReason: this.sampleFallbackReason,
      activeVoiceCount: this.activeVoices.length,
      peakActiveVoices: this.peakActiveVoices,
      maxPolyphony: this.maxPolyphony,
    };
  }

  updateConfig(overrides: Partial<ReferenceGrandConfig>): void {
    const prevWidth = this.config.stereoWidth;
    const prevPeakBypass = this.config.bypassPeakProtection;
    const prevKnee = this.config.peakGuardKnee;
    const prevCeiling = this.config.peakGuardCeiling;
    this.config = resolveReferenceGrandConfig({ ...this.config, ...overrides });

    this.subRumbleHighpass.frequency.value = this.config.bypassBusEq ? 10 : 24;
    this.lowMidClarity.gain.value = this.config.bypassBusEq
      ? 0
      : this.config.midrangeCharacterDb;
    this.presenceTamer.gain.value = this.config.bypassBusEq
      ? 0
      : this.config.midrangeCharacterDb * 0.85;
    this.trebleSmoothShelf.gain.value = this.config.bypassBusEq
      ? 0
      : this.config.trebleSoftnessDb;
    this.resGain.gain.value = this.computeTargetResonanceGain(this.sustainDown);

    if (
      prevPeakBypass !== this.config.bypassPeakProtection ||
      prevKnee !== this.config.peakGuardKnee ||
      prevCeiling !== this.config.peakGuardCeiling
    ) {
      this.peakGuard.curve = this.config.bypassPeakProtection
        ? null
        : createTransparentPeakGuardCurve(
            this.config.peakGuardKnee,
            this.config.peakGuardCeiling,
            4097,
          );
    }

    if (Math.abs(prevWidth - this.config.stereoWidth) > 0.002) {
      this.wireStereoStage(Tone.getContext());
    }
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
      this.dampVoice(prevHeld, time, 0.028);
      this.heldLiveVoices.delete(midi);
    }
    const prevSustained = this.sustainedLiveVoices.get(midi);
    if (prevSustained) {
      this.dampVoice(prevSustained, time, 0.028);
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
    this.dampVoice(voice, time, computeReferenceDamperReleaseSec(midi, this.noteReleaseSec));
  }

  setSustain(down: boolean, time = Tone.now()): void {
    if (this.sustainDown && !down) {
      for (const [midi, voice] of this.sustainedLiveVoices) {
        this.dampVoice(voice, time, computeReferenceDamperReleaseSec(midi, this.noteReleaseSec));
      }
      this.sustainedLiveVoices.clear();
    }
    if (this.sustainDown !== down) {
      this.sustainDown = down;
      const target = this.computeTargetResonanceGain(down);
      try {
        this.resGain.gain.setTargetAtTime(target, time, down ? 0.025 : 0.065);
      } catch {
        this.resGain.gain.value = target;
      }
    }
  }

  setNoteRelease(releaseSec: number): void {
    this.noteReleaseSec = clamp(releaseSec, 0.05, 3.0);
  }

  releaseAll(time = Tone.now()): void {
    this.heldLiveVoices.clear();
    this.sustainedLiveVoices.clear();
    for (const voice of [...this.activeVoices]) {
      this.dampVoice(voice, time, 0.04);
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
          v.registerFilter?.disconnect();
          v.filter.disconnect();
          v.gain.disconnect();
          v.panner?.disconnect();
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
      this.teardownStereoNodes();
      this.inputBus.disconnect();
      this.dryGain.disconnect();
      this.subRumbleHighpass.disconnect();
      this.lowMidClarity.disconnect();
      this.presenceTamer.disconnect();
      this.trebleSmoothShelf.disconnect();
      this.busSum.disconnect();
      this.resHighpass.disconnect();
      this.resLowpass.disconnect();
      this.resConvolver.disconnect();
      this.resGain.disconnect();
      this.peakGuard.disconnect();
      this.postGuardGain.disconnect();
    } catch {
      // Ignore disconnect errors on torn-down audio contexts
    }
    this.outputGain.dispose();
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
    const clampTime = Math.min(0.068, releaseSec * 0.25);
    const clampTarget = Math.max(0.0002, safeStart * 0.42);
    param.exponentialRampToValueAtTime(clampTarget, releaseAt + clampTime);
    param.exponentialRampToValueAtTime(0.0001, releaseAt + releaseSec);
    param.linearRampToValueAtTime(0, releaseAt + releaseSec + 0.008);
  }

  private countConcurrentActiveVoices(atTime: number): number {
    let count = 0;
    for (const v of this.activeVoices) {
      if (v.disposed) continue;
      if (v.releaseScheduledAt === null || v.releaseScheduledAt > atTime) {
        count++;
      }
    }
    return count;
  }

  private spawnVoice(
    midi: number,
    velocity: number,
    startTime: number,
    durationSec: number | null,
    expr?: VoiceExpressionOptions,
  ): ActiveVoice | null {
    const ctx = Tone.getContext();
    const softPedal = clamp(expr?.softPedal ?? 0, 0, 1);
    const releaseScale = clamp(expr?.releaseScale ?? 1, 0.5, 4.5);

    if (this.activeVoices.length >= this.maxPolyphony) {
      this.stealVoice(startTime);
    }

    const concurrentCount = this.countConcurrentActiveVoices(startTime);
    const params = computeReferenceVoiceParams(
      midi,
      velocity,
      concurrentCount,
      SALAMANDER_ANCHOR_MIDIS,
      this.config,
      { softPedal, panOffset: expr?.panOffset },
    );

    const buffer = this.usingSamples
      ? this.sampleBuffers.get(params.anchorMidi)
      : this.fallbackBuffers.get(params.anchorMidi);
    if (!buffer) return null;

    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.playbackRate.value = params.pitchRatio;

    let registerFilter: BiquadFilterNode | null = null;
    if (params.registerFilter.kind === 'bass-peaking') {
      registerFilter = ctx.createBiquadFilter();
      registerFilter.type = 'peaking';
      registerFilter.frequency.value = params.registerFilter.freqHz;
      registerFilter.Q.value = params.registerFilter.q;
      registerFilter.gain.value = params.registerFilter.gainDb;
    } else if (params.registerFilter.kind === 'treble-highpass') {
      registerFilter = ctx.createBiquadFilter();
      registerFilter.type = 'highpass';
      registerFilter.frequency.value = params.registerFilter.freqHz;
      registerFilter.Q.value = params.registerFilter.q;
    }

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.Q.value = 0.48;
    filter.frequency.value = params.cutoffAttackHz;
    if (Math.abs(params.cutoffAttackHz - params.cutoffSustainHz) > 20) {
      filter.frequency.setValueAtTime(params.cutoffAttackHz, startTime);
      filter.frequency.exponentialRampToValueAtTime(
        Math.max(80, params.cutoffSustainHz),
        startTime + params.filterDecaySec,
      );
    }

    const gain = ctx.createGain();
    const effectiveHold = durationSec !== null ? Math.max(0.035, durationSec) : null;
    const attackRamp =
      effectiveHold !== null
        ? Math.min(params.attackRampSec, effectiveHold * 0.35)
        : params.attackRampSec;

    gain.gain.value = 0.0001;
    gain.gain.setValueAtTime(0.0001, startTime);
    gain.gain.linearRampToValueAtTime(params.gainLevel, startTime + attackRamp);

    let panner: StereoPannerNode | null = null;
    if (Math.abs(params.pan) > 0.001) {
      panner = ctx.createStereoPanner();
      panner.pan.value = params.pan;
    }

    const targetBus =
      expr?.trackIndex !== undefined
        ? (this.trackBuses.get(expr.trackIndex) ?? this.inputBus)
        : this.inputBus;

    if (registerFilter) {
      source.connect(registerFilter);
      registerFilter.connect(filter);
    } else {
      source.connect(filter);
    }
    filter.connect(gain);
    if (panner) {
      gain.connect(panner);
      panner.connect(targetBus);
    } else {
      gain.connect(targetBus);
    }

    const maxPlaySec = buffer.duration / params.pitchRatio;
    const voice: ActiveVoice = {
      midi,
      startedAt: startTime,
      releaseScheduledAt: null,
      stoppedAt: startTime + maxPlaySec,
      peakGain: params.gainLevel,
      source,
      registerFilter,
      filter,
      gain,
      panner,
      disposed: false,
    };

    if (effectiveHold !== null) {
      const damperSec = computeReferenceDamperReleaseSec(midi, this.noteReleaseSec) * releaseScale;
      const releaseAt = startTime + effectiveHold;
      const stopAt = Math.min(startTime + maxPlaySec, releaseAt + damperSec + 0.015);

      voice.releaseScheduledAt = releaseAt;
      voice.stoppedAt = stopAt;
      if (releaseAt < startTime + maxPlaySec - 0.01) {
        gain.gain.setValueAtTime(params.gainLevel, releaseAt);
        this.scheduleAcousticRelease(gain.gain, params.gainLevel, releaseAt, damperSec);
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
    if (this.activeVoices.length > this.peakActiveVoices) {
      this.peakActiveVoices = this.activeVoices.length;
    }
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
    let victimIdx = -1;
    // Priority 1: steal the oldest voice already in release phase
    for (let i = 0; i < this.activeVoices.length; i++) {
      const v = this.activeVoices[i]!;
      if (v.releaseScheduledAt !== null) {
        victimIdx = i;
        break;
      }
    }
    // Priority 2: if all voices are held, steal oldest voice above bass root (or oldest overall)
    if (victimIdx < 0) {
      victimIdx = 0;
      for (let i = 0; i < this.activeVoices.length; i++) {
        if (this.activeVoices[i]!.midi >= 48) {
          victimIdx = i;
          break;
        }
      }
    }
    const victim = this.activeVoices[victimIdx];
    if (!victim) return;
    this.heldLiveVoices.delete(victim.midi);
    this.sustainedLiveVoices.delete(victim.midi);
    this.dampVoice(victim, atTime, 0.022);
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
      voice.registerFilter?.disconnect();
      voice.filter.disconnect();
      voice.gain.disconnect();
      voice.panner?.disconnect();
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
      voice.registerFilter?.disconnect();
      voice.filter.disconnect();
      voice.gain.disconnect();
      voice.panner?.disconnect();
    } catch {
      // Ignore disconnect errors
    }
  }
}

export { DEFAULT_REFERENCE_GRAND_CONFIG };
