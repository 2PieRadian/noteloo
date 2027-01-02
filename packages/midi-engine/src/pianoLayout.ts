export interface PianoKeyGeometry {
  midi: number;
  name: string;
  octave: number;
  isBlack: boolean;
  x: number;
  z: number;
  width: number;
  height: number;
  depth: number;
  whiteKeyIndex: number;
}

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'] as const;
const BLACK_SEMITONES = new Set([1, 3, 6, 8, 10]);

// Fine realistic black-key lateral offsets relative to the preceding white key center
const BLACK_KEY_OFFSETS: Record<number, number> = {
  1: 0.52, // C#
  3: 0.48, // D#
  6: 0.54, // F#
  8: 0.5, // G#
  10: 0.46, // A#
};

export const PIANO_WHITE_KEY_WIDTH = 0.24;
export const PIANO_WHITE_KEY_GAP = 0.015;
export const PIANO_KEY_STEP = PIANO_WHITE_KEY_WIDTH + PIANO_WHITE_KEY_GAP;
export const PIANO_WHITE_KEY_DEPTH = 1.48;
export const PIANO_WHITE_KEY_HEIGHT = 0.22;
export const PIANO_BLACK_KEY_WIDTH = 0.145;
export const PIANO_BLACK_KEY_DEPTH = 0.94;
export const PIANO_BLACK_KEY_HEIGHT = 0.26;

// 52 white keys total from A0 (21) to C8 (108)
export const PIANO_TOTAL_WHITE_KEYS = 52;
export const PIANO_TOTAL_WIDTH = PIANO_TOTAL_WHITE_KEYS * PIANO_KEY_STEP;

export function midiToNoteName(midi: number): string {
  const semitone = ((midi % 12) + 12) % 12;
  const octave = Math.floor(midi / 12) - 1;
  return `${NOTE_NAMES[semitone]!}${octave}`;
}

export function isBlackKey(midi: number): boolean {
  return BLACK_SEMITONES.has(((midi % 12) + 12) % 12);
}

/**
 * Generates exact geometry coordinates for any piano key range [minMidi..maxMidi]
 * centered around X = 0.
 */
export function buildPianoLayout(minMidi = 21, maxMidi = 108): {
  keys: PianoKeyGeometry[];
  whiteKeyCount: number;
  totalWidth: number;
} {
  let whiteCount = 0;
  for (let midi = minMidi; midi <= maxMidi; midi++) {
    if (!BLACK_SEMITONES.has(midi % 12)) whiteCount += 1;
  }

  const totalWidth = whiteCount * PIANO_KEY_STEP;
  const startX = -totalWidth / 2 + PIANO_KEY_STEP / 2;
  const keys: PianoKeyGeometry[] = [];

  let whiteIndex = -1;
  for (let midi = minMidi; midi <= maxMidi; midi++) {
    const semitone = midi % 12;
    const octave = Math.floor(midi / 12) - 1;
    const black = BLACK_SEMITONES.has(semitone);

    if (!black) {
      whiteIndex += 1;
      const x = startX + whiteIndex * PIANO_KEY_STEP;
      keys.push({
        midi,
        name: `${NOTE_NAMES[semitone]!}${octave}`,
        octave,
        isBlack: false,
        x,
        z: 0,
        width: PIANO_WHITE_KEY_WIDTH,
        height: PIANO_WHITE_KEY_HEIGHT,
        depth: PIANO_WHITE_KEY_DEPTH,
        whiteKeyIndex: whiteIndex,
      });
    } else {
      const offsetRatio = BLACK_KEY_OFFSETS[semitone] ?? 0.5;
      const x = startX + whiteIndex * PIANO_KEY_STEP + offsetRatio * PIANO_KEY_STEP;
      keys.push({
        midi,
        name: `${NOTE_NAMES[semitone]!}${octave}`,
        octave,
        isBlack: true,
        x,
        z: -(PIANO_WHITE_KEY_DEPTH - PIANO_BLACK_KEY_DEPTH) / 2,
        width: PIANO_BLACK_KEY_WIDTH,
        height: PIANO_BLACK_KEY_HEIGHT,
        depth: PIANO_BLACK_KEY_DEPTH,
        whiteKeyIndex: whiteIndex,
      });
    }
  }

  return { keys, whiteKeyCount: whiteCount, totalWidth };
}

export function build88KeyLayout(): PianoKeyGeometry[] {
  return buildPianoLayout(21, 108).keys;
}

const layout88 = buildPianoLayout(21, 108);
const layout61 = buildPianoLayout(36, 96); // C2..C7 (5 octaves + top C7 = 61 keys)

export const PIANO_88_KEYS: PianoKeyGeometry[] = layout88.keys;
export const PIANO_KEY_BY_MIDI: Map<number, PianoKeyGeometry> = new Map(
  PIANO_88_KEYS.map((k) => [k.midi, k]),
);

export const PIANO_61_KEYS: PianoKeyGeometry[] = layout61.keys;
export const PIANO_61_WIDTH: number = layout61.totalWidth;
export const PIANO_61_KEY_BY_MIDI: Map<number, PianoKeyGeometry> = new Map(
  PIANO_61_KEYS.map((k) => [k.midi, k]),
);

const PIANO_88_LAYOUT = {
  keys: PIANO_88_KEYS,
  keyByMidi: PIANO_KEY_BY_MIDI,
  totalWidth: PIANO_TOTAL_WIDTH,
};

const PIANO_61_LAYOUT = {
  keys: PIANO_61_KEYS,
  keyByMidi: PIANO_61_KEY_BY_MIDI,
  totalWidth: PIANO_61_WIDTH,
};

export function getPianoLayoutForCount(keyCount: 88 | 61): {
  keys: PianoKeyGeometry[];
  keyByMidi: Map<number, PianoKeyGeometry>;
  totalWidth: number;
} {
  return keyCount === 61 ? PIANO_61_LAYOUT : PIANO_88_LAYOUT;
}
