import {
  resolveSustainedAudioNotes,
  type AudioPlayableNote,
  type MidiNote,
  type MidiTrackConfig,
  type ParsedMidi,
  type SustainResolutionOptions,
} from '@noteloo/shared';

export interface ActiveNoteSlice {
  note: MidiNote;
  track: MidiTrackConfig;
  progress: number; // 0..1 while struck
  isActive: boolean;
}

export interface FlattenedMidiIndex {
  notes: MidiNote[];
  audioNotes: AudioPlayableNote[];
  trackByIndex: Map<number, MidiTrackConfig>;
  maxNoteDuration: number;
}

export interface MetronomeBeat {
  time: number;
  beatIndex: number;
  beatInBar: number;
  isDownbeat: boolean;
  bpm: number;
  numerator: number;
  denominator: number;
}

/**
 * Returns the active MIDI tempo (BPM) at the given song timestamp.
 */
export function getMidiBpmAtTime(midi: ParsedMidi | null, songTime: number): number {
  if (!midi) return 120;
  const fallback = midi.bpm > 0 ? midi.bpm : 120;
  const tempos = midi.tempos;
  if (!tempos || tempos.length === 0) return fallback;

  // Fast zero-allocation path when tempos are already ordered and positive
  let isOrdered = true;
  let active = -1;
  let firstValid = -1;
  for (let i = 0; i < tempos.length; i++) {
    const t = tempos[i]!;
    if (t.bpm <= 0) {
      isOrdered = false;
      break;
    }
    if (i > 0 && t.time < tempos[i - 1]!.time) {
      isOrdered = false;
      break;
    }
    if (firstValid < 0) firstValid = t.bpm;
    if (t.time <= songTime + 1e-6) {
      active = t.bpm;
    } else if (isOrdered) {
      break;
    }
  }
  if (isOrdered) {
    return active > 0 ? active : firstValid > 0 ? firstValid : fallback;
  }

  const sorted = tempos.filter((t) => t.bpm > 0).sort((a, b) => a.time - b.time);
  if (sorted.length === 0) return fallback;

  let resolved = sorted[0]!.bpm;
  for (const t of sorted) {
    if (t.time <= songTime + 1e-6) {
      resolved = t.bpm;
    } else {
      break;
    }
  }
  return resolved;
}

function normalizeMidiTimeSignatures(
  midi: ParsedMidi | null,
): Array<{ time: number; numerator: number; denominator: number }> {
  const fallbackNum = Math.max(1, midi?.timeSignature?.[0] ?? 4);
  const fallbackDen = Math.max(1, midi?.timeSignature?.[1] ?? 4);
  const raw = (midi?.timeSignatures ?? [])
    .filter((ts) => ts.numerator > 0 && ts.denominator > 0 && ts.time >= 0)
    .sort((a, b) => a.time - b.time || a.ticks - b.ticks);

  const normalized: Array<{ time: number; numerator: number; denominator: number }> = [];
  for (const ts of raw) {
    const last = normalized[normalized.length - 1];
    if (last && Math.abs(last.time - ts.time) < 1e-5) {
      last.numerator = ts.numerator;
      last.denominator = ts.denominator;
    } else {
      normalized.push({ time: ts.time, numerator: ts.numerator, denominator: ts.denominator });
    }
  }

  if (normalized.length === 0) {
    normalized.push({ time: 0, numerator: fallbackNum, denominator: fallbackDen });
  } else if (normalized.length === 1 && normalized[0]!.time < 1e-5) {
    // Respect direct overrides of midi.timeSignature when there is only a single t=0 event
    normalized[0]!.numerator = fallbackNum;
    normalized[0]!.denominator = fallbackDen;
  } else if (normalized[0]!.time > 1e-5) {
    normalized.unshift({ time: 0, numerator: 4, denominator: 4 });
  }
  return normalized;
}

/**
 * Returns the active MIDI time signature [numerator, denominator] at the given song timestamp.
 */
export function getMidiTimeSignatureAtTime(
  midi: ParsedMidi | null,
  songTime: number,
): [number, number] {
  if (!midi) return [4, 4];
  const timeSigs = normalizeMidiTimeSignatures(midi);
  let active: [number, number] = [timeSigs[0]!.numerator, timeSigs[0]!.denominator];
  for (const ts of timeSigs) {
    if (ts.time <= songTime + 1e-6) {
      active = [ts.numerator, ts.denominator];
    } else {
      break;
    }
  }
  return active;
}

/**
 * Generates phase-continuous metronome beat timestamps locked to the MIDI's tempo map and time signature events.
 */
export function buildMidiMetronomeBeats(
  midi: ParsedMidi | null,
  totalDuration?: number,
): MetronomeBeat[] {
  const dur = Math.max(0, totalDuration ?? midi?.duration ?? 0);
  if (dur <= 0) return [];

  const baseBpm = midi && midi.bpm > 0 ? midi.bpm : 120;

  const rawTempos = (midi?.tempos ?? [])
    .filter((t) => t.bpm > 0 && t.time >= 0)
    .sort((a, b) => a.time - b.time || a.ticks - b.ticks);

  const tempos: Array<{ time: number; bpm: number }> = [];
  for (const t of rawTempos) {
    const last = tempos[tempos.length - 1];
    if (last && Math.abs(last.time - t.time) < 1e-5) {
      last.bpm = t.bpm;
    } else {
      tempos.push({ time: t.time, bpm: t.bpm });
    }
  }
  if (tempos.length === 0) {
    tempos.push({ time: 0, bpm: baseBpm });
  } else if (tempos[0]!.time > 1e-5) {
    tempos.unshift({ time: 0, bpm: baseBpm });
  }

  const timeSigs = normalizeMidiTimeSignatures(midi);

  // Merge tempo and time-signature boundaries into ordered segments
  const boundarySet = new Set<number>([0]);
  for (const t of tempos) {
    if (t.time <= dur + 1e-6) boundarySet.add(t.time);
  }
  for (const ts of timeSigs) {
    if (ts.time <= dur + 1e-6) boundarySet.add(ts.time);
  }
  const boundaries = Array.from(boundarySet).sort((a, b) => a - b);

  const beats: MetronomeBeat[] = [];
  let tempoCursor = 0;
  let tsCursor = 0;
  let prevNum = timeSigs[0]!.numerator;
  let prevDen = timeSigs[0]!.denominator;

  let cursor = 0;
  let beatIndex = 0;
  let barBeatCounter = 0;
  let remainingBeatFrac = 1;
  const maxBeats = 25000;

  for (let segIdx = 0; segIdx < boundaries.length && beatIndex < maxBeats; segIdx++) {
    const segStart = boundaries[segIdx]!;
    while (tempoCursor + 1 < tempos.length && tempos[tempoCursor + 1]!.time <= segStart + 1e-6) {
      tempoCursor += 1;
    }
    while (tsCursor + 1 < timeSigs.length && timeSigs[tsCursor + 1]!.time <= segStart + 1e-6) {
      tsCursor += 1;
    }

    const activeBpm = tempos[tempoCursor]!.bpm;
    const activeTs = timeSigs[tsCursor]!;
    const tsChanged =
      segIdx > 0 &&
      Math.abs(activeTs.time - segStart) < 1e-5 &&
      (activeTs.numerator !== prevNum || activeTs.denominator !== prevDen || tsCursor > 0);

    if (tsChanged && Math.abs(activeTs.time - segStart) < 1e-5) {
      // Time signature changes start a fresh bar at the new meter boundary
      barBeatCounter = 0;
      remainingBeatFrac = 1;
      cursor = segStart;
    }
    prevNum = activeTs.numerator;
    prevDen = activeTs.denominator;

    const hasNext = segIdx + 1 < boundaries.length;
    const segEnd = hasNext ? boundaries[segIdx + 1]! : dur;
    const beatQuarters = 4 / activeTs.denominator;
    const secPerBeat = (60 / activeBpm) * beatQuarters;
    if (secPerBeat <= 0) continue;

    while (cursor <= segEnd + 1e-6 && beatIndex < maxBeats) {
      if (hasNext && cursor >= segEnd - 1e-6) {
        // Defer boundary beat to the next segment so its new tempo/time-sig applies immediately
        break;
      }
      if (remainingBeatFrac >= 1 - 1e-7) {
        const beatInBar = (barBeatCounter % activeTs.numerator) + 1;
        beats.push({
          time: Number(cursor.toFixed(4)),
          beatIndex,
          beatInBar,
          isDownbeat: beatInBar === 1,
          bpm: activeBpm,
          numerator: activeTs.numerator,
          denominator: activeTs.denominator,
        });
        beatIndex += 1;
        barBeatCounter += 1;
        remainingBeatFrac = 1;
      }

      const nextBeatTime = cursor + remainingBeatFrac * secPerBeat;
      if (nextBeatTime <= segEnd + 1e-6) {
        cursor = nextBeatTime;
        remainingBeatFrac = 1;
      } else {
        if (hasNext) {
          const elapsedFrac = Math.max(0, (segEnd - cursor) / secPerBeat);
          remainingBeatFrac = Math.max(0, remainingBeatFrac - elapsedFrac);
          cursor = segEnd;
        }
        break;
      }
    }
  }

  return beats;
}

export function buildMidiIndex(
  midi: ParsedMidi | null,
  sustainOptions?: SustainResolutionOptions,
): FlattenedMidiIndex {
  if (!midi) {
    return { notes: [], audioNotes: [], trackByIndex: new Map(), maxNoteDuration: 0 };
  }
  const trackByIndex = new Map<number, MidiTrackConfig>();
  const allNotes: MidiNote[] = [];
  let maxNoteDuration = 0;

  const hasSolo = midi.tracks.some((t) => t.solo);

  for (const track of midi.tracks) {
    trackByIndex.set(track.index, track);
    const audible = track.visible && !track.muted && (!hasSolo || track.solo);
    if (!audible) continue;
    for (const note of track.notes) {
      allNotes.push(note);
      if (note.duration > maxNoteDuration) maxNoteDuration = note.duration;
    }
  }

  allNotes.sort((a, b) => a.time - b.time);
  return {
    notes: allNotes,
    audioNotes: resolveSustainedAudioNotes(midi, sustainOptions),
    trackByIndex,
    maxNoteDuration,
  };
}

/**
 * Binary-search lower bound for notes whose start time >= targetTime.
 */
function lowerBoundTime(notes: MidiNote[], targetTime: number): number {
  let lo = 0;
  let hi = notes.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (notes[mid]!.time < targetTime) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/**
 * Queries notes visible in the falling window [currentTime - pastTail, currentTime + lookaheadSec]
 * and populates pre-allocated output arrays to prevent per-frame GC spikes.
 */
export function queryVisibleNotes(
  index: FlattenedMidiIndex,
  currentTime: number,
  lookaheadSec: number,
  pastTailSec: number,
  outVisible: MidiNote[],
  outActiveKeyVelocities: Float32Array,
  outActiveKeyHands?: Uint8Array,
): void {
  outVisible.length = 0;
  outActiveKeyVelocities.fill(0);
  outActiveKeyHands?.fill(0);

  const { notes, maxNoteDuration } = index;
  if (notes.length === 0) return;

  const minStart = currentTime - maxNoteDuration - pastTailSec;
  const maxStart = currentTime + lookaheadSec;

  const startIdx = lowerBoundTime(notes, minStart);
  for (let i = startIdx; i < notes.length; i++) {
    const n = notes[i]!;
    if (n.time > maxStart) break;
    const end = n.time + n.duration;
    if (end >= currentTime - pastTailSec) {
      outVisible.push(n);
      if (currentTime >= n.time && currentTime <= end) {
        const keyOffset = n.midi - 21;
        if (keyOffset >= 0 && keyOffset < 88) {
          if (n.velocity > outActiveKeyVelocities[keyOffset]!) {
            outActiveKeyVelocities[keyOffset] = n.velocity;
            if (outActiveKeyHands) {
              const rawHand = n.hand ?? index.trackByIndex.get(n.trackIndex)?.hand;
              const hand =
                rawHand === 'left' || rawHand === 'right'
                  ? rawHand
                  : n.midi < 60
                    ? 'left'
                    : 'right';
              outActiveKeyHands[keyOffset] = hand === 'left' ? 1 : 2;
            }
          }
        }
      }
    }
  }
}
