import { Midi } from '@tonejs/midi';
import type {
  MidiControlEvent,
  MidiExportOptions,
  MidiNote,
  MidiTrackConfig,
  ParsedMidi,
} from '@noteloo/shared';
import { getMidiBpmAtTime } from './scheduler.js';

export interface MidiExportResult {
  bytes: Uint8Array;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  trackCount: number;
  noteCount: number;
  controlEventCount: number;
  durationSec: number;
}

function sanitizeMidiFileName(raw: string): string {
  const base = raw
    .trim()
    .replace(/\.(mid|midi)$/i, '')
    .replace(/[^a-zA-Z0-9._ -]+/g, '-')
    .replace(/\s+/g, '-')
    .replace(/^-+|-+$/g, '');
  return `${base || 'noteloo-performance'}.mid`;
}

function resolveExportTracks(midi: ParsedMidi, includeMutedTracks: boolean): MidiTrackConfig[] {
  if (includeMutedTracks) {
    return midi.tracks;
  }
  const hasSolo = midi.tracks.some((t) => t.solo);
  return midi.tracks.filter((t) => (hasSolo ? t.solo : !t.muted));
}

function getTrackControlEvents(track: MidiTrackConfig): MidiControlEvent[] {
  if (track.controlEvents && track.controlEvents.length > 0) {
    return track.controlEvents;
  }
  return track.sustainEvents ?? [];
}

function buildShiftedTempos(
  midi: ParsedMidi,
  startTime: number,
  endTime: number,
  ppq: number,
  tempoScale: number,
): Array<{ ticks: number; bpm: number }> {
  const safeScale = Math.min(2, Math.max(0.25, tempoScale));
  const startBpm = Math.max(20, Math.min(400, getMidiBpmAtTime(midi, startTime) * safeScale));

  const shiftedPoints: Array<{ time: number; bpm: number }> = [{ time: 0, bpm: startBpm }];
  const sortedTempos = [...(midi.tempos ?? [])]
    .filter((t) => t.bpm > 0)
    .sort((a, b) => a.time - b.time);

  for (const t of sortedTempos) {
    if (t.time > startTime + 1e-4 && t.time < endTime - 1e-4) {
      const scaledTime = (t.time - startTime) / safeScale;
      const scaledBpm = Math.max(20, Math.min(400, t.bpm * safeScale));
      const last = shiftedPoints[shiftedPoints.length - 1]!;
      if (Math.abs(scaledTime - last.time) < 1e-4) {
        last.bpm = scaledBpm;
      } else {
        shiftedPoints.push({ time: scaledTime, bpm: scaledBpm });
      }
    }
  }

  const out: Array<{ ticks: number; bpm: number }> = [];
  let accTicks = 0;
  for (let i = 0; i < shiftedPoints.length; i++) {
    const pt = shiftedPoints[i]!;
    if (i > 0) {
      const prev = shiftedPoints[i - 1]!;
      const dt = Math.max(0, pt.time - prev.time);
      accTicks += Math.round((dt * prev.bpm * ppq) / 60);
    }
    out.push({
      ticks: accTicks,
      bpm: Math.round(pt.bpm * 100) / 100,
    });
  }
  return out;
}

interface ExportTrackSpec {
  name: string;
  channel: number;
  notes: MidiNote[];
  controls: MidiControlEvent[];
}

function filterAndShiftNotes(
  notes: MidiNote[],
  startTime: number,
  endTime: number,
  tempoScale: number,
): MidiNote[] {
  const safeScale = Math.min(2, Math.max(0.25, tempoScale));
  const result: MidiNote[] = [];

  for (const n of notes) {
    const noteEnd = n.time + n.duration;
    if (noteEnd <= startTime + 1e-4 || n.time >= endTime - 1e-4) continue;

    const clippedStart = Math.max(startTime, n.time);
    const clippedEnd = Math.min(endTime, noteEnd);
    const shiftedStart = Math.max(0, (clippedStart - startTime) / safeScale);
    const shiftedDur = Math.max(0.02, (clippedEnd - clippedStart) / safeScale);

    result.push({
      ...n,
      time: Number(shiftedStart.toFixed(4)),
      duration: Number(shiftedDur.toFixed(4)),
    });
  }

  return result.sort((a, b) => a.time - b.time);
}

function filterAndShiftControls(
  controls: MidiControlEvent[],
  startTime: number,
  endTime: number,
  tempoScale: number,
): MidiControlEvent[] {
  const safeScale = Math.min(2, Math.max(0.25, tempoScale));
  const sorted = [...controls].sort((a, b) => a.time - b.time);
  const out: MidiControlEvent[] = [];

  // Preserve pedal/controller state already active at startTime
  const initialByCc = new Map<number, MidiControlEvent>();
  for (const ev of sorted) {
    if (ev.time <= startTime + 1e-4) {
      initialByCc.set(ev.number, ev);
    } else {
      break;
    }
  }
  for (const ev of initialByCc.values()) {
    if (startTime > 0 && ev.value > 0) {
      out.push({ ...ev, time: 0 });
    }
  }

  for (const ev of sorted) {
    if (ev.time < startTime - 1e-4 || ev.time > endTime + 1e-4) continue;
    if (startTime > 0 && ev.time <= startTime + 1e-4) continue;
    out.push({
      ...ev,
      time: Number(Math.max(0, (ev.time - startTime) / safeScale).toFixed(4)),
    });
  }

  return out;
}

/**
 * Serializes a Noteloo `ParsedMidi` structure into a Standard MIDI File (.mid) binary.
 */
export function exportParsedMidiToBytes(
  midi: ParsedMidi,
  options: MidiExportOptions = {},
): MidiExportResult {
  const includeMutedTracks = options.includeMutedTracks ?? false;
  const includeControlEvents = options.includeControlEvents ?? true;
  const splitByHand = options.splitByHand ?? false;
  const tempoScale = Math.min(2, Math.max(0.25, options.tempoScale ?? 1));

  const maxDuration = Math.max(0.5, midi.duration);
  const startTime = Math.max(0, Math.min(maxDuration - 0.05, options.startTime ?? 0));
  const rawEnd = options.endTime && options.endTime > 0 ? options.endTime : maxDuration;
  const endTime = Math.max(startTime + 0.05, Math.min(maxDuration, rawEnd));

  const selectedTracks = resolveExportTracks(midi, includeMutedTracks);
  const specs: ExportTrackSpec[] = [];

  for (const track of selectedTracks) {
    const notes = filterAndShiftNotes(track.notes, startTime, endTime, tempoScale);
    if (notes.length === 0) continue;

    const controls = includeControlEvents
      ? filterAndShiftControls(getTrackControlEvents(track), startTime, endTime, tempoScale)
      : [];

    if (splitByHand) {
      const leftNotes = notes.filter(
        (n) => (n.hand ?? (n.midi < 60 ? 'left' : 'right')) === 'left',
      );
      const rightNotes = notes.filter(
        (n) => (n.hand ?? (n.midi < 60 ? 'left' : 'right')) !== 'left',
      );

      if (leftNotes.length > 0 && rightNotes.length > 0) {
        specs.push({
          name: `${track.name} (Left Hand)`,
          channel: 0,
          notes: leftNotes,
          controls,
        });
        specs.push({
          name: `${track.name} (Right Hand)`,
          channel: 1,
          notes: rightNotes,
          controls,
        });
        continue;
      }
    }

    specs.push({
      name: track.name,
      channel: Math.min(15, Math.max(0, track.channel)),
      notes,
      controls,
    });
  }

  if (specs.length === 0) {
    throw new Error('No playable notes match the selected export range and track filters.');
  }

  const ppq = midi.ppq > 0 ? midi.ppq : 480;
  const out = new Midi();
  out.header.fromJSON({
    name: midi.name || 'Noteloo Performance',
    ppq,
    meta: [],
    tempos: buildShiftedTempos(midi, startTime, endTime, ppq, tempoScale),
    timeSignatures: [
      {
        ticks: 0,
        timeSignature: [
          Math.max(1, midi.timeSignature?.[0] ?? 4),
          Math.max(1, midi.timeSignature?.[1] ?? 4),
        ],
      },
    ],
    keySignatures: [],
  });
  out.header.update();

  let totalNotes = 0;
  let totalControls = 0;

  for (const spec of specs) {
    const tr = out.addTrack();
    tr.name = spec.name;
    tr.channel = spec.channel;
    tr.instrument.number = 0; // Acoustic Grand Piano

    for (const n of spec.notes) {
      tr.addNote({
        midi: Math.min(127, Math.max(0, Math.round(n.midi))),
        time: n.time,
        duration: n.duration,
        velocity: Math.min(1, Math.max(0.01, n.velocity)),
      });
      totalNotes++;
    }

    for (const cc of spec.controls) {
      tr.addCC({
        number: Math.min(127, Math.max(0, Math.round(cc.number))),
        time: cc.time,
        value: Math.min(1, Math.max(0, cc.value)),
      });
      totalControls++;
    }
  }

  const bytes = out.toArray();
  const fileName = sanitizeMidiFileName(options.fileName || midi.fileName || midi.name);

  return {
    bytes,
    fileName,
    mimeType: 'audio/midi',
    sizeBytes: bytes.byteLength,
    trackCount: specs.length,
    noteCount: totalNotes,
    controlEventCount: totalControls,
    durationSec: Number(((endTime - startTime) / tempoScale).toFixed(2)),
  };
}
