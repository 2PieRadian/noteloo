import {
  buildTrackGainAutomation,
  resolveSustainedAudioNotes,
  type AudioEngineConfig,
  type AudioPlayableNote,
  type ParsedMidi,
} from '@noteloo/shared';
import * as Tone from 'tone';
import {
  ConcertGrandInstrument,
  prepareConcertGrandSamples,
  preloadConcertGrandSamples,
  type ConcertGrandPrepareOptions,
} from './concertGrand.js';
import {
  RichGrandInstrument,
  createSoftCeilingCurve,
  prepareRichGrandSamples,
} from './richGrand.js';
import {
  ReferenceGrandInstrument,
  getReferenceGrandSampleStatus,
  prepareReferenceGrandSamples,
  preloadReferenceGrandSamples,
  type ReferenceGrandDiagnostics,
  type ReferenceGrandSampleStatus,
} from './referenceGrand.js';
import {
  DEFAULT_REFERENCE_GRAND_CONFIG,
  type ReferenceGrandConfig,
} from './referenceGrandConfig.js';
import {
  createTransparentPeakGuardCurve,
  getCachedRoomReverbIr,
} from './referenceGrandDsp.js';
import { buildMetronomeAudioBufferBank } from './metronomeSynth.js';
import {
  DEFAULT_SALAMANDER_CONFIG,
  RAW_BYPASS_SALAMANDER_CONFIG,
  resolveSalamanderConfig,
  type SalamanderConfig,
} from './salamanderConfig.js';
import {
  DEFAULT_SALAMANDER_BASE_PATH,
  SalamanderGrandInstrument,
  computeSalamanderVelocityGain,
  getDefaultSalamanderBasePath,
  getSalamanderLoadState,
  getSalamanderSampleStatus,
  hasAnyDecodedSalamanderNoteSamples,
  prepareSalamanderSamples,
  prepareSalamanderSamplesForNotes,
  preloadSalamanderSamples,
  setDefaultSalamanderBasePath,
  subscribeSalamanderLoadState,
  type SalamanderDiagnostics,
  type SalamanderLoadState,
  type SampleLoadProgressInfo,
} from './salamanderGrand.js';
import {
  renderSalamanderOfflineDirect,
  yieldCooperative,
} from './salamanderOffline.js';

export {
  CONCERT_GRAND_ANCHOR_MIDIS,
  ConcertGrandInstrument,
  SALAMANDER_ANCHOR_MIDIS,
  SALAMANDER_SAMPLE_MAP,
  getConcertGrandPcmBank,
  prepareConcertGrandSamples,
  preloadConcertGrandSamples,
  type ConcertGrandPrepareOptions,
  type VoiceExpressionOptions,
} from './concertGrand.js';
export {
  RichGrandInstrument,
  createSoftCeilingCurve,
  getRichGrandPcmBank,
  prepareRichGrandSamples,
  softLimitSample,
} from './richGrand.js';
export {
  DEFAULT_REFERENCE_GRAND_CONFIG,
  resolveReferenceGrandConfig,
  type ReferenceGrandConfig,
} from './referenceGrandConfig.js';
export {
  clamp as clampReferenceAudio,
  computeReferenceDamperReleaseSec,
  computeReferenceVoiceParams,
  createTransparentPeakGuardCurve,
  getCachedRoomReverbIr,
  makeLowShelfCoeffs,
  synthesizeSympatheticResonanceIr,
  transparentPeakGuard,
  trimMp3LeadingPadding,
  type VoiceSynthesisParams,
} from './referenceGrandDsp.js';
export {
  ReferenceGrandInstrument,
  getReferenceGrandFallbackBank,
  getReferenceGrandSampleStatus,
  prepareReferenceGrandSamples,
  preloadReferenceGrandSamples,
  type ReferenceGrandDiagnostics,
  type ReferenceGrandSampleStatus,
} from './referenceGrand.js';
export {
  DEFAULT_SALAMANDER_CONFIG,
  RAW_BYPASS_SALAMANDER_CONFIG,
  resolveSalamanderConfig,
  type SalamanderConfig,
} from './salamanderConfig.js';
export {
  DEFAULT_SALAMANDER_BASE_PATH,
  SalamanderGrandInstrument,
  computeSalamanderVelocityGain,
  decodeSalamanderWavPcm,
  ensureSalamanderSfzBank,
  getCachedSalamanderDecodedPcm,
  getDefaultSalamanderBasePath,
  getLoadedSalamanderSfzBank,
  getSalamanderLoadState,
  getSalamanderSampleStatus,
  hasAnyDecodedSalamanderNoteSamples,
  prepareSalamanderSamples,
  prepareSalamanderSamplesForNotes,
  preloadSalamanderSamples,
  putCachedSalamanderDecodedPcm,
  setDefaultSalamanderBasePath,
  subscribeSalamanderLoadState,
  type SalamanderDecodedPcm,
  type SalamanderDiagnostics,
  type SalamanderLoadState,
  type SalamanderPrepareOptions,
  type SampleLoadProgressInfo,
} from './salamanderGrand.js';
export {
  renderSalamanderOfflineDirect,
  yieldCooperative,
  type SalamanderOfflineRenderOptions,
  type SalamanderOfflineRenderResult,
} from './salamanderOffline.js';
export {
  SALAMANDER_STARTER_LAYER,
  buildDefaultSalamanderSfzBank,
  encodeSampleSubpath,
  parseSalamanderSfz,
  resolveSalamanderNoteRegion,
  resolveSalamanderReleaseRegions,
  velocity01ToMidi127,
  type SalamanderNoteRegion,
  type SalamanderPedalRegion,
  type SalamanderReleaseRegion,
  type SalamanderSfzBank,
} from './salamanderSfz.js';
export {
  METRONOME_BUFFER_DURATION_SEC,
  METRONOME_VARIANTS_PER_BEAT,
  buildMetronomeAudioBufferBank,
  synthesizeMetronomeHit,
  type SynthesizedMetronomeHit,
} from './metronomeSynth.js';

export function midiNumberToFrequency(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

type GrandPreset = 'salamander' | 'concert-grand' | 'rich-grand' | 'reference-grand';

function isGrandPreset(preset: AudioEngineConfig['preset']): preset is GrandPreset {
  return (
    preset === 'salamander' ||
    preset === 'concert-grand' ||
    preset === 'rich-grand' ||
    preset === 'reference-grand'
  );
}

function prepareSamplesForPreset(
  preset: AudioEngineConfig['preset'],
  basePath?: string,
  options?: ConcertGrandPrepareOptions,
): Promise<boolean> {
  if (preset === 'salamander') return prepareSalamanderSamples(basePath);
  if (preset === 'reference-grand') return prepareReferenceGrandSamples(basePath, options);
  if (preset === 'rich-grand') return prepareRichGrandSamples(basePath, options);
  if (preset === 'concert-grand') return prepareConcertGrandSamples(basePath, options);
  return Promise.resolve(false);
}

function resolveReverbWet(preset: AudioEngineConfig['preset'], reverbWet: number): number {
  if (preset === 'salamander') {
    return Math.min(
      DEFAULT_SALAMANDER_CONFIG.roomAmbienceMaxWet,
      reverbWet * DEFAULT_SALAMANDER_CONFIG.roomAmbienceScale,
    );
  }
  if (preset === 'reference-grand') {
    return Math.min(
      DEFAULT_REFERENCE_GRAND_CONFIG.roomAmbienceMaxWet,
      reverbWet * DEFAULT_REFERENCE_GRAND_CONFIG.roomAmbienceScale,
    );
  }
  if (preset === 'concert-grand') return Math.min(0.42, reverbWet * 0.42);
  if (preset === 'rich-grand') return Math.min(0.45, reverbWet * 0.44);
  return reverbWet;
}

interface RoomReverbBus {
  input: Tone.Gain;
  dryGain: GainNode;
  wetGain: GainNode;
  convolver: ConvolverNode;
  setWet(wet: number): void;
  dispose(): void;
}

function createRoomReverbConvolver(
  decaySec: number,
  preDelaySec: number,
): ConvolverNode {
  const ctx = Tone.getContext();
  const sampleRate = ctx.sampleRate || 48000;
  const ir = getCachedRoomReverbIr(sampleRate, decaySec, preDelaySec);
  const irBuf = ctx.createBuffer(2, ir.left.length, sampleRate);
  irBuf.getChannelData(0).set(ir.left);
  irBuf.getChannelData(1).set(ir.right);

  const convolver = ctx.createConvolver();
  convolver.normalize = true;
  convolver.buffer = irBuf;
  return convolver;
}

/**
 * Synchronous dry/wet room-reverb bus backed by `getCachedRoomReverbIr`.
 * Avoids `Tone.Reverb`'s async internal `OfflineAudioContext` IR generation
 * that otherwise blocks the first Play click.
 */
function createRoomReverbBus(
  masterGain: Tone.Gain,
  decaySec: number,
  preDelaySec: number,
  initialWet: number,
): RoomReverbBus {
  const ctx = Tone.getContext();
  const input = new Tone.Gain(1);
  const dryGain = ctx.createGain();
  const wetGain = ctx.createGain();
  const convolver = createRoomReverbConvolver(decaySec, preDelaySec);

  const clampedWet = Math.min(1, Math.max(0, initialWet));
  dryGain.gain.value = 1 - clampedWet;
  wetGain.gain.value = clampedWet;

  Tone.connect(input, dryGain);
  Tone.connect(dryGain, masterGain);

  Tone.connect(input, wetGain);
  wetGain.connect(convolver);
  Tone.connect(convolver, masterGain);

  return {
    input,
    dryGain,
    wetGain,
    convolver,
    setWet(wet: number) {
      const w = Math.min(1, Math.max(0, wet));
      dryGain.gain.value = 1 - w;
      wetGain.gain.value = w;
    },
    dispose() {
      try {
        dryGain.disconnect();
        wetGain.disconnect();
        convolver.disconnect();
      } catch {
        // Ignore disconnect errors
      }
      input.dispose();
    },
  };
}

interface SalamanderMasterBus {
  input: Tone.Gain;
  lowShelf: BiquadFilterNode;
  highShelf: BiquadFilterNode;
  wetSend: GainNode;
  wetHp: BiquadFilterNode;
  wetLp: BiquadFilterNode;
  reverb: ConvolverNode;
  update(config: AudioEngineConfig, overrides?: Partial<SalamanderConfig>): void;
  dispose(): void;
}

/**
 * Transparent parallel dry + warm-damped room-ambience bus for Salamander.
 * Avoids Tone.EQ3's MultibandSplit crossover phase-cancellation notches (-17.2 dB @ 400Hz & 2.5kHz)
 * and keeps the dry 48kHz 24-bit piano signal bit-transparent when eqLow=0 & eqHigh=0.
 * Uses the synchronous cached room IR ConvolverNode so initialization has zero async stall.
 */
function createSalamanderMasterBus(
  masterGain: Tone.Gain,
  config: AudioEngineConfig,
  overrides?: Partial<SalamanderConfig>,
): SalamanderMasterBus {
  const ctx = Tone.getContext();
  const resolved = resolveSalamanderConfig(overrides);

  const input = new Tone.Gain(1);
  const lowShelf = ctx.createBiquadFilter();
  lowShelf.type = 'lowshelf';
  lowShelf.frequency.value = 280;
  lowShelf.gain.value = resolved.diagnosticRawBypass ? 0 : config.eqLow;

  const highShelf = ctx.createBiquadFilter();
  highShelf.type = 'highshelf';
  highShelf.frequency.value = 3200;
  highShelf.gain.value = resolved.diagnosticRawBypass ? 0 : config.eqHigh;

  Tone.connect(input, lowShelf);
  lowShelf.connect(highShelf);
  Tone.connect(highShelf, masterGain);

  const wetSend = ctx.createGain();
  wetSend.gain.value = resolved.diagnosticRawBypass
    ? 0
    : resolveReverbWet('salamander', config.reverbWet);

  const wetHp = ctx.createBiquadFilter();
  wetHp.type = 'highpass';
  wetHp.frequency.value = resolved.bypassRoomDamping ? 10 : 135;
  wetHp.Q.value = 0.65;

  const wetLp = ctx.createBiquadFilter();
  wetLp.type = 'lowpass';
  wetLp.frequency.value = resolved.bypassRoomDamping ? 22000 : 4200;
  wetLp.Q.value = 0.65;

  const reverb = createRoomReverbConvolver(resolved.roomDecaySec, resolved.roomPreDelaySec);
  Tone.connect(reverb, masterGain);

  Tone.connect(input, wetSend);
  wetSend.connect(wetHp);
  wetHp.connect(wetLp);
  wetLp.connect(reverb);

  return {
    input,
    lowShelf,
    highShelf,
    wetSend,
    wetHp,
    wetLp,
    reverb,
    update(nextConfig: AudioEngineConfig, nextOverrides?: Partial<SalamanderConfig>) {
      const cfg = resolveSalamanderConfig(nextOverrides);
      const raw = cfg.diagnosticRawBypass;
      lowShelf.gain.value = raw ? 0 : nextConfig.eqLow;
      highShelf.gain.value = raw ? 0 : nextConfig.eqHigh;
      wetSend.gain.value = raw
        ? 0
        : Math.min(cfg.roomAmbienceMaxWet, nextConfig.reverbWet * cfg.roomAmbienceScale);
      wetHp.frequency.value = cfg.bypassRoomDamping ? 10 : 135;
      wetLp.frequency.value = cfg.bypassRoomDamping ? 22000 : 4200;
    },
    dispose() {
      try {
        lowShelf.disconnect();
        highShelf.disconnect();
        wetSend.disconnect();
        wetHp.disconnect();
        wetLp.disconnect();
        reverb.disconnect();
      } catch {
        // Ignore disconnect errors
      }
      input.dispose();
    },
  };
}

function createSynthForPreset(
  preset: Exclude<AudioEngineConfig['preset'], GrandPreset>,
): Tone.PolySynth {
  switch (preset) {
    case 'electric-rhodes':
      return new Tone.PolySynth(Tone.FMSynth, {
        harmonicity: 2,
        modulationIndex: 3.5,
        oscillator: { type: 'sine' },
        envelope: { attack: 0.008, decay: 1.4, sustain: 0.25, release: 1.1 },
        modulation: { type: 'triangle' },
        modulationEnvelope: { attack: 0.005, decay: 0.6, sustain: 0.1, release: 0.4 },
      });
    case 'aurora-synth':
      return new Tone.PolySynth(Tone.Synth, {
        oscillator: { type: 'fatsawtooth', count: 3, spread: 18 },
        envelope: { attack: 0.03, decay: 0.9, sustain: 0.45, release: 1.6 },
      });
    case 'soft-felt':
    default:
      return new Tone.PolySynth(Tone.Synth, {
        oscillator: { type: 'triangle' },
        envelope: { attack: 0.02, decay: 1.1, sustain: 0.2, release: 1.4 },
      });
  }
}

const liveAudioEngines = new Set<PianoAudioEngine>();

/**
 * Immediately pauses and silences every active PianoAudioEngine instance across the app
 * (e.g. when navigating away from Studio/Practice/Converter or switching projects).
 */
export function stopAllAudioEngines(): void {
  for (const engine of Array.from(liveAudioEngines)) {
    engine.pausePlayback();
    engine.releaseAll();
  }
}

function isSameAudioConfig(
  a: AudioEngineConfig | null,
  b: AudioEngineConfig,
): boolean {
  if (!a) return false;
  if (a === b) return true;
  return (
    a.preset === b.preset &&
    a.masterVolume === b.masterVolume &&
    a.reverbWet === b.reverbWet &&
    a.eqLow === b.eqLow &&
    a.eqHigh === b.eqHigh &&
    a.playbackRate === b.playbackRate &&
    a.noteRelease === b.noteRelease &&
    a.sustainMode === b.sustainMode &&
    a.sustainAmount === b.sustainAmount
  );
}

/**
 * Audio-clock-synchronized Tone.js engine for real-time MIDI playback & live keyboard input.
 */
export class PianoAudioEngine {
  private grandPiano:
    | ConcertGrandInstrument
    | RichGrandInstrument
    | ReferenceGrandInstrument
    | SalamanderGrandInstrument
    | null = null;
  private synth: Tone.PolySynth | null = null;
  private eq: Tone.EQ3 | null = null;
  private reverb: RoomReverbBus | null = null;
  private salamanderBus: SalamanderMasterBus | null = null;
  private lastPrefetchedSalamanderNotes: AudioPlayableNote[] | null = null;
  private gain: Tone.Gain | null = null;
  private masterSafeComp: Tone.Compressor | null = null;
  private masterSoftCeiling: Tone.WaveShaper | null = null;
  private referencePeakGuard: Tone.WaveShaper | null = null;
  private salamanderPeakGuard: Tone.WaveShaper | null = null;
  private masterRoutingMode: 'direct' | 'rich-protected' | 'reference-guard' | 'salamander-guard' =
    'direct';
  private currentPreset: AudioEngineConfig['preset'] = 'salamander';
  private referenceOverrides: Partial<ReferenceGrandConfig> | undefined = undefined;
  private salamanderOverrides: Partial<SalamanderConfig> | undefined = undefined;
  private lastAppliedConfig: AudioEngineConfig | null = null;
  private initialized = false;
  private lifecycleEpoch = 0;
  private startPromise: Promise<boolean> | null = null;

  // Audio-clock transport tracking
  private isPlaying = false;
  private anchorAudioTime = 0;
  private anchorSongTime = 0;
  private playbackRate = 1;
  private scheduledNextIndex = 0;
  private lastScheduledSongTime = -Infinity;
  private activeNotes: AudioPlayableNote[] = [];
  private playbackNotesMuted = false;
  private loopRange: { enabled: boolean; start: number; end: number } | null = null;
  private sustainDown = false;
  private pedalSustainDown = false;
  private configSustainLatch = false;
  private noteReleaseSec = 0.38;
  private readonly sustainedFreqs = new Set<number>();

  // Background scheduler so playback continues uninterrupted when browser tabs switch
  private schedulerWorker: Worker | null = null;
  private schedulerWorkerUrl: string | null = null;
  private schedulerIntervalId: ReturnType<typeof setInterval> | null = null;
  private visibilityListener: (() => void) | null = null;
  private playbackTickHandler: ((songTime: number) => void) | null = null;

  // Tempo-synced acoustic studio metronome
  private metronomeEnabled = false;
  private metronomeBeats: Array<{ time: number; isDownbeat: boolean }> = [];
  private scheduledMetronomeIndex = 0;
  private metronomeGain: GainNode | null = null;
  private metronomePeakGuard: WaveShaperNode | null = null;
  private metronomeBusCtx: AudioContext | null = null;
  private metronomeBufferBank: {
    downbeats: AudioBuffer[];
    regularBeats: AudioBuffer[];
    sampleRate: number;
  } | null = null;
  private metronomeDownbeatVariant = 0;
  private metronomeRegularVariant = 0;

  constructor() {
    liveAudioEngines.add(this);
  }

  isInitialized(): boolean {
    return this.initialized;
  }

  static isContextRunning(): boolean {
    try {
      const raw = Tone.getContext().rawContext as AudioContext | undefined;
      return raw?.state === 'running';
    } catch {
      return false;
    }
  }

  async ensureStarted(config: AudioEngineConfig): Promise<boolean> {
    liveAudioEngines.add(this);

    if (this.initialized) {
      if (!isSameAudioConfig(this.lastAppliedConfig, config)) {
        this.applyConfig(config);
      }
      if (isGrandPreset(config.preset) && !this.grandPianoUsesSamples()) {
        void this.upgradeGrandSamplesIfNeeded();
      }
      return true;
    }
    this.lastAppliedConfig = config;
    if (this.startPromise) {
      const ok = await this.startPromise;
      if (!ok || !this.initialized) return false;
      if (!isSameAudioConfig(this.lastAppliedConfig, config)) {
        this.applyConfig(config);
      }
      if (isGrandPreset(config.preset) && !this.grandPianoUsesSamples()) {
        void this.upgradeGrandSamplesIfNeeded();
      }
      return true;
    }

    const epoch = this.lifecycleEpoch;
    this.startPromise = (async (): Promise<boolean> => {
      // Kick off sample download immediately in the background WITHOUT blocking Play.
      // SalamanderGrandInstrument plays built-in instant piano immediately and upgrades
      // live to real 48 kHz Salamander WAVs as each key arrives.
      if (config.preset === 'salamander') {
        void prepareSalamanderSamples();
      } else if (isGrandPreset(config.preset)) {
        void prepareSamplesForPreset(config.preset).then(() => {
          if (this.lifecycleEpoch === epoch && this.initialized) {
            void this.upgradeGrandSamplesIfNeeded();
          }
        });
      }

      await Tone.start();
      // If dispose() was called while Tone.start() was awaiting, abort cleanly
      // so no zombie Tone nodes or instruments are created after unmount.
      if (this.lifecycleEpoch !== epoch) return false;
      if (this.initialized) return true;

      this.gain = new Tone.Gain(config.masterVolume);
      this.masterSoftCeiling = new Tone.WaveShaper(createSoftCeilingCurve(0.64, 0.94, 4097));
      this.masterSoftCeiling.oversample = '2x';
      this.masterSafeComp = new Tone.Compressor({
        threshold: -4.5,
        ratio: 10,
        attack: 0.002,
        release: 0.14,
        knee: 6,
      }).connect(this.masterSoftCeiling);
      this.masterSoftCeiling.toDestination();

      this.referencePeakGuard = new Tone.WaveShaper(
        createTransparentPeakGuardCurve(0.88, 0.975, 4097),
      );
      this.referencePeakGuard.oversample = '2x';
      this.referencePeakGuard.toDestination();

      this.salamanderPeakGuard = new Tone.WaveShaper(
        createTransparentPeakGuardCurve(
          DEFAULT_SALAMANDER_CONFIG.peakGuardKnee,
          DEFAULT_SALAMANDER_CONFIG.peakGuardCeiling,
          4097,
        ),
      );
      this.salamanderPeakGuard.oversample = '2x';
      this.salamanderPeakGuard.toDestination();

      this.syncMasterOutputRouting(config.preset);

      this.reverb = createRoomReverbBus(
        this.gain,
        config.preset === 'reference-grand'
          ? DEFAULT_REFERENCE_GRAND_CONFIG.roomDecaySec
          : 1.15,
        config.preset === 'reference-grand'
          ? DEFAULT_REFERENCE_GRAND_CONFIG.roomPreDelaySec
          : 0.012,
        resolveReverbWet(config.preset, config.reverbWet),
      );
      this.eq = new Tone.EQ3({
        low: config.eqLow,
        mid: 0,
        high: config.eqHigh,
      }).connect(this.reverb.input);

      this.salamanderBus = createSalamanderMasterBus(this.gain, config, this.salamanderOverrides);

      this.noteReleaseSec = config.noteRelease ?? 0.38;
      this.configSustainLatch = config.sustainMode === 'always' && (config.sustainAmount ?? 0.65) > 0;
      this.sustainDown = this.pedalSustainDown || this.configSustainLatch;
      this.mountInstrument(config.preset);
      this.playbackRate = config.playbackRate;
      this.initialized = true;
      if (config.preset === 'salamander' && this.activeNotes.length > 0) {
        this.prefetchSalamanderNotesIfNeeded(this.activeNotes);
      }
      if (this.metronomeEnabled) {
        this.warmMetronomeAssets();
      }
      return true;
    })();

    try {
      return await this.startPromise;
    } finally {
      this.startPromise = null;
    }
  }

  private syncMasterOutputRouting(preset: AudioEngineConfig['preset']): void {
    if (!this.gain) return;
    const salCfg = resolveSalamanderConfig(this.salamanderOverrides);
    const nextMode: 'direct' | 'rich-protected' | 'reference-guard' | 'salamander-guard' =
      preset === 'rich-grand'
        ? 'rich-protected'
        : preset === 'reference-grand'
          ? 'reference-guard'
          : preset === 'salamander' && !salCfg.bypassPeakGuard && !salCfg.diagnosticRawBypass
            ? 'salamander-guard'
            : 'direct';
    if (this.masterRoutingMode === nextMode && this.initialized) return;

    this.gain.disconnect();
    if (nextMode === 'rich-protected' && this.masterSafeComp) {
      this.gain.connect(this.masterSafeComp);
    } else if (nextMode === 'reference-guard' && this.referencePeakGuard) {
      this.gain.connect(this.referencePeakGuard);
    } else if (nextMode === 'salamander-guard' && this.salamanderPeakGuard) {
      this.gain.connect(this.salamanderPeakGuard);
    } else {
      this.gain.toDestination();
    }
    this.masterRoutingMode = nextMode;
  }

  getSampleBankStatus(): { status: ReferenceGrandSampleStatus; reason: string | null } {
    if (this.grandPiano instanceof SalamanderGrandInstrument) {
      return {
        status: this.grandPiano.sampleBankStatus,
        reason: this.grandPiano.sampleFallbackReason,
      };
    }
    if (this.grandPiano instanceof ReferenceGrandInstrument) {
      return {
        status: this.grandPiano.sampleBankStatus,
        reason: this.grandPiano.sampleFallbackReason,
      };
    }
    if (this.currentPreset === 'salamander') {
      return getSalamanderSampleStatus();
    }
    return getReferenceGrandSampleStatus();
  }

  getReferenceGrandDiagnostics(): ReferenceGrandDiagnostics | null {
    if (this.grandPiano instanceof ReferenceGrandInstrument) {
      return this.grandPiano.getDiagnostics();
    }
    return null;
  }

  setReferenceGrandOverrides(overrides: Partial<ReferenceGrandConfig> | undefined): void {
    this.referenceOverrides = overrides;
    if (this.grandPiano instanceof ReferenceGrandInstrument && overrides) {
      this.grandPiano.updateConfig(overrides);
    }
  }

  getSalamanderDiagnostics(): SalamanderDiagnostics | null {
    if (this.grandPiano instanceof SalamanderGrandInstrument) {
      return this.grandPiano.getDiagnostics();
    }
    return null;
  }

  setSalamanderOverrides(overrides: Partial<SalamanderConfig> | undefined): void {
    this.salamanderOverrides = overrides;
    if (this.grandPiano instanceof SalamanderGrandInstrument) {
      this.grandPiano.updateConfig({ ...overrides, bypassPeakGuard: true });
    }
    if (this.salamanderBus && this.lastAppliedConfig) {
      this.salamanderBus.update(this.lastAppliedConfig, overrides);
    }
    this.syncMasterOutputRouting(this.currentPreset);
  }

  playSalamanderRawDiagnostic(
    midi: number,
    velocity = 0.55,
    preserveOriginalPitch = false,
  ): { sample: string; pitchRatio: number; usedSample: boolean } | null {
    if (this.grandPiano instanceof SalamanderGrandInstrument) {
      return this.grandPiano.playRawSample(midi, velocity, Tone.now(), preserveOriginalPitch);
    }
    return null;
  }

  private prefetchSalamanderNotesIfNeeded(notes: AudioPlayableNote[]): void {
    const activePreset = this.lastAppliedConfig?.preset ?? this.currentPreset;
    if (activePreset !== 'salamander' || notes.length === 0) return;
    if (this.lastPrefetchedSalamanderNotes === notes) return;
    this.lastPrefetchedSalamanderNotes = notes;
    void prepareSalamanderSamplesForNotes(notes);
  }

  private async upgradeGrandSamplesIfNeeded(): Promise<void> {
    const epoch = this.lifecycleEpoch;
    const targetPreset = this.currentPreset;
    if (!isGrandPreset(targetPreset)) return;
    if (targetPreset === 'salamander') {
      // Never block playback waiting for song-specific Salamander velocity/resonance WAVs
      // when sample playback is already active; stream missing layers in the background.
      if (this.grandPianoUsesSamples()) {
        this.prefetchSalamanderNotesIfNeeded(this.activeNotes);
        return;
      }
      const loaded = hasAnyDecodedSalamanderNoteSamples()
        ? true
        : await prepareSalamanderSamples();
      if (this.lifecycleEpoch !== epoch || !this.initialized) return;
      this.prefetchSalamanderNotesIfNeeded(this.activeNotes);
      if (
        loaded &&
        this.currentPreset === targetPreset &&
        this.eq &&
        this.grandPiano &&
        !this.isPlaying &&
        !this.grandPianoUsesSamples()
      ) {
        this.disposeActiveInstrument();
        this.mountInstrument(targetPreset);
      }
      return;
    }
    const loaded = await prepareSamplesForPreset(targetPreset);
    if (
      loaded &&
      this.lifecycleEpoch === epoch &&
      this.initialized &&
      this.currentPreset === targetPreset &&
      this.eq &&
      this.grandPiano &&
      !this.isPlaying
    ) {
      // Rebuild once if previous instrument was created before samples finished decoding
      if (!this.grandPianoUsesSamples()) {
        this.disposeActiveInstrument();
        this.mountInstrument(targetPreset);
      }
    }
  }

  private grandPianoUsesSamples(): boolean {
    return Boolean(
      this.grandPiano &&
        (this.grandPiano as unknown as { usingSamples?: boolean }).usingSamples === true,
    );
  }

  private mountInstrument(preset: AudioEngineConfig['preset']): void {
    if (!this.eq) return;
    this.currentPreset = preset;
    this.syncMasterOutputRouting(preset);
    if (preset === 'salamander') {
      const target = this.salamanderBus?.input ?? this.eq;
      this.grandPiano = new SalamanderGrandInstrument(target, {
        configOverrides: { ...this.salamanderOverrides, bypassPeakGuard: true },
      });
      this.grandPiano.setNoteRelease(this.noteReleaseSec);
      this.grandPiano.setSustain(this.sustainDown);
      this.synth = null;
    } else if (preset === 'reference-grand') {
      this.grandPiano = new ReferenceGrandInstrument(this.eq, {
        configOverrides: this.referenceOverrides,
      });
      this.grandPiano.setNoteRelease(this.noteReleaseSec);
      this.grandPiano.setSustain(this.sustainDown);
      this.synth = null;
    } else if (preset === 'rich-grand') {
      this.grandPiano = new RichGrandInstrument(this.eq);
      this.grandPiano.setNoteRelease(this.noteReleaseSec);
      this.grandPiano.setSustain(this.sustainDown);
      this.synth = null;
    } else if (preset === 'concert-grand') {
      this.grandPiano = new ConcertGrandInstrument(this.eq);
      this.grandPiano.setNoteRelease(this.noteReleaseSec);
      this.grandPiano.setSustain(this.sustainDown);
      this.synth = null;
    } else {
      this.grandPiano = null;
      this.synth = createSynthForPreset(preset).connect(this.eq);
      this.synth.set({ envelope: { release: Math.max(0.08, this.noteReleaseSec * 2.2) } });
      this.synth.maxPolyphony = 48;
    }
  }

  private disposeActiveInstrument(): void {
    this.sustainedFreqs.clear();
    if (this.grandPiano) {
      this.grandPiano.releaseAll();
      this.grandPiano.dispose();
      this.grandPiano = null;
    }
    if (this.synth) {
      this.synth.releaseAll();
      this.synth.dispose();
      this.synth = null;
    }
  }

  applyConfig(config: AudioEngineConfig): void {
    this.lastAppliedConfig = config;
    this.playbackRate = config.playbackRate;
    this.noteReleaseSec = config.noteRelease ?? 0.38;
    this.configSustainLatch = config.sustainMode === 'always' && (config.sustainAmount ?? 0.65) > 0;
    if (!this.initialized) {
      if (config.preset === 'salamander') {
        preloadSalamanderSamples();
      } else if (config.preset === 'reference-grand') {
        preloadReferenceGrandSamples();
      } else if (isGrandPreset(config.preset)) {
        preloadConcertGrandSamples();
      }
      return;
    }

    if (this.gain) {
      const salRaw =
        config.preset === 'salamander' && this.salamanderOverrides?.diagnosticRawBypass;
      this.gain.gain.rampTo(salRaw ? 1.0 : config.masterVolume, 0.04);
    }
    this.syncMetronomeBusVolume(config.masterVolume);
    if (this.salamanderBus && config.preset === 'salamander') {
      this.salamanderBus.update(config, this.salamanderOverrides);
    }
    if (this.reverb) {
      this.reverb.setWet(resolveReverbWet(config.preset, config.reverbWet));
    }
    if (this.eq) {
      this.eq.low.value = config.eqLow;
      this.eq.high.value = config.eqHigh;
    }
    this.grandPiano?.setNoteRelease(this.noteReleaseSec);
    if (this.synth) {
      this.synth.set({ envelope: { release: Math.max(0.08, this.noteReleaseSec * 2.2) } });
    }
    this.syncEffectiveSustain();
    if (config.preset !== this.currentPreset && this.eq) {
      this.lastPrefetchedSalamanderNotes = null;
      this.disposeActiveInstrument();
      this.mountInstrument(config.preset);
      if (isGrandPreset(config.preset)) {
        void this.upgradeGrandSamplesIfNeeded();
      }
    }
  }

  setActiveNotes(notes: AudioPlayableNote[]): void {
    this.activeNotes = notes;
    this.prefetchSalamanderNotesIfNeeded(notes);
    if (this.isPlaying) {
      const resumeFrom = Math.max(this.getCurrentSongTime(), this.lastScheduledSongTime + 1e-4);
      this.scheduledNextIndex = this.findStartIndex(notes, resumeFrom);
    }
  }

  private wrapLoopIfNeeded(rawSongTime: number, nowAudio: number): number {
    if (!this.loopRange || rawSongTime < this.loopRange.end) {
      return rawSongTime;
    }
    const span = this.loopRange.end - this.loopRange.start;
    const wrapped =
      span > 0
        ? this.loopRange.start + ((rawSongTime - this.loopRange.end) % span)
        : this.loopRange.start;
    this.anchorSongTime = wrapped;
    this.anchorAudioTime = nowAudio;
    this.lastScheduledSongTime = wrapped - 0.001;
    this.grandPiano?.releaseAll();
    this.synth?.releaseAll();
    this.scheduledNextIndex = this.findStartIndex(this.activeNotes, wrapped);
    this.scheduledMetronomeIndex = this.findTimeStartIndex(this.metronomeBeats, wrapped);
    return wrapped;
  }

  /**
   * Returns current song playback time directly derived from Web Audio Context hardware clock.
   */
  getCurrentSongTime(): number {
    if (!this.isPlaying) return this.anchorSongTime;
    const now = Tone.getContext().currentTime;
    const raw = this.anchorSongTime + (now - this.anchorAudioTime) * this.playbackRate;
    return this.wrapLoopIfNeeded(raw, now);
  }

  setPlaybackTickHandler(handler: ((songTime: number) => void) | null): void {
    this.playbackTickHandler = handler;
  }

  setMetronomeEnabled(enabled: boolean): void {
    this.metronomeEnabled = enabled;
    if (enabled) {
      if (this.initialized) {
        this.warmMetronomeAssets();
      }
      if (this.isPlaying) {
        this.scheduledMetronomeIndex = this.findTimeStartIndex(
          this.metronomeBeats,
          this.getCurrentSongTime(),
        );
      }
    }
  }

  setMetronomeBeats(beats: Array<{ time: number; isDownbeat: boolean }>): void {
    this.metronomeBeats = beats;
    if (this.isPlaying) {
      this.scheduledMetronomeIndex = this.findTimeStartIndex(
        this.metronomeBeats,
        this.getCurrentSongTime(),
      );
    }
  }

  private computeMetronomeGain(masterVol: number): number {
    if (masterVol <= 0.001) return 0;
    return 0.5 * Math.min(1.25, Math.pow(masterVol, 0.85));
  }

  private syncMetronomeBusVolume(masterVol: number, atAudioTime?: number): void {
    if (!this.metronomeGain) return;
    const target = this.computeMetronomeGain(masterVol);
    const param = this.metronomeGain.gain;
    if (typeof param.setTargetAtTime === 'function' && atAudioTime !== undefined) {
      param.setTargetAtTime(target, atAudioTime, 0.015);
    } else {
      param.value = target;
    }
  }

  private disposeMetronomeBus(): void {
    try {
      this.metronomePeakGuard?.disconnect();
    } catch {
      // Ignore disconnect errors
    }
    try {
      this.metronomeGain?.disconnect();
    } catch {
      // Ignore disconnect errors
    }
    this.metronomePeakGuard = null;
    this.metronomeGain = null;
    this.metronomeBusCtx = null;
    this.metronomeBufferBank = null;
    this.metronomeDownbeatVariant = 0;
    this.metronomeRegularVariant = 0;
  }

  private ensureMetronomeAssets(rawCtx: AudioContext): void {
    if (this.metronomeBusCtx && this.metronomeBusCtx !== rawCtx) {
      this.disposeMetronomeBus();
    }

    if (!this.metronomeGain) {
      this.metronomeGain = rawCtx.createGain();
      const masterVol = this.lastAppliedConfig?.masterVolume ?? this.gain?.gain.value ?? 0.85;
      this.metronomeGain.gain.value = this.computeMetronomeGain(masterVol);
      this.metronomeGain.connect(rawCtx.destination);

      if (typeof rawCtx.createWaveShaper === 'function') {
        const guard = rawCtx.createWaveShaper();
        guard.curve = createTransparentPeakGuardCurve(0.86, 0.96, 2049);
        guard.oversample = '2x';
        guard.connect(this.metronomeGain);
        this.metronomePeakGuard = guard;
      }

      this.metronomeBusCtx = rawCtx;
    }

    if (!this.metronomeBufferBank || this.metronomeBufferBank.sampleRate !== rawCtx.sampleRate) {
      this.metronomeBufferBank = buildMetronomeAudioBufferBank(rawCtx);
    }
  }

  private warmMetronomeAssets(): void {
    try {
      const rawCtx = Tone.getContext().rawContext as AudioContext | undefined;
      if (
        rawCtx &&
        typeof rawCtx.createBuffer === 'function' &&
        typeof rawCtx.createBufferSource === 'function'
      ) {
        this.ensureMetronomeAssets(rawCtx);
      }
    } catch {
      // Ignore context lookup errors before audio start
    }
  }

  private scheduleMetronomeClick(atAudioTime: number, isDownbeat: boolean): void {
    const rawCtx = Tone.getContext().rawContext as AudioContext | undefined;
    if (
      !rawCtx ||
      typeof rawCtx.createBuffer !== 'function' ||
      typeof rawCtx.createBufferSource !== 'function'
    ) {
      return;
    }

    const masterVol = this.lastAppliedConfig?.masterVolume ?? this.gain?.gain.value ?? 0.85;
    if (masterVol <= 0.001) return;

    this.ensureMetronomeAssets(rawCtx);
    this.syncMetronomeBusVolume(masterVol, atAudioTime);

    const bank = this.metronomeBufferBank;
    if (!bank) return;
    const variants = isDownbeat ? bank.downbeats : bank.regularBeats;
    const variantIdx = isDownbeat
      ? this.metronomeDownbeatVariant++ % variants.length
      : this.metronomeRegularVariant++ % variants.length;
    const buffer = variants[variantIdx];
    if (!buffer) return;

    const source = rawCtx.createBufferSource();
    source.buffer = buffer;
    source.connect(this.metronomePeakGuard ?? this.metronomeGain!);

    source.start(atAudioTime);
    source.onended = () => {
      try {
        source.disconnect();
      } catch {
        // Ignore disconnect errors
      }
    };
  }

  private getAdaptiveLookaheadSec(): number {
    if (typeof document !== 'undefined' && document.hidden) {
      return 0.8;
    }
    return 0.18;
  }

  private resumeContextIfSuspended(): void {
    try {
      const raw = Tone.getContext().rawContext as AudioContext | undefined;
      if (raw && raw.state === 'suspended' && typeof raw.resume === 'function') {
        void raw.resume();
      }
    } catch {
      // Ignore context state errors in non-browser environments
    }
  }

  private runBackgroundTick = (): void => {
    if (!this.isPlaying) return;
    this.resumeContextIfSuspended();
    this.pumpLookahead(this.getAdaptiveLookaheadSec());
    if (this.isPlaying && this.playbackTickHandler) {
      this.playbackTickHandler(this.getCurrentSongTime());
    }
  };

  private startBackgroundScheduler(): void {
    this.stopBackgroundScheduler();

    if (typeof document !== 'undefined' && !this.visibilityListener) {
      this.visibilityListener = () => {
        if (!this.isPlaying) return;
        this.resumeContextIfSuspended();
        this.pumpLookahead(this.getAdaptiveLookaheadSec());
      };
      document.addEventListener('visibilitychange', this.visibilityListener);
    }

    if (
      typeof Worker !== 'undefined' &&
      typeof Blob !== 'undefined' &&
      typeof URL !== 'undefined' &&
      typeof URL.createObjectURL === 'function'
    ) {
      try {
        const blob = new Blob(
          ['let id = setInterval(() => postMessage(0), 50); self.onclose = () => clearInterval(id);'],
          { type: 'application/javascript' },
        );
        const url = URL.createObjectURL(blob);
        const worker = new Worker(url);
        worker.onmessage = () => {
          this.runBackgroundTick();
        };
        this.schedulerWorker = worker;
        this.schedulerWorkerUrl = url;
        return;
      } catch {
        // Fall through to setInterval fallback if Blob Workers are blocked by CSP
      }
    }

    this.schedulerIntervalId = globalThis.setInterval(this.runBackgroundTick, 50);
  }

  private stopBackgroundScheduler(): void {
    if (this.schedulerWorker) {
      this.schedulerWorker.terminate();
      this.schedulerWorker = null;
    }
    if (this.schedulerWorkerUrl) {
      URL.revokeObjectURL(this.schedulerWorkerUrl);
      this.schedulerWorkerUrl = null;
    }
    if (this.schedulerIntervalId !== null) {
      globalThis.clearInterval(this.schedulerIntervalId);
      this.schedulerIntervalId = null;
    }
    if (this.visibilityListener && typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.visibilityListener);
      this.visibilityListener = null;
    }
  }

  startPlayback(notes: AudioPlayableNote[], startSongTime: number, playbackRate: number): void {
    if (!this.initialized) return;
    // Guarantee no two PianoAudioEngine instances can ever play songs simultaneously
    for (const other of Array.from(liveAudioEngines)) {
      if (other !== this && other.isPlaying) {
        other.pausePlayback();
      }
    }
    liveAudioEngines.add(this);
    this.activeNotes = notes;
    this.prefetchSalamanderNotesIfNeeded(notes);
    this.playbackRate = playbackRate;
    this.anchorSongTime = startSongTime;
    this.anchorAudioTime = Tone.getContext().currentTime;
    this.isPlaying = true;
    this.lastScheduledSongTime = startSongTime - 0.001;
    this.scheduledNextIndex = this.findStartIndex(notes, startSongTime);
    this.scheduledMetronomeIndex = this.findTimeStartIndex(this.metronomeBeats, startSongTime);
    this.resumeContextIfSuspended();
    this.pumpLookahead(this.getAdaptiveLookaheadSec());
    this.startBackgroundScheduler();
  }

  pausePlayback(): number {
    const pos = this.getCurrentSongTime();
    this.isPlaying = false;
    this.stopBackgroundScheduler();
    this.anchorSongTime = pos;
    this.grandPiano?.releaseAll();
    this.synth?.releaseAll();
    return pos;
  }

  seek(songTime: number, notes: AudioPlayableNote[]): void {
    this.anchorSongTime = songTime;
    this.anchorAudioTime = Tone.getContext().currentTime;
    this.lastScheduledSongTime = songTime - 0.001;
    this.grandPiano?.releaseAll();
    this.synth?.releaseAll();
    this.scheduledNextIndex = this.findStartIndex(notes, songTime);
    this.scheduledMetronomeIndex = this.findTimeStartIndex(this.metronomeBeats, songTime);
  }

  setPlaybackRate(rate: number): void {
    if (this.isPlaying) {
      this.anchorSongTime = this.getCurrentSongTime();
      this.anchorAudioTime = Tone.getContext().currentTime;
    }
    this.playbackRate = rate;
  }

  setLoopRange(enabled: boolean, start: number, end: number): void {
    this.loopRange = enabled && end > start ? { enabled: true, start, end } : null;
  }

  /**
   * Mutes or unmutes scheduled MIDI playback notes without stopping the audio clock
   * or metronome — ideal for practicing along to silent falling notes.
   */
  setPlaybackNotesMuted(muted: boolean): void {
    const next = Boolean(muted);
    if (this.playbackNotesMuted === next) return;
    this.playbackNotesMuted = next;
    if (next) {
      this.grandPiano?.releaseAll();
      this.synth?.releaseAll();
    } else if (this.isPlaying) {
      const nowSong = this.getCurrentSongTime();
      this.scheduledNextIndex = this.findStartIndex(this.activeNotes, nowSong);
    }
  }

  isPlaybackNotesMuted(): boolean {
    return this.playbackNotesMuted;
  }

  /**
   * Triggers a single MIDI note immediately using the active instrument voice
   * (used by Practice Wait Mode for accompaniment hand or step playback).
   */
  triggerPlayableNote(note: AudioPlayableNote, playbackRate = 1): void {
    if (this.playbackNotesMuted) return;
    if (!this.grandPiano && !this.synth) return;
    const rate = Math.max(0.1, playbackRate);
    const effectiveDuration = note.audioDuration ?? note.duration;
    const durAudio = Math.max(0.05, effectiveDuration / rate);
    const triggerAudioTime = Tone.now();
    if (this.grandPiano) {
      const vel =
        note.expressionGain !== undefined
          ? Math.min(1, Math.max(0.015, note.velocity * note.expressionGain))
          : note.velocity;
      this.grandPiano.triggerAttackRelease(note.midi, durAudio, triggerAudioTime, vel, {
        softPedal: note.softPedal,
        releaseScale: note.pedalReleaseScale,
        panOffset: note.panOffset,
      });
    } else if (this.synth) {
      const freq = midiNumberToFrequency(note.midi);
      const vel =
        note.expressionGain !== undefined
          ? Math.min(1, Math.max(0.015, note.velocity * note.expressionGain))
          : note.velocity;
      const softScale = note.softPedal ? 1 - 0.25 * note.softPedal : 1;
      this.synth.triggerAttackRelease(freq, durAudio, triggerAudioTime, vel * softScale);
    }
  }

  /**
   * Lookahead audio scheduler called from animation frame / interval.
   * Schedules notes directly onto the Web Audio clock 140ms ahead for rock-solid timing.
   */
  pumpLookahead(lookaheadSec = 0.14): void {
    if (!this.isPlaying || (!this.grandPiano && !this.synth && !this.playbackNotesMuted)) {
      return;
    }
    const nowAudio = Tone.getContext().currentTime;
    const rawSongNow = this.anchorSongTime + (nowAudio - this.anchorAudioTime) * this.playbackRate;
    const songNow = this.wrapLoopIfNeeded(rawSongNow, nowAudio);
    const rawHorizon = songNow + lookaheadSec * this.playbackRate;
    const horizonSong = this.loopRange
      ? Math.min(rawHorizon, this.loopRange.end - 1e-4)
      : rawHorizon;

    while (this.scheduledNextIndex < this.activeNotes.length) {
      const note = this.activeNotes[this.scheduledNextIndex]!;
      if (note.time > horizonSong) break;
      if (!this.playbackNotesMuted) {
        const deltaSong = Math.max(0, note.time - songNow);
        const triggerAudioTime = nowAudio + deltaSong / this.playbackRate;
        const effectiveDuration = note.audioDuration ?? note.duration;
        const durAudio = Math.max(0.04, effectiveDuration / this.playbackRate);
        if (this.grandPiano) {
          const vel =
            note.expressionGain !== undefined
              ? Math.min(1, Math.max(0.015, note.velocity * note.expressionGain))
              : note.velocity;
          this.grandPiano.triggerAttackRelease(note.midi, durAudio, triggerAudioTime, vel, {
            softPedal: note.softPedal,
            releaseScale: note.pedalReleaseScale,
            panOffset: note.panOffset,
          });
        } else if (this.synth) {
          const freq = midiNumberToFrequency(note.midi);
          const vel =
            note.expressionGain !== undefined
              ? Math.min(1, Math.max(0.015, note.velocity * note.expressionGain))
              : note.velocity;
          const softScale = note.softPedal ? 1 - 0.25 * note.softPedal : 1;
          this.synth.triggerAttackRelease(freq, durAudio, triggerAudioTime, vel * softScale);
        }
      }
      this.lastScheduledSongTime = note.time;
      this.scheduledNextIndex += 1;
    }

    if (this.metronomeEnabled && this.metronomeBeats.length > 0) {
      while (this.scheduledMetronomeIndex < this.metronomeBeats.length) {
        const beat = this.metronomeBeats[this.scheduledMetronomeIndex]!;
        if (beat.time > horizonSong) break;
        const deltaSong = Math.max(0, beat.time - songNow);
        const triggerAudioTime = nowAudio + deltaSong / this.playbackRate;
        this.scheduleMetronomeClick(triggerAudioTime, beat.isDownbeat);
        this.scheduledMetronomeIndex += 1;
      }
    }
  }

  noteOn(midi: number, velocity: number): void {
    if (this.grandPiano) {
      this.grandPiano.noteOn(midi, velocity, Tone.now());
      return;
    }
    if (!this.synth) return;
    const freq = midiNumberToFrequency(midi);
    this.sustainedFreqs.delete(freq);
    this.synth.triggerAttack(freq, Tone.now(), velocity);
  }

  noteOff(midi: number): void {
    if (this.grandPiano) {
      this.grandPiano.noteOff(midi, Tone.now());
      return;
    }
    if (!this.synth) return;
    const freq = midiNumberToFrequency(midi);
    if (this.sustainDown) {
      this.sustainedFreqs.add(freq);
      return;
    }
    this.synth.triggerRelease(freq, Tone.now());
  }

  setSustain(down: boolean): void {
    this.pedalSustainDown = down;
    this.syncEffectiveSustain();
  }

  private syncEffectiveSustain(): void {
    const nextDown = this.pedalSustainDown || this.configSustainLatch;
    if (this.grandPiano) {
      this.grandPiano.setSustain(nextDown, Tone.now());
    } else if (this.sustainDown && !nextDown && this.synth) {
      for (const freq of this.sustainedFreqs) {
        this.synth.triggerRelease(freq, Tone.now());
      }
      this.sustainedFreqs.clear();
    }
    this.sustainDown = nextDown;
  }

  releaseAll(): void {
    this.sustainedFreqs.clear();
    this.grandPiano?.releaseAll();
    this.synth?.releaseAll();
  }

  dispose(): void {
    this.lifecycleEpoch += 1;
    this.isPlaying = false;
    liveAudioEngines.delete(this);
    this.stopBackgroundScheduler();
    this.playbackTickHandler = null;
    this.disposeActiveInstrument();
    this.disposeMetronomeBus();
    this.eq?.dispose();
    this.reverb?.dispose();
    this.salamanderBus?.dispose();
    this.gain?.dispose();
    this.masterSafeComp?.dispose();
    this.masterSoftCeiling?.dispose();
    this.referencePeakGuard?.dispose();
    this.salamanderPeakGuard?.dispose();
    this.eq = null;
    this.reverb = null;
    this.salamanderBus = null;
    this.gain = null;
    this.masterSafeComp = null;
    this.masterSoftCeiling = null;
    this.referencePeakGuard = null;
    this.salamanderPeakGuard = null;
    this.masterRoutingMode = 'direct';
    this.initialized = false;
    this.startPromise = null;
    this.lastPrefetchedSalamanderNotes = null;
  }

  private findTimeStartIndex(items: ReadonlyArray<{ time: number }>, songTime: number): number {
    let lo = 0;
    let hi = items.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (items[mid]!.time < songTime - 0.01) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  private findStartIndex(notes: AudioPlayableNote[], songTime: number): number {
    return this.findTimeStartIndex(notes, songTime);
  }
}

export interface AudioRenderProgressInfo {
  currentSec: number;
  totalSec: number;
  renderedNotes?: number;
  totalNotes?: number;
  substage?: 'scheduling' | 'mixing' | 'reverb' | 'postprocess';
}

export interface AudioRenderTimings {
  samplesMs: number;
  mixMs: number;
  reverbMs: number;
  postProcessMs: number;
  noteCount: number;
  sampleStats?: {
    total: number;
    cached: number;
    downloaded: number;
    bytesLoaded: number;
  };
}

export interface RenderMidiAudioOptions {
  includeDecayTail?: boolean;
  maxPolyphony?: number;
  normalizePeak?: boolean;
  preventClipping?: boolean;
  sampleBasePath?: string;
  salamanderOverrides?: Partial<SalamanderConfig>;
  signal?: AbortSignal;
  onSampleProgress?: (completed: number, total: number, info?: SampleLoadProgressInfo) => void;
  onRenderProgress?: (fraction: number, info: AudioRenderProgressInfo) => void;
  onPhaseChange?: (phase: 'samples' | 'rendering' | 'reverb' | 'postprocess') => void;
}

export interface RenderedMasterAudio {
  audioBuffer: AudioBuffer;
  durationSec: number;
  sampleRate: number;
  peakLinear: number;
  peakDb: number;
  rmsDb: number;
  usedStudioSamples: boolean;
  timings: AudioRenderTimings;
}

function perfNowMs(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

function postProcessAudioBuffer(
  buffer: AudioBuffer,
  options: { normalizePeak: boolean; preventClipping: boolean; applyTailFade: boolean },
): { peakLinear: number; peakDb: number; rmsDb: number } {
  const numChannels = buffer.numberOfChannels;
  const len = buffer.length;

  // Apply gentle 25ms end-of-tail fade so decay trails never end with a discontinuity
  if (options.applyTailFade && len > 0) {
    const fadeSamples = Math.min(len, Math.round(buffer.sampleRate * 0.025));
    for (let c = 0; c < numChannels; c++) {
      const data = buffer.getChannelData(c);
      for (let i = 0; i < fadeSamples; i++) {
        const idx = len - fadeSamples + i;
        const gain = 0.5 * (1 + Math.cos((Math.PI * (i + 1)) / fadeSamples));
        data[idx]! *= gain;
      }
    }
  }

  let peak = 0;
  let sumSq = 0;
  for (let c = 0; c < numChannels; c++) {
    const data = buffer.getChannelData(c);
    for (let i = 0; i < len; i++) {
      const v = data[i]!;
      const av = Math.abs(v);
      if (av > peak) peak = av;
      sumSq += v * v;
    }
  }

  let scale = 1;
  if (options.normalizePeak && peak > 1e-4) {
    // Normalize to -1.0 dBFS (0.89125)
    scale = 0.89125 / peak;
  } else if (options.preventClipping && peak > 0.975) {
    // Transparent anti-clipping headroom guard for lossless WAV / FLAC
    scale = 0.975 / peak;
  }

  if (Math.abs(scale - 1) > 1e-5) {
    for (let c = 0; c < numChannels; c++) {
      const data = buffer.getChannelData(c);
      for (let i = 0; i < len; i++) {
        data[i]! *= scale;
      }
    }
    peak *= scale;
    sumSq *= scale * scale;
  }

  const rms = Math.sqrt(sumSq / Math.max(1, len * numChannels));
  const peakDb = peak > 1e-6 ? Number((20 * Math.log10(peak)).toFixed(2)) : -120;
  const rmsDb = rms > 1e-6 ? Number((20 * Math.log10(rms)).toFixed(2)) : -120;

  return { peakLinear: peak, peakDb, rmsDb };
}

/**
 * High-precision deterministic MIDI-to-AudioBuffer renderer supporting full CC 64/66/67
 * pedal dynamics, CC 7/11 volume & expression automation, velocity voicing, and acoustic tail.
 */
export async function renderMidiMasterAudio(
  midi: ParsedMidi,
  config: AudioEngineConfig,
  startTime: number,
  endTime: number,
  sampleRate = 48000,
  options?: RenderMidiAudioOptions,
): Promise<RenderedMasterAudio> {
  if (options?.signal?.aborted) {
    throw new DOMException('Conversion canceled', 'AbortError');
  }

  const rate = Math.min(2, Math.max(0.25, config.playbackRate || 1));
  const sustainOpts = {
    sustainMode: config.sustainMode ?? 'auto',
    sustainAmount: config.sustainAmount ?? 0.65,
  };

  const sustainedNotes = resolveSustainedAudioNotes(midi, sustainOpts);
  let acousticEnd = midi.duration;
  if (options?.includeDecayTail) {
    for (const n of sustainedNotes) {
      const end = n.time + (n.audioDuration ?? n.duration);
      if (end > acousticEnd) acousticEnd = end;
    }
    const releaseTail = Math.max(0.6, (config.noteRelease ?? 0.38) * 2.2);
    const reverbTail = config.reverbWet > 0.02 ? 1.4 : 0.4;
    acousticEnd = Number((acousticEnd + Math.min(3.5, releaseTail + reverbTail)).toFixed(3));
  }

  const effectiveEnd = options?.includeDecayTail
    ? Math.max(endTime > startTime ? endTime : midi.duration, acousticEnd)
    : Math.max(startTime + 0.5, endTime);

  const songSpan = Math.max(0.5, effectiveEnd - startTime);
  const renderDuration = Math.max(0.5, songSpan / rate);

  const audibleNotes = sustainedNotes.filter((n) => {
    const effectiveDur = n.audioDuration ?? n.duration;
    return n.time + effectiveDur >= startTime && n.time <= effectiveEnd;
  });

  let usedStudioSamples = false;
  let samplesMs = 0;
  let sampleStats: AudioRenderTimings['sampleStats'] = undefined;

  const trackSampleProgress = (
    completed: number,
    total: number,
    info?: SampleLoadProgressInfo,
  ) => {
    if (info) {
      sampleStats = {
        total: info.total + info.cachedCount > total ? info.total + info.cachedCount : Math.max(total, info.total),
        cached: info.cachedCount,
        downloaded: info.fetchedCount,
        bytesLoaded: info.bytesLoaded,
      };
    }
    options?.onSampleProgress?.(completed, total, info);
  };

  // 1. Sample preparation BEFORE offline audio context creation (supports ALL sampled presets)
  if (isGrandPreset(config.preset)) {
    const samplesStart = perfNowMs();
    options?.onPhaseChange?.('samples');
    if (config.preset === 'salamander') {
      usedStudioSamples = await prepareSalamanderSamplesForNotes(
        audibleNotes,
        options?.sampleBasePath ?? getDefaultSalamanderBasePath(),
        {
          includePedalSamples: false,
          signal: options?.signal,
          onProgress: (completed, total, info) => {
            if (info) {
              sampleStats = {
                total: info.fetchedCount === 0 && info.completed === info.total
                  ? info.total
                  : info.total + info.cachedCount,
                cached: info.cachedCount,
                downloaded: info.fetchedCount,
                bytesLoaded: info.bytesLoaded,
              };
            }
            options?.onSampleProgress?.(completed, total, info);
          },
        },
      );
    } else {
      const samplesLoaded = await prepareSamplesForPreset(config.preset, options?.sampleBasePath, {
        sampleRate,
        signal: options?.signal,
        onProgress: trackSampleProgress,
      });
      usedStudioSamples = samplesLoaded;
    }
    samplesMs = perfNowMs() - samplesStart;
    if (options?.signal?.aborted) {
      throw new DOMException('Conversion canceled', 'AbortError');
    }
  }

  let audioBuffer: AudioBuffer;
  let mixMs = 0;
  let reverbMs = 0;

  if (config.preset === 'salamander') {
    // 2A. Ultra-fast direct Float32 offline mixer for Salamander (50x-150x faster than node-per-note OfflineAudioContext)
    options?.onPhaseChange?.('rendering');
    const directRes = await renderSalamanderOfflineDirect(
      midi,
      audibleNotes,
      config,
      startTime,
      renderDuration,
      sampleRate,
      rate,
      {
        sampleBasePath: options?.sampleBasePath,
        maxPolyphony: options?.maxPolyphony ?? DEFAULT_REFERENCE_GRAND_CONFIG.offlineMaxPolyphony,
        salamanderOverrides: options?.salamanderOverrides,
        signal: options?.signal,
        onMixProgress: (fraction, renderedNotes, totalNotes) => {
          options?.onRenderProgress?.(fraction * 0.85, {
            currentSec: fraction * renderDuration,
            totalSec: renderDuration,
            renderedNotes,
            totalNotes,
            substage: 'mixing',
          });
        },
        onReverbProgress: (fraction, currentSec, totalSec) => {
          if (fraction === 0) {
            options?.onPhaseChange?.('reverb');
          }
          options?.onRenderProgress?.(0.85 + fraction * 0.15, {
            currentSec,
            totalSec,
            renderedNotes: audibleNotes.length,
            totalNotes: audibleNotes.length,
            substage: 'reverb',
          });
        },
      },
    );
    audioBuffer = directRes.audioBuffer;
    usedStudioSamples = directRes.usedStudioSamples;
    mixMs = directRes.mixMs;
    reverbMs = directRes.reverbMs;
  } else {
    // 2B. Fast chunk-scheduled OfflineAudioContext for other presets (skips Tone._renderClock & double Reverb.generate)
    options?.onPhaseChange?.('rendering');
    const renderStart = perfNowMs();
    const originalContext = Tone.getContext();
    const offlineCtx = new Tone.OfflineContext(2, renderDuration, sampleRate);
    Tone.setContext(offlineCtx);

    const rawCtx = offlineCtx.rawContext as unknown as OfflineAudioContext;
    let grand: ConcertGrandInstrument | RichGrandInstrument | ReferenceGrandInstrument | null = null;
    let synth: Tone.PolySynth | null = null;

    try {
      const gain = new Tone.Gain(config.masterVolume);
      if (config.preset === 'rich-grand') {
        const ceiling = new Tone.WaveShaper(createSoftCeilingCurve(0.64, 0.94, 4097));
        ceiling.oversample = '2x';
        const comp = new Tone.Compressor({
          threshold: -4.5,
          ratio: 10,
          attack: 0.002,
          release: 0.14,
          knee: 6,
        }).connect(ceiling);
        ceiling.toDestination();
        gain.connect(comp);
      } else if (config.preset === 'reference-grand') {
        const guard = new Tone.WaveShaper(createTransparentPeakGuardCurve(0.88, 0.975, 4097));
        guard.oversample = '2x';
        guard.toDestination();
        gain.connect(guard);
      } else {
        gain.toDestination();
      }

      // Fast cached stereo room reverb via native ConvolverNode (skips 2x Tone.Reverb OfflineContexts)
      const reverbWet = resolveReverbWet(config.preset, config.reverbWet);
      let eqDestination: Tone.ToneAudioNode | AudioNode = gain;
      if (reverbWet > 0.001) {
        const reverbInput = offlineCtx.createGain();
        const dryPass = offlineCtx.createGain();
        dryPass.gain.value = 1 - reverbWet;
        const wetSend = offlineCtx.createGain();
        wetSend.gain.value = reverbWet;

        const decaySec =
          config.preset === 'reference-grand'
            ? DEFAULT_REFERENCE_GRAND_CONFIG.roomDecaySec
            : 1.25;
        const preDelaySec =
          config.preset === 'reference-grand'
            ? DEFAULT_REFERENCE_GRAND_CONFIG.roomPreDelaySec
            : 0.012;
        const ir = getCachedRoomReverbIr(sampleRate, decaySec, preDelaySec);
        const irBuf = offlineCtx.createBuffer(2, ir.left.length, sampleRate);
        irBuf.getChannelData(0).set(ir.left);
        irBuf.getChannelData(1).set(ir.right);

        const convolver = offlineCtx.createConvolver();
        convolver.normalize = true;
        convolver.buffer = irBuf;

        reverbInput.connect(dryPass);
        Tone.connect(dryPass, gain);
        reverbInput.connect(wetSend);
        wetSend.connect(convolver);
        Tone.connect(convolver, gain);
        eqDestination = reverbInput;
      }

      const eq = new Tone.EQ3({ low: config.eqLow, mid: 0, high: config.eqHigh });
      if (eqDestination instanceof Tone.ToneAudioNode) {
        eq.connect(eqDestination);
      } else {
        Tone.connect(eq, eqDestination);
      }

      if (isGrandPreset(config.preset)) {
        const maxPoly =
          options?.maxPolyphony ??
          (config.preset === 'reference-grand'
            ? DEFAULT_REFERENCE_GRAND_CONFIG.offlineMaxPolyphony
            : 192);
        grand =
          config.preset === 'reference-grand'
            ? new ReferenceGrandInstrument(eq, { maxPolyphony: maxPoly })
            : config.preset === 'rich-grand'
              ? new RichGrandInstrument(eq, { maxPolyphony: maxPoly })
              : new ConcertGrandInstrument(eq, { maxPolyphony: maxPoly });
        grand.setNoteRelease(config.noteRelease ?? 0.38);

        for (const tr of midi.tracks) {
          const curve = buildTrackGainAutomation(tr, midi.tracks);
          if (curve.length > 1 || (curve[0] && Math.abs(curve[0].gain - 1) > 1e-4)) {
            grand.setTrackGainSchedule(tr.index, curve, startTime, rate);
          }
        }
      } else {
        synth = createSynthForPreset(config.preset).connect(eq);
        synth.maxPolyphony = Math.min(128, options?.maxPolyphony ?? 96);
      }

      // Pre-sort notes by relative audio onset time for clean chunked scheduling
      const scheduledEvents = audibleNotes
        .map((note) => {
          const effectiveDur = note.audioDuration ?? note.duration;
          const noteEnd = note.time + effectiveDur;
          const relSongTime = Math.max(0, note.time - startTime);
          const relAudioTime = relSongTime / rate;
          const remainingSongDur = note.time < startTime ? noteEnd - startTime : effectiveDur;
          const durAudio = Math.max(
            0.04,
            Math.min(remainingSongDur / rate, renderDuration - relAudioTime),
          );
          return { note, relAudioTime, durAudio };
        })
        .filter((ev) => ev.relAudioTime < renderDuration)
        .sort((a, b) => a.relAudioTime - b.relAudioTime);

      let eventCursor = 0;
      const scheduleUpTo = (horizonSec: number): void => {
        const prevCtx = Tone.getContext();
        Tone.setContext(offlineCtx);
        try {
          while (eventCursor < scheduledEvents.length) {
            const ev = scheduledEvents[eventCursor]!;
            if (ev.relAudioTime > horizonSec) break;
            if (grand) {
              grand.triggerAttackRelease(ev.note.midi, ev.durAudio, ev.relAudioTime, ev.note.velocity, {
                softPedal: ev.note.softPedal,
                releaseScale: ev.note.pedalReleaseScale,
                panOffset: ev.note.panOffset,
                trackIndex: ev.note.trackIndex,
              });
            } else if (synth) {
              const exprMult = ev.note.expressionGain ?? 1;
              const softMult = ev.note.softPedal ? 1 - 0.25 * ev.note.softPedal : 1;
              synth.triggerAttackRelease(
                midiNumberToFrequency(ev.note.midi),
                ev.durAudio,
                ev.relAudioTime,
                Math.min(1, Math.max(0.015, ev.note.velocity * exprMult * softMult)),
              );
            }
            eventCursor++;
          }
        } finally {
          Tone.setContext(prevCtx);
        }
      };

      const canSuspend = typeof rawCtx.suspend === 'function' && renderDuration > 6;
      const chunkSec = Math.max(6, Math.min(10, renderDuration / 10));
      let abortedMidRender = false;

      if (canSuspend) {
        // Schedule first chunk [0, chunkSec] and register suspend checkpoints to prune finished nodes
        scheduleUpTo(chunkSec);
        options?.onRenderProgress?.(0, {
          currentSec: 0,
          totalSec: renderDuration,
          renderedNotes: eventCursor,
          totalNotes: scheduledEvents.length,
          substage: 'mixing',
        });

        const scheduleCheckpoint = (t: number): void => {
          if (t >= renderDuration - 0.1) return;
          rawCtx
            .suspend(t)
            .then(async () => {
              if (options?.signal?.aborted) {
                abortedMidRender = true;
                return rawCtx.resume();
              }
              grand?.pruneFinishedOfflineVoices(t);
              scheduleUpTo(t + chunkSec);
              options?.onRenderProgress?.(Math.min(0.98, t / renderDuration), {
                currentSec: t,
                totalSec: renderDuration,
                renderedNotes: eventCursor,
                totalNotes: scheduledEvents.length,
                substage: 'mixing',
              });
              await yieldCooperative();
              scheduleCheckpoint(t + chunkSec);
              return rawCtx.resume();
            })
            .catch(() => {
              // Ignore if offline context has already settled
            });
        };
        scheduleCheckpoint(chunkSec);
      } else {
        scheduleUpTo(renderDuration + 1);
      }

      // Restore live Tone context BEFORE awaiting startRendering so UI/other code sees originalContext
      Tone.setContext(originalContext);
      audioBuffer = await rawCtx.startRendering();
      if (abortedMidRender || options?.signal?.aborted) {
        throw new DOMException('Conversion canceled', 'AbortError');
      }
      options?.onRenderProgress?.(1, {
        currentSec: renderDuration,
        totalSec: renderDuration,
        renderedNotes: scheduledEvents.length,
        totalNotes: scheduledEvents.length,
        substage: 'mixing',
      });
    } finally {
      Tone.setContext(originalContext);
    }
    mixMs = perfNowMs() - renderStart;
  }

  if (options?.signal?.aborted) {
    throw new DOMException('Conversion canceled', 'AbortError');
  }

  const postStart = perfNowMs();
  options?.onPhaseChange?.('postprocess');
  options?.onRenderProgress?.(1, {
    currentSec: renderDuration,
    totalSec: renderDuration,
    renderedNotes: audibleNotes.length,
    totalNotes: audibleNotes.length,
    substage: 'postprocess',
  });
  await yieldCooperative();

  const stats = postProcessAudioBuffer(audioBuffer, {
    normalizePeak: options?.normalizePeak ?? false,
    preventClipping: options?.preventClipping ?? true,
    applyTailFade: Boolean(options?.includeDecayTail),
  });
  const postProcessMs = perfNowMs() - postStart;

  return {
    audioBuffer,
    durationSec: audioBuffer.duration,
    sampleRate: audioBuffer.sampleRate,
    peakLinear: stats.peakLinear,
    peakDb: stats.peakDb,
    rmsDb: stats.rmsDb,
    usedStudioSamples,
    timings: {
      samplesMs,
      mixMs,
      reverbMs,
      postProcessMs,
      noteCount: audibleNotes.length,
      sampleStats,
    },
  };
}

/**
 * Deterministic offline audio rendering for video export using Tone.Offline.
 */
export async function renderMidiToAudioBuffer(
  midi: ParsedMidi,
  config: AudioEngineConfig,
  startTime: number,
  endTime: number,
  sampleRate = 48000,
  options?: RenderMidiAudioOptions,
): Promise<AudioBuffer> {
  const res = await renderMidiMasterAudio(midi, config, startTime, endTime, sampleRate, options);
  return res.audioBuffer;
}

/**
 * Computes normalized timeline waveform/energy peaks directly from MIDI note density and velocities.
 */
export function computeMidiEnergyPeaks(midi: ParsedMidi | null, bucketCount = 160): number[] {
  if (!midi || midi.duration <= 0 || midi.totalNotes === 0) {
    return new Array<number>(bucketCount).fill(0.08);
  }
  const buckets = new Float32Array(bucketCount);
  const secPerBucket = midi.duration / bucketCount;

  for (const track of midi.tracks) {
    if (track.muted || !track.visible) continue;
    for (const n of track.notes) {
      const startB = Math.max(0, Math.floor(n.time / secPerBucket));
      const endB = Math.min(bucketCount - 1, Math.floor((n.time + n.duration) / secPerBucket));
      for (let b = startB; b <= endB; b++) {
        buckets[b] = Math.min(1, buckets[b]! + n.velocity * 0.35);
      }
    }
  }

  let maxVal = 0.01;
  for (let i = 0; i < bucketCount; i++) {
    if (buckets[i]! > maxVal) maxVal = buckets[i]!;
  }
  return Array.from(buckets, (v) => Math.max(0.06, Math.min(1, v / maxVal)));
}
