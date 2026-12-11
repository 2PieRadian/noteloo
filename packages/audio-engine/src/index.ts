import {
  resolveSustainedAudioNotes,
  type AudioEngineConfig,
  type AudioPlayableNote,
  type ParsedMidi,
} from '@noteloo/shared';
import * as Tone from 'tone';

export function midiNumberToFrequency(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

function createSynthForPreset(preset: AudioEngineConfig['preset']): Tone.PolySynth {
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
      return new Tone.PolySynth(Tone.Synth, {
        oscillator: { type: 'triangle' },
        envelope: { attack: 0.02, decay: 1.1, sustain: 0.2, release: 1.4 },
      });
    case 'concert-grand':
    default:
      return new Tone.PolySynth(Tone.AMSynth, {
        harmonicity: 2.0,
        oscillator: { type: 'triangle8' },
        envelope: { attack: 0.004, decay: 1.6, sustain: 0.18, release: 1.25 },
        modulation: { type: 'sine' },
        modulationEnvelope: { attack: 0.002, decay: 0.45, sustain: 0.05, release: 0.3 },
      });
  }
}

/**
 * Audio-clock-synchronized Tone.js engine for real-time MIDI playback & live keyboard input.
 */
export class PianoAudioEngine {
  private synth: Tone.PolySynth | null = null;
  private eq: Tone.EQ3 | null = null;
  private reverb: Tone.Reverb | null = null;
  private gain: Tone.Gain | null = null;
  private currentPreset: AudioEngineConfig['preset'] = 'concert-grand';
  private initialized = false;

  // Audio-clock transport tracking
  private isPlaying = false;
  private anchorAudioTime = 0;
  private anchorSongTime = 0;
  private playbackRate = 1;
  private scheduledNextIndex = 0;
  private activeNotes: AudioPlayableNote[] = [];
  private sustainDown = false;
  private readonly sustainedFreqs = new Set<number>();

  async ensureStarted(config: AudioEngineConfig): Promise<void> {
    await Tone.start();
    if (!this.initialized) {
      this.gain = new Tone.Gain(config.masterVolume).toDestination();
      this.reverb = new Tone.Reverb({ decay: 2.4, wet: config.reverbWet }).connect(this.gain);
      this.eq = new Tone.EQ3({
        low: config.eqLow,
        mid: 0,
        high: config.eqHigh,
      }).connect(this.reverb);
      this.currentPreset = config.preset;
      this.synth = createSynthForPreset(config.preset).connect(this.eq);
      this.synth.maxPolyphony = 48;
      this.initialized = true;
    } else {
      this.applyConfig(config);
    }
  }

  applyConfig(config: AudioEngineConfig): void {
    this.playbackRate = config.playbackRate;
    if (!this.initialized) return;

    if (this.gain) {
      this.gain.gain.rampTo(config.masterVolume, 0.04);
    }
    if (this.reverb) {
      this.reverb.wet.value = config.reverbWet;
    }
    if (this.eq) {
      this.eq.low.value = config.eqLow;
      this.eq.high.value = config.eqHigh;
    }
    if (config.preset !== this.currentPreset && this.eq) {
      const old = this.synth;
      this.currentPreset = config.preset;
      this.synth = createSynthForPreset(config.preset).connect(this.eq);
      this.synth.maxPolyphony = 48;
      old?.releaseAll();
      old?.dispose();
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

  startPlayback(notes: AudioPlayableNote[], startSongTime: number, playbackRate: number): void {
    this.activeNotes = notes;
    this.playbackRate = playbackRate;
    this.anchorSongTime = startSongTime;
    this.anchorAudioTime = Tone.getContext().currentTime;
    this.isPlaying = true;
    this.scheduledNextIndex = this.findStartIndex(notes, startSongTime);
  }

  pausePlayback(): number {
    const pos = this.getCurrentSongTime();
    this.isPlaying = false;
    this.anchorSongTime = pos;
    this.synth?.releaseAll();
    return pos;
  }

  seek(songTime: number, notes: AudioPlayableNote[]): void {
    this.anchorSongTime = songTime;
    this.anchorAudioTime = Tone.getContext().currentTime;
    this.synth?.releaseAll();
    this.scheduledNextIndex = this.findStartIndex(notes, songTime);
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
   * Schedules notes directly onto the Web Audio clock 120ms ahead for rock-solid timing.
   */
  pumpLookahead(lookaheadSec = 0.14): void {
    if (!this.isPlaying || !this.synth || this.activeNotes.length === 0) return;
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
      const freq = midiNumberToFrequency(note.midi);
      this.synth.triggerAttackRelease(freq, durAudio, triggerAudioTime, note.velocity);
      this.scheduledNextIndex += 1;
    }
  }

  noteOn(midi: number, velocity: number): void {
    if (!this.synth) return;
    const freq = midiNumberToFrequency(midi);
    this.sustainedFreqs.delete(freq);
    this.synth.triggerAttack(freq, Tone.now(), velocity);
  }

  noteOff(midi: number): void {
    if (!this.synth) return;
    const freq = midiNumberToFrequency(midi);
    if (this.sustainDown) {
      this.sustainedFreqs.add(freq);
      return;
    }
    this.synth.triggerRelease(freq, Tone.now());
  }

  setSustain(down: boolean): void {
    if (this.sustainDown && !down && this.synth) {
      for (const freq of this.sustainedFreqs) {
        this.synth.triggerRelease(freq, Tone.now());
      }
      this.sustainedFreqs.clear();
    }
    this.sustainDown = down;
  }

  releaseAll(): void {
    this.sustainedFreqs.clear();
    this.synth?.releaseAll();
  }

  dispose(): void {
    this.isPlaying = false;
    this.synth?.dispose();
    this.eq?.dispose();
    this.reverb?.dispose();
    this.gain?.dispose();
    this.synth = null;
    this.eq = null;
    this.reverb = null;
    this.gain = null;
    this.initialized = false;
  }

  private findStartIndex(notes: AudioPlayableNote[], songTime: number): number {
    let lo = 0;
    let hi = notes.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (notes[mid]!.time < songTime - 0.01) lo = mid + 1;
      else hi = mid;
    }
    return lo;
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
  const audibleNotes = resolveSustainedAudioNotes(midi).filter((n) => {
    const effectiveDur = n.audioDuration ?? n.duration;
    return n.time + effectiveDur >= startTime && n.time <= endTime;
  });

  const toneBuf = await Tone.Offline(
    async () => {
      const gain = new Tone.Gain(config.masterVolume).toDestination();
      const reverb = new Tone.Reverb({ decay: 2.2, wet: config.reverbWet }).connect(gain);
      await reverb.generate();
      const eq = new Tone.EQ3({ low: config.eqLow, mid: 0, high: config.eqHigh }).connect(reverb);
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
