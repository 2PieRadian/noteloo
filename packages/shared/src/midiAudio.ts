import type {
  MidiControlEvent,
  MidiNote,
  MidiPerformanceSummary,
  MidiTrackConfig,
  ParsedMidi,
  SustainMode,
} from './types.js';

export interface AudioPlayableNote extends MidiNote {
  /** Audio duration in seconds, extended across sustain/sostenuto pedal holds without altering visual key-press duration. */
  audioDuration?: number;
  /** Soft pedal (CC 67 Una Corda) intensity 0..1 at note onset. */
  softPedal?: number;
  /** Damper release multiplier (>1 for half-pedaling partial damper contact). */
  pedalReleaseScale?: number;
  /** Initial combined CC 7 (Volume) * CC 11 (Expression) multiplier at note onset (0..1.25). */
  expressionGain?: number;
  /** Optional CC 10 stereo pan adjustment (-1..1) when explicitly authored in MIDI. */
  panOffset?: number;
}

export interface SustainResolutionOptions {
  sustainMode?: SustainMode;
  sustainAmount?: number;
}

export interface TrackGainPoint {
  time: number;
  gain: number;
}

interface SustainInterval {
  start: number;
  end: number;
}

const SUSTAIN_PEDAL_THRESHOLD = 0.5;
const HALF_PEDAL_MIN_THRESHOLD = 0.16;
const SOSTENUTO_PEDAL_THRESHOLD = 0.5;
const SOFT_PEDAL_THRESHOLD = 0.25;

function buildPedalIntervals(
  events: MidiControlEvent[],
  fallbackEnd: number,
  threshold: number,
): SustainInterval[] {
  if (events.length === 0) return [];
  const sorted = [...events].sort((a, b) => a.time - b.time);
  const intervals: SustainInterval[] = [];
  let isDown = false;
  let downStart = 0;

  for (const ev of sorted) {
    const down = ev.value >= threshold;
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

function findControlValueAtTime(
  sortedEvents: ReadonlyArray<MidiControlEvent>,
  targetTime: number,
  defaultValue: number,
): number {
  if (sortedEvents.length === 0) return defaultValue;
  let lo = 0;
  let hi = sortedEvents.length - 1;
  let bestIdx = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    if (sortedEvents[mid]!.time <= targetTime + 1e-6) {
      bestIdx = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return bestIdx >= 0 ? sortedEvents[bestIdx]!.value : defaultValue;
}

function resolveTrackControlEventsByNumber(
  track: MidiTrackConfig,
  allTracks: MidiTrackConfig[],
  ccNumber: number,
): MidiControlEvent[] {
  const own =
    ccNumber === 64
      ? (track.controlEvents?.filter((e) => e.number === 64) ?? [])
      : (track.controlEvents?.filter((e) => e.number === ccNumber) ?? []);

  if (ccNumber === 64 && own.length === 0 && track.sustainEvents && track.sustainEvents.length > 0) {
    return [...track.sustainEvents].sort((a, b) => a.time - b.time);
  }
  if (own.length > 0) {
    return [...own].sort((a, b) => a.time - b.time);
  }

  const channelEvents: MidiControlEvent[] = [];
  for (const other of allTracks) {
    if (other.channel !== track.channel) continue;
    if (ccNumber === 64 && other.sustainEvents && other.sustainEvents.length > 0) {
      channelEvents.push(...other.sustainEvents);
    } else if (other.controlEvents) {
      for (const ev of other.controlEvents) {
        if (ev.number === ccNumber) channelEvents.push(ev);
      }
    }
  }
  if (channelEvents.length > 0) {
    return channelEvents.sort((a, b) => a.time - b.time);
  }

  // Two-hand piano MIDIs frequently store pedal events on a single channel/track
  if (ccNumber === 64 || ccNumber === 66 || ccNumber === 67) {
    const sharedEvents: MidiControlEvent[] = [];
    for (const other of allTracks) {
      if (ccNumber === 64 && other.sustainEvents && other.sustainEvents.length > 0) {
        sharedEvents.push(...other.sustainEvents);
      } else if (other.controlEvents) {
        for (const ev of other.controlEvents) {
          if (ev.number === ccNumber) sharedEvents.push(ev);
        }
      }
    }
    return sharedEvents.sort((a, b) => a.time - b.time);
  }

  return [];
}

function resolveTrackSustainEvents(
  track: MidiTrackConfig,
  allTracks: MidiTrackConfig[],
): MidiControlEvent[] {
  return resolveTrackControlEventsByNumber(track, allTracks, 64);
}

/**
 * Builds a time-ordered gain automation curve for a MIDI track by combining
 * CC 7 (Channel Volume) and CC 11 (Expression) events.
 */
export function buildTrackGainAutomation(
  track: MidiTrackConfig,
  allTracks: MidiTrackConfig[],
): TrackGainPoint[] {
  const cc7Events = resolveTrackControlEventsByNumber(track, allTracks, 7);
  const cc11Events = resolveTrackControlEventsByNumber(track, allTracks, 11);
  if (cc7Events.length === 0 && cc11Events.length === 0) {
    return [{ time: 0, gain: 1 }];
  }

  const combined = [...cc7Events, ...cc11Events].sort((a, b) => a.time - b.time);
  // Standard GM MIDI default CC 7 is 100/127 (~0.787) only when CC 7 is used later; if CC 7 is absent, stay 1.0
  let curVol = cc7Events.length > 0 && cc7Events[0]!.time <= 0.005 ? cc7Events[0]!.value : 1;
  let curExpr = cc11Events.length > 0 && cc11Events[0]!.time <= 0.005 ? cc11Events[0]!.value : 1;

  const points: TrackGainPoint[] = [{ time: 0, gain: Math.min(1.25, Math.max(0, curVol * curExpr)) }];
  for (const ev of combined) {
    if (ev.number === 7) curVol = ev.value;
    else if (ev.number === 11) curExpr = ev.value;

    const gain = Math.min(1.25, Math.max(0, curVol * curExpr));
    const prev = points[points.length - 1]!;
    if (Math.abs(ev.time - prev.time) < 0.002) {
      prev.gain = gain;
    } else {
      points.push({ time: ev.time, gain });
    }
  }
  return points;
}

/**
 * Returns true if the parsed MIDI contains any CC 64 sustain pedal events.
 */
export function hasMidiSustainPedalData(midi: ParsedMidi | null | undefined): boolean {
  if (!midi) return false;
  return midi.tracks.some(
    (t) =>
      (t.sustainEvents?.length ?? 0) > 0 ||
      (t.controlEvents?.some((e) => e.number === 64) ?? false),
  );
}

/**
 * Returns true when auto-generated sustain hold (`sustainAmount`) applies for the given mode and MIDI.
 */
export function isAutoSustainHoldActive(
  sustainMode: SustainMode | undefined,
  midi: ParsedMidi | null | undefined,
): boolean {
  const mode = sustainMode ?? 'auto';
  if (mode === 'always') return true;
  if (mode === 'auto') return !hasMidiSustainPedalData(midi);
  return false;
}

/**
 * Resolves audible MIDI notes with sustained audio durations derived from CC 64
 * sustain pedal events, CC 66 sostenuto pedal, CC 67 soft pedal (Una Corda),
 * CC 7/11 expression, and optional smart/always sustain, keeping `note.duration`
 * strictly equal to the physical key-press duration for falling-note and keyboard rendering.
 */
export function resolveSustainedAudioNotes(
  midi: ParsedMidi | null,
  options?: SustainResolutionOptions,
): AudioPlayableNote[] {
  if (!midi) return [];

  const sustainMode: SustainMode = options?.sustainMode ?? 'auto';
  const sustainAmount = Math.min(1, Math.max(0, options?.sustainAmount ?? 0.65));
  const applyAutoHold = isAutoSustainHoldActive(sustainMode, midi);

  const hasSolo = midi.tracks.some((t) => t.solo);
  const audibleTracks = midi.tracks.filter((t) => t.visible && !t.muted && (!hasSolo || t.solo));
  const result: AudioPlayableNote[] = [];

  for (const track of audibleTracks) {
    if (track.notes.length === 0) continue;

    const sortedNotes = [...track.notes].sort((a, b) => a.time - b.time);
    const sustainEvents = resolveTrackSustainEvents(track, midi.tracks);
    const sostenutoEvents = resolveTrackControlEventsByNumber(track, midi.tracks, 66);
    const softPedalEvents = resolveTrackControlEventsByNumber(track, midi.tracks, 67);
    const panEvents = resolveTrackControlEventsByNumber(track, midi.tracks, 10);
    const cc7Events = resolveTrackControlEventsByNumber(track, midi.tracks, 7);
    const cc11Events = resolveTrackControlEventsByNumber(track, midi.tracks, 11);

    const resolveExpressionMeta = (noteTime: number) => {
      const softVal = findControlValueAtTime(softPedalEvents, noteTime, 0);
      const softPedal = softVal >= SOFT_PEDAL_THRESHOLD ? Math.min(1, softVal) : 0;

      const volVal = findControlValueAtTime(cc7Events, noteTime, 1);
      const exprVal = findControlValueAtTime(cc11Events, noteTime, 1);
      const expressionGain =
        cc7Events.length > 0 || cc11Events.length > 0 ? Math.min(1.25, volVal * exprVal) : 1;

      let panOffset: number | undefined;
      if (panEvents.length > 0) {
        const panRaw = findControlValueAtTime(panEvents, noteTime, 0.5);
        // Only apply pan offset when MIDI explicitly shifts meaningfully away from center (64/127 ~= 0.504)
        const centered = (panRaw - 0.5) * 2;
        if (Math.abs(centered) > 0.08) {
          panOffset = Math.max(-0.85, Math.min(0.85, centered));
        }
      }

      return { softPedal, expressionGain, panOffset };
    };

    if (sustainMode === 'off') {
      for (const n of sortedNotes) {
        const meta = resolveExpressionMeta(n.time);
        result.push({
          ...n,
          audioDuration: n.duration,
          ...(meta.softPedal > 0 ? { softPedal: meta.softPedal } : {}),
          ...(meta.expressionGain !== 1 ? { expressionGain: meta.expressionGain } : {}),
          ...(meta.panOffset !== undefined ? { panOffset: meta.panOffset } : {}),
        });
      }
      continue;
    }

    const fallbackEnd = Math.max(
      midi.duration,
      sortedNotes.reduce((maxEnd, n) => Math.max(maxEnd, n.time + n.duration), 0),
    );
    const intervals =
      sustainMode === 'midi' || sustainMode === 'auto' || sustainMode === 'always'
        ? buildPedalIntervals(sustainEvents, fallbackEnd, SUSTAIN_PEDAL_THRESHOLD)
        : [];
    const sostenutoIntervals =
      sustainMode === 'midi' || sustainMode === 'auto' || sustainMode === 'always'
        ? buildPedalIntervals(sostenutoEvents, fallbackEnd, SOSTENUTO_PEDAL_THRESHOLD)
        : [];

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
      let pedalReleaseScale = 1;

      if (sustainEnd !== null && sustainEnd > keyOffTime) {
        audioEnd = sustainEnd;
      } else if (sustainEvents.length > 0) {
        // Half-pedaling: when CC 64 is partially depressed (0.16..0.49) at key-off,
        // the damper felt only partially contacts the string, letting it sing longer.
        const cc64AtOff = findControlValueAtTime(sustainEvents, keyOffTime, 0);
        if (cc64AtOff >= HALF_PEDAL_MIN_THRESHOLD && cc64AtOff < SUSTAIN_PEDAL_THRESHOLD) {
          const halfRatio =
            (cc64AtOff - HALF_PEDAL_MIN_THRESHOLD) /
            (SUSTAIN_PEDAL_THRESHOLD - HALF_PEDAL_MIN_THRESHOLD);
          pedalReleaseScale = 1.4 + halfRatio * 2.6;
          audioEnd = Math.min(fallbackEnd, keyOffTime + 0.18 + halfRatio * 0.65);
        }
      }

      // Sostenuto (CC 66): holds notes whose keys are down when the sostenuto pedal is pressed
      if (sostenutoIntervals.length > 0) {
        for (const siv of sostenutoIntervals) {
          if (n.time <= siv.start + 0.005 && keyOffTime >= siv.start - 0.005) {
            if (siv.end > audioEnd) {
              audioEnd = siv.end;
            }
          }
        }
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

      const meta = resolveExpressionMeta(n.time);
      resolvedForTrack[i] = {
        ...n,
        audioDuration: Math.max(n.duration, Number((audioEnd - n.time).toFixed(4))),
        ...(pedalReleaseScale > 1 ? { pedalReleaseScale: Number(pedalReleaseScale.toFixed(2)) } : {}),
        ...(meta.softPedal > 0 ? { softPedal: meta.softPedal } : {}),
        ...(meta.expressionGain !== 1 ? { expressionGain: meta.expressionGain } : {}),
        ...(meta.panOffset !== undefined ? { panOffset: meta.panOffset } : {}),
      };
    }

    for (const item of resolvedForTrack) {
      result.push(item);
    }
  }

  result.sort((a, b) => a.time - b.time);
  return result;
}

/**
 * Computes the natural acoustic end timestamp of a MIDI performance, accounting for
 * sustained note durations, damper release, and room reverb decay.
 */
export function computeMidiAcousticEndTime(
  midi: ParsedMidi | null,
  options?: SustainResolutionOptions & { noteReleaseSec?: number; reverbWet?: number },
): number {
  if (!midi) return 0;
  const notes = resolveSustainedAudioNotes(midi, options);
  let lastAudioEnd = midi.duration;
  for (const n of notes) {
    const end = n.time + (n.audioDuration ?? n.duration);
    if (end > lastAudioEnd) lastAudioEnd = end;
  }
  const releaseTail = Math.max(0.6, (options?.noteReleaseSec ?? 0.38) * 2.2);
  const reverbTail = (options?.reverbWet ?? 0.24) > 0.02 ? 1.4 : 0.4;
  return Number((lastAudioEnd + Math.min(3.5, releaseTail + reverbTail)).toFixed(3));
}

/**
 * Summarizes all parsed MIDI performance expression data (notes, velocity, sustain,
 * sostenuto, soft pedal, volume, expression, and tempo changes).
 */
export function summarizeMidiPerformance(midi: ParsedMidi | null): MidiPerformanceSummary {
  if (!midi) {
    return {
      totalNotes: 0,
      audibleNotes: 0,
      trackCount: 0,
      durationSec: 0,
      bpm: 120,
      tempoChanges: 0,
      timeSignature: [4, 4],
      minPitch: 60,
      maxPitch: 60,
      minVelocity: 0,
      maxVelocity: 0,
      avgVelocity: 0,
      sustainEventsCount: 0,
      hasHalfPedal: false,
      sostenutoEventsCount: 0,
      softPedalEventsCount: 0,
      volumeEventsCount: 0,
      expressionEventsCount: 0,
      panEventsCount: 0,
    };
  }

  const hasSolo = midi.tracks.some((t) => t.solo);
  let audibleNotes = 0;
  let minVel = Infinity;
  let maxVel = 0;
  let sumVel = 0;
  let totalNoteCount = 0;
  let sustainEventsCount = 0;
  let hasHalfPedal = false;
  let sostenutoEventsCount = 0;
  let softPedalEventsCount = 0;
  let volumeEventsCount = 0;
  let expressionEventsCount = 0;
  let panEventsCount = 0;

  for (const track of midi.tracks) {
    const isAudible = track.visible && !track.muted && (!hasSolo || track.solo);
    if (isAudible) audibleNotes += track.notes.length;

    for (const n of track.notes) {
      totalNoteCount += 1;
      if (n.velocity < minVel) minVel = n.velocity;
      if (n.velocity > maxVel) maxVel = n.velocity;
      sumVel += n.velocity;
    }

    const sustainList = track.sustainEvents ?? [];
    const controlList = track.controlEvents ?? [];
    const cc64FromControl = controlList.filter((e) => e.number === 64);
    const effective64 = cc64FromControl.length > 0 ? cc64FromControl : sustainList;
    sustainEventsCount += effective64.length;
    for (const ev of effective64) {
      if (ev.value >= HALF_PEDAL_MIN_THRESHOLD && ev.value < SUSTAIN_PEDAL_THRESHOLD) {
        hasHalfPedal = true;
      }
    }

    for (const ev of controlList) {
      if (ev.number === 66) sostenutoEventsCount += 1;
      else if (ev.number === 67) softPedalEventsCount += 1;
      else if (ev.number === 7) volumeEventsCount += 1;
      else if (ev.number === 11) expressionEventsCount += 1;
      else if (ev.number === 10) panEventsCount += 1;
    }
  }

  return {
    totalNotes: totalNoteCount || midi.totalNotes,
    audibleNotes,
    trackCount: midi.tracks.length,
    durationSec: midi.duration,
    bpm: midi.bpm,
    tempoChanges: midi.tempos?.length ?? 1,
    timeSignature: midi.timeSignature,
    minPitch: midi.minPitch,
    maxPitch: midi.maxPitch,
    minVelocity: totalNoteCount > 0 && Number.isFinite(minVel) ? Number(minVel.toFixed(3)) : 0,
    maxVelocity: totalNoteCount > 0 ? Number(maxVel.toFixed(3)) : 0,
    avgVelocity: totalNoteCount > 0 ? Number((sumVel / totalNoteCount).toFixed(3)) : 0,
    sustainEventsCount,
    hasHalfPedal,
    sostenutoEventsCount,
    softPedalEventsCount,
    volumeEventsCount,
    expressionEventsCount,
    panEventsCount,
  };
}
