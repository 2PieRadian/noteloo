import type {
  MidiControlEvent,
  MidiNote,
  MidiTrackConfig,
  ParsedMidi,
  SustainMode,
} from './types.js';

export interface AudioPlayableNote extends MidiNote {
  /** Audio duration in seconds, extended across sustain pedal (CC 64) holds without altering visual key-press duration. */
  audioDuration?: number;
}

export interface SustainResolutionOptions {
  sustainMode?: SustainMode;
  sustainAmount?: number;
}

interface SustainInterval {
  start: number;
  end: number;
}

const SUSTAIN_PEDAL_THRESHOLD = 0.5;

function buildSustainIntervals(events: MidiControlEvent[], fallbackEnd: number): SustainInterval[] {
  if (events.length === 0) return [];
  const sorted = [...events].sort((a, b) => a.time - b.time);
  const intervals: SustainInterval[] = [];
  let isDown = false;
  let downStart = 0;

  for (const ev of sorted) {
    const down = ev.value >= SUSTAIN_PEDAL_THRESHOLD;
    if (!isDown && down) {
      isDown = true;
      downStart = ev.time;
    } else if (isDown && !down) {
      if (ev.time > downStart) {
        intervals.push({ start: downStart, end: ev.time });
      }
      isDown = false;
    }
  }

  if (isDown) {
    const end = Math.max(fallbackEnd, downStart);
    if (end > downStart) {
      intervals.push({ start: downStart, end });
    }
  }
  return intervals;
}

function findSustainReleaseTime(intervals: SustainInterval[], keyOffTime: number): number | null {
  let lo = 0;
  let hi = intervals.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    const iv = intervals[mid]!;
    if (keyOffTime < iv.start) {
      hi = mid - 1;
    } else if (keyOffTime >= iv.end) {
      lo = mid + 1;
    } else {
      return iv.end;
    }
  }
  return null;
}

function resolveTrackSustainEvents(
  track: MidiTrackConfig,
  allTracks: MidiTrackConfig[],
): MidiControlEvent[] {
  if (track.sustainEvents && track.sustainEvents.length > 0) {
    return track.sustainEvents;
  }
  const channelEvents: MidiControlEvent[] = [];
  for (const other of allTracks) {
    if (other.channel === track.channel && other.sustainEvents && other.sustainEvents.length > 0) {
      channelEvents.push(...other.sustainEvents);
    }
  }
  if (channelEvents.length > 0) {
    return channelEvents;
  }
  // Two-hand piano MIDIs frequently store sustain pedal on a single channel/track
  const sharedEvents: MidiControlEvent[] = [];
  for (const other of allTracks) {
    if (other.sustainEvents && other.sustainEvents.length > 0) {
      sharedEvents.push(...other.sustainEvents);
    }
  }
  return sharedEvents;
}

/**
 * Resolves audible MIDI notes with sustained audio durations derived from CC 64
 * sustain pedal events (and optional smart/always sustain), keeping `note.duration`
 * strictly equal to the physical key-press duration for falling-note and keyboard rendering.
 */
export function resolveSustainedAudioNotes(
  midi: ParsedMidi | null,
  options?: SustainResolutionOptions,
): AudioPlayableNote[] {
  if (!midi) return [];

  const sustainMode: SustainMode = options?.sustainMode ?? 'auto';
  const sustainAmount = Math.min(1, Math.max(0, options?.sustainAmount ?? 0.65));

  const hasSolo = midi.tracks.some((t) => t.solo);
  const audibleTracks = midi.tracks.filter((t) => t.visible && !t.muted && (!hasSolo || t.solo));
  const hasAnyMidiSustain = midi.tracks.some((t) => (t.sustainEvents?.length ?? 0) > 0);
  const result: AudioPlayableNote[] = [];

  for (const track of audibleTracks) {
    if (track.notes.length === 0) continue;

    const sortedNotes = [...track.notes].sort((a, b) => a.time - b.time);

    if (sustainMode === 'off' || sustainAmount <= 0) {
      for (const n of sortedNotes) {
        result.push({ ...n, audioDuration: n.duration });
      }
      continue;
    }

    const sustainEvents = resolveTrackSustainEvents(track, midi.tracks);
    const fallbackEnd = Math.max(
      midi.duration,
      sortedNotes.reduce((maxEnd, n) => Math.max(maxEnd, n.time + n.duration), 0),
    );
    const intervals =
      sustainMode === 'midi' || sustainMode === 'auto' || sustainMode === 'always'
        ? buildSustainIntervals(sustainEvents, fallbackEnd)
        : [];

    const applyAutoHold =
      sustainMode === 'always' || (sustainMode === 'auto' && !hasAnyMidiSustain);

    if (intervals.length === 0 && !applyAutoHold) {
      for (const n of sortedNotes) {
        result.push({ ...n, audioDuration: n.duration });
      }
      continue;
    }

    const lastSeenTimeByMidi = new Float64Array(128).fill(Infinity);
    const nextGreaterTimeByMidi = new Float64Array(128).fill(Infinity);
    const resolvedForTrack = new Array<AudioPlayableNote>(sortedNotes.length);
    const baseAutoExtraSec = sustainAmount * 2.1;

    for (let i = sortedNotes.length - 1; i >= 0; i--) {
      const n = sortedNotes[i]!;
      const pitch = n.midi & 0x7f;
      if (n.time < lastSeenTimeByMidi[pitch]!) {
        nextGreaterTimeByMidi[pitch] = lastSeenTimeByMidi[pitch]!;
      }
      lastSeenTimeByMidi[pitch] = n.time;

      const keyOffTime = n.time + n.duration;
      const sustainEnd = findSustainReleaseTime(intervals, keyOffTime);
      let audioEnd = keyOffTime;

      if (sustainEnd !== null && sustainEnd > keyOffTime) {
        audioEnd = sustainEnd;
      }
      if (applyAutoHold) {
        const pitchScale = n.midi < 60 ? 1.15 : 0.9;
        const autoEnd = Math.min(fallbackEnd, keyOffTime + baseAutoExtraSec * pitchScale);
        if (autoEnd > audioEnd) {
          audioEnd = autoEnd;
        }
      }

      if (audioEnd > keyOffTime) {
        const nextSamePitchStart = nextGreaterTimeByMidi[pitch]!;
        if (nextSamePitchStart < audioEnd) {
          audioEnd = Math.max(keyOffTime, nextSamePitchStart);
        }
      }

      resolvedForTrack[i] = {
        ...n,
        audioDuration: Math.max(n.duration, Number((audioEnd - n.time).toFixed(4))),
      };
    }

    for (const item of resolvedForTrack) {
      result.push(item);
    }
  }

  result.sort((a, b) => a.time - b.time);
  return result;
}
