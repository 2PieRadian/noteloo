import { Midi } from '@tonejs/midi';
import {
  repairMidiTextEncoding,
  type HandAssignment,
  type MidiControlEvent,
  type MidiNote,
  type MidiTrackConfig,
  type ParsedMidi,
} from '@noteloo/shared';
import { midiToNoteName } from './pianoLayout.js';

const TRACK_COLORS = [
  '#8B5CF6', // Electric Violet
  '#22D3EE', // Aurora Cyan
  '#A78BFA', // Soft Violet
  '#38BDF8', // Sky Cyan
  '#F59E0B', // Warm Amber
  '#22C55E', // Emerald
  '#EC4899', // Magenta
  '#60A5FA', // Cobalt
];

const PIANO_CC_DEFINITIONS: ReadonlyArray<{ number: number; name: string }> = [
  { number: 7, name: 'volume' },
  { number: 10, name: 'pan' },
  { number: 11, name: 'expression' },
  { number: 64, name: 'sustain' },
  { number: 66, name: 'sostenuto' },
  { number: 67, name: 'soft-pedal' },
];

export class MidiParseError extends Error {
  constructor(
    message: string,
    public readonly code: 'EMPTY_FILE' | 'INVALID_HEADER' | 'FILE_TOO_LARGE' | 'NO_NOTES' | 'CORRUPT',
  ) {
    super(message);
    this.name = 'MidiParseError';
  }
}

export const MAX_MIDI_FILE_BYTES = 10 * 1024 * 1024; // 10 MB

function extractTrackControlEvents(
  rawTrack: Midi['tracks'][number],
): { sustainEvents: MidiControlEvent[]; controlEvents: MidiControlEvent[] } {
  const controlEvents: MidiControlEvent[] = [];
  const sustainEvents: MidiControlEvent[] = [];

  for (const def of PIANO_CC_DEFINITIONS) {
    const rawList = rawTrack.controlChanges?.[def.number] ?? [];
    for (const cc of rawList) {
      const ev: MidiControlEvent = {
        time: Number(cc.time.toFixed(4)),
        number: def.number,
        value: Math.min(1, Math.max(0, Number(cc.value.toFixed(4)))),
        name: def.name,
      };
      controlEvents.push(ev);
      if (def.number === 64) {
        sustainEvents.push(ev);
      }
    }
  }

  controlEvents.sort((a, b) => a.time - b.time);
  sustainEvents.sort((a, b) => a.time - b.time);
  return { sustainEvents, controlEvents };
}

export function parseMidiArrayBuffer(buffer: ArrayBuffer, fileName = 'untitled.mid'): ParsedMidi {
  if (!buffer || buffer.byteLength === 0) {
    throw new MidiParseError('The selected MIDI file is empty.', 'EMPTY_FILE');
  }
  if (buffer.byteLength > MAX_MIDI_FILE_BYTES) {
    throw new MidiParseError(
      'MIDI file exceeds the 10 MB limit. Please upload a smaller performance.',
      'FILE_TOO_LARGE',
    );
  }

  const headerBytes = new Uint8Array(buffer, 0, Math.min(4, buffer.byteLength));
  const magic = String.fromCharCode(...headerBytes);
  if (magic !== 'MThd') {
    throw new MidiParseError(
      'Invalid MIDI file format. Expected standard SMF header ("MThd").',
      'INVALID_HEADER',
    );
  }

  let rawMidi: Midi;
  try {
    rawMidi = new Midi(buffer);
  } catch (err) {
    throw new MidiParseError(
      `Could not decode MIDI binary structure: ${err instanceof Error ? err.message : 'Unknown error'}`,
      'CORRUPT',
    );
  }

  const tracks: MidiTrackConfig[] = [];
  const orphanControlsByChannel = new Map<number, MidiControlEvent[]>();
  const allOrphanControls: MidiControlEvent[] = [];
  let totalNotes = 0;
  let minPitch = 108;
  let maxPitch = 21;

  rawMidi.tracks.forEach((track) => {
    const { sustainEvents, controlEvents } = extractTrackControlEvents(track);

    const validNotes = track.notes.filter((n) => n.midi >= 21 && n.midi <= 108 && n.duration > 0);
    if (validNotes.length === 0) {
      if (controlEvents.length > 0) {
        const ch = track.channel ?? 0;
        const list = orphanControlsByChannel.get(ch) ?? [];
        list.push(...controlEvents);
        orphanControlsByChannel.set(ch, list);
        allOrphanControls.push(...controlEvents);
      }
      return;
    }

    const avgPitch = validNotes.reduce((acc, n) => acc + n.midi, 0) / validNotes.length;
    const defaultHand: HandAssignment = avgPitch < 60 ? 'left' : 'right';

    const mappedNotes: MidiNote[] = validNotes
      .map((n, nIdx) => {
        if (n.midi < minPitch) minPitch = n.midi;
        if (n.midi > maxPitch) maxPitch = n.midi;
        return {
          id: `t${tracks.length}-n${nIdx}`,
          midi: n.midi,
          name: midiToNoteName(n.midi),
          time: Number(n.time.toFixed(4)),
          duration: Math.max(0.02, Number(n.duration.toFixed(4))),
          velocity: Math.min(1, Math.max(0.01, Number(n.velocity.toFixed(4)))),
          ticks: n.ticks,
          durationTicks: Math.max(1, n.durationTicks),
          trackIndex: tracks.length,
          channel: track.channel ?? 0,
          hand: (n.midi < 60 ? 'left' : 'right') as HandAssignment,
        };
      })
      .sort((a, b) => a.time - b.time);

    totalNotes += mappedNotes.length;

    tracks.push({
      index: tracks.length,
      name: repairMidiTextEncoding(track.name ?? '') || `Track ${tracks.length + 1}`,
      instrument: repairMidiTextEncoding(track.instrument?.name ?? '') || 'Acoustic Grand Piano',
      channel: track.channel ?? 0,
      noteCount: mappedNotes.length,
      color: TRACK_COLORS[tracks.length % TRACK_COLORS.length]!,
      muted: false,
      solo: false,
      visible: true,
      hand: defaultHand,
      notes: mappedNotes,
      sustainEvents,
      controlEvents,
    });
  });

  if (totalNotes === 0) {
    throw new MidiParseError(
      'This MIDI file contains no playable piano notes (range A0–C8).',
      'NO_NOTES',
    );
  }

  // Attach any CC events (sustain, sostenuto, soft pedal, volume, expression, pan) from note-less conductor/pedal tracks
  if (allOrphanControls.length > 0 && tracks.length > 0) {
    let attachedToMatch = false;
    for (const tr of tracks) {
      const chEvents = orphanControlsByChannel.get(tr.channel);
      if (chEvents && chEvents.length > 0) {
        const mergedControls = [...(tr.controlEvents ?? []), ...chEvents].sort(
          (a, b) => a.time - b.time,
        );
        tr.controlEvents = mergedControls;
        if (tr.sustainEvents.length === 0) {
          tr.sustainEvents = mergedControls.filter((e) => e.number === 64);
        }
        attachedToMatch = true;
      }
    }
    if (!attachedToMatch) {
      const mergedControls = [...(tracks[0]!.controlEvents ?? []), ...allOrphanControls].sort(
        (a, b) => a.time - b.time,
      );
      tracks[0]!.controlEvents = mergedControls;
      if (tracks[0]!.sustainEvents.length === 0) {
        tracks[0]!.sustainEvents = mergedControls.filter((e) => e.number === 64);
      }
    }
  }

  const tempos = (rawMidi.header.tempos ?? []).map((t) => ({
    time: Number((t.time ?? rawMidi.header.ticksToSeconds(t.ticks)).toFixed(6)),
    ticks: Math.max(0, Math.round(t.ticks)),
    bpm: Number(t.bpm.toFixed(6)),
  }));

  const rawTimeSigs = (rawMidi.header.timeSignatures ?? [])
    .map((ts) => ({
      time: Number(rawMidi.header.ticksToSeconds(ts.ticks).toFixed(6)),
      ticks: Math.max(0, Math.round(ts.ticks)),
      numerator: Math.max(1, Math.round(ts.timeSignature?.[0] ?? 4)),
      denominator: Math.max(1, Math.round(ts.timeSignature?.[1] ?? 4)),
    }))
    .sort((a, b) => a.ticks - b.ticks);

  const timeSignatures: Array<{
    time: number;
    ticks: number;
    numerator: number;
    denominator: number;
  }> = [];
  for (const ts of rawTimeSigs) {
    const last = timeSignatures[timeSignatures.length - 1];
    if (last && last.ticks === ts.ticks) {
      last.numerator = ts.numerator;
      last.denominator = ts.denominator;
      last.time = ts.time;
    } else {
      timeSignatures.push(ts);
    }
  }
  if (timeSignatures.length === 0) {
    timeSignatures.push({ time: 0, ticks: 0, numerator: 4, denominator: 4 });
  } else if (timeSignatures[0]!.ticks > 0) {
    timeSignatures.unshift({ time: 0, ticks: 0, numerator: 4, denominator: 4 });
  }

  const primaryTimeSig = timeSignatures[0]!;

  return {
    id: `midi_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    fileName,
    name: repairMidiTextEncoding(rawMidi.name ?? '') || fileName.replace(/\.(mid|midi)$/i, ''),
    duration: Math.max(1, Number(rawMidi.duration.toFixed(3))),
    ppq: rawMidi.header.ppq || 480,
    bpm: tempos[0]?.bpm ?? 120,
    timeSignature: [primaryTimeSig.numerator, primaryTimeSig.denominator],
    timeSignatures,
    tempos: tempos.length > 0 ? tempos : [{ time: 0, ticks: 0, bpm: 120 }],
    tracks,
    totalNotes,
    minPitch,
    maxPitch,
  };
}
