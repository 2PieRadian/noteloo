import {
  buildTrackGainAutomation,
  type AudioEngineConfig,
  type AudioPlayableNote,
  type ParsedMidi,
  type TrackGainPoint,
} from '@noteloo/shared';
import * as Tone from 'tone';
import { getReferenceGrandFallbackBank } from './referenceGrand.js';
import {
  applyBiquadInPlace,
  clamp,
  getCachedRoomReverbIr,
  makeHighpassCoeffs,
  makeHighShelfCoeffs,
  makeLowpassCoeffs,
  makeLowShelfCoeffs,
  makePeakingCoeffs,
  midiToFrequency,
  transparentPeakGuard,
  type BiquadCoeffs,
} from './referenceGrandDsp.js';
import {
  resolveSalamanderConfig,
  type SalamanderConfig,
} from './salamanderConfig.js';
import {
  getDefaultSalamanderBasePath,
  computeSalamanderVelocityGain,
  getCachedSalamanderDecodedPcm,
  getLoadedSalamanderSfzBank,
  hasAnyDecodedSalamanderNoteSamples,
  type SalamanderDecodedPcm,
} from './salamanderGrand.js';
import {
  SALAMANDER_STARTER_LAYER,
  resolveSalamanderNoteRegion,
  resolveSalamanderReleaseRegions,
  type SalamanderNoteRegion,
  type SalamanderSfzBank,
} from './salamanderSfz.js';

export interface SalamanderOfflineRenderOptions {
  sampleBasePath?: string;
  maxPolyphony?: number;
  salamanderOverrides?: Partial<SalamanderConfig>;
  signal?: AbortSignal;
  onMixProgress?: (fraction: number, renderedNotes: number, totalNotes: number) => void;
  onReverbProgress?: (fraction: number, currentSec: number, totalSec: number) => void;
}

export interface SalamanderOfflineRenderResult {
  audioBuffer: AudioBuffer;
  usedStudioSamples: boolean;
  mixMs: number;
  reverbMs: number;
  noteCount: number;
}

function nowMs(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

function dbToGain(db: number): number {
  return Math.pow(10, db / 20);
}

function approxLayerRmsScale(layer: number): number {
  const norm = clamp((layer - 1) / 15, 0, 1);
  return 0.14 + 0.86 * Math.pow(norm, 1.25);
}

/**
 * Cooperative event-loop yield that avoids both the 4ms nested setTimeout clamp
 * and Chrome's 1000ms background-tab timer throttle.
 */
export function yieldCooperative(): Promise<void> {
  if (typeof MessageChannel !== 'undefined') {
    return new Promise<void>((resolve) => {
      const ch = new MessageChannel();
      ch.port1.onmessage = () => {
        ch.port1.onmessage = null;
        ch.port1.close();
        ch.port2.close();
        resolve();
      };
      ch.port2.postMessage(0);
    });
  }
  return new Promise<void>((resolve) => setTimeout(resolve, 0));
}

function createStereoAudioBuffer(
  left: Float32Array,
  right: Float32Array,
  sampleRate: number,
): AudioBuffer {
  const length = left.length;
  if (typeof AudioBuffer !== 'undefined') {
    try {
      const buf = new AudioBuffer({ numberOfChannels: 2, length, sampleRate });
      buf.getChannelData(0).set(left);
      buf.getChannelData(1).set(right);
      return buf;
    } catch {
      // Fall through to context.createBuffer
    }
  }
  try {
    const ctx = Tone.getContext();
    const buf = ctx.createBuffer(2, length, sampleRate);
    buf.getChannelData(0).set(left);
    buf.getChannelData(1).set(right);
    return buf;
  } catch {
    // Minimal AudioBuffer-compatible object for pure Node.js unit test environments
    const channels = [left, right];
    return {
      sampleRate,
      length,
      duration: length / sampleRate,
      numberOfChannels: 2,
      getChannelData(c: number): Float32Array {
        return channels[c] ?? channels[0]!;
      },
      copyFromChannel(dest: Float32Array, channelNumber: number, startInChannel = 0): void {
        const src = channels[channelNumber] ?? channels[0]!;
        dest.set(src.subarray(startInChannel, startInChannel + dest.length));
      },
      copyToChannel(source: Float32Array, channelNumber: number, startInChannel = 0): void {
        const dst = channels[channelNumber] ?? channels[0]!;
        dst.set(source, startInChannel);
      },
    } as unknown as AudioBuffer;
  }
}

function computeDamperReleaseSec(
  midi: number,
  ampegReleaseSec: number,
  noteReleaseSec: number,
  damperReleaseScale: number,
): number {
  if (ampegReleaseSec >= 4.5 || midi >= 89) {
    return clamp(Math.max(noteReleaseSec * 4.5, 2.2), 1.5, 5.0);
  }
  const normPitch = clamp((midi - 21) / 67, 0, 1);
  const registerScale = 1.25 - 0.55 * normPitch;
  return clamp(
    noteReleaseSec * registerScale * ampegReleaseSec * damperReleaseScale,
    0.06,
    2.6,
  );
}

interface ResolvedDirectSample {
  region: SalamanderNoteRegion;
  pcm: SalamanderDecodedPcm | null;
  layerCompensation: number;
}

function resolveDirectPlayableSample(
  bank: SalamanderSfzBank,
  midi: number,
  velocity01: number,
  cfg: SalamanderConfig,
  regionCache: Map<string, ResolvedDirectSample>,
): ResolvedDirectSample {
  const exact = resolveSalamanderNoteRegion(bank, midi, velocity01);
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
        ampVeltrack: cfg.ampVeltrack,
        ampegReleaseSec: midi >= 89 ? 5 : 1,
        volumeDb: 0,
      },
      pcm: null,
      layerCompensation: 1,
    };
  }

  const cacheKey = `${exact.sample}`;
  const memo = regionCache.get(cacheKey);
  if (memo) return memo;

  const exactPcm = getCachedSalamanderDecodedPcm(exact.sample);
  if (exactPcm) {
    const res: ResolvedDirectSample = { region: exact, pcm: exactPcm, layerCompensation: 1 };
    regionCache.set(cacheKey, res);
    return res;
  }

  const anchorLayers = bank.notesByAnchor.get(exact.pitchKeycenter) ?? [];
  let bestRegion: SalamanderNoteRegion | null = null;
  let bestPcm: SalamanderDecodedPcm | null = null;
  let bestDist = Infinity;

  for (const candidate of anchorLayers) {
    const pcm = getCachedSalamanderDecodedPcm(candidate.sample);
    if (!pcm) continue;
    const dist = Math.abs(candidate.velocityLayer - exact.velocityLayer);
    if (dist < bestDist) {
      bestDist = dist;
      bestRegion = candidate;
      bestPcm = pcm;
    }
  }

  if (bestRegion && bestPcm) {
    const comp = clamp(
      approxLayerRmsScale(exact.velocityLayer) / approxLayerRmsScale(bestRegion.velocityLayer),
      0.35,
      1.40,
    );
    const res: ResolvedDirectSample = { region: bestRegion, pcm: bestPcm, layerCompensation: comp };
    regionCache.set(cacheKey, res);
    return res;
  }

  let nearestRegion: SalamanderNoteRegion | null = null;
  let nearestPcm: SalamanderDecodedPcm | null = null;
  let nearestPitchDist = Infinity;
  let nearestVelDist = Infinity;
  for (const [anchorMidi, regions] of bank.notesByAnchor) {
    const pitchDist = Math.abs(anchorMidi - midi);
    if (pitchDist > nearestPitchDist) continue;
    for (const candidate of regions) {
      const pcm = getCachedSalamanderDecodedPcm(candidate.sample);
      if (!pcm) continue;
      const velDist = Math.abs(candidate.velocityLayer - exact.velocityLayer);
      if (pitchDist < nearestPitchDist || (pitchDist === nearestPitchDist && velDist < nearestVelDist)) {
        nearestPitchDist = pitchDist;
        nearestVelDist = velDist;
        nearestRegion = candidate;
        nearestPcm = pcm;
      }
    }
  }

  if (nearestRegion && nearestPcm) {
    const comp = clamp(
      approxLayerRmsScale(exact.velocityLayer) / approxLayerRmsScale(nearestRegion.velocityLayer),
      0.35,
      1.40,
    );
    const res: ResolvedDirectSample = {
      region: nearestRegion,
      pcm: nearestPcm,
      layerCompensation: comp,
    };
    regionCache.set(cacheKey, res);
    return res;
  }

  const res: ResolvedDirectSample = { region: exact, pcm: null, layerCompensation: 1 };
  regionCache.set(cacheKey, res);
  return res;
}

function applyTrackGainCurve(
  left: Float32Array,
  right: Float32Array,
  points: ReadonlyArray<TrackGainPoint>,
  startTimeOffset: number,
  playbackRate: number,
  sampleRate: number,
): void {
  const totalFrames = left.length;
  if (points.length === 0 || totalFrames === 0) return;

  // Build piecewise-linear ramp segments identical to SalamanderGrandInstrument.setTrackGainSchedule
  let activeGain = points[0]?.gain ?? 1;
  for (const pt of points) {
    const rel = (pt.time - startTimeOffset) / playbackRate;
    if (rel <= 0) activeGain = pt.gain;
    else break;
  }

  const keyframes: Array<{ sample: number; gain: number }> = [{ sample: 0, gain: activeGain }];
  let prevTime = 0;
  for (const pt of points) {
    const rel = (pt.time - startTimeOffset) / playbackRate;
    if (rel <= 0) continue;
    if (rel - prevTime > 0.25) {
      const holdSample = Math.min(totalFrames, Math.max(0, Math.round((rel - 0.015) * sampleRate)));
      keyframes.push({ sample: holdSample, gain: activeGain });
    }
    const targetSample = Math.min(totalFrames, Math.round(rel * sampleRate));
    keyframes.push({ sample: targetSample, gain: pt.gain });
    activeGain = pt.gain;
    prevTime = rel;
  }

  let segStart = 0;
  let segGainStart = keyframes[0]!.gain;
  for (let k = 1; k < keyframes.length; k++) {
    const segEnd = keyframes[k]!.sample;
    const segGainEnd = keyframes[k]!.gain;
    if (segEnd > segStart) {
      const span = segEnd - segStart;
      if (Math.abs(segGainEnd - segGainStart) < 1e-6) {
        if (Math.abs(segGainStart - 1) > 1e-6) {
          for (let i = segStart; i < segEnd; i++) {
            left[i]! *= segGainStart;
            right[i]! *= segGainStart;
          }
        }
      } else {
        const step = (segGainEnd - segGainStart) / span;
        let g = segGainStart;
        for (let i = segStart; i < segEnd; i++) {
          left[i]! *= g;
          right[i]! *= g;
          g += step;
        }
      }
      segStart = segEnd;
    }
    segGainStart = segGainEnd;
  }

  if (segStart < totalFrames && Math.abs(segGainStart - 1) > 1e-6) {
    for (let i = segStart; i < totalFrames; i++) {
      left[i]! *= segGainStart;
      right[i]! *= segGainStart;
    }
  }
}

function applyBiquadRangeInPlace(
  samples: Float32Array,
  startIdx: number,
  endIdx: number,
  c: BiquadCoeffs,
): void {
  const from = Math.max(0, startIdx);
  const to = Math.min(samples.length, endIdx);
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  const { b0, b1, b2, a1, a2 } = c;
  for (let i = from; i < to; i++) {
    const x = samples[i]!;
    const y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1;
    x1 = x;
    y2 = y1;
    y1 = y;
    samples[i] = y;
  }
}

/**
 * Runs a single-source Web Audio OfflineAudioContext solely for the room ConvolverNode
 * (2 nodes total instead of thousands of per-note nodes), with suspend() checkpoints
 * for live progress and cancellation on longer tracks.
 */
async function renderRoomReverbPass(
  wetInL: Float32Array,
  wetInR: Float32Array,
  sampleRate: number,
  decaySec: number,
  preDelaySec: number,
  signal?: AbortSignal,
  onProgress?: (fraction: number, currentSec: number, totalSec: number) => void,
): Promise<{ left: Float32Array; right: Float32Array } | null> {
  const OfflineCtxCtor =
    typeof OfflineAudioContext !== 'undefined'
      ? OfflineAudioContext
      : (globalThis as unknown as { webkitOfflineAudioContext?: typeof OfflineAudioContext })
          .webkitOfflineAudioContext;

  if (!OfflineCtxCtor) {
    return null;
  }

  const totalFrames = wetInL.length;
  const totalSec = totalFrames / sampleRate;
  const offlineCtx = new OfflineCtxCtor(2, totalFrames, sampleRate);

  const srcBuf = offlineCtx.createBuffer(2, totalFrames, sampleRate);
  srcBuf.getChannelData(0).set(wetInL);
  srcBuf.getChannelData(1).set(wetInR);

  const ir = getCachedRoomReverbIr(sampleRate, decaySec, preDelaySec);
  const irBuf = offlineCtx.createBuffer(2, ir.left.length, sampleRate);
  irBuf.getChannelData(0).set(ir.left);
  irBuf.getChannelData(1).set(ir.right);

  const src = offlineCtx.createBufferSource();
  src.buffer = srcBuf;

  const convolver = offlineCtx.createConvolver();
  convolver.normalize = true;
  convolver.buffer = irBuf;

  src.connect(convolver);
  convolver.connect(offlineCtx.destination);
  src.start(0);

  onProgress?.(0, 0, totalSec);

  // Schedule suspend checkpoints every ~15s on longer pieces for live progress + cancel support
  let aborted = false;
  const stepSec = Math.max(12, totalSec / 8);
  const canSuspend = typeof offlineCtx.suspend === 'function' && totalSec > 18;
  if (canSuspend) {
    const scheduleNext = (t: number): void => {
      if (t >= totalSec - 0.5) return;
      offlineCtx
        .suspend(t)
        .then(() => {
          if (signal?.aborted) {
            aborted = true;
            // Resume quickly so startRendering settles cleanly, then we throw AbortError
            return offlineCtx.resume();
          }
          onProgress?.(Math.min(0.95, t / totalSec), t, totalSec);
          scheduleNext(t + stepSec);
          return offlineCtx.resume();
        })
        .catch(() => {
          // Ignore if context already completed
        });
    };
    scheduleNext(stepSec);
  }

  const rendered = await offlineCtx.startRendering();
  if (aborted || signal?.aborted) {
    throw new DOMException('Conversion canceled', 'AbortError');
  }
  onProgress?.(1, totalSec, totalSec);
  return {
    left: rendered.getChannelData(0),
    right: rendered.getChannelData(1),
  };
}

interface TrackMixBus {
  left: Float32Array;
  right: Float32Array;
  curve: ReadonlyArray<TrackGainPoint>;
  hammerL: Float32Array | null;
  hammerR: Float32Array | null;
  hammerMin: number;
  hammerMax: number;
  resL: Float32Array | null;
  resR: Float32Array | null;
  resMin: number;
  resMax: number;
}

/**
 * High-speed, zero-node-overhead pure-JS Float32 offline mixer for the Salamander
 * 48 kHz 24-bit Yamaha C5 Grand Piano. Preserves the exact gain staging, two-stage
 * acoustic damper curve, register balance, keybed-thud filtering, release layers,
 * CC 7/11 track gain automation, EQ shelves, parallel damped room ambience, and
 * transparent peak guard of `SalamanderGrandInstrument` while running 50x–150x faster
 * than scheduling thousands of Web Audio nodes in a single OfflineAudioContext.
 */
export async function renderSalamanderOfflineDirect(
  midi: ParsedMidi,
  audibleNotes: ReadonlyArray<AudioPlayableNote>,
  config: AudioEngineConfig,
  startTime: number,
  renderDuration: number,
  sampleRate: number,
  playbackRate: number,
  options?: SalamanderOfflineRenderOptions,
): Promise<SalamanderOfflineRenderResult> {
  if (options?.signal?.aborted) {
    throw new DOMException('Conversion canceled', 'AbortError');
  }

  const mixStart = nowMs();
  const cfg = resolveSalamanderConfig(options?.salamanderOverrides);
  const basePath = options?.sampleBasePath ?? getDefaultSalamanderBasePath();
  const bank = getLoadedSalamanderSfzBank(basePath);
  const maxPolyphony = Math.max(32, Math.min(256, options?.maxPolyphony ?? 192));
  const noteReleaseSec = clamp(config.noteRelease ?? 0.38, 0.05, 3.0);
  const isRaw = cfg.diagnosticRawBypass;

  const totalFrames = Math.max(1, Math.round(renderDuration * sampleRate));
  const dryL = new Float32Array(totalFrames);
  const dryR = new Float32Array(totalFrames);

  // Lazy main-bus release accumulators
  let mainHammerL: Float32Array | null = null;
  let mainHammerR: Float32Array | null = null;
  let mainHammerMin = totalFrames;
  let mainHammerMax = 0;

  let mainResL: Float32Array | null = null;
  let mainResR: Float32Array | null = null;
  let mainResMin = totalFrames;
  let mainResMax = 0;

  // Per-track buses ONLY for tracks that actually have non-unity CC7/CC11 automation
  const trackBuses = new Map<number, TrackMixBus>();
  if (!isRaw) {
    for (const tr of midi.tracks) {
      const curve = buildTrackGainAutomation(tr, midi.tracks);
      if (curve.length > 1 || (curve[0] && Math.abs(curve[0].gain - 1) > 1e-4)) {
        trackBuses.set(tr.index, {
          left: new Float32Array(totalFrames),
          right: new Float32Array(totalFrames),
          curve,
          hammerL: null,
          hammerR: null,
          hammerMin: totalFrames,
          hammerMax: 0,
          resL: null,
          resR: null,
          resMin: totalFrames,
          resMax: 0,
        });
      }
    }
  }

  const usedStudioSamples = hasAnyDecodedSalamanderNoteSamples();
  let fallbackBank: Map<number, Float32Array> | null = null;
  let fallbackAnchors: number[] | null = null;
  const getFallback = (midiNote: number): { mono: Float32Array; anchorMidi: number } | null => {
    if (!fallbackBank) {
      fallbackBank = getReferenceGrandFallbackBank(sampleRate);
      fallbackAnchors = Array.from(fallbackBank.keys());
    }
    if (!fallbackAnchors || fallbackAnchors.length === 0) return null;
    let bestAnchor = fallbackAnchors[0]!;
    let bestDist = Math.abs(bestAnchor - midiNote);
    for (let i = 1; i < fallbackAnchors.length; i++) {
      const a = fallbackAnchors[i]!;
      const d = Math.abs(a - midiNote);
      if (d < bestDist) {
        bestDist = d;
        bestAnchor = a;
      }
    }
    const mono = fallbackBank.get(bestAnchor);
    return mono ? { mono, anchorMidi: bestAnchor } : null;
  };

  // Precompute per-MIDI biquad filter coefficients (bass peaking <= 45, treble keybed-thud HP >= 78)
  const voiceFilterByMidi = new Map<number, BiquadCoeffs>();
  if (!isRaw) {
    for (let m = 21; m <= 108; m++) {
      if (!cfg.bypassKeybedThudFilter && m >= 78) {
        const f0 = midiToFrequency(m);
        voiceFilterByMidi.set(m, makeHighpassCoeffs(sampleRate, clamp(f0 * 0.14, 65, 155), 0.65));
      } else if (!cfg.bypassRegisterBalance && m <= 45 && Math.abs(cfg.bassBalanceDb) > 0.05) {
        const f0 = midiToFrequency(m);
        voiceFilterByMidi.set(
          m,
          makePeakingCoeffs(sampleRate, clamp(f0 * 2.1, 100, 195), cfg.bassBalanceDb, 0.75),
        );
      }
    }
  }

  // Reusable scratch buffers for voices that need per-key biquad filtering
  let scratchCap = Math.min(totalFrames, sampleRate * 8);
  let scratchL = new Float32Array(scratchCap);
  let scratchR = new Float32Array(scratchCap);
  const ensureScratch = (needed: number): void => {
    if (needed <= scratchCap) return;
    scratchCap = Math.max(needed, scratchCap * 2);
    scratchL = new Float32Array(scratchCap);
    scratchR = new Float32Array(scratchCap);
  };

  const regionCache = new Map<string, ResolvedDirectSample>();

  // Track active voices & resonance voices for polyphony headroom & maxResonanceVoices
  const activeVoices: Array<{ releaseAt: number; stoppedAt: number }> = [];
  const activeResonances: Array<{ stoppedAt: number }> = [];

  const totalNotes = audibleNotes.length;
  options?.onMixProgress?.(0, 0, totalNotes);

  let lastYieldAt = nowMs();

  for (let ni = 0; ni < totalNotes; ni++) {
    // Yield cooperatively every ~16ms for 60fps UI updates and instant cancel responsiveness
    if ((ni & 15) === 15) {
      if (options?.signal?.aborted) {
        throw new DOMException('Conversion canceled', 'AbortError');
      }
      const tNow = nowMs();
      if (tNow - lastYieldAt >= 18) {
        options?.onMixProgress?.(ni / Math.max(1, totalNotes), ni, totalNotes);
        await yieldCooperative();
        lastYieldAt = nowMs();
      }
    }

    const note = audibleNotes[ni]!;
    const effectiveDur = note.audioDuration ?? note.duration;
    const noteEnd = note.time + effectiveDur;
    const relSongTime = Math.max(0, note.time - startTime);
    const relAudioTime = relSongTime / playbackRate;
    if (relAudioTime >= renderDuration) continue;

    const remainingSongDur = note.time < startTime ? noteEnd - startTime : effectiveDur;
    const durAudio = Math.max(
      0.04,
      Math.min(remainingSongDur / playbackRate, renderDuration - relAudioTime),
    );

    const clampedMidi = Math.round(clamp(note.midi, 21, 108));
    const vel = clamp(note.velocity, 0.015, 1);
    const softPedal = clamp(note.softPedal ?? 0, 0, 1);
    const releaseScale = clamp(note.pedalReleaseScale ?? 1, 0.5, 4.5);

    // Prune expired voices & count concurrent voices
    let write = 0;
    let concurrent = 0;
    for (let i = 0; i < activeVoices.length; i++) {
      const av = activeVoices[i]!;
      if (av.stoppedAt > relAudioTime) {
        activeVoices[write++] = av;
        if (av.releaseAt > relAudioTime) concurrent++;
      }
    }
    activeVoices.length = write;
    if (activeVoices.length >= maxPolyphony) {
      activeVoices.shift();
    }

    const { region, pcm, layerCompensation } = resolveDirectPlayableSample(
      bank,
      clampedMidi,
      vel,
      cfg,
      regionCache,
    );

    let srcL: Float32Array;
    let srcR: Float32Array;
    let srcLen: number;
    let srcSr: number;
    let pitchRatio = Math.pow(
      2,
      (clampedMidi - region.pitchKeycenter + region.tuneCents / 100) / 12,
    );

    if (pcm && pcm.length > 0) {
      srcL = pcm.channels[0]!;
      srcR = pcm.channels[1] ?? srcL;
      srcLen = pcm.length;
      srcSr = pcm.sampleRate || 48000;
    } else {
      const fb = getFallback(clampedMidi);
      if (!fb) continue;
      srcL = fb.mono;
      srcR = fb.mono;
      srcLen = fb.mono.length;
      srcSr = sampleRate;
      pitchRatio = Math.pow(2, (clampedMidi - fb.anchorMidi) / 12);
    }

    const excess = Math.max(0, concurrent - 5);
    const headroom =
      isRaw || cfg.bypassPolyHeadroom
        ? 1.0
        : 1 / Math.pow(1 + excess * cfg.polyHeadroomStrength, 0.45);
    const sfzVelGain =
      isRaw || cfg.bypassVelocityCurve
        ? 1.0
        : computeSalamanderVelocityGain(vel, cfg.ampVeltrack, softPedal);
    const registerTrim =
      isRaw || cfg.bypassRegisterBalance
        ? 1.0
        : clampedMidi < 45
          ? 1 - 0.10 * ((45 - clampedMidi) / 24)
          : 1.0;

    const baseGain = isRaw ? 1.0 : cfg.nominalVoiceGain;
    const peakGain = clamp(
      baseGain * dbToGain(region.volumeDb) * sfzVelGain * layerCompensation * registerTrim * headroom,
      0.01,
      1.1,
    );

    // Equal-power stereo pan when authored via MIDI CC 10
    let panL = 1;
    let panR = 1;
    if (!isRaw && note.panOffset !== undefined) {
      const pan = clamp(note.panOffset * 0.75, -0.35, 0.35);
      if (Math.abs(pan) > 0.001) {
        const angle = ((pan + 1) * Math.PI) / 4;
        panL = Math.cos(angle) * Math.SQRT2;
        panR = Math.sin(angle) * Math.SQRT2;
      }
    }

    const step = (pitchRatio * srcSr) / sampleRate;
    const maxPlaySec = srcLen / (srcSr * pitchRatio);
    const effectiveHold = Math.max(0.035, durAudio);

    let releaseAt = relAudioTime + maxPlaySec;
    let stopAt = relAudioTime + maxPlaySec;
    let damperSec = 0;
    let applyEnvelope = false;

    if (!isRaw && !cfg.bypassEnvelopes) {
      applyEnvelope = true;
      damperSec =
        computeDamperReleaseSec(clampedMidi, region.ampegReleaseSec, noteReleaseSec, cfg.damperReleaseScale) *
        releaseScale;
      releaseAt = Math.max(relAudioTime + 0.002, relAudioTime + effectiveHold);
      stopAt = Math.min(relAudioTime + maxPlaySec, releaseAt + damperSec + 0.015);
    }

    activeVoices.push({ releaseAt, stoppedAt: stopAt });

    const startIdx = Math.max(0, Math.round(relAudioTime * sampleRate));
    const endIdx = Math.min(totalFrames, Math.ceil(stopAt * sampleRate));
    const voiceFrames = endIdx - startIdx;
    if (voiceFrames <= 0) continue;

    // Envelope segment boundaries in local voice sample indices
    const attackSamples = applyEnvelope
      ? Math.max(1, Math.round(Math.min(0.0004, effectiveHold * 0.25) * sampleRate))
      : 0;
    const releaseStartLocal = applyEnvelope
      ? Math.max(attackSamples, Math.round((releaseAt - relAudioTime) * sampleRate))
      : voiceFrames;
    const hasReleaseRamp = applyEnvelope && releaseAt < relAudioTime + maxPlaySec - 0.01;

    let stage1End = releaseStartLocal;
    let stage1Mult = 1;
    let stage2End = releaseStartLocal;
    let stage2Mult = 1;
    let linEnd = releaseStartLocal;
    let linStartGain = 0.0001;

    if (hasReleaseRamp) {
      const safePeak = Math.max(0.0002, peakGain);
      if (damperSec <= 0.08) {
        const dSamples = Math.max(1, Math.round(damperSec * sampleRate));
        stage1End = releaseStartLocal + dSamples;
        stage1Mult = Math.exp(Math.log(0.0001 / safePeak) / dSamples);
        stage2End = stage1End;
        linStartGain = 0.0001;
        linEnd = stage2End + Math.max(1, Math.round(0.006 * sampleRate));
      } else {
        const clampTime = Math.min(0.072, damperSec * 0.24);
        const clampTarget = Math.max(0.0002, safePeak * 0.44);
        const s1Samples = Math.max(1, Math.round(clampTime * sampleRate));
        const s2Samples = Math.max(1, Math.round(Math.max(0.005, damperSec - clampTime) * sampleRate));
        stage1End = releaseStartLocal + s1Samples;
        stage1Mult = Math.exp(Math.log(clampTarget / safePeak) / s1Samples);
        stage2End = stage1End + s2Samples;
        stage2Mult = Math.exp(Math.log(0.0001 / clampTarget) / s2Samples);
        linStartGain = 0.0001;
        linEnd = stage2End + Math.max(1, Math.round(0.008 * sampleRate));
      }
    }

    const trackBus = !isRaw ? trackBuses.get(note.trackIndex) : undefined;
    const targetL = trackBus ? trackBus.left : dryL;
    const targetR = trackBus ? trackBus.right : dryR;
    const filterCoeffs = voiceFilterByMidi.get(clampedMidi);
    const unitStep = Math.abs(step - 1) < 1e-6;
    const lastSrcIdx = srcLen - 1;

    // Render voice either into scratch (if per-key filter applies) or directly into target bus
    const outL = filterCoeffs ? (ensureScratch(voiceFrames), scratchL) : targetL;
    const outR = filterCoeffs ? scratchR : targetR;
    const outOffset = filterCoeffs ? 0 : startIdx;

    const gainLBase = panL;
    const gainRBase = panR;
    let env = applyEnvelope ? 0.0001 : peakGain;
    const attackInc = attackSamples > 0 ? (peakGain - 0.0001) / attackSamples : 0;
    const linLen = Math.max(1, linEnd - stage2End);

    // Split hot loop cleanly: filter path overwrites scratch, direct path accumulates into target
    if (filterCoeffs) {
      let srcPos = 0;
      for (let i = 0; i < voiceFrames; i++) {
        if (applyEnvelope) {
          if (i < attackSamples) {
            env = 0.0001 + i * attackInc;
          } else if (i < releaseStartLocal || !hasReleaseRamp) {
            env = peakGain;
          } else if (i < stage1End) {
            if (i === releaseStartLocal) env = peakGain;
            env *= stage1Mult;
          } else if (i < stage2End) {
            env *= stage2Mult;
          } else if (i < linEnd) {
            env = linStartGain * (1 - (i - stage2End) / linLen);
          } else {
            env = 0;
          }
        }
        let sL = 0;
        let sR = 0;
        if (unitStep) {
          if (i < srcLen) {
            sL = srcL[i]!;
            sR = srcR[i]!;
          }
        } else {
          const k = srcPos | 0;
          if (k < lastSrcIdx) {
            const frac = srcPos - k;
            const l0 = srcL[k]!;
            const r0 = srcR[k]!;
            sL = l0 + frac * (srcL[k + 1]! - l0);
            sR = r0 + frac * (srcR[k + 1]! - r0);
          } else if (k === lastSrcIdx) {
            sL = srcL[k]!;
            sR = srcR[k]!;
          }
          srcPos += step;
        }
        outL[i] = sL * env;
        outR[i] = sR * env;
      }

      // Apply per-MIDI biquad filter ONLY on this voice's active slice, then accumulate with pan
      applyBiquadRangeInPlace(outL, 0, voiceFrames, filterCoeffs);
      applyBiquadRangeInPlace(outR, 0, voiceFrames, filterCoeffs);
      for (let i = 0; i < voiceFrames; i++) {
        targetL[startIdx + i]! += outL[i]! * gainLBase;
        targetR[startIdx + i]! += outR[i]! * gainRBase;
      }
    } else {
      let srcPos = 0;
      for (let i = 0; i < voiceFrames; i++) {
        if (applyEnvelope) {
          if (i < attackSamples) {
            env = 0.0001 + i * attackInc;
          } else if (i < releaseStartLocal || !hasReleaseRamp) {
            env = peakGain;
          } else if (i < stage1End) {
            if (i === releaseStartLocal) env = peakGain;
            env *= stage1Mult;
          } else if (i < stage2End) {
            env *= stage2Mult;
          } else if (i < linEnd) {
            env = linStartGain * (1 - (i - stage2End) / linLen);
          } else {
            env = 0;
          }
        }
        let sL = 0;
        let sR = 0;
        if (unitStep) {
          if (i < srcLen) {
            sL = srcL[i]!;
            sR = srcR[i]!;
          }
        } else {
          const k = srcPos | 0;
          if (k < lastSrcIdx) {
            const frac = srcPos - k;
            const l0 = srcL[k]!;
            const r0 = srcR[k]!;
            sL = l0 + frac * (srcL[k + 1]! - l0);
            sR = r0 + frac * (srcR[k + 1]! - r0);
          } else if (k === lastSrcIdx) {
            sL = srcL[k]!;
            sR = srcR[k]!;
          }
          srcPos += step;
        }
        const di = outOffset + i;
        outL[di]! += sL * env * gainLBase;
        outR[di]! += sR * env * gainRBase;
      }
    }

    // Release layers (hammer-noise + string resonance) matching SalamanderGrandInstrument.triggerReleaseLayers
    if (
      hasReleaseRamp &&
      usedStudioSamples &&
      !isRaw &&
      !(cfg.bypassReleaseSamples && cfg.bypassResonanceSamples)
    ) {
      const releases = resolveSalamanderReleaseRegions(bank, clampedMidi, vel);
      if (releases.length > 0) {
        if (activeResonances.length > 0) {
          let rw = 0;
          for (let i = 0; i < activeResonances.length; i++) {
            const ar = activeResonances[i]!;
            if (ar.stoppedAt > releaseAt) activeResonances[rw++] = ar;
          }
          activeResonances.length = rw;
        }

        for (const rel of releases) {
          if (rel.kind === 'hammer-noise' && cfg.bypassReleaseSamples) continue;
          if (rel.kind === 'release-resonance') {
            if (cfg.bypassResonanceSamples) continue;
            if (effectiveHold < 0.085 || clampedMidi >= 89) continue;
          }

          const relPcm = getCachedSalamanderDecodedPcm(rel.sample);
          if (!relPcm || relPcm.length === 0) continue;

          const rtDecayGain = Math.pow(10, -(rel.rtDecayDbPerSec * Math.max(0, effectiveHold)) / 20);
          if (rtDecayGain < 0.01) continue;

          const velGain = computeSalamanderVelocityGain(vel, rel.ampVeltrack, softPedal);
          const scale =
            rel.kind === 'hammer-noise'
              ? cfg.hammerReleaseGainScale
              : cfg.resonanceReleaseGainScale;
          const layerGain =
            cfg.nominalVoiceGain * dbToGain(rel.volumeDb) * velGain * rtDecayGain * scale;
          if (layerGain < 0.0006) continue;

          if (rel.kind === 'release-resonance') {
            if (activeResonances.length >= cfg.maxResonanceVoices) {
              continue;
            }
          }

          const relPitch =
            rel.pitchKeytrack !== 0 ? Math.pow(2, (clampedMidi - rel.pitchKeycenter) / 12) : 1;
          const relSr = relPcm.sampleRate || 48000;
          const relStep = (relPitch * relSr) / sampleRate;
          const relMaxDur = Math.min(
            relPcm.length / (relSr * relPitch),
            rel.kind === 'hammer-noise' ? 0.35 : 2.2,
          );
          const relStartIdx = Math.max(0, Math.round(releaseAt * sampleRate));
          const relEndIdx = Math.min(totalFrames, Math.ceil((releaseAt + relMaxDur) * sampleRate));
          const relFrames = relEndIdx - relStartIdx;
          if (relFrames <= 0) continue;

          if (rel.kind === 'release-resonance') {
            activeResonances.push({ stoppedAt: releaseAt + relMaxDur });
          }

          let relTargetL: Float32Array;
          let relTargetR: Float32Array;
          if (cfg.bypassKeybedThudFilter) {
            relTargetL = targetL;
            relTargetR = targetR;
          } else if (rel.kind === 'hammer-noise') {
            if (trackBus) {
              if (!trackBus.hammerL || !trackBus.hammerR) {
                trackBus.hammerL = new Float32Array(totalFrames);
                trackBus.hammerR = new Float32Array(totalFrames);
              }
              relTargetL = trackBus.hammerL;
              relTargetR = trackBus.hammerR;
              if (relStartIdx < trackBus.hammerMin) trackBus.hammerMin = relStartIdx;
              if (relEndIdx > trackBus.hammerMax) trackBus.hammerMax = relEndIdx;
            } else {
              if (!mainHammerL || !mainHammerR) {
                mainHammerL = new Float32Array(totalFrames);
                mainHammerR = new Float32Array(totalFrames);
              }
              relTargetL = mainHammerL;
              relTargetR = mainHammerR;
              if (relStartIdx < mainHammerMin) mainHammerMin = relStartIdx;
              if (relEndIdx > mainHammerMax) mainHammerMax = relEndIdx;
            }
          } else {
            if (trackBus) {
              if (!trackBus.resL || !trackBus.resR) {
                trackBus.resL = new Float32Array(totalFrames);
                trackBus.resR = new Float32Array(totalFrames);
              }
              relTargetL = trackBus.resL;
              relTargetR = trackBus.resR;
              if (relStartIdx < trackBus.resMin) trackBus.resMin = relStartIdx;
              if (relEndIdx > trackBus.resMax) trackBus.resMax = relEndIdx;
            } else {
              if (!mainResL || !mainResR) {
                mainResL = new Float32Array(totalFrames);
                mainResR = new Float32Array(totalFrames);
              }
              relTargetL = mainResL;
              relTargetR = mainResR;
              if (relStartIdx < mainResMin) mainResMin = relStartIdx;
              if (relEndIdx > mainResMax) mainResMax = relEndIdx;
            }
          }

          const rSrcL = relPcm.channels[0]!;
          const rSrcR = relPcm.channels[1] ?? rSrcL;
          const rLast = relPcm.length - 1;
          const fadeInSamples = Math.max(1, Math.round(0.004 * sampleRate));
          const rUnitStep = Math.abs(relStep - 1) < 1e-6;
          let rPos = 0;

          for (let i = 0; i < relFrames; i++) {
            const g = i < fadeInSamples ? 0.0001 + ((layerGain - 0.0001) * i) / fadeInSamples : layerGain;
            let sL = 0;
            let sR = 0;
            if (rUnitStep) {
              if (i <= rLast) {
                sL = rSrcL[i]!;
                sR = rSrcR[i]!;
              }
            } else {
              const k = rPos | 0;
              if (k < rLast) {
                const frac = rPos - k;
                const l0 = rSrcL[k]!;
                const r0 = rSrcR[k]!;
                sL = l0 + frac * (rSrcL[k + 1]! - l0);
                sR = r0 + frac * (rSrcR[k + 1]! - r0);
              } else if (k === rLast) {
                sL = rSrcL[k]!;
                sR = rSrcR[k]!;
              }
              rPos += relStep;
            }
            const di = relStartIdx + i;
            relTargetL[di]! += sL * g;
            relTargetR[di]! += sR * g;
          }
        }
      }
    }
  }

  if (options?.signal?.aborted) {
    throw new DOMException('Conversion canceled', 'AbortError');
  }

  // Filter & merge shared release buses once per bus (O(duration) once instead of per-note!)
  const hammerHp = makeHighpassCoeffs(sampleRate, 115, 0.65);
  const resHp = makeHighpassCoeffs(sampleRate, 95, 0.65);

  const foldFilteredRelease = (
    srcBufL: Float32Array | null,
    srcBufR: Float32Array | null,
    minIdx: number,
    maxIdx: number,
    coeffs: BiquadCoeffs,
    dstL: Float32Array,
    dstR: Float32Array,
  ): void => {
    if (!srcBufL || !srcBufR || maxIdx <= minIdx) return;
    const tailPad = Math.min(totalFrames, maxIdx + Math.round(sampleRate * 0.05));
    applyBiquadRangeInPlace(srcBufL, minIdx, tailPad, coeffs);
    applyBiquadRangeInPlace(srcBufR, minIdx, tailPad, coeffs);
    for (let i = minIdx; i < tailPad; i++) {
      dstL[i]! += srcBufL[i]!;
      dstR[i]! += srcBufR[i]!;
    }
  };

  foldFilteredRelease(mainHammerL, mainHammerR, mainHammerMin, mainHammerMax, hammerHp, dryL, dryR);
  foldFilteredRelease(mainResL, mainResR, mainResMin, mainResMax, resHp, dryL, dryR);

  // Apply per-track CC7/CC11 automation & fold into master dry bus
  for (const bus of trackBuses.values()) {
    foldFilteredRelease(
      bus.hammerL,
      bus.hammerR,
      bus.hammerMin,
      bus.hammerMax,
      hammerHp,
      bus.left,
      bus.right,
    );
    foldFilteredRelease(bus.resL, bus.resR, bus.resMin, bus.resMax, resHp, bus.left, bus.right);
    applyTrackGainCurve(bus.left, bus.right, bus.curve, startTime, playbackRate, sampleRate);
    for (let i = 0; i < totalFrames; i++) {
      dryL[i]! += bus.left[i]!;
      dryR[i]! += bus.right[i]!;
    }
  }

  options?.onMixProgress?.(1, totalNotes, totalNotes);
  const mixMs = nowMs() - mixStart;

  // Prepare parallel damped room ambience BEFORE applying dry EQ shelves (matches createSalamanderMasterBus)
  const wetSendGain = isRaw
    ? 0
    : Math.min(cfg.roomAmbienceMaxWet, config.reverbWet * cfg.roomAmbienceScale);
  let wetL: Float32Array | null = null;
  let wetR: Float32Array | null = null;
  let reverbMs = 0;

  if (wetSendGain > 0.0005) {
    const revStart = nowMs();
    await yieldCooperative();
    if (options?.signal?.aborted) {
      throw new DOMException('Conversion canceled', 'AbortError');
    }

    const wetInL = new Float32Array(totalFrames);
    const wetInR = new Float32Array(totalFrames);
    for (let i = 0; i < totalFrames; i++) {
      wetInL[i] = dryL[i]! * wetSendGain;
      wetInR[i] = dryR[i]! * wetSendGain;
    }

    if (!cfg.bypassRoomDamping) {
      const hpCoeffs = makeHighpassCoeffs(sampleRate, 135, 0.65);
      const lpCoeffs = makeLowpassCoeffs(sampleRate, 4200, 0.65);
      applyBiquadInPlace(wetInL, hpCoeffs);
      applyBiquadInPlace(wetInR, hpCoeffs);
      applyBiquadInPlace(wetInL, lpCoeffs);
      applyBiquadInPlace(wetInR, lpCoeffs);
    }

    const convolved = await renderRoomReverbPass(
      wetInL,
      wetInR,
      sampleRate,
      cfg.roomDecaySec,
      cfg.roomPreDelaySec,
      options?.signal,
      options?.onReverbProgress,
    );
    if (convolved) {
      wetL = convolved.left;
      wetR = convolved.right;
    }
    reverbMs = nowMs() - revStart;
  }

  // Dry bus EQ shelves (bit-transparent skip when 0 dB)
  if (!isRaw && Math.abs(config.eqLow) > 0.01) {
    const lowShelf = makeLowShelfCoeffs(sampleRate, 280, config.eqLow, 0.7071);
    applyBiquadInPlace(dryL, lowShelf);
    applyBiquadInPlace(dryR, lowShelf);
  }
  if (!isRaw && Math.abs(config.eqHigh) > 0.01) {
    const highShelf = makeHighShelfCoeffs(sampleRate, 3200, config.eqHigh, 0.7071);
    applyBiquadInPlace(dryL, highShelf);
    applyBiquadInPlace(dryR, highShelf);
  }

  // Combine dry + wet, apply masterVolume and transparent peak guard in one tight pass
  const masterVol = isRaw ? 1.0 : config.masterVolume;
  const usePeakGuard = !isRaw && !cfg.bypassPeakGuard;
  const knee = cfg.peakGuardKnee;
  const ceiling = cfg.peakGuardCeiling;

  if (wetL && wetR) {
    if (usePeakGuard) {
      for (let i = 0; i < totalFrames; i++) {
        dryL[i] = transparentPeakGuard((dryL[i]! + wetL[i]!) * masterVol, knee, ceiling);
        dryR[i] = transparentPeakGuard((dryR[i]! + wetR[i]!) * masterVol, knee, ceiling);
      }
    } else {
      for (let i = 0; i < totalFrames; i++) {
        dryL[i] = (dryL[i]! + wetL[i]!) * masterVol;
        dryR[i] = (dryR[i]! + wetR[i]!) * masterVol;
      }
    }
  } else if (usePeakGuard) {
    for (let i = 0; i < totalFrames; i++) {
      dryL[i] = transparentPeakGuard(dryL[i]! * masterVol, knee, ceiling);
      dryR[i] = transparentPeakGuard(dryR[i]! * masterVol, knee, ceiling);
    }
  } else if (Math.abs(masterVol - 1) > 1e-6) {
    for (let i = 0; i < totalFrames; i++) {
      dryL[i]! *= masterVol;
      dryR[i]! *= masterVol;
    }
  }

  const audioBuffer = createStereoAudioBuffer(dryL, dryR, sampleRate);
  return {
    audioBuffer,
    usedStudioSamples,
    mixMs,
    reverbMs,
    noteCount: totalNotes,
  };
}
