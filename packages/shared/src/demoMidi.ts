export interface DemoMidiSpec {
  id: string;
  title: string;
  fileName: string;
  composer: string;
  bpm: number;
  description: string;
}

export const DEMO_MIDI_CATALOG: DemoMidiSpec[] = [
  {
    id: 'demo-midnight-nocturne',
    title: 'Midnight Nocturne in C Minor',
    fileName: 'midnight-nocturne.mid',
    composer: 'Noteloo Studio',
    bpm: 96,
    description: 'Expressive two-hand romantic nocturne with flowing left-hand arpeggios and lyric melody.',
  },
  {
    id: 'demo-aurora-arpeggio',
    title: 'Aurora Arpeggio Etude',
    fileName: 'aurora-arpeggio.mid',
    composer: 'Noteloo Studio',
    bpm: 124,
    description: 'Shimmering broken chords sweeping across 5 octaves to test trails and velocity dynamics.',
  },
  {
    id: 'demo-velocity-cascade',
    title: 'Velocity Cascade',
    fileName: 'velocity-cascade.mid',
    composer: 'Noteloo Studio',
    bpm: 112,
    description: 'Multi-track polyphonic arrangement with distinct bass, harmony, and lead voices.',
  },
];

function writeVarLen(value: number): number[] {
  const bytes: number[] = [];
  let buffer = value & 0x7f;
  while ((value >>= 7) > 0) {
    buffer <<= 8;
    buffer |= (value & 0x7f) | 0x80;
  }
  while (true) {
    bytes.push(buffer & 0xff);
    if (buffer & 0x80) buffer >>= 8;
    else break;
  }
  return bytes;
}

interface RawNoteEvent {
  tick: number;
  duration: number;
  pitch: number;
  velocity: number;
  channel: number;
}

/**
 * Repairs UTF-8 MIDI text that was decoded byte-by-byte as Latin-1 (e.g. "â\x80\x94" -> "—")
 * and strips stray C0/C1 control characters that render as missing-glyph boxes.
 */
export function repairMidiTextEncoding(value: string): string {
  if (!value) return value;

  let hasHighByte = false;
  let allSingleByte = true;
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code >= 0x80 && code <= 0xff) {
      hasHighByte = true;
    } else if (code > 0xff) {
      allSingleByte = false;
      break;
    }
  }

  let decoded = value;
  if (hasHighByte && allSingleByte) {
    const bytes = new Uint8Array(value.length);
    for (let i = 0; i < value.length; i++) {
      bytes[i] = value.charCodeAt(i);
    }
    try {
      decoded = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
      decoded = value;
    }
  }

  // Strip stray C0/C1 control characters that render as hex-box glyphs in UI fonts
  // eslint-disable-next-line no-control-regex
  return decoded.replace(/[\u0000-\u001f\u007f-\u009f]+/g, ' ').trim();
}

function encodeTrackChunk(name: string, events: RawNoteEvent[], bpm?: number): number[] {
  const body: number[] = [];
  // Track name meta event
  const nameBytes = Array.from(new TextEncoder().encode(name));
  body.push(0x00, 0xff, 0x03, ...writeVarLen(nameBytes.length), ...nameBytes);

  if (bpm !== undefined) {
    const mpqn = Math.round(60_000_000 / bpm);
    body.push(
      0x00,
      0xff,
      0x51,
      0x03,
      (mpqn >> 16) & 0xff,
      (mpqn >> 8) & 0xff,
      mpqn & 0xff,
    );
  }

  interface MidiMsg {
    tick: number;
    bytes: number[];
  }
  const msgs: MidiMsg[] = [];
  for (const ev of events) {
    msgs.push({
      tick: ev.tick,
      bytes: [0x90 | (ev.channel & 0x0f), ev.pitch & 0x7f, ev.velocity & 0x7f],
    });
    msgs.push({
      tick: ev.tick + ev.duration,
      bytes: [0x80 | (ev.channel & 0x0f), ev.pitch & 0x7f, 0x00],
    });
  }
  msgs.sort((a, b) => a.tick - b.tick);

  let prevTick = 0;
  for (const m of msgs) {
    const delta = Math.max(0, m.tick - prevTick);
    prevTick = m.tick;
    body.push(...writeVarLen(delta), ...m.bytes);
  }

  // End of track
  body.push(0x00, 0xff, 0x2f, 0x00);

  const len = body.length;
  return [
    0x4d, 0x54, 0x72, 0x6b,
    (len >> 24) & 0xff,
    (len >> 16) & 0xff,
    (len >> 8) & 0xff,
    len & 0xff,
    ...body,
  ];
}

/**
 * Generates a real standard SMF Type-1 MIDI binary file for any demo ID.
 */
export function buildDemoMidiBytes(demoId: string): Uint8Array {
  const ppq = 480;
  const spec = DEMO_MIDI_CATALOG.find((d) => d.id === demoId) ?? DEMO_MIDI_CATALOG[0]!;

  const leftHand: RawNoteEvent[] = [];
  const rightHand: RawNoteEvent[] = [];

  if (spec.id === 'demo-aurora-arpeggio') {
    const chords = [
      [48, 55, 60, 64, 67, 72],
      [45, 52, 57, 60, 64, 69],
      [41, 48, 53, 57, 60, 65],
      [43, 50, 55, 59, 62, 67],
    ];
    for (let bar = 0; bar < 8; bar++) {
      const chord = chords[bar % chords.length]!;
      const barTick = bar * ppq * 4;
      leftHand.push({
        tick: barTick,
        duration: ppq * 3.5,
        pitch: chord[0]! - 12,
        velocity: 84,
        channel: 0,
      });
      leftHand.push({
        tick: barTick + ppq * 2,
        duration: ppq * 1.5,
        pitch: chord[1]!,
        velocity: 74,
        channel: 0,
      });
      for (let step = 0; step < 16; step++) {
        const idx = step < 6 ? step : step < 12 ? 11 - step : step - 12;
        const pitch = chord[idx % chord.length]! + (step >= 12 ? 12 : 0);
        rightHand.push({
          tick: barTick + step * (ppq / 4),
          duration: ppq / 2,
          pitch,
          velocity: 68 + ((step * 7) % 42),
          channel: 1,
        });
      }
    }
  } else if (spec.id === 'demo-velocity-cascade') {
    const scale = [60, 62, 63, 67, 70, 72, 74, 75, 79, 82, 84];
    for (let bar = 0; bar < 8; bar++) {
      const barTick = bar * ppq * 4;
      const root = 36 + ((bar * 5) % 12);
      leftHand.push({ tick: barTick, duration: ppq * 2, pitch: root, velocity: 96, channel: 0 });
      leftHand.push({
        tick: barTick + ppq * 2,
        duration: ppq * 2,
        pitch: root + 7,
        velocity: 88,
        channel: 0,
      });
      for (let i = 0; i < 8; i++) {
        const pitch = scale[(bar * 3 + i) % scale.length]!;
        rightHand.push({
          tick: barTick + i * (ppq / 2),
          duration: Math.round(ppq * 0.45),
          pitch,
          velocity: 55 + ((i * 9) % 65),
          channel: 1,
        });
      }
    }
  } else {
    // Midnight Nocturne in C Minor
    const progression = [
      { bass: [36, 43, 48, 51, 55, 48], melody: [72, 75, 74, 72, 70, 72] },
      { bass: [44, 51, 56, 60, 63, 56], melody: [75, 79, 77, 75, 74, 72] },
      { bass: [41, 48, 53, 56, 60, 53], melody: [72, 74, 75, 77, 75, 74] },
      { bass: [43, 50, 55, 59, 62, 55], melody: [74, 71, 67, 71, 74, 79] },
    ];
    for (let bar = 0; bar < 8; bar++) {
      const item = progression[bar % progression.length]!;
      const barTick = bar * ppq * 4;
      item.bass.forEach((p, idx) => {
        leftHand.push({
          tick: barTick + idx * Math.round((ppq * 4) / 6),
          duration: Math.round(ppq * 0.8),
          pitch: p,
          velocity: idx === 0 ? 88 : 66,
          channel: 0,
        });
      });
      item.melody.forEach((p, idx) => {
        rightHand.push({
          tick: barTick + idx * Math.round((ppq * 4) / 6),
          duration: Math.round(ppq * 0.9),
          pitch: p,
          velocity: 78 + ((idx * 11) % 30),
          channel: 1,
        });
      });
    }
  }

  const track1 = encodeTrackChunk('Left Hand - Bass', leftHand, spec.bpm);
  const track2 = encodeTrackChunk('Right Hand - Melody', rightHand);

  const header = [
    0x4d, 0x54, 0x68, 0x64, // MThd
    0x00, 0x00, 0x00, 0x06, // header length
    0x00, 0x01, // format 1
    0x00, 0x02, // 2 tracks
    (ppq >> 8) & 0xff,
    ppq & 0xff,
  ];

  return new Uint8Array([...header, ...track1, ...track2]);
}
