import {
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
} from './concertGrand.js';
import {
  RichGrandInstrument,
  createSoftCeilingCurve,
  prepareRichGrandSamples,
} from './richGrand.js';

export {
  CONCERT_GRAND_ANCHOR_MIDIS,
  ConcertGrandInstrument,
  SALAMANDER_SAMPLE_MAP,
  getConcertGrandPcmBank,
  prepareConcertGrandSamples,
  preloadConcertGrandSamples,
} from './concertGrand.js';
export {
  RichGrandInstrument,
  createSoftCeilingCurve,
  getRichGrandPcmBank,
  prepareRichGrandSamples,
  softLimitSample,
} from './richGrand.js';

export function midiNumberToFrequency(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

function isGrandPreset(
  preset: AudioEngineConfig['preset'],
): preset is 'concert-grand' | 'rich-grand' {
  return preset === 'concert-grand' || preset === 'rich-grand';
}

function prepareSamplesForPreset(preset: AudioEngineConfig['preset']): Promise<boolean> {
  if (preset === 'rich-grand') return prepareRichGrandSamples();
  if (preset === 'concert-grand') return prepareConcertGrandSamples();
  return Promise.resolve(false);
}

function resolveReverbWet(preset: AudioEngineConfig['preset'], reverbWet: number): number {
  if (preset === 'concert-grand') return Math.min(0.42, reverbWet * 0.42);
  if (preset === 'rich-grand') return Math.min(0.45, reverbWet * 0.44);
  return reverbWet;
}

function createSynthForPreset(
  preset: Exclude<AudioEngineConfig['preset'], 'concert-grand' | 'rich-grand'>,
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

/**
 * Audio-clock-synchronized Tone.js engine for real-time MIDI playback & live keyboard input.
 */
export class PianoAudioEngine {
  private grandPiano: ConcertGrandInstrument | RichGrandInstrument | null = null;
  private synth: Tone.PolySynth | null = null;
  private eq: Tone.EQ3 | null = null;
  private reverb: Tone.Reverb | null = null;
  private gain: Tone.Gain | null = null;
  private masterSafeComp: Tone.Compressor | null = null;
  private masterSoftCeiling: Tone.WaveShaper | null = null;
  private masterProtectionActive = false;
  private currentPreset: AudioEngineConfig['preset'] = 'rich-grand';
  private initialized = false;
  private startPromise: Promise<void> | null = null;

  // Audio-clock transport tracking
  private isPlaying = false;
  private anchorAudioTime = 0;
  private anchorSongTime = 0;
  private playbackRate = 1;
  private scheduledNextIndex = 0;
  private lastScheduledSongTime = -Infinity;
  private activeNotes: AudioPlayableNote[] = [];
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

  // Tempo-synced metronome
  private metronomeEnabled = false;
  private metronomeBeats: Array<{ time: number; isDownbeat: boolean }> = [];
  private scheduledMetronomeIndex = 0;
  private metronomeGain: GainNode | null = null;

  async ensureStarted(config: AudioEngineConfig): Promise<void> {
    if (this.initialized) {
      this.applyConfig(config);
      if (isGrandPreset(config.preset)) {
        await this.upgradeGrandSamplesIfNeeded();
      }
      return;
    }
    if (this.startPromise) {
      await this.startPromise;
      this.applyConfig(config);
      return;
    }

    this.startPromise = (async () => {
      const samplePrep = prepareSamplesForPreset(config.preset);
      await Tone.start();
      await samplePrep;
      if (this.initialized) return;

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

      this.syncMasterOutputRouting(config.preset);

      this.reverb = new Tone.Reverb({
        decay: 1.15,
        preDelay: 0.012,
        wet: resolveReverbWet(config.preset, config.reverbWet),
      }).connect(this.gain);
      await this.reverb.ready;
      this.eq = new Tone.EQ3({
        low: config.eqLow,
        mid: 0,
        high: config.eqHigh,
      }).connect(this.reverb);

      this.noteReleaseSec = config.noteRelease ?? 0.38;
      this.configSustainLatch = config.sustainMode === 'always' && (config.sustainAmount ?? 0.65) > 0;
      this.sustainDown = this.pedalSustainDown || this.configSustainLatch;
      this.mountInstrument(config.preset);
      this.playbackRate = config.playbackRate;
      this.initialized = true;
    })();

    try {
      await this.startPromise;
    } finally {
      this.startPromise = null;
    }
  }

  private syncMasterOutputRouting(preset: AudioEngineConfig['preset']): void {
    if (!this.gain) return;
    const shouldProtect = preset === 'rich-grand';
    if (this.masterProtectionActive === shouldProtect && this.initialized) return;

    this.gain.disconnect();
    if (shouldProtect && this.masterSafeComp) {
      this.gain.connect(this.masterSafeComp);
      this.masterProtectionActive = true;
    } else {
      this.gain.toDestination();
      this.masterProtectionActive = false;
    }
  }

  private async upgradeGrandSamplesIfNeeded(): Promise<void> {
    const targetPreset = this.currentPreset;
    if (!isGrandPreset(targetPreset)) return;
    const loaded = await prepareSamplesForPreset(targetPreset);
    if (
      loaded &&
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
    if (preset === 'rich-grand') {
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
    this.playbackRate = config.playbackRate;
    this.noteReleaseSec = config.noteRelease ?? 0.38;
    this.configSustainLatch = config.sustainMode === 'always' && (config.sustainAmount ?? 0.65) > 0;
    if (!this.initialized) {
      if (isGrandPreset(config.preset)) {
        preloadConcertGrandSamples();
      }
      return;
    }

    if (this.gain) {
      this.gain.gain.rampTo(config.masterVolume, 0.04);
    }
    if (this.reverb) {
      this.reverb.wet.value = resolveReverbWet(config.preset, config.reverbWet);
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
      this.disposeActiveInstrument();
      this.mountInstrument(config.preset);
      if (isGrandPreset(config.preset)) {
        void this.upgradeGrandSamplesIfNeeded();
      }
    }
  }

  setActiveNotes(notes: AudioPlayableNote[]): void {
    this.activeNotes = notes;
    if (this.isPlaying) {
      const resumeFrom = Math.max(this.getCurrentSongTime(), this.lastScheduledSongTime + 1e-4);
      this.scheduledNextIndex = this.findStartIndex(notes, resumeFrom);
    }
  }

  /**
   * Returns current song playback time directly derived from Web Audio Context hardware clock.
   */
  getCurrentSongTime(): number {
    if (!this.isPlaying) return this.anchorSongTime;
    const now = Tone.getContext().currentTime;
    return this.anchorSongTime + (now - this.anchorAudioTime) * this.playbackRate;
  }

  setPlaybackTickHandler(handler: ((songTime: number) => void) | null): void {
    this.playbackTickHandler = handler;
  }

  setMetronomeEnabled(enabled: boolean): void {
    this.metronomeEnabled = enabled;
    if (enabled && this.isPlaying) {
      this.scheduledMetronomeIndex = this.findTimeStartIndex(
        this.metronomeBeats,
        this.getCurrentSongTime(),
      );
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

  private scheduleMetronomeClick(atAudioTime: number, isDownbeat: boolean): void {
    const rawCtx = Tone.getContext().rawContext as AudioContext | undefined;
    if (!rawCtx || typeof rawCtx.createOscillator !== 'function') return;

    if (!this.metronomeGain) {
      this.metronomeGain = rawCtx.createGain();
      this.metronomeGain.gain.value = 0.45;
      this.metronomeGain.connect(rawCtx.destination);
    }

    const masterVol = this.gain?.gain.value ?? 0.85;
    if (masterVol <= 0.001) return;
    this.metronomeGain.gain.value = 0.45 * Math.min(1.4, Math.max(0.3, masterVol));

    const osc = rawCtx.createOscillator();
    const env = rawCtx.createGain();
    osc.type = 'triangle';

    const startFreq = isDownbeat ? 1320 : 880;
    const endFreq = isDownbeat ? 880 : 600;
    const peakGain = isDownbeat ? 0.72 : 0.42;
    const dur = isDownbeat ? 0.036 : 0.028;

    osc.frequency.setValueAtTime(startFreq, atAudioTime);
    osc.frequency.exponentialRampToValueAtTime(endFreq, atAudioTime + dur * 0.7);

    env.gain.setValueAtTime(0.0001, atAudioTime);
    env.gain.linearRampToValueAtTime(peakGain, atAudioTime + 0.002);
    env.gain.exponentialRampToValueAtTime(0.0001, atAudioTime + dur);

    osc.connect(env);
    env.connect(this.metronomeGain);

    osc.start(atAudioTime);
    osc.stop(atAudioTime + dur + 0.008);
    osc.onended = () => {
      try {
        osc.disconnect();
        env.disconnect();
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
    this.activeNotes = notes;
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

  /**
   * Lookahead audio scheduler called from animation frame / interval.
   * Schedules notes directly onto the Web Audio clock 140ms ahead for rock-solid timing.
   */
  pumpLookahead(lookaheadSec = 0.14): void {
    if (!this.isPlaying || (!this.grandPiano && !this.synth)) {
      return;
    }
    const nowAudio = Tone.getContext().currentTime;
    const songNow = this.anchorSongTime + (nowAudio - this.anchorAudioTime) * this.playbackRate;
    const horizonSong = songNow + lookaheadSec * this.playbackRate;

    while (this.scheduledNextIndex < this.activeNotes.length) {
      const note = this.activeNotes[this.scheduledNextIndex]!;
      if (note.time > horizonSong) break;
      const deltaSong = Math.max(0, note.time - songNow);
      const triggerAudioTime = nowAudio + deltaSong / this.playbackRate;
      const effectiveDuration = note.audioDuration ?? note.duration;
      const durAudio = Math.max(0.04, effectiveDuration / this.playbackRate);
      if (this.grandPiano) {
        this.grandPiano.triggerAttackRelease(note.midi, durAudio, triggerAudioTime, note.velocity);
      } else if (this.synth) {
        const freq = midiNumberToFrequency(note.midi);
        this.synth.triggerAttackRelease(freq, durAudio, triggerAudioTime, note.velocity);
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
    this.isPlaying = false;
    this.stopBackgroundScheduler();
    this.playbackTickHandler = null;
    this.disposeActiveInstrument();
    try {
      this.metronomeGain?.disconnect();
    } catch {
      // Ignore disconnect errors
    }
    this.metronomeGain = null;
    this.eq?.dispose();
    this.reverb?.dispose();
    this.gain?.dispose();
    this.masterSafeComp?.dispose();
    this.masterSoftCeiling?.dispose();
    this.eq = null;
    this.reverb = null;
    this.gain = null;
    this.masterSafeComp = null;
    this.masterSoftCeiling = null;
    this.masterProtectionActive = false;
    this.initialized = false;
    this.startPromise = null;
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

/**
 * Deterministic offline audio rendering for video export using Tone.Offline.
 */
export async function renderMidiToAudioBuffer(
  midi: ParsedMidi,
  config: AudioEngineConfig,
  startTime: number,
  endTime: number,
  sampleRate = 48000,
): Promise<AudioBuffer> {
  const duration = Math.max(0.5, endTime - startTime);
  const audibleNotes = resolveSustainedAudioNotes(midi, {
    sustainMode: config.sustainMode ?? 'auto',
    sustainAmount: config.sustainAmount ?? 0.65,
  }).filter((n) => {
    const effectiveDur = n.audioDuration ?? n.duration;
    return n.time + effectiveDur >= startTime && n.time <= endTime;
  });

  const toneBuf = await Tone.Offline(
    async () => {
      await prepareSamplesForPreset(config.preset);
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
      } else {
        gain.toDestination();
      }
      const reverb = new Tone.Reverb({
        decay: 1.15,
        preDelay: 0.012,
        wet: resolveReverbWet(config.preset, config.reverbWet),
      }).connect(gain);
      await reverb.generate();
      const eq = new Tone.EQ3({ low: config.eqLow, mid: 0, high: config.eqHigh }).connect(reverb);

      if (isGrandPreset(config.preset)) {
        const grand =
          config.preset === 'rich-grand'
            ? new RichGrandInstrument(eq)
            : new ConcertGrandInstrument(eq);
        grand.setNoteRelease(config.noteRelease ?? 0.38);
        for (const note of audibleNotes) {
          const effectiveDur = note.audioDuration ?? note.duration;
          const noteEnd = note.time + effectiveDur;
          const relTime = Math.max(0, note.time - startTime);
          if (relTime >= duration) continue;
          const remainingDur = note.time < startTime ? noteEnd - startTime : effectiveDur;
          const dur = Math.max(0.05, Math.min(remainingDur, duration - relTime));
          grand.triggerAttackRelease(note.midi, dur, relTime, note.velocity);
        }
      } else {
        const synth = createSynthForPreset(config.preset).connect(eq);
        synth.maxPolyphony = 48;

        for (const note of audibleNotes) {
          const effectiveDur = note.audioDuration ?? note.duration;
          const noteEnd = note.time + effectiveDur;
          const relTime = Math.max(0, note.time - startTime);
          if (relTime >= duration) continue;
          const remainingDur = note.time < startTime ? noteEnd - startTime : effectiveDur;
          const dur = Math.max(0.05, Math.min(remainingDur, duration - relTime));
          synth.triggerAttackRelease(
            midiNumberToFrequency(note.midi),
            dur,
            relTime,
            note.velocity,
          );
        }
      }
    },
    duration,
    2,
    sampleRate,
  );

  return toneBuf.get()!;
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
