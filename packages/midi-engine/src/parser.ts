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
  let totalNotes = 0;
  let minPitch = 108;
  let maxPitch = 21;

  rawMidi.tracks.forEach((track) => {
    const validNotes = track.notes.filter((n) => n.midi >= 21 && n.midi <= 108 && n.duration > 0);
    if (validNotes.length === 0) return;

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
          duration: Math.max(0.03, Number(n.duration.toFixed(4))),
          velocity: Math.min(1, Math.max(0.05, Number(n.velocity.toFixed(3)))),
          ticks: n.ticks,
          durationTicks: Math.max(1, n.durationTicks),
          trackIndex: tracks.length,
          channel: track.channel ?? 0,
          hand: (n.midi < 60 ? 'left' : 'right') as HandAssignment,
        };
      })
      .sort((a, b) => a.time - b.time);

    const sustainEvents: MidiControlEvent[] = (track.controlChanges?.[64] ?? []).map((cc) => ({
      time: Number(cc.time.toFixed(4)),
      number: 64,
      value: Number(cc.value.toFixed(3)),
      name: 'sustain',
    }));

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
    });
  });

  if (totalNotes === 0) {
    throw new MidiParseError(
      'This MIDI file contains no playable piano notes (range A0–C8).',
      'NO_NOTES',
    );
  }

  const tempos = (rawMidi.header.tempos ?? []).map((t) => ({
    time: Number((t.time ?? 0).toFixed(4)),
    ticks: t.ticks,
    bpm: Math.round(t.bpm * 100) / 100,
  }));

  const primaryTimeSig = rawMidi.header.timeSignatures?.[0]?.timeSignature ?? [4, 4];

  return {
    id: `midi_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    fileName,
    name: repairMidiTextEncoding(rawMidi.name ?? '') || fileName.replace(/\.(mid|midi)$/i, ''),
    duration: Math.max(1, Number(rawMidi.duration.toFixed(3))),
    ppq: rawMidi.header.ppq || 480,
    bpm: tempos[0]?.bpm ?? 120,
    timeSignature: [primaryTimeSig[0] ?? 4, primaryTimeSig[1] ?? 4],
    tempos: tempos.length > 0 ? tempos : [{ time: 0, ticks: 0, bpm: 120 }],
    tracks,
    totalNotes,
    minPitch,
    maxPitch,
  };
}
