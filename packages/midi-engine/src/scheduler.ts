import {
  resolveSustainedAudioNotes,
  type AudioPlayableNote,
  type MidiNote,
  type MidiTrackConfig,
  type ParsedMidi,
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

export function buildMidiIndex(midi: ParsedMidi | null): FlattenedMidiIndex {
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
    audioNotes: resolveSustainedAudioNotes(midi),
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
