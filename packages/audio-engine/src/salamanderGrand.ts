import * as Tone from 'tone';
import type { AudioPlayableNote, TrackGainPoint } from '@noteloo/shared';
import { type DecodedSamplePcm, type VoiceExpressionOptions } from './concertGrand.js';
import { getReferenceGrandFallbackBank, type ReferenceGrandSampleStatus } from './referenceGrand.js';
import { clamp, createTransparentPeakGuardCurve } from './referenceGrandDsp.js';
import {
  SALAMANDER_STARTER_LAYER,
  buildDefaultSalamanderSfzBank,
  encodeSampleSubpath,
  parseSalamanderSfz,
  resolveSalamanderNoteRegion,
  resolveSalamanderReleaseRegions,
  type SalamanderNoteRegion,
  type SalamanderPedalRegion,
  type SalamanderReleaseRegion,
  type SalamanderSfzBank,
} from './salamanderSfz.js';

export const DEFAULT_SALAMANDER_BASE_PATH = '/samples/salamander';
const MAX_DECODED_BYTES_PER_SR = 768 * 1024 * 1024;
const FETCH_CONCURRENCY = 6;

interface CachedSampleEntry {
  pcm: DecodedSamplePcm;
  byteLength: number;
}

interface SrSampleCache {
  entries: Map<string, CachedSampleEntry>;
  totalBytes: number;
  inflight: Map<string, Promise<boolean>>;
}

interface ActiveVoice {
  midi: number;
  velocity: number;
  startedAt: number;
  releaseScheduledAt: number | null;
  peakGain: number;
  holdBaseSec: number;
  ampegReleaseSec: number;
  releaseTriggered: boolean;
  source: AudioBufferSourceNode;
  gain: GainNode;
  panner: StereoPannerNode | null;
  disposed: boolean;
}

export interface SalamanderDiagnostics {
  usingSamples: boolean;
  sampleBankStatus: ReferenceGrandSampleStatus;
  sampleFallbackReason: string | null;
  decodedSampleCount: number;
  cachedDecodedBytes: number;
  activeVoiceCount: number;
  peakActiveVoices: number;
  maxPolyphony: number;
}

const sfzBankByBasePath = new Map<string, SalamanderSfzBank>();
const sfzFetchPromises = new Map<string, Promise<SalamanderSfzBank>>();
const decodedCacheBySr = new Map<number, SrSampleCache>();
let starterPreparePromise: Promise<boolean> | null = null;
let lastSampleStatus: ReferenceGrandSampleStatus = 'unloaded';
let lastSampleFailureReason: string | null = null;

function getOrCreateSrCache(sampleRate: number): SrSampleCache {
  let cache = decodedCacheBySr.get(sampleRate);
  if (!cache) {
    cache = {
      entries: new Map(),
      totalBytes: 0,
      inflight: new Map(),
    };
    decodedCacheBySr.set(sampleRate, cache);
  }
  return cache;
}

function getCachedDecodedPcm(sampleRate: number, sample: string): DecodedSamplePcm | undefined {
  const cache = decodedCacheBySr.get(sampleRate);
  if (!cache) return undefined;
  const hit = cache.entries.get(sample);
  if (!hit) return undefined;
  // Refresh LRU recency
  cache.entries.delete(sample);
  cache.entries.set(sample, hit);
  return hit.pcm;
}

function putCachedDecodedPcm(sampleRate: number, sample: string, pcm: DecodedSamplePcm): void {
  const cache = getOrCreateSrCache(sampleRate);
  let byteLength = 0;
  for (const ch of pcm.channels) {
    byteLength += ch.byteLength;
  }

  const prev = cache.entries.get(sample);
  if (prev) {
    cache.totalBytes -= prev.byteLength;
    cache.entries.delete(sample);
  }

  cache.entries.set(sample, { pcm, byteLength });
  cache.totalBytes += byteLength;

  while (cache.totalBytes > MAX_DECODED_BYTES_PER_SR && cache.entries.size > 1) {
    const oldestKey = cache.entries.keys().next().value;
    if (oldestKey === undefined || oldestKey === sample) break;
    const oldest = cache.entries.get(oldestKey);
    cache.entries.delete(oldestKey);
    if (oldest) cache.totalBytes -= oldest.byteLength;
  }
}

function hasAnyDecodedNoteSamples(sampleRate: number): boolean {
  const cache = decodedCacheBySr.get(sampleRate);
  if (!cache || cache.entries.size === 0) return false;
  for (const key of cache.entries.keys()) {
    if (/v\d+\.wav$/i.test(key)) return true;
  }
  return false;
}

export async function ensureSalamanderSfzBank(
  basePath = DEFAULT_SALAMANDER_BASE_PATH,
): Promise<SalamanderSfzBank> {
  const existing = sfzBankByBasePath.get(basePath);
  if (existing) return existing;

  const inflight = sfzFetchPromises.get(basePath);
  if (inflight) return inflight;

  const task = (async () => {
    if (typeof fetch !== 'function' || typeof window === 'undefined') {
      const fallback = buildDefaultSalamanderSfzBank();
      sfzBankByBasePath.set(basePath, fallback);
      return fallback;
    }

    try {
      const res = await fetch(`${basePath}/SalamanderGrandPianoV3Retuned.sfz`);
      if (res.ok) {
        const text = await res.text();
        const parsed = parseSalamanderSfz(text);
        if (parsed.noteRegions.length >= 400) {
          sfzBankByBasePath.set(basePath, parsed);
          return parsed;
        }
      }
    } catch {
      // Fall back to embedded retuned SFZ table
    }

    const fallback = buildDefaultSalamanderSfzBank();
    sfzBankByBasePath.set(basePath, fallback);
    return fallback;
  })();

  sfzFetchPromises.set(basePath, task);
  try {
    return await task;
  } finally {
    sfzFetchPromises.delete(basePath);
  }
}

export function getLoadedSalamanderSfzBank(
  basePath = DEFAULT_SALAMANDER_BASE_PATH,
): SalamanderSfzBank {
  let bank = sfzBankByBasePath.get(basePath);
  if (!bank) {
    bank = buildDefaultSalamanderSfzBank();
    sfzBankByBasePath.set(basePath, bank);
  }
  return bank;
}

async function fetchAndDecodeSample(
  sample: string,
  basePath: string,
): Promise<boolean> {
  if (typeof fetch !== 'function' || typeof window === 'undefined') {
    lastSampleFailureReason = 'Browser fetch/window API unavailable in current runtime';
    return false;
  }

  const ctx = Tone.getContext();
  const sr = ctx.sampleRate || 48000;
  if (getCachedDecodedPcm(sr, sample)) return true;

  const cache = getOrCreateSrCache(sr);
  const existingInflight = cache.inflight.get(sample);
  if (existingInflight) return existingInflight;

  const task = (async () => {
    try {
      const url = `${basePath}/${encodeSampleSubpath(sample)}`;
      const res = await fetch(url);
      if (!res.ok) throw new Error(`HTTP ${res.status} for ${sample}`);
      const bytes = await res.arrayBuffer();
      if (bytes.byteLength < 256) throw new Error(`Empty sample ${sample}`);

      const audioBuf = await ctx.decodeAudioData(bytes);
      const channels: Float32Array[] = [];
      for (let c = 0; c < audioBuf.numberOfChannels; c++) {
        channels.push(new Float32Array(audioBuf.getChannelData(c)));
      }
      putCachedDecodedPcm(sr, sample, { channels, length: audioBuf.length });
      lastSampleFailureReason = null;
      lastSampleStatus = 'ready';
      return true;
    } catch (err) {
      lastSampleFailureReason =
        err instanceof Error ? err.message : `Failed to decode ${sample}`;
      return false;
    } finally {
      cache.inflight.delete(sample);
    }
  })();

  cache.inflight.set(sample, task);
  return task;
}

async function fetchAndDecodeBatch(
  samples: ReadonlyArray<string>,
  basePath: string,
): Promise<number> {
  if (samples.length === 0) return 0;
  let idx = 0;
  let succeeded = 0;

  const workerCount = Math.min(FETCH_CONCURRENCY, samples.length);
  const workers = Array.from({ length: workerCount }, async () => {
    while (idx < samples.length) {
      const current = samples[idx++];
      if (!current) continue;
      if (await fetchAndDecodeSample(current, basePath)) {
        succeeded++;
      }
    }
  });

  await Promise.all(workers);
  return succeeded;
}

/**
 * Prepares the fast starter Salamander 48kHz 24-bit core:
 * - Mid-velocity layer (v8) across all 30 minor-third anchors
 * - Chromatic hammer release samples (rel1..rel88, 11 MB)
 * - Damper pedal action samples (pedalD1/2, U1/2, 3.9 MB)
 * Additional velocity layers (v1..v16) and harmonic string resonance releases
 * load on-demand or via `prepareSalamanderSamplesForNotes()`.
 */
export async function prepareSalamanderSamples(
  basePath = DEFAULT_SALAMANDER_BASE_PATH,
): Promise<boolean> {
  if (typeof fetch !== 'function' || typeof window === 'undefined') {
    lastSampleStatus = 'unavailable-fallback';
    lastSampleFailureReason = 'Browser fetch/window API unavailable in current runtime';
    return false;
  }

  const ctx = Tone.getContext();
  const sr = ctx.sampleRate || 48000;
  const bank = await ensureSalamanderSfzBank(basePath);

  const starterSamples: string[] = [];
  for (const regions of bank.notesByAnchor.values()) {
    const starter =
      regions.find((r) => r.velocityLayer === SALAMANDER_STARTER_LAYER) ?? regions[0];
    if (starter) starterSamples.push(starter.sample);
  }
  for (const p of bank.pedalRegions) {
    starterSamples.push(p.sample);
  }
  for (const rel of bank.releaseRegions) {
    if (rel.kind === 'hammer-noise') {
      starterSamples.push(rel.sample);
    }
  }

  const allCached = starterSamples.every((s) => Boolean(getCachedDecodedPcm(sr, s)));
  if (allCached) {
    lastSampleStatus = 'ready';
    lastSampleFailureReason = null;
    return true;
  }

  if (starterPreparePromise) return starterPreparePromise;

  starterPreparePromise = (async () => {
    const loadedCount = await fetchAndDecodeBatch(starterSamples, basePath);
    if (loadedCount > 0 || hasAnyDecodedNoteSamples(sr)) {
      lastSampleStatus = 'ready';
      lastSampleFailureReason = null;
      return true;
    }
    lastSampleStatus = 'unavailable-fallback';
    return false;
  })();

  try {
    return await starterPreparePromise;
  } finally {
    starterPreparePromise = null;
  }
}

/**
 * Pre-fetches and decodes the exact SFZ velocity layers (`v1..v16`),
 * release resonances (`harm*`), and hammer noises (`rel*`) required by a MIDI song.
 */
export async function prepareSalamanderSamplesForNotes(
  notes: ReadonlyArray<AudioPlayableNote>,
  basePath = DEFAULT_SALAMANDER_BASE_PATH,
): Promise<boolean> {
  if (typeof fetch !== 'function' || typeof window === 'undefined') {
    lastSampleStatus = 'unavailable-fallback';
    lastSampleFailureReason = 'Browser fetch/window API unavailable in current runtime';
    return false;
  }

  const bank = await ensureSalamanderSfzBank(basePath);
  const ctx = Tone.getContext();
  const sr = ctx.sampleRate || 48000;

  const neededSet = new Set<string>();
  const orderedSamples: string[] = [];
  const pushUnique = (sample: string) => {
    if (!neededSet.has(sample)) {
      neededSet.add(sample);
      orderedSamples.push(sample);
    }
  };

  for (const note of notes) {
    const vel =
      note.expressionGain !== undefined
        ? clamp(note.velocity * note.expressionGain, 0.015, 1)
        : clamp(note.velocity, 0.015, 1);
    const noteRegion = resolveSalamanderNoteRegion(bank, note.midi, vel);
    if (noteRegion) pushUnique(noteRegion.sample);

    for (const rel of resolveSalamanderReleaseRegions(bank, note.midi, vel)) {
      pushUnique(rel.sample);
    }
  }

  for (const p of bank.pedalRegions) {
    pushUnique(p.sample);
  }

  // Also ensure starter layer v8 is available for live keyboard interaction
  for (const regions of bank.notesByAnchor.values()) {
    const starter =
      regions.find((r) => r.velocityLayer === SALAMANDER_STARTER_LAYER) ?? regions[0];
    if (starter) pushUnique(starter.sample);
  }

  const missing = orderedSamples.filter((s) => !getCachedDecodedPcm(sr, s));
  if (missing.length === 0) {
    lastSampleStatus = 'ready';
    lastSampleFailureReason = null;
    return true;
  }

  await fetchAndDecodeBatch(missing, basePath);
  if (hasAnyDecodedNoteSamples(sr)) {
    lastSampleStatus = 'ready';
    lastSampleFailureReason = null;
    return true;
  }

  lastSampleStatus = 'unavailable-fallback';
  return false;
}

export function preloadSalamanderSamples(basePath = DEFAULT_SALAMANDER_BASE_PATH): void {
  if (typeof window === 'undefined' || typeof fetch !== 'function') return;
  void prepareSalamanderSamples(basePath);
}

export function getSalamanderSampleStatus(): {
  status: ReferenceGrandSampleStatus;
  reason: string | null;
} {
  return { status: lastSampleStatus, reason: lastSampleFailureReason };
}

function dbToGain(db: number): number {
  return Math.pow(10, db / 20);
}

/**
 * Estimates relative acoustic amplitude of an SFZ velocity layer (1..16)
 * so temporary fallback to another decoded layer keeps consistent loudness.
 */
function approxLayerRmsScale(layer: number): number {
  const norm = clamp((layer - 1) / 15, 0, 1);
  return 0.12 + 0.88 * Math.pow(norm, 1.35);
}

function computeSfzVelocityGain(velocity01: number, veltrackPct: number, softPedal = 0): number {
  const veltrack = clamp(veltrackPct / 100, 0, 1);
  const v = clamp(velocity01 * (1 - 0.22 * softPedal), 0.02, 1);
  return (1 - veltrack) + veltrack * v;
}

/**
 * High-fidelity 48 kHz 24-bit Yamaha C5 Salamander Grand Piano driven directly
 * by `SalamanderGrandPianoV3Retuned.sfz`:
 * - 16 velocity layers across 30 minor-third anchor zones with retuned cent offsets
 * - Chromatic hammer release noises (`rel1..88`)
 * - 3-layer damped string resonance releases (`harmS*`, `harmL*`, `harmV3*`) with `rt_decay`
 * - Authentic damper pedal action noises (`pedalD1/2`, `pedalU1/2`)
 */
export class SalamanderGrandInstrument {
  private readonly maxPolyphony: number;
  private readonly basePath: string;
  private readonly sfzBank: SalamanderSfzBank;
  private readonly outputGain: Tone.Gain;
  private readonly inputBus: GainNode;
  private readonly trackBuses = new Map<number, GainNode>();
  private readonly peakGuard: WaveShaperNode;
  private readonly postGuardGain: GainNode;

  private readonly audioBufferCache = new Map<string, AudioBuffer>();
  private readonly fallbackBuffers = new Map<number, AudioBuffer>();
  private readonly activeVoices: ActiveVoice[] = [];
  private readonly heldLiveVoices = new Map<number, ActiveVoice>();
  private readonly sustainedLiveVoices = new Map<number, ActiveVoice>();
  private peakActiveVoices = 0;
  private sustainDown = false;
  private noteReleaseSec = 0.42;
  private disposed = false;

  private _usingSamples: boolean;
  private _sampleBankStatus: ReferenceGrandSampleStatus;
  private _sampleFallbackReason: string | null;

  get usingSamples(): boolean {
    if (!this._usingSamples) {
      const sr = Tone.getContext().sampleRate || 48000;
      if (hasAnyDecodedNoteSamples(sr)) {
        this._usingSamples = true;
        this._sampleBankStatus = 'ready';
        this._sampleFallbackReason = null;
      }
    }
    return this._usingSamples;
  }

  get sampleBankStatus(): ReferenceGrandSampleStatus {
    void this.usingSamples;
    return this._sampleBankStatus;
  }

  get sampleFallbackReason(): string | null {
    void this.usingSamples;
    return this._sampleFallbackReason;
  }

  constructor(
    destination: Tone.ToneAudioNode,
    options?: {
      maxPolyphony?: number;
      basePath?: string;
    },
  ) {
    this.maxPolyphony = Math.max(32, Math.min(256, options?.maxPolyphony ?? 96));
    this.basePath = options?.basePath ?? DEFAULT_SALAMANDER_BASE_PATH;
    this.sfzBank = getLoadedSalamanderSfzBank(this.basePath);

    const ctx = Tone.getContext();
    const sr = ctx.sampleRate || 48000;
    this._usingSamples = hasAnyDecodedNoteSamples(sr);

    if (this._usingSamples) {
      this._sampleBankStatus = 'ready';
      this._sampleFallbackReason = null;
    } else {
      this._sampleBankStatus = 'unavailable-fallback';
      this._sampleFallbackReason =
        lastSampleFailureReason ?? 'Salamander 48kHz samples not decoded for active AudioContext';
      const fallbackBank = getReferenceGrandFallbackBank(sr);
      for (const [midi, mono] of fallbackBank) {
        const buf = ctx.createBuffer(1, mono.length, sr);
        buf.getChannelData(0).set(mono);
        this.fallbackBuffers.set(midi, buf);
      }
    }

    this.inputBus = ctx.createGain();
    this.inputBus.gain.value = 1.0;

    this.peakGuard = ctx.createWaveShaper();
    this.peakGuard.curve = createTransparentPeakGuardCurve(0.88, 0.975, 4097);
    this.peakGuard.oversample = '2x';

    this.postGuardGain = ctx.createGain();
    this.postGuardGain.gain.value = 1.0;

    this.outputGain = new Tone.Gain(1).connect(destination);

    this.inputBus.connect(this.peakGuard);
    this.peakGuard.connect(this.postGuardGain);
    Tone.connect(this.postGuardGain, this.outputGain);
  }

  getDiagnostics(): SalamanderDiagnostics {
    const sr = Tone.getContext().sampleRate || 48000;
    const cache = decodedCacheBySr.get(sr);
    return {
      usingSamples: this.usingSamples,
      sampleBankStatus: this.sampleBankStatus,
      sampleFallbackReason: this.sampleFallbackReason,
      decodedSampleCount: cache?.entries.size ?? 0,
      cachedDecodedBytes: cache?.totalBytes ?? 0,
      activeVoiceCount: this.activeVoices.length,
      peakActiveVoices: this.peakActiveVoices,
      maxPolyphony: this.maxPolyphony,
    };
  }

  private getOrCreateAudioBuffer(sample: string): AudioBuffer | null {
    const cachedBuf = this.audioBufferCache.get(sample);
    if (cachedBuf) return cachedBuf;

    const ctx = Tone.getContext();
    const sr = ctx.sampleRate || 48000;
    const pcm = getCachedDecodedPcm(sr, sample);
    if (!pcm) return null;

    const buf = ctx.createBuffer(pcm.channels.length, pcm.length, sr);
    for (let c = 0; c < pcm.channels.length; c++) {
      buf.getChannelData(c).set(pcm.channels[c]!);
    }
    this.audioBufferCache.set(sample, buf);
    return buf;
  }

  private resolvePlayableRegion(
    midi: number,
    velocity01: number,
  ): {
    region: SalamanderNoteRegion;
    buffer: AudioBuffer | null;
    layerCompensation: number;
  } {
    const exact = resolveSalamanderNoteRegion(this.sfzBank, midi, velocity01);
    if (!exact) {
      return {
        region: {
          kind: 'note',
          sample: '',
          anchorName: '',
          velocityLayer: SALAMANDER_STARTER_LAYER,
          lokey: midi,
          hikey: midi,
          lovel: 1,
          hivel: 127,
          pitchKeycenter: midi,
          tuneCents: 0,
          ampVeltrack: 73,
          ampegReleaseSec: midi >= 89 ? 5 : 1,
          volumeDb: 0,
        },
        buffer: null,
        layerCompensation: 1,
      };
    }

    const exactBuf = this.getOrCreateAudioBuffer(exact.sample);
    if (exactBuf) {
      return { region: exact, buffer: exactBuf, layerCompensation: 1 };
    }

    // Trigger on-demand load of the exact SFZ layer for future strikes
    void fetchAndDecodeSample(exact.sample, this.basePath);

    // Find closest already-decoded velocity layer on the same anchor
    const anchorLayers = this.sfzBank.notesByAnchor.get(exact.pitchKeycenter) ?? [];
    let bestRegion: SalamanderNoteRegion | null = null;
    let bestBuffer: AudioBuffer | null = null;
    let bestDist = Infinity;

    for (const candidate of anchorLayers) {
      const buf = this.getOrCreateAudioBuffer(candidate.sample);
      if (!buf) continue;
      const dist = Math.abs(candidate.velocityLayer - exact.velocityLayer);
      if (dist < bestDist) {
        bestDist = dist;
        bestRegion = candidate;
        bestBuffer = buf;
      }
    }

    if (bestRegion && bestBuffer) {
      const comp = clamp(
        approxLayerRmsScale(exact.velocityLayer) / approxLayerRmsScale(bestRegion.velocityLayer),
        0.25,
        2.5,
      );
      return { region: bestRegion, buffer: bestBuffer, layerCompensation: comp };
    }

    return { region: exact, buffer: null, layerCompensation: 1 };
  }

  private getFallbackBufferForMidi(midi: number): { buffer: AudioBuffer | null; anchorMidi: number } {
    if (this.fallbackBuffers.size === 0) {
      const ctx = Tone.getContext();
      const sr = ctx.sampleRate || 48000;
      const fallbackBank = getReferenceGrandFallbackBank(sr);
      for (const [m, mono] of fallbackBank) {
        const buf = ctx.createBuffer(1, mono.length, sr);
        buf.getChannelData(0).set(mono);
        this.fallbackBuffers.set(m, buf);
      }
    }
    let bestAnchor = 60;
    let bestDist = Infinity;
    for (const anchor of this.fallbackBuffers.keys()) {
      const d = Math.abs(anchor - midi);
      if (d < bestDist) {
        bestDist = d;
        bestAnchor = anchor;
      }
    }
    return { buffer: this.fallbackBuffers.get(bestAnchor) ?? null, anchorMidi: bestAnchor };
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
      if (rel <= 0) activeGain = pt.gain;
      else break;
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
      this.dampVoice(prevHeld, time, 0.028, false);
      this.heldLiveVoices.delete(midi);
    }
    const prevSustained = this.sustainedLiveVoices.get(midi);
    if (prevSustained) {
      this.dampVoice(prevSustained, time, 0.028, false);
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
    const releaseSec = this.computeDamperReleaseSec(midi, voice.ampegReleaseSec);
    this.dampVoice(voice, time, releaseSec, true);
  }

  setSustain(down: boolean, time = Tone.now()): void {
    if (this.sustainDown && !down) {
      for (const [midi, voice] of this.sustainedLiveVoices) {
        const releaseSec = this.computeDamperReleaseSec(midi, voice.ampegReleaseSec);
        this.dampVoice(voice, time, releaseSec, true);
      }
      this.sustainedLiveVoices.clear();
    }
    if (this.sustainDown !== down) {
      this.sustainDown = down;
      const ctx = Tone.getContext();
      if (!ctx.isOffline) {
        this.triggerPedalAction(down ? 'pedal-down' : 'pedal-up', time);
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
      this.dampVoice(voice, time, 0.04, false);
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
    this.audioBufferCache.clear();
    this.fallbackBuffers.clear();
    try {
      for (const bus of this.trackBuses.values()) {
        bus.disconnect();
      }
      this.trackBuses.clear();
      this.inputBus.disconnect();
      this.peakGuard.disconnect();
      this.postGuardGain.disconnect();
    } catch {
      // Ignore disconnect errors on torn-down audio contexts
    }
    this.outputGain.dispose();
  }

  private computeDamperReleaseSec(midi: number, ampegReleaseSec: number): number {
    // Upper treble keys (F#6..C8) have no physical dampers in SFZ (ampeg_release=5)
    if (ampegReleaseSec >= 4.5 || midi >= 89) {
      return clamp(Math.max(this.noteReleaseSec * 4.5, 2.2), 1.5, 5.0);
    }
    const normPitch = clamp((midi - 21) / 67, 0, 1);
    const registerScale = 1.25 - 0.55 * normPitch;
    return clamp(this.noteReleaseSec * registerScale * ampegReleaseSec, 0.06, 2.6);
  }

  private triggerPedalAction(kind: SalamanderPedalRegion['kind'], atTime: number): void {
    const candidates = this.sfzBank.pedalRegions.filter((p) => p.kind === kind);
    if (candidates.length === 0) return;
    const r = Math.random();
    const chosen = candidates.find((c) => r >= c.lorand && r <= c.hirand) ?? candidates[0]!;
    const buffer = this.getOrCreateAudioBuffer(chosen.sample);
    if (!buffer) return;

    const ctx = Tone.getContext();
    const src = ctx.createBufferSource();
    src.buffer = buffer;

    const g = ctx.createGain();
    g.gain.value = dbToGain(chosen.volumeDb) * 0.75;

    src.connect(g);
    g.connect(this.inputBus);
    src.start(atTime);
    src.stop(atTime + Math.min(buffer.duration, 1.8));
    src.onended = () => {
      try {
        src.disconnect();
        g.disconnect();
      } catch {
        // Ignore cleanup error
      }
    };
  }

  private triggerReleaseLayers(
    midi: number,
    velocity01: number,
    holdSec: number,
    atTime: number,
    targetBus: GainNode,
    softPedal = 0,
  ): void {
    if (midi < 21 || midi > 108) return;
    const releases = resolveSalamanderReleaseRegions(this.sfzBank, midi, velocity01);
    if (releases.length === 0) return;

    const ctx = Tone.getContext();
    for (const rel of releases) {
      // String resonance release only audible when key was held >= 55 ms and damped
      if (rel.kind === 'release-resonance' && holdSec < 0.055) continue;

      const buffer = this.getOrCreateAudioBuffer(rel.sample);
      if (!buffer) continue;

      const rtDecayGain = Math.pow(10, -(rel.rtDecayDbPerSec * Math.max(0, holdSec)) / 20);
      if (rtDecayGain < 0.008) continue;

      const velGain = computeSfzVelocityGain(velocity01, rel.ampVeltrack, softPedal);
      const layerGain = dbToGain(rel.volumeDb) * velGain * rtDecayGain * 0.72;
      if (layerGain < 0.0008) continue;

      const src = ctx.createBufferSource();
      src.buffer = buffer;
      if (rel.pitchKeytrack !== 0) {
        src.playbackRate.value = Math.pow(2, (midi - rel.pitchKeycenter) / 12);
      }

      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, atTime);
      g.gain.linearRampToValueAtTime(layerGain, atTime + 0.004);

      src.connect(g);
      g.connect(targetBus);

      const dur = Math.min(buffer.duration / src.playbackRate.value, rel.kind === 'hammer-noise' ? 0.45 : 3.2);
      src.start(atTime);
      src.stop(atTime + dur);

      if (!ctx.isOffline) {
        src.onended = () => {
          try {
            src.disconnect();
            g.disconnect();
          } catch {
            // Ignore cleanup errors
          }
        };
      }
    }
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
    const clampedMidi = Math.round(clamp(midi, 21, 108));
    const vel = clamp(velocity, 0.015, 1);
    const softPedal = clamp(expr?.softPedal ?? 0, 0, 1);
    const releaseScale = clamp(expr?.releaseScale ?? 1, 0.5, 4.5);

    if (this.activeVoices.length >= this.maxPolyphony) {
      this.stealVoice(startTime);
    }

    const { region, buffer: sfzBuffer, layerCompensation } = this.resolvePlayableRegion(
      clampedMidi,
      vel,
    );

    let buffer = sfzBuffer;
    let pitchRatio = Math.pow(
      2,
      (clampedMidi - region.pitchKeycenter + region.tuneCents / 100) / 12,
    );

    if (!buffer) {
      const fb = this.getFallbackBufferForMidi(clampedMidi);
      buffer = fb.buffer;
      pitchRatio = Math.pow(2, (clampedMidi - fb.anchorMidi) / 12);
    }
    if (!buffer) return null;

    const concurrent = this.countConcurrentActiveVoices(startTime);
    const headroom = 1 / (1 + 0.03 * Math.max(0, concurrent - 4));
    const sfzVelGain = computeSfzVelocityGain(vel, region.ampVeltrack, softPedal);
    const peakGain = clamp(
      0.86 * dbToGain(region.volumeDb) * sfzVelGain * layerCompensation * headroom,
      0.012,
      1.15,
    );

    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.playbackRate.value = pitchRatio;

    const gain = ctx.createGain();
    const effectiveHold = durationSec !== null ? Math.max(0.035, durationSec) : null;
    const attackRamp =
      effectiveHold !== null
        ? Math.min(0.0004, effectiveHold * 0.25)
        : 0.0004;

    gain.gain.value = 0.0001;
    gain.gain.setValueAtTime(0.0001, startTime);
    gain.gain.linearRampToValueAtTime(peakGain, startTime + attackRamp);

    let panner: StereoPannerNode | null = null;
    const pan = clamp(expr?.panOffset ?? 0, -0.35, 0.35);
    if (Math.abs(pan) > 0.001) {
      panner = ctx.createStereoPanner();
      panner.pan.value = pan;
    }

    const targetBus =
      expr?.trackIndex !== undefined
        ? (this.trackBuses.get(expr.trackIndex) ?? this.inputBus)
        : this.inputBus;

    source.connect(gain);
    if (panner) {
      gain.connect(panner);
      panner.connect(targetBus);
    } else {
      gain.connect(targetBus);
    }

    const voice: ActiveVoice = {
      midi: clampedMidi,
      velocity: vel,
      startedAt: startTime,
      releaseScheduledAt: null,
      peakGain,
      holdBaseSec: effectiveHold ?? 0.5,
      ampegReleaseSec: region.ampegReleaseSec,
      releaseTriggered: false,
      source,
      gain,
      panner,
      disposed: false,
    };

    const maxPlaySec = buffer.duration / pitchRatio;
    if (effectiveHold !== null) {
      const damperSec =
        this.computeDamperReleaseSec(clampedMidi, region.ampegReleaseSec) * releaseScale;
      const releaseAt = startTime + effectiveHold;
      const stopAt = Math.min(startTime + maxPlaySec, releaseAt + damperSec + 0.015);

      voice.releaseScheduledAt = releaseAt;
      if (releaseAt < startTime + maxPlaySec - 0.01) {
        gain.gain.setValueAtTime(peakGain, releaseAt);
        this.scheduleAcousticRelease(gain.gain, peakGain, releaseAt, damperSec);
        if (this.usingSamples) {
          voice.releaseTriggered = true;
          this.triggerReleaseLayers(clampedMidi, vel, effectiveHold, releaseAt, targetBus, softPedal);
        }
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
    const clampTime = Math.min(0.072, releaseSec * 0.24);
    const clampTarget = Math.max(0.0002, safeStart * 0.44);
    param.exponentialRampToValueAtTime(clampTarget, releaseAt + clampTime);
    param.exponentialRampToValueAtTime(0.0001, releaseAt + releaseSec);
    param.linearRampToValueAtTime(0, releaseAt + releaseSec + 0.008);
  }

  private dampVoice(
    voice: ActiveVoice,
    atTime: number,
    releaseSec: number,
    triggerReleaseAudio: boolean,
  ): void {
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
        param.setValueAtTime(Math.max(0.0001, voice.peakGain * 0.72), atTime);
      }
      this.scheduleAcousticRelease(param, voice.peakGain * 0.72, atTime, releaseSec);
      voice.source.stop(atTime + releaseSec + 0.014);

      if (triggerReleaseAudio && !voice.releaseTriggered && this.usingSamples) {
        voice.releaseTriggered = true;
        const holdSec = Math.max(0.01, atTime - voice.startedAt);
        this.triggerReleaseLayers(voice.midi, voice.velocity, holdSec, atTime, this.inputBus);
      }
    } catch {
      this.cleanupVoice(voice);
    }
  }

  private stealVoice(atTime: number): void {
    let victimIdx = -1;
    for (let i = 0; i < this.activeVoices.length; i++) {
      const v = this.activeVoices[i]!;
      if (v.releaseScheduledAt !== null) {
        victimIdx = i;
        break;
      }
    }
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
    this.dampVoice(victim, atTime, 0.022, false);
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
      voice.gain.disconnect();
      voice.panner?.disconnect();
    } catch {
      // Ignore disconnect errors
    }
  }
}
