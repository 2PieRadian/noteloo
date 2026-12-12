export interface SalamanderNoteRegion {
  kind: 'note';
  sample: string;
  anchorName: string;
  velocityLayer: number;
  lokey: number;
  hikey: number;
  lovel: number;
  hivel: number;
  pitchKeycenter: number;
  tuneCents: number;
  ampVeltrack: number;
  ampegReleaseSec: number;
  volumeDb: number;
}

export interface SalamanderReleaseRegion {
  kind: 'release-resonance' | 'hammer-noise';
  sample: string;
  lokey: number;
  hikey: number;
  lovel: number;
  hivel: number;
  pitchKeycenter: number;
  pitchKeytrack: number;
  volumeDb: number;
  ampVeltrack: number;
  rtDecayDbPerSec: number;
}

export interface SalamanderPedalRegion {
  kind: 'pedal-down' | 'pedal-up';
  sample: string;
  volumeDb: number;
  lorand: number;
  hirand: number;
}

export interface SalamanderSfzBank {
  noteRegions: SalamanderNoteRegion[];
  releaseRegions: SalamanderReleaseRegion[];
  pedalRegions: SalamanderPedalRegion[];
  /** Anchor regions grouped by pitchKeycenter, sorted by velocityLayer ascending (1..16). */
  notesByAnchor: Map<number, SalamanderNoteRegion[]>;
  /** Exact key lookup (MIDI 21..108) -> sorted velocity layer regions. */
  notesByMidi: Map<number, SalamanderNoteRegion[]>;
  /** Exact key lookup (MIDI 20..108) -> release regions covering that key. */
  releasesByMidi: Map<number, SalamanderReleaseRegion[]>;
}

const NOTE_SPEC_TABLE: ReadonlyArray<{
  midi: number;
  name: string;
  lokey: number;
  hikey: number;
  tuneCents: number;
  ampegReleaseSec: number;
}> = [
  { midi: 21, name: 'A0', lokey: 21, hikey: 22, tuneCents: 10, ampegReleaseSec: 1 },
  { midi: 24, name: 'C1', lokey: 23, hikey: 25, tuneCents: 13, ampegReleaseSec: 1 },
  { midi: 27, name: 'D#1', lokey: 26, hikey: 28, tuneCents: 11, ampegReleaseSec: 1 },
  { midi: 30, name: 'F#1', lokey: 29, hikey: 31, tuneCents: -3, ampegReleaseSec: 1 },
  { midi: 33, name: 'A1', lokey: 32, hikey: 34, tuneCents: -9, ampegReleaseSec: 1 },
  { midi: 36, name: 'C2', lokey: 35, hikey: 37, tuneCents: -9, ampegReleaseSec: 1 },
  { midi: 39, name: 'D#2', lokey: 38, hikey: 40, tuneCents: -11, ampegReleaseSec: 1 },
  { midi: 42, name: 'F#2', lokey: 41, hikey: 43, tuneCents: -7, ampegReleaseSec: 1 },
  { midi: 45, name: 'A2', lokey: 44, hikey: 46, tuneCents: -4, ampegReleaseSec: 1 },
  { midi: 48, name: 'C3', lokey: 47, hikey: 49, tuneCents: 0, ampegReleaseSec: 1 },
  { midi: 51, name: 'D#3', lokey: 50, hikey: 52, tuneCents: -6, ampegReleaseSec: 1 },
  { midi: 54, name: 'F#3', lokey: 53, hikey: 55, tuneCents: -3, ampegReleaseSec: 1 },
  { midi: 57, name: 'A3', lokey: 56, hikey: 58, tuneCents: -3, ampegReleaseSec: 1 },
  { midi: 60, name: 'C4', lokey: 59, hikey: 61, tuneCents: -6, ampegReleaseSec: 1 },
  { midi: 63, name: 'D#4', lokey: 62, hikey: 64, tuneCents: -3, ampegReleaseSec: 1 },
  { midi: 66, name: 'F#4', lokey: 65, hikey: 67, tuneCents: 0, ampegReleaseSec: 1 },
  { midi: 69, name: 'A4', lokey: 68, hikey: 70, tuneCents: -4, ampegReleaseSec: 1 },
  { midi: 72, name: 'C5', lokey: 71, hikey: 73, tuneCents: -8, ampegReleaseSec: 1 },
  { midi: 75, name: 'D#5', lokey: 74, hikey: 76, tuneCents: -8, ampegReleaseSec: 1 },
  { midi: 78, name: 'F#5', lokey: 77, hikey: 79, tuneCents: -5, ampegReleaseSec: 1 },
  { midi: 81, name: 'A5', lokey: 80, hikey: 82, tuneCents: -7, ampegReleaseSec: 1 },
  { midi: 84, name: 'C6', lokey: 83, hikey: 85, tuneCents: -8, ampegReleaseSec: 1 },
  { midi: 87, name: 'D#6', lokey: 86, hikey: 88, tuneCents: -12, ampegReleaseSec: 1 },
  { midi: 90, name: 'F#6', lokey: 89, hikey: 91, tuneCents: -13, ampegReleaseSec: 5 },
  { midi: 93, name: 'A6', lokey: 92, hikey: 94, tuneCents: -12, ampegReleaseSec: 5 },
  { midi: 96, name: 'C7', lokey: 95, hikey: 97, tuneCents: -17, ampegReleaseSec: 5 },
  { midi: 99, name: 'D#7', lokey: 98, hikey: 100, tuneCents: -17, ampegReleaseSec: 5 },
  { midi: 102, name: 'F#7', lokey: 101, hikey: 103, tuneCents: -27, ampegReleaseSec: 5 },
  { midi: 105, name: 'A7', lokey: 104, hikey: 106, tuneCents: -38, ampegReleaseSec: 5 },
  { midi: 108, name: 'C8', lokey: 107, hikey: 108, tuneCents: -38, ampegReleaseSec: 5 },
];

const VELOCITY_LAYERS: ReadonlyArray<{ layer: number; lovel: number; hivel: number }> = [
  { layer: 1, lovel: 1, hivel: 26 },
  { layer: 2, lovel: 27, hivel: 34 },
  { layer: 3, lovel: 35, hivel: 36 },
  { layer: 4, lovel: 37, hivel: 43 },
  { layer: 5, lovel: 44, hivel: 46 },
  { layer: 6, lovel: 47, hivel: 50 },
  { layer: 7, lovel: 51, hivel: 56 },
  { layer: 8, lovel: 57, hivel: 64 },
  { layer: 9, lovel: 65, hivel: 72 },
  { layer: 10, lovel: 73, hivel: 80 },
  { layer: 11, lovel: 81, hivel: 88 },
  { layer: 12, lovel: 89, hivel: 96 },
  { layer: 13, lovel: 97, hivel: 104 },
  { layer: 14, lovel: 105, hivel: 112 },
  { layer: 15, lovel: 113, hivel: 120 },
  { layer: 16, lovel: 121, hivel: 127 },
];

/**
 * URL-encodes each path segment so filenames with `#` (e.g. `48khz24bit/D#1v1.wav`)
 * are not truncated as URL hash fragments by `fetch()`.
 */
export function encodeSampleSubpath(subpath: string): string {
  return subpath
    .replace(/\\/g, '/')
    .split('/')
    .filter(Boolean)
    .map((seg) => encodeURIComponent(seg))
    .join('/');
}

function indexSalamanderBank(
  noteRegions: SalamanderNoteRegion[],
  releaseRegions: SalamanderReleaseRegion[],
  pedalRegions: SalamanderPedalRegion[],
): SalamanderSfzBank {
  const notesByAnchor = new Map<number, SalamanderNoteRegion[]>();
  const notesByMidi = new Map<number, SalamanderNoteRegion[]>();
  const releasesByMidi = new Map<number, SalamanderReleaseRegion[]>();

  for (const r of noteRegions) {
    const anchorList = notesByAnchor.get(r.pitchKeycenter) ?? [];
    anchorList.push(r);
    notesByAnchor.set(r.pitchKeycenter, anchorList);

    for (let m = r.lokey; m <= r.hikey; m++) {
      const midiList = notesByMidi.get(m) ?? [];
      midiList.push(r);
      notesByMidi.set(m, midiList);
    }
  }

  for (const list of notesByAnchor.values()) {
    list.sort((a, b) => a.lovel - b.lovel);
  }
  for (const list of notesByMidi.values()) {
    list.sort((a, b) => a.lovel - b.lovel);
  }

  for (const r of releaseRegions) {
    for (let m = r.lokey; m <= r.hikey; m++) {
      const list = releasesByMidi.get(m) ?? [];
      list.push(r);
      releasesByMidi.set(m, list);
    }
  }

  return {
    noteRegions,
    releaseRegions,
    pedalRegions,
    notesByAnchor,
    notesByMidi,
    releasesByMidi,
  };
}

function parseOpcodes(rawTokens: string): Record<string, string> {
  const map: Record<string, string> = {};
  for (const tok of rawTokens.trim().split(/\s+/)) {
    if (!tok) continue;
    // Handle `tune-27` typo present on F#7 regions in SalamanderGrandPianoV3Retuned.sfz
    if (tok.startsWith('tune') && !tok.includes('=')) {
      const rest = tok.slice(4);
      if (/^-?\d+(\.\d+)?$/.test(rest)) {
        map['tune'] = rest;
      }
      continue;
    }
    const eq = tok.indexOf('=');
    if (eq > 0) {
      map[tok.slice(0, eq)] = tok.slice(eq + 1);
    }
  }
  return map;
}

function numOr(map: Record<string, string>, key: string, fallback: number): number {
  const raw = map[key];
  if (raw === undefined) return fallback;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : fallback;
}

/**
 * Parses a Salamander Grand Piano V3 SFZ file into structured key, velocity, release,
 * and pedal action regions.
 */
export function parseSalamanderSfz(sfzText: string): SalamanderSfzBank {
  const noteRegions: SalamanderNoteRegion[] = [];
  const releaseRegions: SalamanderReleaseRegion[] = [];
  const pedalRegions: SalamanderPedalRegion[] = [];

  let currentGroup: Record<string, string> = {};

  for (const rawLine of sfzText.split(/\r?\n/)) {
    const clean = rawLine.replace(/\/\/.*$/, '').trim();
    if (!clean) continue;

    if (clean.startsWith('<group>')) {
      currentGroup = parseOpcodes(clean.slice(7));
      continue;
    }

    if (!clean.startsWith('<region>')) continue;

    const op = { ...currentGroup, ...parseOpcodes(clean.slice(8)) };
    const sampleRaw = op['sample'];
    if (!sampleRaw) continue;
    const sample = sampleRaw.replace(/\\/g, '/');

    if (op['on_locc64'] !== undefined) {
      const lo = numOr(op, 'on_locc64', 0);
      pedalRegions.push({
        kind: lo >= 64 ? 'pedal-down' : 'pedal-up',
        sample,
        volumeDb: numOr(op, 'volume', 0),
        lorand: numOr(op, 'lorand', 0),
        hirand: numOr(op, 'hirand', 1),
      });
      continue;
    }

    if (op['trigger'] === 'release') {
      const lokey = numOr(op, 'lokey', 21);
      const hikey = numOr(op, 'hikey', lokey);
      const pitchKeytrack = numOr(op, 'pitch_keytrack', 100);
      const pitchKeycenter = numOr(op, 'pitch_keycenter', 60);
      const isHammer = pitchKeytrack === 0 || /\/rel\d+\.wav$/i.test(sample);
      releaseRegions.push({
        kind: isHammer ? 'hammer-noise' : 'release-resonance',
        sample,
        lokey,
        hikey,
        lovel: numOr(op, 'lovel', 1),
        hivel: numOr(op, 'hivel', 127),
        pitchKeycenter,
        pitchKeytrack,
        volumeDb: numOr(op, 'volume', 0),
        ampVeltrack: numOr(op, 'amp_veltrack', 100),
        rtDecayDbPerSec: numOr(op, 'rt_decay', 0),
      });
      continue;
    }

    const lokey = numOr(op, 'lokey', 21);
    const hikey = numOr(op, 'hikey', lokey);
    const pitchKeycenter = numOr(op, 'pitch_keycenter', 60);
    const match = /\/([A-G]#?\d+)v(\d+)\.wav$/i.exec(sample);
    const anchorName = match?.[1] ?? `midi${pitchKeycenter}`;
    const velocityLayer = match ? Number(match[2]) : 1;

    noteRegions.push({
      kind: 'note',
      sample,
      anchorName,
      velocityLayer,
      lokey,
      hikey,
      lovel: numOr(op, 'lovel', 1),
      hivel: numOr(op, 'hivel', 127),
      pitchKeycenter,
      tuneCents: numOr(op, 'tune', 0),
      ampVeltrack: numOr(op, 'amp_veltrack', 73),
      ampegReleaseSec: numOr(op, 'ampeg_release', 1),
      volumeDb: numOr(op, 'volume', 0),
    });
  }

  return indexSalamanderBank(noteRegions, releaseRegions, pedalRegions);
}

/**
 * Deterministic fallback bank mirroring `SalamanderGrandPianoV3Retuned.sfz`
 * so tests and offline paths work even without fetching the `.sfz` text file.
 */
export function buildDefaultSalamanderSfzBank(): SalamanderSfzBank {
  const noteRegions: SalamanderNoteRegion[] = [];
  const releaseRegions: SalamanderReleaseRegion[] = [];

  for (const spec of NOTE_SPEC_TABLE) {
    for (const vel of VELOCITY_LAYERS) {
      noteRegions.push({
        kind: 'note',
        sample: `48khz24bit/${spec.name}v${vel.layer}.wav`,
        anchorName: spec.name,
        velocityLayer: vel.layer,
        lokey: spec.lokey,
        hikey: spec.hikey,
        lovel: vel.lovel,
        hivel: vel.hivel,
        pitchKeycenter: spec.midi,
        tuneCents: spec.tuneCents,
        ampVeltrack: 73,
        ampegReleaseSec: spec.ampegReleaseSec,
        volumeDb: 0,
      });
    }
  }

  // Release string resonances for damped keys (A0..D#6, 23 anchor zones)
  const harmNotes = NOTE_SPEC_TABLE.filter((spec) => spec.midi <= 87);
  for (const spec of harmNotes) {
    const lo = spec.midi === 21 ? 20 : spec.lokey;
    const hi = spec.hikey;
    const harmLVeltrack = spec.midi <= 36 ? 94 : 90;
    const harmLRtDecay = spec.midi <= 27 ? 6 : spec.midi <= 36 ? 7 : spec.midi <= 48 ? 8 : 9;
    releaseRegions.push({
      kind: 'release-resonance',
      sample: `48khz24bit/harmL${spec.name}.wav`,
      lokey: lo,
      hikey: hi,
      lovel: 45,
      hivel: 127,
      pitchKeycenter: spec.midi,
      pitchKeytrack: 100,
      volumeDb: -4,
      ampVeltrack: harmLVeltrack,
      rtDecayDbPerSec: harmLRtDecay,
    });
  }
  for (const spec of harmNotes) {
    const lo = spec.midi === 21 ? 20 : spec.lokey;
    const hi = spec.hikey;
    const harmSVeltrack = spec.midi <= 42 ? 95 : 90;
    releaseRegions.push({
      kind: 'release-resonance',
      sample: `48khz24bit/harmS${spec.name}.wav`,
      lokey: lo,
      hikey: hi,
      lovel: 1,
      hivel: 44,
      pitchKeycenter: spec.midi,
      pitchKeytrack: 100,
      volumeDb: 0,
      ampVeltrack: harmSVeltrack,
      rtDecayDbPerSec: 7,
    });
  }
  for (const spec of harmNotes) {
    const lo = spec.midi === 21 ? 20 : spec.lokey;
    const hi = spec.hikey;
    releaseRegions.push({
      kind: 'release-resonance',
      sample: `48khz24bit/harmV3${spec.name}.wav`,
      lokey: lo,
      hikey: hi,
      lovel: 1,
      hivel: 127,
      pitchKeycenter: spec.midi,
      pitchKeytrack: 100,
      volumeDb: 0,
      ampVeltrack: 96,
      rtDecayDbPerSec: 2,
    });
  }

  for (let midi = 21; midi <= 108; midi++) {
    const keyNum = midi - 20;
    releaseRegions.push({
      kind: 'hammer-noise',
      sample: `48khz24bit/rel${keyNum}.wav`,
      lokey: midi,
      hikey: midi,
      lovel: 1,
      hivel: 127,
      pitchKeycenter: 60,
      pitchKeytrack: 0,
      volumeDb: -37,
      ampVeltrack: 82,
      rtDecayDbPerSec: 2,
    });
  }

  const pedalRegions: SalamanderPedalRegion[] = [
    { kind: 'pedal-down', sample: '48khz24bit/pedalD1.wav', volumeDb: -20, lorand: 0, hirand: 0.5 },
    { kind: 'pedal-down', sample: '48khz24bit/pedalD2.wav', volumeDb: -20, lorand: 0.5, hirand: 1 },
    { kind: 'pedal-up', sample: '48khz24bit/pedalU1.wav', volumeDb: -19, lorand: 0, hirand: 0.5 },
    { kind: 'pedal-up', sample: '48khz24bit/pedalU2.wav', volumeDb: -19, lorand: 0.5, hirand: 1 },
  ];

  return indexSalamanderBank(noteRegions, releaseRegions, pedalRegions);
}

export function velocity01ToMidi127(velocity01: number): number {
  return Math.max(1, Math.min(127, Math.round(Math.max(0, Math.min(1, velocity01)) * 127)));
}

export function resolveSalamanderNoteRegion(
  bank: SalamanderSfzBank,
  midi: number,
  velocity01: number,
): SalamanderNoteRegion | null {
  const clampedMidi = Math.max(21, Math.min(108, Math.round(midi)));
  const vel127 = velocity01ToMidi127(velocity01);
  const candidates = bank.notesByMidi.get(clampedMidi);
  if (!candidates || candidates.length === 0) return null;

  for (const r of candidates) {
    if (vel127 >= r.lovel && vel127 <= r.hivel) {
      return r;
    }
  }
  return candidates[candidates.length - 1] ?? null;
}

export function resolveSalamanderReleaseRegions(
  bank: SalamanderSfzBank,
  midi: number,
  velocity01: number,
): SalamanderReleaseRegion[] {
  const clampedMidi = Math.max(21, Math.min(108, Math.round(midi)));
  const vel127 = velocity01ToMidi127(velocity01);
  const candidates = bank.releasesByMidi.get(clampedMidi);
  if (!candidates || candidates.length === 0) return [];
  return candidates.filter((r) => vel127 >= r.lovel && vel127 <= r.hivel);
}

export const SALAMANDER_STARTER_LAYER = 8;
