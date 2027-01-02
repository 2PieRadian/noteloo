import { exportParsedMidiToBytes, midiToNoteName } from '@noteloo/midi-engine';
import type { LiveRecording, MidiNote } from '@noteloo/shared';

export interface MidiRollBar {
  /** Normalized horizontal start in [0, 1]. */
  x: number;
  /** Normalized horizontal width in [0.008, 1]. */
  width: number;
  /** Normalized vertical position in [0, 1], where 0 is highest pitch and 1 is lowest pitch. */
  y: number;
  /** Normalized velocity in [0.25, 1]. */
  opacity: number;
}

export interface MidiRollData {
  bars: MidiRollBar[];
  sustainSpans: Array<{ x: number; width: number }>;
}

export function formatDuration(sec: number): string {
  const safe = Number.isFinite(sec) && sec > 0 ? sec : 0;
  const m = Math.floor(safe / 60);
  const s = Math.floor(safe % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function formatDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function getRecordingDuration(rec: LiveRecording): number {
  const raw = rec.midi.duration || rec.duration;
  return Number.isFinite(raw) && raw > 0 ? raw : 0;
}

export function getRecordingSustainCount(rec: LiveRecording): number {
  return rec.midi.tracks.reduce((acc, track) => acc + (track.sustainEvents?.length ?? 0), 0);
}

export function getTotalRecordingsDuration(recordings: LiveRecording[]): number {
  return recordings.reduce((sum, rec) => sum + getRecordingDuration(rec), 0);
}

export function formatPitchRegister(rec: LiveRecording): string {
  const minPitch = rec.midi.minPitch;
  const maxPitch = rec.midi.maxPitch;
  if (!Number.isFinite(minPitch) || !Number.isFinite(maxPitch) || rec.midi.totalNotes === 0) {
    return '—';
  }
  if (minPitch === maxPitch) {
    return midiToNoteName(minPitch);
  }
  return `${midiToNoteName(minPitch)}–${midiToNoteName(maxPitch)}`;
}

/**
 * Extracts a compact, real-data piano-roll representation from the recording's MIDI tracks.
 * Caps rendered SVG primitives for smooth rendering on dense multi-minute performances.
 */
export function extractMidiRollData(rec: LiveRecording, maxBars = 180): MidiRollData {
  const dur = getRecordingDuration(rec);
  if (dur <= 0) {
    return { bars: [], sustainSpans: [] };
  }

  const allNotes: MidiNote[] = [];
  for (const track of rec.midi.tracks) {
    for (const note of track.notes) {
      allNotes.push(note);
    }
  }

  if (allNotes.length === 0) {
    return { bars: [], sustainSpans: [] };
  }

  let minPitch = rec.midi.minPitch;
  let maxPitch = rec.midi.maxPitch;
  if (!Number.isFinite(minPitch) || !Number.isFinite(maxPitch) || minPitch > maxPitch) {
    minPitch = Math.min(...allNotes.map((n) => n.midi));
    maxPitch = Math.max(...allNotes.map((n) => n.midi));
  }
  const pitchSpan = Math.max(0, maxPitch - minPitch);

  const step = allNotes.length > maxBars ? allNotes.length / maxBars : 1;
  const bars: MidiRollBar[] = [];
  const count = Math.min(allNotes.length, maxBars);

  for (let i = 0; i < count; i++) {
    const note = allNotes[Math.min(allNotes.length - 1, Math.floor(i * step))]!;
    const x = Math.max(0, Math.min(1, note.time / dur));
    const width = Math.max(0.012, Math.min(1 - x, note.duration / dur));
    const y = pitchSpan === 0 ? 0.5 : 1 - (note.midi - minPitch) / pitchSpan;
    const velocity = Number.isFinite(note.velocity) ? note.velocity : 0.7;
    const opacity = Math.max(0.32, Math.min(1, 0.32 + velocity * 0.68));
    bars.push({ x, width, y, opacity });
  }

  // Extract pedal-down intervals from real CC64 sustain events
  const sustainEvents = rec.midi.tracks
    .flatMap((t) => t.sustainEvents ?? [])
    .slice()
    .sort((a, b) => a.time - b.time);

  const sustainSpans: Array<{ x: number; width: number }> = [];
  let pedalDownAt: number | null = null;
  for (const ev of sustainEvents) {
    const isDown = ev.value >= 0.5;
    if (isDown && pedalDownAt === null) {
      pedalDownAt = ev.time;
    } else if (!isDown && pedalDownAt !== null) {
      const startX = Math.max(0, Math.min(1, pedalDownAt / dur));
      const endX = Math.max(startX, Math.min(1, ev.time / dur));
      if (endX - startX > 0.004) {
        sustainSpans.push({ x: startX, width: endX - startX });
      }
      pedalDownAt = null;
    }
  }
  if (pedalDownAt !== null) {
    const startX = Math.max(0, Math.min(1, pedalDownAt / dur));
    if (1 - startX > 0.004) {
      sustainSpans.push({ x: startX, width: 1 - startX });
    }
  }

  return { bars, sustainSpans };
}

export function exportRecordingToMidiFile(rec: LiveRecording): {
  fileName: string;
  noteCount: number;
} {
  const exported = exportParsedMidiToBytes(rec.midi, {
    fileName: rec.title,
    includeMutedTracks: true,
    includeControlEvents: true,
  });
  const blob = new Blob([exported.bytes.buffer as ArrayBuffer], { type: exported.mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = exported.fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return { fileName: exported.fileName, noteCount: exported.noteCount };
}
