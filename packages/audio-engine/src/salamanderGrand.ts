import * as Tone from 'tone';
import type { AudioPlayableNote, TrackGainPoint } from '@noteloo/shared';
import { type DecodedSamplePcm, type VoiceExpressionOptions } from './concertGrand.js';
import { getReferenceGrandFallbackBank, type ReferenceGrandSampleStatus } from './referenceGrand.js';
import { clamp, createTransparentPeakGuardCurve, midiToFrequency } from './referenceGrandDsp.js';
import {
  DEFAULT_SALAMANDER_CONFIG,
  resolveSalamanderConfig,
  type SalamanderConfig,
} from './salamanderConfig.js';
import {
  SALAMANDER_STARTER_LAYER,
  buildDefaultSalamanderSfzBank,
  encodeSampleSubpath,
  parseSalamanderSfz,
  resolveSalamanderNoteRegion,
  resolveSalamanderReleaseRegions,
  type SalamanderNoteRegion,
  type SalamanderPedalRegion,
  type SalamanderSfzBank,
} from './salamanderSfz.js';

export const DEFAULT_SALAMANDER_BASE_PATH = '/samples/salamander';
let defaultSalamanderBasePath = DEFAULT_SALAMANDER_BASE_PATH;

export function getDefaultSalamanderBasePath(): string {
  return defaultSalamanderBasePath;
}

export function setDefaultSalamanderBasePath(basePath: string | undefined | null): void {
  const trimmed = basePath?.trim().replace(/\/+$/, '');
  defaultSalamanderBasePath = trimmed || DEFAULT_SALAMANDER_BASE_PATH;
}
const MAX_DECODED_BYTES = 1536 * 1024 * 1024;
const EXPORT_FETCH_CONCURRENCY = 8;
const PRELOAD_FETCH_CONCURRENCY = 4;
const DEFAULT_QUANTIZE_ATTACK_THRESHOLD = 40;
const BALANCED_VELOCITY_LAYERS = [2, 5, 8, 14] as const;

export interface SampleLoadProgressInfo {
  completed: number;
  total: number;
  cachedCount: number;
  fetchedCount: number;
  bytesLoaded: number;
  currentSample?: string;
}

export interface SalamanderLoadState {
  status: 'idle' | 'downloading' | 'ready' | 'error';
  completed: number;
  total: number;
  bytesLoaded: number;
  error: string | null;
}

export interface SalamanderPrepareOptions {
  includePedalSamples?: boolean;
  quantizeVelocityThreshold?: number;
  signal?: AbortSignal;
  onProgress?: (completed: number, total: number, info?: SampleLoadProgressInfo) => void;
}

export interface SalamanderDecodedPcm extends DecodedSamplePcm {
  sampleRate: number;
}

interface CachedSampleEntry {
  pcm: SalamanderDecodedPcm;
  byteLength: number;
}

interface SampleCacheStore {
  entries: Map<string, CachedSampleEntry>;
  totalBytes: number;
  inflight: Map<string, Promise<{ ok: boolean; bytes: number }>>;
}

interface ActiveVoice {
  midi: number;
  velocity: number;
  startedAt: number;
  releaseScheduledAt: number | null;
  stoppedAt: number | null;
  peakGain: number;
  holdBaseSec: number;
  ampegReleaseSec: number;
  releaseTriggered: boolean;
  source: AudioBufferSourceNode;
  filter: BiquadFilterNode | null;
  gain: GainNode;
  panner: StereoPannerNode | null;
  disposed: boolean;
}

interface ActiveReleaseVoice {
  midi: number;
  stoppedAt: number;
  source: AudioBufferSourceNode;
  filter: BiquadFilterNode | null;
  gain: GainNode;
  disposed: boolean;
}

export interface SalamanderDiagnostics {
  usingSamples: boolean;
  sampleBankStatus: ReferenceGrandSampleStatus;
  sampleFallbackReason: string | null;
  decodedSampleCount: number;
  cachedDecodedBytes: number;
  activeVoiceCount: number;
  activeResonanceVoiceCount: number;
  peakActiveVoices: number;
  maxPolyphony: number;
  exactLayerHits: number;
  substitutedLayerHits: number;
  diagnosticRawBypass: boolean;
}

const sfzBankByBasePath = new Map<string, SalamanderSfzBank>();
const sfzFetchPromises = new Map<string, Promise<SalamanderSfzBank>>();
const decodedCache: SampleCacheStore = {
  entries: new Map(),
  totalBytes: 0,
  inflight: new Map(),
};
let starterPreparePromise: Promise<boolean> | null = null;
let lastSampleStatus: ReferenceGrandSampleStatus = 'unloaded';
let lastSampleFailureReason: string | null = null;
let salamanderLoadState: SalamanderLoadState = {
  status: 'idle',
  completed: 0,
  total: 0,
  bytesLoaded: 0,
  error: null,
};
const salamanderLoadListeners = new Set<(state: SalamanderLoadState) => void>();

function setSalamanderLoadState(next: SalamanderLoadState): void {
  if (
    salamanderLoadState.status === next.status &&
    salamanderLoadState.completed === next.completed &&
    salamanderLoadState.total === next.total &&
    salamanderLoadState.bytesLoaded === next.bytesLoaded &&
    salamanderLoadState.error === next.error
  ) {
    return;
  }
  salamanderLoadState = next;
  for (const listener of salamanderLoadListeners) {
    try {
      listener(salamanderLoadState);
    } catch {
      // Ignore subscriber errors
    }
  }
}

export function getSalamanderLoadState(): SalamanderLoadState {
  return salamanderLoadState;
}

export function subscribeSalamanderLoadState(
  listener: (state: SalamanderLoadState) => void,
): () => void {
  salamanderLoadListeners.add(listener);
  return () => {
    salamanderLoadListeners.delete(listener);
  };
}

export function getCachedSalamanderDecodedPcm(sample: string): SalamanderDecodedPcm | undefined {
  return getCachedDecodedPcm(sample);
}

export function putCachedSalamanderDecodedPcm(sample: string, pcm: SalamanderDecodedPcm): void {
  putCachedDecodedPcm(sample, pcm);
}

export function hasAnyDecodedSalamanderNoteSamples(): boolean {
  return hasAnyDecodedNoteSamples();
}

function getCachedDecodedPcm(sample: string): SalamanderDecodedPcm | undefined {
  const hit = decodedCache.entries.get(sample);
  if (!hit) return undefined;
  decodedCache.entries.delete(sample);
  decodedCache.entries.set(sample, hit);
  return hit.pcm;
}

function putCachedDecodedPcm(sample: string, pcm: SalamanderDecodedPcm): void {
  let byteLength = 0;
  for (const ch of pcm.channels) {
    byteLength += ch.byteLength;
  }

  const prev = decodedCache.entries.get(sample);
  if (prev) {
    decodedCache.totalBytes -= prev.byteLength;
    decodedCache.entries.delete(sample);
  }

  decodedCache.entries.set(sample, { pcm, byteLength });
  decodedCache.totalBytes += byteLength;

  while (decodedCache.totalBytes > MAX_DECODED_BYTES && decodedCache.entries.size > 1) {
    const oldestKey = decodedCache.entries.keys().next().value;
    if (oldestKey === undefined || oldestKey === sample) break;
    const oldest = decodedCache.entries.get(oldestKey);
    decodedCache.entries.delete(oldestKey);
    if (oldest) decodedCache.totalBytes -= oldest.byteLength;
  }
}

function hasAnyDecodedNoteSamples(): boolean {
  if (decodedCache.entries.size === 0) return false;
  for (const key of decodedCache.entries.keys()) {
    if (/v\d+\.wav$/i.test(key)) return true;
  }
  return false;
}

/**
 * Fast pure-JS RIFF WAVE PCM decoder (16-bit, 24-bit, 32-bit PCM & 32-bit float).
 * Avoids Web Audio `decodeAudioData` IPC overhead and keeps decoded 48 kHz samples
 * reusable across 44.1 kHz, 48 kHz, and 96 kHz renders without re-downloading.
 */
export function decodeSalamanderWavPcm(arrayBuffer: ArrayBuffer): SalamanderDecodedPcm | null {
  if (arrayBuffer.byteLength < 44) return null;
  const view = new DataView(arrayBuffer);
  // 'RIFF' and 'WAVE'
  if (view.getUint32(0, false) !== 0x52494646 || view.getUint32(8, false) !== 0x57415645) {
    return null;
  }

  let audioFormat = 0;
  let numChannels = 0;
  let sampleRate = 0;
  let bitsPerSample = 0;
  let dataOffset = -1;
  let dataSize = 0;
  let offset = 12;

  while (offset + 8 <= arrayBuffer.byteLength) {
    const chunkId = view.getUint32(offset, false);
    const chunkSize = view.getUint32(offset + 4, true);
    if (chunkId === 0x666d7420) {
      // 'fmt '
      if (chunkSize < 16 || offset + 8 + chunkSize > arrayBuffer.byteLength) return null;
      audioFormat = view.getUint16(offset + 8, true);
      numChannels = view.getUint16(offset + 10, true);
      sampleRate = view.getUint32(offset + 12, true);
      bitsPerSample = view.getUint16(offset + 22, true);
    } else if (chunkId === 0x64617461) {
      // 'data'
      dataOffset = offset + 8;
      dataSize = Math.min(chunkSize, arrayBuffer.byteLength - dataOffset);
      break;
    }
    offset += 8 + chunkSize + (chunkSize & 1);
  }

  if (dataOffset < 0 || numChannels < 1 || numChannels > 8 || sampleRate <= 0) return null;
  if (audioFormat !== 1 && audioFormat !== 3) return null;

  const bytesPerSample = bitsPerSample >> 3;
  if (bytesPerSample <= 0) return null;
  const frameBytes = numChannels * bytesPerSample;
  const frames = Math.floor(dataSize / frameBytes);
  if (frames <= 0) return null;

  const channels = Array.from({ length: numChannels }, () => new Float32Array(frames));

  if (audioFormat === 1 && bitsPerSample === 24) {
    const bytes = new Uint8Array(arrayBuffer, dataOffset, frames * frameBytes);
    const scale = 1 / 8388608;
    if (numChannels === 2) {
      const ch0 = channels[0]!;
      const ch1 = channels[1]!;
      for (let i = 0, p = 0; i < frames; i++, p += 6) {
        const v0 = ((bytes[p]! | (bytes[p + 1]! << 8) | (bytes[p + 2]! << 16)) << 8) >> 8;
        ch0[i] = v0 * scale;

        const v1 = ((bytes[p + 3]! | (bytes[p + 4]! << 8) | (bytes[p + 5]! << 16)) << 8) >> 8;
        ch1[i] = v1 * scale;
      }
    } else {
      for (let i = 0, p = 0; i < frames; i++) {
        for (let c = 0; c < numChannels; c++, p += 3) {
          const v = ((bytes[p]! | (bytes[p + 1]! << 8) | (bytes[p + 2]! << 16)) << 8) >> 8;
          channels[c]![i] = v * scale;
        }
      }
    }
    return { channels, length: frames, sampleRate };
  }

  if (audioFormat === 1 && bitsPerSample === 16) {
    const scale = 1 / 32768;
    for (let i = 0, p = dataOffset; i < frames; i++) {
      for (let c = 0; c < numChannels; c++, p += 2) {
        channels[c]![i] = view.getInt16(p, true) * scale;
      }
    }
    return { channels, length: frames, sampleRate };
  }

  if (audioFormat === 1 && bitsPerSample === 32) {
    const scale = 1 / 2147483648;
    for (let i = 0, p = dataOffset; i < frames; i++) {
      for (let c = 0; c < numChannels; c++, p += 4) {
        channels[c]![i] = view.getInt32(p, true) * scale;
      }
    }
    return { channels, length: frames, sampleRate };
  }

  if (audioFormat === 3 && bitsPerSample === 32) {
    for (let i = 0, p = dataOffset; i < frames; i++) {
      for (let c = 0; c < numChannels; c++, p += 4) {
        channels[c]![i] = view.getFloat32(p, true);
      }
    }
    return { channels, length: frames, sampleRate };
  }

  return null;
}

export async function ensureSalamanderSfzBank(
  basePath = getDefaultSalamanderBasePath(),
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
  basePath = getDefaultSalamanderBasePath(),
): SalamanderSfzBank {
  let bank = sfzBankByBasePath.get(basePath);
  if (!bank) {
    bank = buildDefaultSalamanderSfzBank();
    sfzBankByBasePath.set(basePath, bank);
  }
  return bank;
}

// Inline zero-copy Web Worker pool for parallel off-thread 24-bit WAV decoding
const WAV_WORKER_SOURCE = `
self.onmessage = function(ev) {
  var id = ev.data.id;
  var ab = ev.data.buffer;
  if (!ab || ab.byteLength < 44) {
    self.postMessage({ id: id, ok: false });
    return;
  }
  var view = new DataView(ab);
  if (view.getUint32(0, false) !== 0x52494646 || view.getUint32(8, false) !== 0x57415645) {
    self.postMessage({ id: id, ok: false });
    return;
  }
  var audioFormat = 0, numChannels = 0, sampleRate = 0, bitsPerSample = 0;
  var dataOffset = -1, dataSize = 0, offset = 12;
  while (offset + 8 <= ab.byteLength) {
    var chunkId = view.getUint32(offset, false);
    var chunkSize = view.getUint32(offset + 4, true);
    if (chunkId === 0x666d7420) {
      if (chunkSize < 16 || offset + 8 + chunkSize > ab.byteLength) {
        self.postMessage({ id: id, ok: false });
        return;
      }
      audioFormat = view.getUint16(offset + 8, true);
      numChannels = view.getUint16(offset + 10, true);
      sampleRate = view.getUint32(offset + 12, true);
      bitsPerSample = view.getUint16(offset + 22, true);
    } else if (chunkId === 0x64617461) {
      dataOffset = offset + 8;
      dataSize = Math.min(chunkSize, ab.byteLength - dataOffset);
      break;
    }
    offset += 8 + chunkSize + (chunkSize & 1);
  }
  if (dataOffset < 0 || numChannels < 1 || numChannels > 8 || sampleRate <= 0 || (audioFormat !== 1 && audioFormat !== 3)) {
    self.postMessage({ id: id, ok: false });
    return;
  }
  var bytesPerSample = bitsPerSample >> 3;
  if (bytesPerSample <= 0) {
    self.postMessage({ id: id, ok: false });
    return;
  }
  var frameBytes = numChannels * bytesPerSample;
  var frames = Math.floor(dataSize / frameBytes);
  if (frames <= 0) {
    self.postMessage({ id: id, ok: false });
    return;
  }
  var channels = [];
  for (var c = 0; c < numChannels; c++) channels.push(new Float32Array(frames));
  if (audioFormat === 1 && bitsPerSample === 24) {
    var bytes = new Uint8Array(ab, dataOffset, frames * frameBytes);
    var scale = 1 / 8388608;
    if (numChannels === 2) {
      var ch0 = channels[0], ch1 = channels[1];
      for (var i = 0, p = 0; i < frames; i++, p += 6) {
        ch0[i] = (((bytes[p] | (bytes[p + 1] << 8) | (bytes[p + 2] << 16)) << 8) >> 8) * scale;
        ch1[i] = (((bytes[p + 3] | (bytes[p + 4] << 8) | (bytes[p + 5] << 16)) << 8) >> 8) * scale;
      }
    } else {
      for (var i = 0, p = 0; i < frames; i++) {
        for (var c = 0; c < numChannels; c++, p += 3) {
          channels[c][i] = (((bytes[p] | (bytes[p + 1] << 8) | (bytes[p + 2] << 16)) << 8) >> 8) * scale;
        }
      }
    }
  } else if (audioFormat === 1 && bitsPerSample === 16) {
    var s16 = 1 / 32768;
    for (var i = 0, p = dataOffset; i < frames; i++) {
      for (var c = 0; c < numChannels; c++, p += 2) {
        channels[c][i] = view.getInt16(p, true) * s16;
      }
    }
  } else if (audioFormat === 1 && bitsPerSample === 32) {
    var s32 = 1 / 2147483648;
    for (var i = 0, p = dataOffset; i < frames; i++) {
      for (var c = 0; c < numChannels; c++, p += 4) {
        channels[c][i] = view.getInt32(p, true) * s32;
      }
    }
  } else if (audioFormat === 3 && bitsPerSample === 32) {
    for (var i = 0, p = dataOffset; i < frames; i++) {
      for (var c = 0; c < numChannels; c++, p += 4) {
        channels[c][i] = view.getFloat32(p, true);
      }
    }
  } else {
    self.postMessage({ id: id, ok: false });
    return;
  }
  var transfers = channels.map(function(ch) { return ch.buffer; });
  self.postMessage({ id: id, ok: true, channels: channels, length: frames, sampleRate: sampleRate }, transfers);
};
`;

interface WavWorkerSlot {
  worker: Worker;
  busy: boolean;
}

let wavWorkerPool: WavWorkerSlot[] | null = null;
let wavWorkerDisabled = false;
let wavDecodeReqId = 1;
const wavPendingJobs = new Map<
  number,
  {
    slot: WavWorkerSlot;
    resolve: (pcm: SalamanderDecodedPcm | null) => void;
  }
>();
const wavJobQueue: Array<{
  buffer: ArrayBuffer;
  resolve: (pcm: SalamanderDecodedPcm | null) => void;
}> = [];

function getWavWorkerPool(): WavWorkerSlot[] | null {
  if (wavWorkerDisabled) return null;
  if (wavWorkerPool) return wavWorkerPool;
  if (
    typeof Worker === 'undefined' ||
    typeof Blob === 'undefined' ||
    typeof URL === 'undefined' ||
    typeof URL.createObjectURL !== 'function'
  ) {
    wavWorkerDisabled = true;
    return null;
  }

  try {
    const blob = new Blob([WAV_WORKER_SOURCE], { type: 'application/javascript' });
    const url = URL.createObjectURL(blob);
    const hw = typeof navigator !== 'undefined' && navigator.hardwareConcurrency
      ? navigator.hardwareConcurrency
      : 4;
    const count = Math.max(2, Math.min(4, hw));
    const slots: WavWorkerSlot[] = [];

    for (let i = 0; i < count; i++) {
      const worker = new Worker(url);
      const slot: WavWorkerSlot = { worker, busy: false };
      worker.onmessage = (ev: MessageEvent) => {
        const data = ev.data as {
          id: number;
          ok: boolean;
          channels?: Float32Array[];
          length?: number;
          sampleRate?: number;
        };
        const pending = wavPendingJobs.get(data.id);
        if (pending) {
          wavPendingJobs.delete(data.id);
          pending.slot.busy = false;
          if (data.ok && data.channels && data.length && data.sampleRate) {
            pending.resolve({
              channels: data.channels,
              length: data.length,
              sampleRate: data.sampleRate,
            });
          } else {
            pending.resolve(null);
          }
          drainWavWorkerQueue();
        }
      };
      worker.onerror = () => {
        slot.busy = false;
        for (const [id, pending] of wavPendingJobs.entries()) {
          if (pending.slot === slot) {
            wavPendingJobs.delete(id);
            pending.resolve(null);
          }
        }
        drainWavWorkerQueue();
      };
      slots.push(slot);
    }
    URL.revokeObjectURL(url);
    wavWorkerPool = slots;
    return slots;
  } catch {
    wavWorkerDisabled = true;
    return null;
  }
}

function drainWavWorkerQueue(): void {
  if (!wavWorkerPool || wavJobQueue.length === 0) return;
  for (const slot of wavWorkerPool) {
    if (slot.busy) continue;
    const job = wavJobQueue.shift();
    if (!job) break;
    slot.busy = true;
    const id = wavDecodeReqId++;
    wavPendingJobs.set(id, { slot, resolve: job.resolve });
    try {
      slot.worker.postMessage({ id, buffer: job.buffer }, [job.buffer]);
    } catch {
      wavPendingJobs.delete(id);
      slot.busy = false;
      job.resolve(decodeSalamanderWavPcm(job.buffer));
    }
  }
}

function decodeSalamanderWavPcmAsync(arrayBuffer: ArrayBuffer): Promise<SalamanderDecodedPcm | null> {
  // Check RIFF/WAVE header before transferring to worker so non-WAV fallback keeps the buffer intact
  if (arrayBuffer.byteLength < 44) return Promise.resolve(null);
  const head = new DataView(arrayBuffer, 0, 12);
  if (head.getUint32(0, false) !== 0x52494646 || head.getUint32(8, false) !== 0x57415645) {
    return Promise.resolve(null);
  }

  // Only offload larger WAV buffers (>= 128 KB) to worker pool; tiny files decode in < 0.2ms inline
  if (arrayBuffer.byteLength < 131072) {
    return Promise.resolve(decodeSalamanderWavPcm(arrayBuffer));
  }

  const pool = getWavWorkerPool();
  if (!pool) {
    return Promise.resolve(decodeSalamanderWavPcm(arrayBuffer));
  }

  return new Promise<SalamanderDecodedPcm | null>((resolve) => {
    wavJobQueue.push({ buffer: arrayBuffer, resolve });
    drainWavWorkerQueue();
  });
}

async function fetchAndDecodeSample(
  sample: string,
  basePath: string,
  signal?: AbortSignal,
): Promise<{ ok: boolean; bytes: number }> {
  if (signal?.aborted) {
    throw new DOMException('Sample loading canceled', 'AbortError');
  }
  if (typeof fetch !== 'function' || typeof window === 'undefined') {
    lastSampleFailureReason = 'Browser fetch/window API unavailable in current runtime';
    return { ok: false, bytes: 0 };
  }

  if (getCachedDecodedPcm(sample)) return { ok: true, bytes: 0 };

  const existingInflight = decodedCache.inflight.get(sample);
  if (existingInflight) return existingInflight;

  const task = (async (): Promise<{ ok: boolean; bytes: number }> => {
    try {
      const url = `${basePath}/${encodeSampleSubpath(sample)}`;
      const res = await fetch(url, signal ? { signal } : undefined);
      if (!res.ok) throw new Error(`HTTP ${res.status} for ${sample}`);
      const contentType = res.headers.get('content-type') ?? '';
      if (contentType.includes('text/html')) {
        throw new Error(`Unexpected HTML response for ${sample}`);
      }
      const bytes = await res.arrayBuffer();
      const byteLength = bytes.byteLength;
      if (byteLength < 256) throw new Error(`Empty sample ${sample}`);

      const decodedWav = await decodeSalamanderWavPcmAsync(bytes);
      if (decodedWav) {
        putCachedDecodedPcm(sample, decodedWav);
      } else {
        const ctx = Tone.getContext();
        const audioBuf = await ctx.decodeAudioData(bytes);
        const channels: Float32Array[] = [];
        for (let c = 0; c < audioBuf.numberOfChannels; c++) {
          channels.push(new Float32Array(audioBuf.getChannelData(c)));
        }
        putCachedDecodedPcm(sample, {
          channels,
          length: audioBuf.length,
          sampleRate: audioBuf.sampleRate || ctx.sampleRate || 48000,
        });
      }
      lastSampleFailureReason = null;
      lastSampleStatus = 'ready';
      return { ok: true, bytes: byteLength };
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        throw err;
      }
      lastSampleFailureReason = err instanceof Error ? err.message : `Failed to decode ${sample}`;
      return { ok: false, bytes: 0 };
    } finally {
      decodedCache.inflight.delete(sample);
    }
  })();

  decodedCache.inflight.set(sample, task);
  return task;
}

async function fetchAndDecodeBatch(
  samples: ReadonlyArray<string>,
  basePath: string,
  options?: {
    concurrency?: number;
    cachedCount?: number;
    signal?: AbortSignal;
    onProgress?: (completed: number, total: number, info?: SampleLoadProgressInfo) => void;
  },
): Promise<{ succeeded: number; bytesLoaded: number }> {
  if (samples.length === 0) return { succeeded: 0, bytesLoaded: 0 };
  let idx = 0;
  let completed = 0;
  let succeeded = 0;
  let bytesLoaded = 0;
  const total = samples.length;
  const cachedCount = options?.cachedCount ?? 0;

  // Report initial 0/N state immediately so callers can display exact download count right away
  options?.onProgress?.(0, total, {
    completed: 0,
    total,
    cachedCount,
    fetchedCount: 0,
    bytesLoaded: 0,
    currentSample: samples[0],
  });

  const concurrency = options?.concurrency ?? EXPORT_FETCH_CONCURRENCY;
  const workerCount = Math.min(concurrency, total);
  const workers = Array.from({ length: workerCount }, async () => {
    while (idx < total) {
      if (options?.signal?.aborted) {
        throw new DOMException('Sample loading canceled', 'AbortError');
      }
      const current = samples[idx++];
      if (!current) continue;
      const res = await fetchAndDecodeSample(current, basePath, options?.signal);
      if (res.ok) {
        succeeded++;
      }
      bytesLoaded += res.bytes;
      completed++;
      options?.onProgress?.(completed, total, {
        completed,
        total,
        cachedCount,
        fetchedCount: completed,
        bytesLoaded,
        currentSample: current,
      });
    }
  });

  await Promise.all(workers);
  return { succeeded, bytesLoaded };
}

/**
 * Prepares the fast starter Salamander 48kHz 24-bit core:
 * 1. Mid-velocity layer (v8) across all 30 minor-third anchors (prioritized first)
 * 2. Damper pedal action samples (pedalD1/2, U1/2)
 * 3. Chromatic hammer release samples (rel1..rel88)
 */
export async function prepareSalamanderSamples(
  basePath = getDefaultSalamanderBasePath(),
): Promise<boolean> {
  if (typeof fetch !== 'function' || typeof window === 'undefined') {
    lastSampleStatus = 'unavailable-fallback';
    lastSampleFailureReason = 'Browser fetch/window API unavailable in current runtime';
    setSalamanderLoadState({
      status: 'error',
      completed: 0,
      total: 0,
      bytesLoaded: 0,
      error: lastSampleFailureReason,
    });
    return false;
  }

  if (starterPreparePromise) return starterPreparePromise;

  const prevState = salamanderLoadState;
  if (prevState.status !== 'ready') {
    setSalamanderLoadState({
      status: 'downloading',
      completed: prevState.completed,
      total: prevState.total || 30,
      bytesLoaded: prevState.bytesLoaded,
      error: null,
    });
  }

  starterPreparePromise = (async () => {
    const bank = await ensureSalamanderSfzBank(basePath);

    // Prioritize middle octaves first (closest to Middle C = MIDI 60) so real
    // Salamander audio kicks in for the most-played keys within 1-2 seconds.
    const anchorEntries = Array.from(bank.notesByAnchor.entries()).sort(
      ([midiA], [midiB]) => Math.abs(midiA - 60) - Math.abs(midiB - 60),
    );
    const noteStarterSamples: string[] = [];
    for (const [, regions] of anchorEntries) {
      const starter =
        regions.find((r) => r.velocityLayer === SALAMANDER_STARTER_LAYER) ?? regions[0];
      if (starter) noteStarterSamples.push(starter.sample);
    }
    const auxSamples: string[] = [];
    for (const p of bank.pedalRegions) {
      auxSamples.push(p.sample);
    }
    for (const rel of bank.releaseRegions) {
      if (rel.kind === 'hammer-noise') {
        auxSamples.push(rel.sample);
      }
    }

    const missingNoteSamples = noteStarterSamples.filter((s) => !getCachedDecodedPcm(s));
    const alreadyCachedNotes = noteStarterSamples.length - missingNoteSamples.length;
    const totalNotes = noteStarterSamples.length;

    if (missingNoteSamples.length === 0) {
      lastSampleStatus = 'ready';
      lastSampleFailureReason = null;
      setSalamanderLoadState({
        status: 'ready',
        completed: totalNotes,
        total: totalNotes,
        bytesLoaded: salamanderLoadState.bytesLoaded,
        error: null,
      });
      const missingAux = auxSamples.filter((s) => !getCachedDecodedPcm(s));
      if (missingAux.length > 0) {
        void fetchAndDecodeBatch(missingAux, basePath, {
          concurrency: PRELOAD_FETCH_CONCURRENCY,
        });
      }
      return true;
    }

    setSalamanderLoadState({
      status: 'downloading',
      completed: alreadyCachedNotes,
      total: totalNotes,
      bytesLoaded: 0,
      error: null,
    });

    const loadedNotes = await fetchAndDecodeBatch(missingNoteSamples, basePath, {
      concurrency: PRELOAD_FETCH_CONCURRENCY,
      cachedCount: alreadyCachedNotes,
      onProgress: (completed, _total, info) => {
        setSalamanderLoadState({
          status: 'downloading',
          completed: Math.min(totalNotes, alreadyCachedNotes + completed),
          total: totalNotes,
          bytesLoaded: info?.bytesLoaded ?? 0,
          error: null,
        });
      },
    });

    if (loadedNotes.succeeded > 0 || hasAnyDecodedNoteSamples()) {
      lastSampleStatus = 'ready';
      lastSampleFailureReason = null;
      setSalamanderLoadState({
        status: 'ready',
        completed: totalNotes,
        total: totalNotes,
        bytesLoaded: loadedNotes.bytesLoaded,
        error: null,
      });
      // Load pedal & hammer-release aux samples silently in the background
      const missingAux = auxSamples.filter((s) => !getCachedDecodedPcm(s));
      if (missingAux.length > 0) {
        void fetchAndDecodeBatch(missingAux, basePath, {
          concurrency: PRELOAD_FETCH_CONCURRENCY,
        });
      }
      return true;
    }

    lastSampleStatus = 'unavailable-fallback';
    setSalamanderLoadState({
      status: 'error',
      completed: alreadyCachedNotes,
      total: totalNotes,
      bytesLoaded: loadedNotes.bytesLoaded,
      error: lastSampleFailureReason ?? 'Failed to download Salamander piano samples',
    });
    return false;
  })();

  try {
    return await starterPreparePromise;
  } finally {
    starterPreparePromise = null;
  }
}

function pickBalancedLayerSample(
  bank: SalamanderSfzBank,
  region: SalamanderNoteRegion,
): string {
  if (getCachedDecodedPcm(region.sample)) return region.sample;
  const anchorRegions = bank.notesByAnchor.get(region.pitchKeycenter);
  if (!anchorRegions || anchorRegions.length === 0) return region.sample;

  let bestLayer: number = region.velocityLayer;
  let bestDist = Infinity;
  for (const tier of BALANCED_VELOCITY_LAYERS) {
    const d = Math.abs(tier - region.velocityLayer);
    if (d < bestDist) {
      bestDist = d;
      bestLayer = tier;
    }
  }
  const match = anchorRegions.find((r) => r.velocityLayer === bestLayer);
  return match?.sample ?? region.sample;
}

/**
 * Pre-fetches and decodes the SFZ velocity layers, release resonances (`harm*`),
 * and hammer noises (`rel*`) required by a MIDI song, prioritizing note attack
 * samples in chronological order and using a 4-tier dynamic palette for dense songs
 * so multi-gigabyte redundant downloads are avoided without losing piano dynamics.
 */
export async function prepareSalamanderSamplesForNotes(
  notes: ReadonlyArray<AudioPlayableNote>,
  basePath = getDefaultSalamanderBasePath(),
  options?: SalamanderPrepareOptions,
): Promise<boolean> {
  if (options?.signal?.aborted) {
    throw new DOMException('Sample loading canceled', 'AbortError');
  }
  if (typeof fetch !== 'function' || typeof window === 'undefined') {
    lastSampleStatus = 'unavailable-fallback';
    lastSampleFailureReason = 'Browser fetch/window API unavailable in current runtime';
    return false;
  }

  const bank = await ensureSalamanderSfzBank(basePath);
  const quantizeThreshold =
    options?.quantizeVelocityThreshold ?? DEFAULT_QUANTIZE_ATTACK_THRESHOLD;
  const includePedalSamples = options?.includePedalSamples ?? true;

  const exactAttackRegions: SalamanderNoteRegion[] = [];
  const exactAttackSet = new Set<string>();
  const releaseSet = new Set<string>();
  const releaseSamples: string[] = [];

  const sortedNotes = [...notes].sort((a, b) => a.time - b.time);

  for (const note of sortedNotes) {
    const vel =
      note.expressionGain !== undefined
        ? clamp(note.velocity * note.expressionGain, 0.015, 1)
        : clamp(note.velocity, 0.015, 1);
    const noteRegion = resolveSalamanderNoteRegion(bank, note.midi, vel);
    if (noteRegion && !exactAttackSet.has(noteRegion.sample)) {
      exactAttackSet.add(noteRegion.sample);
      exactAttackRegions.push(noteRegion);
    }

    const holdSec = note.audioDuration ?? note.duration;
    const softPedal = clamp(note.softPedal ?? 0, 0, 1);
    for (const rel of resolveSalamanderReleaseRegions(bank, note.midi, vel)) {
      if (rel.kind === 'release-resonance' && (holdSec < 0.085 || note.midi >= 89)) {
        continue;
      }
      // Match triggerReleaseLayers audibility threshold so we don't download silent release WAVs
      const rtDecayGain = Math.pow(10, -(rel.rtDecayDbPerSec * Math.max(0, holdSec)) / 20);
      if (rtDecayGain < 0.01) continue;
      const velGain = computeSalamanderVelocityGain(vel, rel.ampVeltrack, softPedal);
      const scale =
        rel.kind === 'hammer-noise'
          ? DEFAULT_SALAMANDER_CONFIG.hammerReleaseGainScale
          : DEFAULT_SALAMANDER_CONFIG.resonanceReleaseGainScale;
      const layerGain =
        DEFAULT_SALAMANDER_CONFIG.nominalVoiceGain *
        dbToGain(rel.volumeDb) *
        velGain *
        rtDecayGain *
        scale;
      if (layerGain < 0.0006) continue;

      if (!releaseSet.has(rel.sample)) {
        releaseSet.add(rel.sample);
        releaseSamples.push(rel.sample);
      }
    }
  }

  if (includePedalSamples) {
    for (const p of bank.pedalRegions) {
      if (!releaseSet.has(p.sample)) {
        releaseSet.add(p.sample);
        releaseSamples.push(p.sample);
      }
    }
  }

  const uncachedExactCount = exactAttackRegions.reduce(
    (cnt, r) => (getCachedDecodedPcm(r.sample) ? cnt : cnt + 1),
    0,
  );
  const shouldQuantize = uncachedExactCount > quantizeThreshold;

  const attackSet = new Set<string>();
  const attackSamples: string[] = [];
  for (const region of exactAttackRegions) {
    const chosenSample = shouldQuantize ? pickBalancedLayerSample(bank, region) : region.sample;
    if (!attackSet.has(chosenSample)) {
      attackSet.add(chosenSample);
      attackSamples.push(chosenSample);
    }
  }

  const orderedSamples = [...attackSamples, ...releaseSamples];
  const missing = orderedSamples.filter((s) => !getCachedDecodedPcm(s));
  const cachedCount = orderedSamples.length - missing.length;
  if (missing.length === 0) {
    options?.onProgress?.(orderedSamples.length, orderedSamples.length, {
      completed: orderedSamples.length,
      total: orderedSamples.length,
      cachedCount,
      fetchedCount: 0,
      bytesLoaded: 0,
    });
    lastSampleStatus = 'ready';
    lastSampleFailureReason = null;
    return true;
  }

  await fetchAndDecodeBatch(missing, basePath, {
    concurrency: EXPORT_FETCH_CONCURRENCY,
    cachedCount,
    signal: options?.signal,
    onProgress: options?.onProgress,
  });
  if (hasAnyDecodedNoteSamples()) {
    lastSampleStatus = 'ready';
    lastSampleFailureReason = null;
    return true;
  }

  lastSampleStatus = 'unavailable-fallback';
  return false;
}

export function preloadSalamanderSamples(basePath = getDefaultSalamanderBasePath()): void {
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

function approxLayerRmsScale(layer: number): number {
  const norm = clamp((layer - 1) / 15, 0, 1);
  return 0.14 + 0.86 * Math.pow(norm, 1.25);
}

export function computeSalamanderVelocityGain(
  velocity01: number,
  veltrackPct: number,
  softPedal = 0,
): number {
  const veltrack = clamp(veltrackPct / 100, 0, 1);
  const v = clamp(velocity01 * (1 - 0.20 * softPedal), 0.015, 1);
  return (1 - veltrack) + veltrack * v;
}

/**
 * High-fidelity 48 kHz 24-bit Yamaha C5 Salamander Grand Piano driven directly
 * by `SalamanderGrandPianoV3Retuned.sfz`, with clean gain staging, transparent
 * peak protection, mechanical keybed-thud filtering, and independently bypassable
 * processing stages + raw WAV playback diagnostic mode.
 */
export class SalamanderGrandInstrument {
  private config: SalamanderConfig;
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
  private readonly releaseBusFilters = new Map<
    GainNode,
    { hammer?: BiquadFilterNode; resonance?: BiquadFilterNode }
  >();
  private readonly offlineVoiceFilters = new Map<GainNode, Map<number, BiquadFilterNode | null>>();
  private readonly activeVoices: ActiveVoice[] = [];
  private readonly activeResonanceVoices: ActiveReleaseVoice[] = [];
  private readonly heldLiveVoices = new Map<number, ActiveVoice>();
  private readonly sustainedLiveVoices = new Map<number, ActiveVoice>();
  private peakActiveVoices = 0;
  private exactLayerHits = 0;
  private substitutedLayerHits = 0;
  private sustainDown = false;
  private noteReleaseSec = 0.42;
  private disposed = false;

  private _usingSamples: boolean;
  private _sampleBankStatus: ReferenceGrandSampleStatus;
  private _sampleFallbackReason: string | null;

  get usingSamples(): boolean {
    if (!this._usingSamples) {
      if (hasAnyDecodedNoteSamples()) {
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
      configOverrides?: Partial<SalamanderConfig>;
    },
  ) {
    this.config = resolveSalamanderConfig(options?.configOverrides);
    this.maxPolyphony = Math.max(32, Math.min(256, options?.maxPolyphony ?? 96));
    this.basePath = options?.basePath ?? getDefaultSalamanderBasePath();
    this.sfzBank = getLoadedSalamanderSfzBank(this.basePath);

    const ctx = Tone.getContext();
    const sr = ctx.sampleRate || 48000;
    this._usingSamples = hasAnyDecodedNoteSamples();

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
    this.peakGuard.curve = createTransparentPeakGuardCurve(
      this.config.peakGuardKnee,
      this.config.peakGuardCeiling,
      4097,
    );
    this.peakGuard.oversample = '2x';

    this.postGuardGain = ctx.createGain();
    this.postGuardGain.gain.value = 1.0;

    this.outputGain = new Tone.Gain(1).connect(destination);

    this.wirePeakGuardStage();
    Tone.connect(this.postGuardGain, this.outputGain);
  }

  private wirePeakGuardStage(): void {
    try {
      this.inputBus.disconnect();
      this.peakGuard.disconnect();
    } catch {
      // Ignore disconnect errors during initialization
    }
    if (this.config.bypassPeakGuard || this.config.diagnosticRawBypass) {
      // Bypass WaveShaperNode directly; WaveShaperNode with curve=null outputs silence in standardized-audio-context
      this.inputBus.connect(this.postGuardGain);
    } else {
      this.inputBus.connect(this.peakGuard);
      this.peakGuard.connect(this.postGuardGain);
    }
  }

  getConfig(): Readonly<SalamanderConfig> {
    return this.config;
  }

  updateConfig(overrides: Partial<SalamanderConfig>): void {
    const prevBypass = this.config.bypassPeakGuard;
    const prevRaw = this.config.diagnosticRawBypass;
    const prevKnee = this.config.peakGuardKnee;
    const prevCeil = this.config.peakGuardCeiling;
    this.config = resolveSalamanderConfig({ ...this.config, ...overrides });

    if (prevKnee !== this.config.peakGuardKnee || prevCeil !== this.config.peakGuardCeiling) {
      this.peakGuard.curve = createTransparentPeakGuardCurve(
        this.config.peakGuardKnee,
        this.config.peakGuardCeiling,
        4097,
      );
    }
    if (
      prevBypass !== this.config.bypassPeakGuard ||
      prevRaw !== this.config.diagnosticRawBypass
    ) {
      this.wirePeakGuardStage();
    }
  }

  getDiagnostics(): SalamanderDiagnostics {
    return {
      usingSamples: this.usingSamples,
      sampleBankStatus: this.sampleBankStatus,
      sampleFallbackReason: this.sampleFallbackReason,
      decodedSampleCount: decodedCache.entries.size,
      cachedDecodedBytes: decodedCache.totalBytes,
      activeVoiceCount: this.activeVoices.length,
      activeResonanceVoiceCount: this.activeResonanceVoices.length,
      peakActiveVoices: this.peakActiveVoices,
      maxPolyphony: this.maxPolyphony,
      exactLayerHits: this.exactLayerHits,
      substitutedLayerHits: this.substitutedLayerHits,
      diagnosticRawBypass: this.config.diagnosticRawBypass,
    };
  }

  /**
   * Phase 1 Diagnostic: Plays the raw original Salamander WAV recording directly
   * through an unprocessed `AudioBufferSourceNode -> outputGain` with zero DSP,
   * zero EQ, zero filtering, zero compression, zero resonance, and zero peak guard.
   */
  playRawSample(
    midi: number,
    velocity = 0.55,
    time = Tone.now(),
    preserveOriginalPitch = false,
  ): { sample: string; pitchRatio: number; usedSample: boolean } | null {
    if (this.disposed) return null;
    const ctx = Tone.getContext();
    const clampedMidi = Math.round(clamp(midi, 21, 108));
    const vel = clamp(velocity, 0.015, 1);
    const region = resolveSalamanderNoteRegion(this.sfzBank, clampedMidi, vel);
    if (!region) return null;

    const buffer = this.getOrCreateAudioBuffer(region.sample);
    if (!buffer) return null;

    const pitchRatio = preserveOriginalPitch
      ? 1
      : Math.pow(2, (clampedMidi - region.pitchKeycenter + region.tuneCents / 100) / 12);

    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.playbackRate.value = pitchRatio;
    Tone.connect(src, this.outputGain);
    src.start(time);
    src.stop(time + buffer.duration / pitchRatio);
    if (!ctx.isOffline) {
      src.onended = () => {
        try {
          src.disconnect();
        } catch {
          // Ignore disconnect errors
        }
      };
    }

    return { sample: region.sample, pitchRatio, usedSample: true };
  }

  private getOrCreateAudioBuffer(sample: string): AudioBuffer | null {
    const cachedBuf = this.audioBufferCache.get(sample);
    if (cachedBuf) return cachedBuf;

    const pcm = getCachedDecodedPcm(sample);
    if (!pcm) return null;

    const ctx = Tone.getContext();
    const targetSr = ctx.sampleRate || 48000;
    const pcmSr = pcm.sampleRate || 48000;
    let buf: AudioBuffer;
    try {
      buf = ctx.createBuffer(pcm.channels.length, pcm.length, pcmSr);
      for (let c = 0; c < pcm.channels.length; c++) {
        buf.getChannelData(c).set(pcm.channels[c]!);
      }
    } catch {
      const ratio = pcmSr / targetSr;
      const outLen = Math.max(1, Math.floor(pcm.length / ratio));
      buf = ctx.createBuffer(pcm.channels.length, outLen, targetSr);
      for (let c = 0; c < pcm.channels.length; c++) {
        const src = pcm.channels[c]!;
        const dst = buf.getChannelData(c);
        for (let i = 0; i < outLen; i++) {
          const pos = i * ratio;
          const k = Math.floor(pos);
          const frac = pos - k;
          const s0 = src[k] ?? 0;
          const s1 = src[k + 1] ?? s0;
          dst[i] = s0 + frac * (s1 - s0);
        }
      }
    }
    this.audioBufferCache.set(sample, buf);
    return buf;
  }

  private hasPlayableSample(sample: string): boolean {
    return this.audioBufferCache.has(sample) || decodedCache.entries.has(sample);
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
          ampVeltrack: this.config.ampVeltrack,
          ampegReleaseSec: midi >= 89 ? 5 : 1,
          volumeDb: 0,
        },
        buffer: null,
        layerCompensation: 1,
      };
    }

    const exactBuf = this.getOrCreateAudioBuffer(exact.sample);
    if (exactBuf) {
      this.exactLayerHits++;
      return { region: exact, buffer: exactBuf, layerCompensation: 1 };
    }

    if (!Tone.getContext().isOffline) {
      void fetchAndDecodeSample(exact.sample, this.basePath);
    }

    const anchorLayers = this.sfzBank.notesByAnchor.get(exact.pitchKeycenter) ?? [];
    let bestRegion: SalamanderNoteRegion | null = null;
    let bestDist = Infinity;

    for (const candidate of anchorLayers) {
      if (!this.hasPlayableSample(candidate.sample)) continue;
      const dist = Math.abs(candidate.velocityLayer - exact.velocityLayer);
      if (dist < bestDist) {
        bestDist = dist;
        bestRegion = candidate;
      }
    }

    if (bestRegion) {
      const bestBuffer = this.getOrCreateAudioBuffer(bestRegion.sample);
      if (bestBuffer) {
        this.substitutedLayerHits++;
        const comp = clamp(
          approxLayerRmsScale(exact.velocityLayer) / approxLayerRmsScale(bestRegion.velocityLayer),
          0.35,
          1.40,
        );
        return { region: bestRegion, buffer: bestBuffer, layerCompensation: comp };
      }
    }

    // If this specific anchor is not yet decoded, transpose the nearest already-decoded
    // real Salamander WAV anchor so every note keeps the exact same Yamaha C5 timbre
    let nearestRegion: SalamanderNoteRegion | null = null;
    let nearestPitchDist = Infinity;
    let nearestVelDist = Infinity;
    for (const [anchorMidi, regions] of this.sfzBank.notesByAnchor) {
      const pitchDist = Math.abs(anchorMidi - midi);
      if (pitchDist > nearestPitchDist) continue;
      for (const candidate of regions) {
        if (!this.hasPlayableSample(candidate.sample)) continue;
        const velDist = Math.abs(candidate.velocityLayer - exact.velocityLayer);
        if (pitchDist < nearestPitchDist || (pitchDist === nearestPitchDist && velDist < nearestVelDist)) {
          nearestPitchDist = pitchDist;
          nearestVelDist = velDist;
          nearestRegion = candidate;
        }
      }
    }

    if (nearestRegion) {
      const nearestBuffer = this.getOrCreateAudioBuffer(nearestRegion.sample);
      if (nearestBuffer) {
        this.substitutedLayerHits++;
        const comp = clamp(
          approxLayerRmsScale(exact.velocityLayer) / approxLayerRmsScale(nearestRegion.velocityLayer),
          0.35,
          1.40,
        );
        return { region: nearestRegion, buffer: nearestBuffer, layerCompensation: comp };
      }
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
    this.dampResonanceForMidi(midi, time);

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
      if (!ctx.isOffline && !this.config.diagnosticRawBypass && !this.config.bypassPedalSamples) {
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
    for (const rv of [...this.activeResonanceVoices]) {
      this.disposeResonanceVoice(rv, time);
    }
    this.activeResonanceVoices.length = 0;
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
    for (const rv of [...this.activeResonanceVoices]) {
      this.disposeResonanceVoice(rv, now);
    }
    this.activeResonanceVoices.length = 0;
    this.audioBufferCache.clear();
    this.fallbackBuffers.clear();
    try {
      for (const entry of this.releaseBusFilters.values()) {
        entry.hammer?.disconnect();
        entry.resonance?.disconnect();
      }
      this.releaseBusFilters.clear();
      for (const midiMap of this.offlineVoiceFilters.values()) {
        for (const f of midiMap.values()) {
          f?.disconnect();
        }
      }
      this.offlineVoiceFilters.clear();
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
    if (ampegReleaseSec >= 4.5 || midi >= 89) {
      return clamp(Math.max(this.noteReleaseSec * 4.5, 2.2), 1.5, 5.0);
    }
    const normPitch = clamp((midi - 21) / 67, 0, 1);
    const registerScale = 1.25 - 0.55 * normPitch;
    return clamp(
      this.noteReleaseSec * registerScale * ampegReleaseSec * this.config.damperReleaseScale,
      0.06,
      2.6,
    );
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

    // Gentle highpass on pedal action to prevent sub-80Hz thump accumulation
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 95;
    hp.Q.value = 0.65;

    const g = ctx.createGain();
    g.gain.value = dbToGain(chosen.volumeDb) * 0.55;

    src.connect(hp);
    hp.connect(g);
    g.connect(this.inputBus);
    src.start(atTime);
    src.stop(atTime + Math.min(buffer.duration, 1.5));
    src.onended = () => {
      try {
        src.disconnect();
        hp.disconnect();
        g.disconnect();
      } catch {
        // Ignore cleanup error
      }
    };
  }

  private dampResonanceForMidi(midi: number, atTime: number): void {
    for (let i = this.activeResonanceVoices.length - 1; i >= 0; i--) {
      const rv = this.activeResonanceVoices[i]!;
      if (rv.midi === midi) {
        this.disposeResonanceVoice(rv, atTime + 0.02);
        this.activeResonanceVoices.splice(i, 1);
      }
    }
  }

  private disposeResonanceVoice(rv: ActiveReleaseVoice, atTime: number): void {
    if (rv.disposed) return;
    rv.disposed = true;
    try {
      rv.gain.gain.setTargetAtTime(0.0001, atTime, 0.012);
      rv.source.stop(atTime + 0.04);
    } catch {
      // Already stopped
    }
    if (!Tone.getContext().isOffline) {
      try {
        rv.source.disconnect();
        rv.filter?.disconnect();
        rv.gain.disconnect();
      } catch {
        // Ignore disconnect errors
      }
    }
  }

  private getSharedReleaseFilter(
    ctx: ReturnType<typeof Tone.getContext>,
    targetBus: GainNode,
    kind: 'hammer-noise' | 'release-resonance',
  ): BiquadFilterNode {
    let entry = this.releaseBusFilters.get(targetBus);
    if (!entry) {
      entry = {};
      this.releaseBusFilters.set(targetBus, entry);
    }
    if (kind === 'hammer-noise') {
      if (!entry.hammer) {
        const hp = ctx.createBiquadFilter();
        hp.type = 'highpass';
        hp.frequency.value = 115;
        hp.Q.value = 0.65;
        hp.connect(targetBus);
        entry.hammer = hp;
      }
      return entry.hammer;
    }
    if (!entry.resonance) {
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = 95;
      hp.Q.value = 0.65;
      hp.connect(targetBus);
      entry.resonance = hp;
    }
    return entry.resonance;
  }

  private pruneExpiredResonanceVoicesOffline(atTime: number): void {
    let write = 0;
    for (let i = 0; i < this.activeResonanceVoices.length; i++) {
      const rv = this.activeResonanceVoices[i]!;
      if (!rv.disposed && rv.stoppedAt > atTime) {
        this.activeResonanceVoices[write++] = rv;
      } else {
        rv.disposed = true;
      }
    }
    this.activeResonanceVoices.length = write;
  }

  private pruneExpiredVoicesOffline(atTime: number): void {
    let write = 0;
    for (let i = 0; i < this.activeVoices.length; i++) {
      const v = this.activeVoices[i]!;
      if (!v.disposed && (v.stoppedAt === null || v.stoppedAt > atTime)) {
        this.activeVoices[write++] = v;
      } else {
        v.disposed = true;
      }
    }
    this.activeVoices.length = write;
  }

  private getSharedOfflineVoiceFilter(
    ctx: ReturnType<typeof Tone.getContext>,
    clampedMidi: number,
    targetBus: GainNode,
  ): BiquadFilterNode | null {
    if (this.config.diagnosticRawBypass) return null;
    let busMap = this.offlineVoiceFilters.get(targetBus);
    if (!busMap) {
      busMap = new Map();
      this.offlineVoiceFilters.set(targetBus, busMap);
    }
    const existing = busMap.get(clampedMidi);
    if (existing !== undefined) return existing;

    const filter = this.createVoiceFilter(ctx, clampedMidi);
    if (filter) {
      filter.connect(targetBus);
    }
    busMap.set(clampedMidi, filter);
    return filter;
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
    if (this.config.diagnosticRawBypass) return;
    if (this.config.bypassReleaseSamples && this.config.bypassResonanceSamples) return;

    const releases = resolveSalamanderReleaseRegions(this.sfzBank, midi, velocity01);
    if (releases.length === 0) return;

    const ctx = Tone.getContext();
    if (ctx.isOffline && this.activeResonanceVoices.length > 0) {
      this.pruneExpiredResonanceVoicesOffline(atTime);
    }

    const useSharedFilter = !this.config.bypassKeybedThudFilter;
    for (const rel of releases) {
      if (rel.kind === 'hammer-noise' && this.config.bypassReleaseSamples) continue;
      if (rel.kind === 'release-resonance') {
        if (this.config.bypassResonanceSamples) continue;
        // Skip string resonance release on short staccato notes or undamped treble
        if (holdSec < 0.085 || midi >= 89) continue;
      }

      const buffer = this.getOrCreateAudioBuffer(rel.sample);
      if (!buffer) continue;

      const rtDecayGain = Math.pow(10, -(rel.rtDecayDbPerSec * Math.max(0, holdSec)) / 20);
      if (rtDecayGain < 0.01) continue;

      const velGain = computeSalamanderVelocityGain(velocity01, rel.ampVeltrack, softPedal);
      const scale =
        rel.kind === 'hammer-noise'
          ? this.config.hammerReleaseGainScale
          : this.config.resonanceReleaseGainScale;
      const layerGain =
        this.config.nominalVoiceGain * dbToGain(rel.volumeDb) * velGain * rtDecayGain * scale;
      if (layerGain < 0.0006) continue;

      if (rel.kind === 'release-resonance') {
        while (this.activeResonanceVoices.length >= this.config.maxResonanceVoices) {
          const oldest = this.activeResonanceVoices.shift();
          if (oldest) this.disposeResonanceVoice(oldest, atTime);
        }
      }

      const src = ctx.createBufferSource();
      src.buffer = buffer;
      if (rel.pitchKeytrack !== 0) {
        src.playbackRate.value = Math.pow(2, (midi - rel.pitchKeycenter) / 12);
      }

      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, atTime);
      g.gain.linearRampToValueAtTime(layerGain, atTime + 0.004);

      src.connect(g);
      if (useSharedFilter) {
        g.connect(this.getSharedReleaseFilter(ctx, targetBus, rel.kind));
      } else {
        g.connect(targetBus);
      }

      const dur = Math.min(
        buffer.duration / src.playbackRate.value,
        rel.kind === 'hammer-noise' ? 0.35 : 2.2,
      );
      const stoppedAt = atTime + dur;
      src.start(atTime);
      src.stop(stoppedAt);

      if (rel.kind === 'release-resonance') {
        const rv: ActiveReleaseVoice = {
          midi,
          stoppedAt,
          source: src,
          filter: null,
          gain: g,
          disposed: false,
        };
        this.activeResonanceVoices.push(rv);
        if (!ctx.isOffline) {
          src.onended = () => {
            const idx = this.activeResonanceVoices.indexOf(rv);
            if (idx >= 0) this.activeResonanceVoices.splice(idx, 1);
            rv.disposed = true;
            try {
              src.disconnect();
              g.disconnect();
            } catch {
              // Ignore cleanup errors
            }
          };
        }
      } else if (!ctx.isOffline) {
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

  private createVoiceFilter(
    ctx: ReturnType<typeof Tone.getContext>,
    clampedMidi: number,
  ): BiquadFilterNode | null {
    if (this.config.diagnosticRawBypass) return null;

    // Subtle mechanical keybed-thud removal on upper treble (fundamentals >= 740 Hz)
    if (!this.config.bypassKeybedThudFilter && clampedMidi >= 78) {
      const f0 = midiToFrequency(clampedMidi);
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = clamp(f0 * 0.14, 65, 155);
      hp.Q.value = 0.65;
      return hp;
    }

    // Subtle low-mid dip on bass keys (<= A2) preserves deep fundamentals while reducing chord mud
    if (
      !this.config.bypassRegisterBalance &&
      clampedMidi <= 45 &&
      Math.abs(this.config.bassBalanceDb) > 0.05
    ) {
      const f0 = midiToFrequency(clampedMidi);
      const eq = ctx.createBiquadFilter();
      eq.type = 'peaking';
      eq.frequency.value = clamp(f0 * 2.1, 100, 195);
      eq.Q.value = 0.75;
      eq.gain.value = this.config.bassBalanceDb;
      return eq;
    }

    return null;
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

    if (ctx.isOffline && this.activeVoices.length > 0) {
      this.pruneExpiredVoicesOffline(startTime);
    }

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

    const isRaw = this.config.diagnosticRawBypass;
    const concurrent = this.countConcurrentActiveVoices(startTime);
    const excess = Math.max(0, concurrent - 5);
    const headroom =
      isRaw || this.config.bypassPolyHeadroom
        ? 1.0
        : 1 / Math.pow(1 + excess * this.config.polyHeadroomStrength, 0.45);

    const sfzVelGain =
      isRaw || this.config.bypassVelocityCurve
        ? 1.0
        : computeSalamanderVelocityGain(vel, this.config.ampVeltrack, softPedal);

    const registerTrim =
      isRaw || this.config.bypassRegisterBalance
        ? 1.0
        : clampedMidi < 45
          ? 1 - 0.10 * ((45 - clampedMidi) / 24)
          : 1.0;

    const baseGain = isRaw ? 1.0 : this.config.nominalVoiceGain;
    const peakGain = clamp(
      baseGain * dbToGain(region.volumeDb) * sfzVelGain * layerCompensation * registerTrim * headroom,
      0.01,
      1.1,
    );

    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.playbackRate.value = pitchRatio;

    const gain = ctx.createGain();
    const effectiveHold = durationSec !== null ? Math.max(0.035, durationSec) : null;

    if (isRaw || this.config.bypassEnvelopes) {
      gain.gain.value = peakGain;
    } else {
      const attackRamp =
        effectiveHold !== null ? Math.min(0.0004, effectiveHold * 0.25) : 0.0004;
      gain.gain.value = 0.0001;
      gain.gain.setValueAtTime(0.0001, startTime);
      gain.gain.linearRampToValueAtTime(peakGain, startTime + attackRamp);
    }

    let panner: StereoPannerNode | null = null;
    if (!isRaw && expr?.panOffset !== undefined) {
      const pan = clamp(expr.panOffset * 0.75, -0.35, 0.35);
      if (Math.abs(pan) > 0.001) {
        panner = ctx.createStereoPanner();
        panner.pan.value = pan;
      }
    }

    const targetBus =
      !isRaw && expr?.trackIndex !== undefined
        ? (this.trackBuses.get(expr.trackIndex) ?? this.inputBus)
        : this.inputBus;

    let filter: BiquadFilterNode | null = null;
    if (ctx.isOffline && !panner) {
      const sharedFilter = this.getSharedOfflineVoiceFilter(ctx, clampedMidi, targetBus);
      source.connect(gain);
      gain.connect(sharedFilter ?? targetBus);
    } else {
      filter = this.createVoiceFilter(ctx, clampedMidi);
      if (filter) {
        source.connect(filter);
        filter.connect(gain);
      } else {
        source.connect(gain);
      }
      if (panner) {
        gain.connect(panner);
        panner.connect(targetBus);
      } else {
        gain.connect(targetBus);
      }
    }

    const maxPlaySec = buffer.duration / pitchRatio;
    const voice: ActiveVoice = {
      midi: clampedMidi,
      velocity: vel,
      startedAt: startTime,
      releaseScheduledAt: null,
      stoppedAt: startTime + maxPlaySec,
      peakGain,
      holdBaseSec: effectiveHold ?? 0.5,
      ampegReleaseSec: region.ampegReleaseSec,
      releaseTriggered: false,
      source,
      filter,
      gain,
      panner,
      disposed: false,
    };

    if (effectiveHold !== null && !isRaw && !this.config.bypassEnvelopes) {
      const damperSec =
        this.computeDamperReleaseSec(clampedMidi, region.ampegReleaseSec) * releaseScale;
      const releaseAt = Math.max(startTime + 0.002, startTime + effectiveHold);
      const stopAt = Math.min(startTime + maxPlaySec, releaseAt + damperSec + 0.015);

      voice.releaseScheduledAt = releaseAt;
      voice.stoppedAt = stopAt;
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
      const stopTime = atTime + releaseSec + 0.014;
      voice.stoppedAt = stopTime;
      voice.source.stop(stopTime);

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
      voice.filter?.disconnect();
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
      voice.filter?.disconnect();
      voice.gain.disconnect();
      voice.panner?.disconnect();
    } catch {
      // Ignore disconnect errors
    }
  }
}

export { DEFAULT_SALAMANDER_CONFIG };
