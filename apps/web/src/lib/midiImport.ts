import { MidiParseError, parseMidiArrayBuffer } from '@noteloo/midi-engine';
import type { ParsedMidi, ProjectDocument, StudioSceneConfig } from '@noteloo/shared';
import { ApiError } from './apiClient.js';
import { createThemedDefaultSceneConfig } from './themeProvider.js';

export async function parseLocalMidiFile(file: File): Promise<ParsedMidi> {
  const buf = await file.arrayBuffer();
  return parseMidiArrayBuffer(buf, file.name);
}

export function formatMidiImportError(err: unknown): string {
  if (err instanceof MidiParseError) {
    return err.message;
  }
  if (err instanceof ApiError) {
    return err.message;
  }
  if (err instanceof Error) {
    return err.message;
  }
  return 'Failed to read MIDI file. Please ensure it is a valid .mid or .midi file.';
}

export async function createStudioProjectFromMidiFile(
  file: File,
  createProject: (payload: {
    title: string;
    duration: number;
    midi: ParsedMidi;
    scene?: StudioSceneConfig;
  }) => Promise<ProjectDocument>,
): Promise<ProjectDocument> {
  const parsed = await parseLocalMidiFile(file);
  return createProject({
    title: parsed.name,
    duration: Math.ceil(parsed.duration + 2),
    midi: parsed,
    scene: createThemedDefaultSceneConfig(),
  });
}
