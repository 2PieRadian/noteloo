import {
  type MidiControlEvent,
  type MidiNote,
  type MidiTrackConfig,
  type ParsedMidi,
  type PianoKeyCount,
} from '@noteloo/shared';
import {
  PIANO_KEY_STEP,
  getPianoLayoutForCount,
  type PianoKeyGeometry,
} from './pianoLayout.js';

export type PracticeMode = 'wait' | 'play-along';
export type PracticeHandFilter = 'both' | 'right' | 'left';

export type PracticePedalPhase =
  | 'none'
  | 'up'
  | 'prepare-press'
  | 'press-now'
  | 'hold'
  | 'prepare-release'
  | 'release-now'
  | 'repedal';

/** Per-key highlight codes passed into the 2D renderer (indexed by midi - 21). */
export const PRACTICE_KEY_NONE = 0;
export const PRACTICE_KEY_WAITING_LEFT = 1;
export const PRACTICE_KEY_WAITING_RIGHT = 2;
export const PRACTICE_KEY_CORRECT = 3;
export const PRACTICE_KEY_WRONG = 4;
export const PRACTICE_KEY_USER_FREE = 5;

export interface PracticePedalSegment {
  start: number;
  end: number;
  peakValue: number;
  isHalfPedal: boolean;
  isQuickChangeFromPrev: boolean;
}

export interface MidiPedalTimeline {
  hasSustainData: boolean;
  hasSoftPedalData: boolean;
  hasSostenutoData: boolean;
  sustainSegments: PracticePedalSegment[];
  softSegments: PracticePedalSegment[];
  sostenutoSegments: PracticePedalSegment[];
}

export interface PedalCueState {
  hasPedalData: boolean;
  sustainExpected: boolean;
  sustainHalfPedal: boolean;
  sustainLevel: number;
  softPedalExpected: boolean;
  sostenutoExpected: boolean;
  phase: PracticePedalPhase;
  instruction: string;
  activeSegment: PracticePedalSegment | null;
  nextSegment: PracticePedalSegment | null;
  timeUntilNextChangeSec: number | null;
  holdProgress: number;
  visibleSegments: PracticePedalSegment[];
}

export interface PracticeStep {
  index: number;
  time: number;
  maxEndTime: number;
  notes: MidiNote[];
  requiredPitches: number[];
  pitchHands: Record<number, 'left' | 'right'>;
}

export interface PracticePlan {
  keyCount: PianoKeyCount;
  minMidi: number;
  maxMidi: number;
  handFilter: PracticeHandFilter;
  steps: PracticeStep[];
  allPlayableNotes: MidiNote[];
  accompanimentNotes: MidiNote[];
  totalPlayableNotes: number;
  outOfRangeNoteCount: number;
  endTime: number;
  pedalTimeline: MidiPedalTimeline;
}

export interface PracticeStats {
  correctHits: number;
  wrongHits: number;
  missedNotes: number;
  currentStreak: number;
  bestStreak: number;
  completedSteps: number;
  totalSteps: number;
  accuracyPct: number;
  progressPct: number;
  practiceElapsedSec: number;
  pedalSamplesTotal: number;
  pedalSamplesMatched: number;
  pedalAccuracyPct: number | null;
}

export interface PracticeAdvanceResult {
  prevTime: number;
  songTime: number;
  isWaitingForInput: boolean;
  isWaitingForPedal: boolean;
  crossedAccompanimentNotes: MidiNote[];
  autoCompletedStepNotes: MidiNote[];
  justCompletedSong: boolean;
  loopWrapped: boolean;
}

export interface PracticeNoteInputResult {
  outcome: 'step-completed' | 'partial-hit' | 'correct' | 'wrong' | 'ignored';
  matchedNotes: MidiNote[];
  completedStepNotes: MidiNote[];
}

export interface Key2DLayoutFraction {
  midi: number;
  name: string;
  octave: number;
  isBlack: boolean;
  centerFrac: number;
  leftFrac: number;
  widthFrac: number;
}

const SUSTAIN_FULL_THRESHOLD = 0.5;
const SUSTAIN_HALF_THRESHOLD = 0.16;
const SOSTENUTO_THRESHOLD = 0.5;
const SOFT_PEDAL_THRESHOLD = 0.25;
const MIN_PEDAL_SEGMENT_SEC = 0.015;
const QUICK_REPEDAL_GAP_SEC = 0.25;
const DEFAULT_CHORD_WINDOW_SEC = 0.035;
const WAIT_EARLY_HIT_WINDOW_SEC = 0.16;
const PLAY_ALONG_BASE_HIT_WINDOW_SEC = 0.2;
const WRONG_FLASH_DURATION_SEC = 0.32;
const CORRECT_FLASH_DURATION_SEC = 0.22;

const ORTHO_2D_HALF_H = 5;
const DEFAULT_KEY_2D_HEIGHT = 1.7;
const MIN_KEY_2D_SCALE = 0.4;
const MAX_KEY_2D_SCALE = 2.5;
const KEY_2D_BLACK_HEIGHT = 0.62;
const KEY_2D_BLACK_WIDTH_SCALE = 0.85;

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

export function getKeyRangeForCount(keyCount: PianoKeyCount): { minMidi: number; maxMidi: number } {
  return keyCount === 61 ? { minMidi: 36, maxMidi: 96 } : { minMidi: 21, maxMidi: 108 };
}

export function resolvePracticeNoteHand(
  note: MidiNote,
  track?: MidiTrackConfig,
): 'left' | 'right' {
  if (note.hand === 'left' || note.hand === 'right') return note.hand;
  if (track?.hand === 'left' || track?.hand === 'right') return track.hand;
  return note.midi < 60 ? 'left' : 'right';
}

function collectControlEvents(
  tracks: MidiTrackConfig[],
  ccNumber: number,
): MidiControlEvent[] {
  const events: MidiControlEvent[] = [];
  for (const track of tracks) {
    const fromControls = track.controlEvents?.filter((e) => e.number === ccNumber) ?? [];
    if (fromControls.length > 0) {
      events.push(...fromControls);
    } else if (ccNumber === 64 && track.sustainEvents && track.sustainEvents.length > 0) {
      events.push(...track.sustainEvents);
    }
  }
  events.sort((a, b) => a.time - b.time);

  // Deduplicate simultaneous events (within 2ms), keeping the latest value at that instant
  const deduped: MidiControlEvent[] = [];
  for (const ev of events) {
    const prev = deduped[deduped.length - 1];
    if (prev && Math.abs(ev.time - prev.time) <= 0.002) {
      deduped[deduped.length - 1] = ev;
    } else {
      deduped.push(ev);
    }
  }
  return deduped;
}

function buildPedalSegmentsFromEvents(
  events: MidiControlEvent[],
  fallbackEnd: number,
  activeThreshold: number,
  fullThreshold: number,
): PracticePedalSegment[] {
  if (events.length === 0) return [];
  const rawSegments: PracticePedalSegment[] = [];
  let isDown = false;
  let downStart = 0;
  let peakValue = 0;

  for (const ev of events) {
    const active = ev.value >= activeThreshold;
    if (!isDown && active) {
      isDown = true;
      downStart = ev.time;
      peakValue = ev.value;
    } else if (isDown && active) {
      if (ev.value > peakValue) peakValue = ev.value;
    } else if (isDown && !active) {
      if (ev.time - downStart >= MIN_PEDAL_SEGMENT_SEC) {
        rawSegments.push({
          start: Number(downStart.toFixed(4)),
          end: Number(ev.time.toFixed(4)),
          peakValue: Number(peakValue.toFixed(3)),
          isHalfPedal: peakValue < fullThreshold,
          isQuickChangeFromPrev: false,
        });
      }
      isDown = false;
      peakValue = 0;
    }
  }

  if (isDown) {
    const end = Math.max(fallbackEnd, downStart + 0.25);
    if (end - downStart >= MIN_PEDAL_SEGMENT_SEC) {
      rawSegments.push({
        start: Number(downStart.toFixed(4)),
        end: Number(end.toFixed(4)),
        peakValue: Number(peakValue.toFixed(3)),
        isHalfPedal: peakValue < fullThreshold,
        isQuickChangeFromPrev: false,
      });
    }
  }

  for (let i = 1; i < rawSegments.length; i++) {
    const prev = rawSegments[i - 1]!;
    const cur = rawSegments[i]!;
    if (cur.start - prev.end <= QUICK_REPEDAL_GAP_SEC) {
      cur.isQuickChangeFromPrev = true;
    }
  }

  return rawSegments;
}

/**
 * Extracts structured sustain (CC 64), soft (CC 67), and sostenuto (CC 66) pedal
 * intervals from a parsed MIDI for synchronized practice guidance.
 */
export function extractMidiPedalTimeline(midi: ParsedMidi | null): MidiPedalTimeline {
  if (!midi || midi.tracks.length === 0) {
    return {
      hasSustainData: false,
      hasSoftPedalData: false,
      hasSostenutoData: false,
      sustainSegments: [],
      softSegments: [],
      sostenutoSegments: [],
    };
  }

  const hasSolo = midi.tracks.some((t) => t.solo);
  const audibleTracks = midi.tracks.filter((t) => t.visible && !t.muted && (!hasSolo || t.solo));

  let sustainEvents = collectControlEvents(audibleTracks, 64);
  if (sustainEvents.length === 0) {
    sustainEvents = collectControlEvents(midi.tracks, 64);
  }
  let softEvents = collectControlEvents(audibleTracks, 67);
  if (softEvents.length === 0) {
    softEvents = collectControlEvents(midi.tracks, 67);
  }
  let sostenutoEvents = collectControlEvents(audibleTracks, 66);
  if (sostenutoEvents.length === 0) {
    sostenutoEvents = collectControlEvents(midi.tracks, 66);
  }

  const fallbackEnd = Math.max(midi.duration, 0.5);
  const sustainSegments = buildPedalSegmentsFromEvents(
    sustainEvents,
    fallbackEnd,
    SUSTAIN_HALF_THRESHOLD,
    SUSTAIN_FULL_THRESHOLD,
  );
  const softSegments = buildPedalSegmentsFromEvents(
    softEvents,
    fallbackEnd,
    SOFT_PEDAL_THRESHOLD,
    SOFT_PEDAL_THRESHOLD,
  );
  const sostenutoSegments = buildPedalSegmentsFromEvents(
    sostenutoEvents,
    fallbackEnd,
    SOSTENUTO_THRESHOLD,
    SOSTENUTO_THRESHOLD,
  );

  return {
    hasSustainData: sustainSegments.length > 0,
    hasSoftPedalData: softSegments.length > 0,
    hasSostenutoData: sostenutoSegments.length > 0,
    sustainSegments,
    softSegments,
    sostenutoSegments,
  };
}

function isTimeInSegments(segments: PracticePedalSegment[], songTime: number): boolean {
  let lo = 0;
  let hi = segments.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    const seg = segments[mid]!;
    if (songTime < seg.start) hi = mid - 1;
    else if (songTime >= seg.end) lo = mid + 1;
    else return true;
  }
  return false;
}

/**
 * Evaluates real-time pedal cues (press, hold, half-pedal, lift, quick re-pedal, lookahead)
 * and visible falling pedal lane segments at exact songTime.
 */
export function evaluatePedalCueAtTime(
  timeline: MidiPedalTimeline,
  songTime: number,
  lookaheadSec = 2.5,
): PedalCueState {
  const softPedalExpected = isTimeInSegments(timeline.softSegments, songTime);
  const sostenutoExpected = isTimeInSegments(timeline.sostenutoSegments, songTime);

  if (!timeline.hasSustainData) {
    return {
      hasPedalData: false,
      sustainExpected: false,
      sustainHalfPedal: false,
      sustainLevel: 0,
      softPedalExpected,
      sostenutoExpected,
      phase: 'none',
      instruction: 'No Pedal Markings',
      activeSegment: null,
      nextSegment: null,
      timeUntilNextChangeSec: null,
      holdProgress: 0,
      visibleSegments: [],
    };
  }

  const segs = timeline.sustainSegments;
  let activeSegment: PracticePedalSegment | null = null;
  let prevSegment: PracticePedalSegment | null = null;
  let nextSegment: PracticePedalSegment | null = null;
  const visibleSegments: PracticePedalSegment[] = [];

  for (let i = 0; i < segs.length; i++) {
    const seg = segs[i]!;
    if (seg.end >= songTime - 0.15 && seg.start <= songTime + lookaheadSec) {
      visibleSegments.push(seg);
    }
    if (seg.start <= songTime + 1e-4 && songTime < seg.end - 1e-4) {
      activeSegment = seg;
      nextSegment = segs[i + 1] ?? null;
    } else if (seg.end <= songTime + 1e-4) {
      prevSegment = seg;
    } else if (seg.start > songTime + 1e-4 && !nextSegment) {
      nextSegment = seg;
    }
  }

  if (activeSegment) {
    const span = Math.max(0.01, activeSegment.end - activeSegment.start);
    const elapsed = Math.max(0, songTime - activeSegment.start);
    const remaining = Math.max(0, activeSegment.end - songTime);
    const holdProgress = clamp(elapsed / span, 0, 1);

    let phase: PracticePedalPhase;
    let instruction: string;

    if (elapsed <= 0.26) {
      phase = activeSegment.isQuickChangeFromPrev ? 'repedal' : 'press-now';
      instruction = activeSegment.isQuickChangeFromPrev
        ? 'Re-Pedal'
        : activeSegment.isHalfPedal
          ? 'Half Pedal'
          : 'Press Pedal';
    } else if (remaining <= 0.35 && span > 0.55) {
      const quickNext = Boolean(
        nextSegment && nextSegment.start - activeSegment.end <= QUICK_REPEDAL_GAP_SEC,
      );
      phase = 'prepare-release';
      instruction = quickNext ? 'Re-Pedal Soon' : 'Lift Soon';
    } else {
      phase = 'hold';
      instruction = activeSegment.isHalfPedal ? 'Hold Half Pedal' : 'Hold Pedal';
    }

    return {
      hasPedalData: true,
      sustainExpected: true,
      sustainHalfPedal: activeSegment.isHalfPedal,
      sustainLevel: activeSegment.peakValue,
      softPedalExpected,
      sostenutoExpected,
      phase,
      instruction,
      activeSegment,
      nextSegment,
      timeUntilNextChangeSec: remaining,
      holdProgress,
      visibleSegments,
    };
  }

  const timeSincePrevRelease = prevSegment ? songTime - prevSegment.end : Infinity;
  const timeToNextPress = nextSegment ? Math.max(0, nextSegment.start - songTime) : null;
  const isBetweenQuickRepedal = Boolean(
    prevSegment &&
      nextSegment &&
      nextSegment.start - prevSegment.end <= QUICK_REPEDAL_GAP_SEC,
  );

  let phase: PracticePedalPhase = 'up';
  let instruction = 'Pedal Up';

  if (isBetweenQuickRepedal) {
    phase = 'repedal';
    instruction = 'Lift & Re-Pedal';
  } else if (timeSincePrevRelease >= 0 && timeSincePrevRelease <= 0.28) {
    phase = 'release-now';
    instruction = 'Lift Pedal';
  } else if (timeToNextPress !== null && timeToNextPress <= 1.2) {
    phase = 'prepare-press';
    instruction = 'Pedal Soon';
  }

  return {
    hasPedalData: true,
    sustainExpected: false,
    sustainHalfPedal: false,
    sustainLevel: 0,
    softPedalExpected,
    sostenutoExpected,
    phase,
    instruction,
    activeSegment: null,
    nextSegment,
    timeUntilNextChangeSec: timeToNextPress,
    holdProgress: 0,
    visibleSegments,
  };
}

/**
 * Builds an ordered PracticePlan scoped to 2D 88-key or 61-key range and hand filter,
 * clustering simultaneous chord notes into deterministic wait-mode steps.
 */
export function buildPracticePlan(
  midi: ParsedMidi | null,
  options?: {
    keyCount?: PianoKeyCount;
    handFilter?: PracticeHandFilter;
    chordWindowSec?: number;
  },
): PracticePlan {
  const keyCount: PianoKeyCount = options?.keyCount ?? 88;
  const handFilter: PracticeHandFilter = options?.handFilter ?? 'both';
  const chordWindowSec = options?.chordWindowSec ?? DEFAULT_CHORD_WINDOW_SEC;
  const { minMidi, maxMidi } = getKeyRangeForCount(keyCount);
  const pedalTimeline = extractMidiPedalTimeline(midi);

  if (!midi) {
    return {
      keyCount,
      minMidi,
      maxMidi,
      handFilter,
      steps: [],
      allPlayableNotes: [],
      accompanimentNotes: [],
      totalPlayableNotes: 0,
      outOfRangeNoteCount: 0,
      endTime: 0,
      pedalTimeline,
    };
  }

  const hasSolo = midi.tracks.some((t) => t.solo);
  const playableNotes: MidiNote[] = [];
  const accompanimentNotes: MidiNote[] = [];
  const trackByIndex = new Map<number, MidiTrackConfig>();
  let outOfRangeNoteCount = 0;
  let maxNoteEnd = 0;

  for (const track of midi.tracks) {
    trackByIndex.set(track.index, track);
    const audible = track.visible && !track.muted && (!hasSolo || track.solo);
    if (!audible) continue;

    for (const note of track.notes) {
      const noteEnd = note.time + note.duration;
      if (noteEnd > maxNoteEnd) maxNoteEnd = noteEnd;

      const resolvedHand = resolvePracticeNoteHand(note, track);
      const matchesHand = handFilter === 'both' || resolvedHand === handFilter;
      if (!matchesHand) {
        accompanimentNotes.push(note);
        continue;
      }

      if (note.midi < minMidi || note.midi > maxMidi) {
        outOfRangeNoteCount += 1;
        // Still allow out-of-range notes to sound as accompaniment if MIDI audio is unmuted
        accompanimentNotes.push(note);
        continue;
      }

      playableNotes.push(note);
    }
  }

  playableNotes.sort((a, b) => a.time - b.time || a.midi - b.midi);
  accompanimentNotes.sort((a, b) => a.time - b.time || a.midi - b.midi);

  const steps: PracticeStep[] = [];
  let i = 0;
  while (i < playableNotes.length) {
    const first = playableNotes[i]!;
    const groupNotes: MidiNote[] = [first];
    const pitchSet = new Set<number>([first.midi]);
    const pitchHands: Record<number, 'left' | 'right'> = {
      [first.midi]: resolvePracticeNoteHand(first, trackByIndex.get(first.trackIndex)),
    };
    let maxEnd = first.time + first.duration;
    let j = i + 1;

    while (j < playableNotes.length) {
      const candidate = playableNotes[j]!;
      if (candidate.time - first.time > chordWindowSec) break;
      // Never merge a repeated same-pitch strike into the same step
      if (pitchSet.has(candidate.midi)) break;
      groupNotes.push(candidate);
      pitchSet.add(candidate.midi);
      pitchHands[candidate.midi] = resolvePracticeNoteHand(
        candidate,
        trackByIndex.get(candidate.trackIndex),
      );
      if (candidate.time + candidate.duration > maxEnd) {
        maxEnd = candidate.time + candidate.duration;
      }
      j += 1;
    }

    steps.push({
      index: steps.length,
      time: first.time,
      maxEndTime: maxEnd,
      notes: groupNotes,
      requiredPitches: Array.from(pitchSet).sort((a, b) => a - b),
      pitchHands,
    });
    i = j;
  }

  const endTime = Math.max(midi.duration, maxNoteEnd + 0.25, 0.5);

  return {
    keyCount,
    minMidi,
    maxMidi,
    handFilter,
    steps,
    allPlayableNotes: playableNotes,
    accompanimentNotes,
    totalPlayableNotes: playableNotes.length,
    outOfRangeNoteCount,
    endTime,
    pedalTimeline,
  };
}

/**
 * Deterministic stateful practice engine managing Wait Mode (own-pace note gating)
 * and Play-Along Mode (continuous playback with live hit/miss grading & pedal tracking).
 */
export class PracticeSessionEngine {
  private plan: PracticePlan;
  private mode: PracticeMode = 'wait';
  private songTime = 0;
  private isRunning = false;
  private isCompleted = false;
  private isWaitingForInput = false;
  private isWaitingForPedal = false;
  private requirePedalInWait = false;

  private currentStepIndex = 0;
  private accompanimentCursor = 0;
  private missedNoteCursor = 0;

  private readonly matchedPitchesInStep = new Set<number>();
  private readonly earlyPressByPitch = new Map<number, number>();
  private readonly userHeldNotes = new Map<number, number>();
  private readonly wrongFlashUntil = new Map<number, number>();
  private readonly correctFlashUntil = new Map<number, number>();
  readonly hitNoteIds = new Set<string>();
  readonly missedNoteIds = new Set<string>();
  readonly waitingNoteIds = new Set<string>();

  private userSustainDown = false;
  private loopEnabled = false;
  private loopStart = 0;
  private loopEnd = 0;

  // Session telemetry
  private correctHits = 0;
  private wrongHits = 0;
  private missedNotes = 0;
  private currentStreak = 0;
  private bestStreak = 0;
  private completedSteps = 0;
  private practiceElapsedSec = 0;
  private pedalSamplesTotal = 0;
  private pedalSamplesMatched = 0;
  private pedalSampleAccumSec = 0;

  constructor(plan?: PracticePlan, mode: PracticeMode = 'wait') {
    this.plan = plan ?? buildPracticePlan(null);
    this.mode = mode;
  }

  getPlan(): PracticePlan {
    return this.plan;
  }

  getMode(): PracticeMode {
    return this.mode;
  }

  getSongTime(): number {
    return this.songTime;
  }

  getIsRunning(): boolean {
    return this.isRunning;
  }

  getIsCompleted(): boolean {
    return this.isCompleted;
  }

  getIsWaitingForInput(): boolean {
    return this.isWaitingForInput;
  }

  getIsWaitingForPedal(): boolean {
    return this.isWaitingForPedal;
  }

  getUserSustainDown(): boolean {
    return this.userSustainDown;
  }

  getCurrentStep(): PracticeStep | null {
    return this.plan.steps[this.currentStepIndex] ?? null;
  }

  getPendingPitchesForCurrentStep(): number[] {
    const step = this.getCurrentStep();
    if (!step) return [];
    return step.requiredPitches.filter((p) => !this.matchedPitchesInStep.has(p));
  }

  getMatchedPitchesInCurrentStep(): ReadonlySet<number> {
    return this.matchedPitchesInStep;
  }

  setMode(mode: PracticeMode): void {
    if (this.mode === mode) return;
    this.mode = mode;
    this.isWaitingForInput = false;
    this.isWaitingForPedal = false;
    this.matchedPitchesInStep.clear();
    this.earlyPressByPitch.clear();
    this.waitingNoteIds.clear();
    this.syncCursorsToTime(this.songTime);
  }

  setRequirePedalInWait(required: boolean): void {
    this.requirePedalInWait = required;
    if (!required) {
      this.isWaitingForPedal = false;
    }
  }

  setLoopRange(enabled: boolean, start: number, end: number): void {
    const valid = enabled && end > start + 0.1;
    this.loopEnabled = valid;
    this.loopStart = valid ? clamp(start, 0, this.plan.endTime) : 0;
    this.loopEnd = valid ? clamp(end, this.loopStart + 0.1, this.plan.endTime) : this.plan.endTime;
  }

  loadPlan(plan: PracticePlan, options?: { preserveTime?: boolean }): void {
    this.plan = plan;
    if (options?.preserveTime) {
      this.songTime = clamp(this.songTime, 0, this.plan.endTime);
      this.isCompleted = false;
      this.isWaitingForInput = false;
      this.isWaitingForPedal = false;
      this.matchedPitchesInStep.clear();
      this.earlyPressByPitch.clear();
      this.waitingNoteIds.clear();
      this.syncCursorsToTime(this.songTime);
    } else {
      this.reset(0);
    }
  }

  start(): void {
    if (this.plan.endTime <= 0) return;
    if (this.isCompleted || this.songTime >= this.plan.endTime - 1e-3) {
      this.reset(this.loopEnabled ? this.loopStart : 0);
    }
    this.isRunning = true;
  }

  pause(): void {
    this.isRunning = false;
  }

  reset(startTime = 0): void {
    this.songTime = clamp(startTime, 0, this.plan.endTime);
    this.isRunning = false;
    this.isCompleted = false;
    this.isWaitingForInput = false;
    this.isWaitingForPedal = false;
    this.matchedPitchesInStep.clear();
    this.earlyPressByPitch.clear();
    this.wrongFlashUntil.clear();
    this.correctFlashUntil.clear();
    this.hitNoteIds.clear();
    this.missedNoteIds.clear();
    this.waitingNoteIds.clear();
    this.correctHits = 0;
    this.wrongHits = 0;
    this.missedNotes = 0;
    this.currentStreak = 0;
    this.bestStreak = 0;
    this.completedSteps = 0;
    this.practiceElapsedSec = 0;
    this.pedalSamplesTotal = 0;
    this.pedalSamplesMatched = 0;
    this.pedalSampleAccumSec = 0;
    this.syncCursorsToTime(this.songTime);
  }

  seek(targetTime: number): void {
    const clamped = clamp(targetTime, 0, this.plan.endTime);
    this.songTime = clamped;
    this.isCompleted = false;
    this.isWaitingForInput = false;
    this.isWaitingForPedal = false;
    this.matchedPitchesInStep.clear();
    this.earlyPressByPitch.clear();
    this.waitingNoteIds.clear();

    // Clear hit/missed markers from targetTime onward so seeking back allows re-practicing cleanly
    for (const note of this.plan.allPlayableNotes) {
      if (note.time >= clamped - 1e-4) {
        this.hitNoteIds.delete(note.id);
        this.missedNoteIds.delete(note.id);
      }
    }
    this.syncCursorsToTime(clamped);
  }

  private syncCursorsToTime(time: number): void {
    this.currentStepIndex = lowerBoundByTime(this.plan.steps, time - 1e-4);
    this.accompanimentCursor = lowerBoundByTime(this.plan.accompanimentNotes, time - 1e-4);
    this.missedNoteCursor = lowerBoundByTime(this.plan.allPlayableNotes, Math.max(0, time - PLAY_ALONG_BASE_HIT_WINDOW_SEC));
  }

  private isPedalSatisfiedForStep(step: PracticeStep): boolean {
    if (!this.requirePedalInWait || !this.plan.pedalTimeline.hasSustainData) {
      return true;
    }
    const cue = evaluatePedalCueAtTime(this.plan.pedalTimeline, step.time);
    if (!cue.sustainExpected) return true;
    return this.userSustainDown;
  }

  private refreshWaitingNoteIds(step: PracticeStep | null): void {
    this.waitingNoteIds.clear();
    if (!step) return;
    for (const n of step.notes) {
      if (!this.matchedPitchesInStep.has(n.midi)) {
        this.waitingNoteIds.add(n.id);
      }
    }
  }

  private completeCurrentStep(step: PracticeStep): MidiNote[] {
    for (const n of step.notes) {
      this.hitNoteIds.add(n.id);
    }
    this.completedSteps += 1;
    this.currentStepIndex += 1;
    this.matchedPitchesInStep.clear();
    this.waitingNoteIds.clear();
    this.isWaitingForInput = false;
    this.isWaitingForPedal = false;
    return step.notes;
  }

  handleUserSustain(down: boolean): { stepCompletedNotes: MidiNote[] } {
    this.userSustainDown = down;
    if (this.mode === 'wait' && this.isRunning && this.isWaitingForInput) {
      const step = this.getCurrentStep();
      if (
        step &&
        this.matchedPitchesInStep.size >= step.requiredPitches.length &&
        this.isPedalSatisfiedForStep(step)
      ) {
        return { stepCompletedNotes: this.completeCurrentStep(step) };
      }
    }
    return { stepCompletedNotes: [] };
  }

  handleUserNoteOff(midi: number): void {
    this.userHeldNotes.delete(midi);
  }

  handleUserNoteOn(
    midi: number,
    velocity: number,
    nowSec: number,
    playbackRate = 1,
  ): PracticeNoteInputResult {
    this.userHeldNotes.set(midi, velocity);

    if (!this.isRunning || this.isCompleted) {
      return { outcome: 'ignored', matchedNotes: [], completedStepNotes: [] };
    }

    if (this.mode === 'wait') {
      return this.handleWaitModeNoteOn(midi, nowSec);
    }
    return this.handlePlayAlongNoteOn(midi, nowSec, playbackRate);
  }

  private handleWaitModeNoteOn(midi: number, nowSec: number): PracticeNoteInputResult {
    const step = this.getCurrentStep();
    if (!step) {
      return { outcome: 'ignored', matchedNotes: [], completedStepNotes: [] };
    }

    const timeUntilStep = step.time - this.songTime;
    const isRequired = step.requiredPitches.includes(midi);

    if (this.isWaitingForInput) {
      if (isRequired) {
        if (this.matchedPitchesInStep.has(midi)) {
          // Re-pressing an already matched pitch in the same chord is harmless
          this.correctFlashUntil.set(midi, nowSec + CORRECT_FLASH_DURATION_SEC);
          return { outcome: 'ignored', matchedNotes: [], completedStepNotes: [] };
        }

        this.matchedPitchesInStep.add(midi);
        this.correctHits += 1;
        this.currentStreak += 1;
        if (this.currentStreak > this.bestStreak) this.bestStreak = this.currentStreak;
        this.correctFlashUntil.set(midi, nowSec + CORRECT_FLASH_DURATION_SEC);
        this.wrongFlashUntil.delete(midi);

        const matchedNotes = step.notes.filter((n) => n.midi === midi);
        for (const n of matchedNotes) {
          this.hitNoteIds.add(n.id);
        }
        this.refreshWaitingNoteIds(step);

        if (this.matchedPitchesInStep.size >= step.requiredPitches.length) {
          if (this.isPedalSatisfiedForStep(step)) {
            const completedStepNotes = this.completeCurrentStep(step);
            return { outcome: 'step-completed', matchedNotes, completedStepNotes };
          }
          this.isWaitingForPedal = true;
          return { outcome: 'partial-hit', matchedNotes, completedStepNotes: [] };
        }
        return { outcome: 'partial-hit', matchedNotes, completedStepNotes: [] };
      }

      // Wrong key pressed while waiting for specific note(s)
      this.wrongHits += 1;
      this.currentStreak = 0;
      this.wrongFlashUntil.set(midi, nowSec + WRONG_FLASH_DURATION_SEC);
      return { outcome: 'wrong', matchedNotes: [], completedStepNotes: [] };
    }

    // Scrolling toward the next step: accept slightly early hits smoothly!
    if (timeUntilStep >= -0.02 && timeUntilStep <= WAIT_EARLY_HIT_WINDOW_SEC) {
      if (isRequired && !this.matchedPitchesInStep.has(midi)) {
        this.matchedPitchesInStep.add(midi);
        this.earlyPressByPitch.set(midi, nowSec);
        this.correctHits += 1;
        this.currentStreak += 1;
        if (this.currentStreak > this.bestStreak) this.bestStreak = this.currentStreak;
        this.correctFlashUntil.set(midi, nowSec + CORRECT_FLASH_DURATION_SEC);
        this.wrongFlashUntil.delete(midi);

        const matchedNotes = step.notes.filter((n) => n.midi === midi);
        for (const n of matchedNotes) {
          this.hitNoteIds.add(n.id);
        }
        return { outcome: 'partial-hit', matchedNotes, completedStepNotes: [] };
      }
      if (!isRequired) {
        this.wrongHits += 1;
        this.currentStreak = 0;
        this.wrongFlashUntil.set(midi, nowSec + WRONG_FLASH_DURATION_SEC);
        return { outcome: 'wrong', matchedNotes: [], completedStepNotes: [] };
      }
    }

    return { outcome: 'ignored', matchedNotes: [], completedStepNotes: [] };
  }

  private handlePlayAlongNoteOn(
    midi: number,
    nowSec: number,
    playbackRate: number,
  ): PracticeNoteInputResult {
    // Allow a comfortable musical timing window (scales slightly at slower speeds)
    const rate = Math.max(0.25, playbackRate);
    const hitWindowSongSec = PLAY_ALONG_BASE_HIT_WINDOW_SEC * Math.max(0.65, Math.min(1.5, rate));
    const notes = this.plan.allPlayableNotes;
    const minTime = this.songTime - hitWindowSongSec;
    const maxTime = this.songTime + hitWindowSongSec;

    const startIdx = lowerBoundByTime(notes, minTime);
    let bestNote: MidiNote | null = null;
    let bestDist = Infinity;

    for (let i = startIdx; i < notes.length; i++) {
      const n = notes[i]!;
      if (n.time > maxTime) break;
      if (n.midi !== midi) continue;
      if (this.hitNoteIds.has(n.id)) continue;
      const dist = Math.abs(n.time - this.songTime);
      if (dist < bestDist) {
        bestDist = dist;
        bestNote = n;
      }
    }

    if (bestNote) {
      this.hitNoteIds.add(bestNote.id);
      this.missedNoteIds.delete(bestNote.id);
      this.correctHits += 1;
      this.currentStreak += 1;
      if (this.currentStreak > this.bestStreak) this.bestStreak = this.currentStreak;
      this.correctFlashUntil.set(midi, nowSec + CORRECT_FLASH_DURATION_SEC);
      this.wrongFlashUntil.delete(midi);
      return { outcome: 'correct', matchedNotes: [bestNote], completedStepNotes: [] };
    }

    this.wrongHits += 1;
    this.currentStreak = 0;
    this.wrongFlashUntil.set(midi, nowSec + WRONG_FLASH_DURATION_SEC);
    return { outcome: 'wrong', matchedNotes: [], completedStepNotes: [] };
  }

  /**
   * Advances simulation by dt seconds.
   * In Play-Along mode, pass externalSongTime from the Web Audio clock when running.
   */
  advance(
    dt: number,
    playbackRate: number,
    nowSec: number,
    externalSongTime?: number,
  ): PracticeAdvanceResult {
    const safeDt = Math.max(0, Math.min(0.1, dt));
    this.pruneExpiredFlashes(nowSec);

    const prevTime = this.songTime;
    const crossedAccompanimentNotes: MidiNote[] = [];
    const autoCompletedStepNotes: MidiNote[] = [];
    let justCompletedSong = false;
    let loopWrapped = false;

    if (!this.isRunning || this.isCompleted) {
      return {
        prevTime,
        songTime: this.songTime,
        isWaitingForInput: this.isWaitingForInput,
        isWaitingForPedal: this.isWaitingForPedal,
        crossedAccompanimentNotes,
        autoCompletedStepNotes,
        justCompletedSong,
        loopWrapped,
      };
    }

    this.practiceElapsedSec += safeDt;

    // Sample pedal adherence ~5 times/sec when MIDI contains sustain data
    if (this.plan.pedalTimeline.hasSustainData) {
      this.pedalSampleAccumSec += safeDt;
      if (this.pedalSampleAccumSec >= 0.2) {
        this.pedalSampleAccumSec = 0;
        const cue = evaluatePedalCueAtTime(this.plan.pedalTimeline, this.songTime);
        if (cue.phase === 'hold' || cue.phase === 'up') {
          this.pedalSamplesTotal += 1;
          if (cue.sustainExpected === this.userSustainDown) {
            this.pedalSamplesMatched += 1;
          }
        }
      }
    }

    if (this.mode === 'wait') {
      const rate = Math.max(0.25, playbackRate);
      let proposedTime = this.songTime + safeDt * rate;

      // Consume any already-satisfied steps smoothly without freezing
      while (this.currentStepIndex < this.plan.steps.length) {
        const step = this.plan.steps[this.currentStepIndex]!;
        if (proposedTime < step.time - 1e-5) {
          this.isWaitingForInput = false;
          this.isWaitingForPedal = false;
          this.waitingNoteIds.clear();
          break;
        }

        // We reached step.time!
        if (
          this.matchedPitchesInStep.size >= step.requiredPitches.length &&
          this.isPedalSatisfiedForStep(step)
        ) {
          autoCompletedStepNotes.push(...this.completeCurrentStep(step));
          continue;
        }

        // Freeze precisely at step.time until user hits the remaining required notes (and pedal if required)
        proposedTime = step.time;
        this.isWaitingForInput = true;
        this.isWaitingForPedal =
          this.matchedPitchesInStep.size >= step.requiredPitches.length &&
          !this.isPedalSatisfiedForStep(step);
        this.refreshWaitingNoteIds(step);
        break;
      }

      this.songTime = proposedTime;

      // Collect accompaniment notes crossed in (prevTime, songTime]
      while (this.accompanimentCursor < this.plan.accompanimentNotes.length) {
        const acc = this.plan.accompanimentNotes[this.accompanimentCursor]!;
        if (acc.time > this.songTime + 1e-4) break;
        if (acc.time >= prevTime - 1e-4) {
          crossedAccompanimentNotes.push(acc);
        }
        this.accompanimentCursor += 1;
      }

      if (this.loopEnabled && !this.isWaitingForInput && this.songTime >= this.loopEnd) {
        this.seek(this.loopStart);
        loopWrapped = true;
      } else if (
        !this.isWaitingForInput &&
        this.currentStepIndex >= this.plan.steps.length &&
        this.songTime >= this.plan.endTime
      ) {
        this.songTime = this.plan.endTime;
        this.isRunning = false;
        this.isCompleted = true;
        justCompletedSong = true;
      }
    } else {
      // Play-Along Mode: continuous playback, never waits for user input
      const rate = Math.max(0.25, playbackRate);
      const nextTime =
        typeof externalSongTime === 'number'
          ? externalSongTime
          : this.songTime + safeDt * rate;

      if (this.loopEnabled && nextTime < prevTime - 0.05) {
        // Audio clock wrapped around loop boundary
        this.seek(nextTime);
        loopWrapped = true;
      } else if (this.loopEnabled && nextTime >= this.loopEnd) {
        const span = Math.max(0.1, this.loopEnd - this.loopStart);
        const wrapped = this.loopStart + ((nextTime - this.loopEnd) % span);
        this.seek(wrapped);
        loopWrapped = true;
      } else {
        this.songTime = Math.min(this.plan.endTime, Math.max(0, nextTime));
      }

      // Advance step index for progress display
      while (
        this.currentStepIndex < this.plan.steps.length &&
        this.plan.steps[this.currentStepIndex]!.time <= this.songTime
      ) {
        this.currentStepIndex += 1;
      }
      this.completedSteps = this.currentStepIndex;

      // Mark missed notes that passed beyond hit window without being hit
      const hitWindowSongSec = PLAY_ALONG_BASE_HIT_WINDOW_SEC * Math.max(0.65, Math.min(1.5, rate));
      while (this.missedNoteCursor < this.plan.allPlayableNotes.length) {
        const n = this.plan.allPlayableNotes[this.missedNoteCursor]!;
        if (n.time + hitWindowSongSec >= this.songTime) break;
        if (!this.hitNoteIds.has(n.id) && !this.missedNoteIds.has(n.id)) {
          this.missedNoteIds.add(n.id);
          this.missedNotes += 1;
          this.currentStreak = 0;
        }
        this.missedNoteCursor += 1;
      }

      if (!this.loopEnabled && this.songTime >= this.plan.endTime - 1e-4) {
        this.songTime = this.plan.endTime;
        this.isRunning = false;
        this.isCompleted = true;
        justCompletedSong = true;
      }
    }

    return {
      prevTime,
      songTime: this.songTime,
      isWaitingForInput: this.isWaitingForInput,
      isWaitingForPedal: this.isWaitingForPedal,
      crossedAccompanimentNotes,
      autoCompletedStepNotes,
      justCompletedSong,
      loopWrapped,
    };
  }

  private pruneExpiredFlashes(nowSec: number): void {
    for (const [midi, until] of this.wrongFlashUntil) {
      if (nowSec >= until) this.wrongFlashUntil.delete(midi);
    }
    for (const [midi, until] of this.correctFlashUntil) {
      if (nowSec >= until) this.correctFlashUntil.delete(midi);
    }
  }

  /**
   * Populates an 88-element Uint8Array of per-key practice highlight codes with zero allocations.
   */
  fillKeyStates(outKeyStates: Uint8Array, nowSec: number): void {
    outKeyStates.fill(PRACTICE_KEY_NONE);
    this.pruneExpiredFlashes(nowSec);

    // 1. In Wait Mode, highlight pending target keys of the current waiting (or imminent) step
    if (this.mode === 'wait' && !this.isCompleted) {
      const step = this.getCurrentStep();
      if (step && (this.isWaitingForInput || step.time - this.songTime <= 0.12)) {
        for (const pitch of step.requiredPitches) {
          const idx = pitch - 21;
          if (idx < 0 || idx >= 88) continue;
          if (this.matchedPitchesInStep.has(pitch)) {
            outKeyStates[idx] = PRACTICE_KEY_CORRECT;
          } else {
            outKeyStates[idx] =
              step.pitchHands[pitch] === 'left'
                ? PRACTICE_KEY_WAITING_LEFT
                : PRACTICE_KEY_WAITING_RIGHT;
          }
        }
      }
    }

    // 2. Active user-pressed keys (override resting/waiting state with live user feedback)
    for (const midi of this.userHeldNotes.keys()) {
      const idx = midi - 21;
      if (idx < 0 || idx >= 88) continue;
      if (this.wrongFlashUntil.has(midi)) {
        outKeyStates[idx] = PRACTICE_KEY_WRONG;
      } else if (
        this.correctFlashUntil.has(midi) ||
        this.matchedPitchesInStep.has(midi)
      ) {
        outKeyStates[idx] = PRACTICE_KEY_CORRECT;
      } else {
        outKeyStates[idx] = PRACTICE_KEY_USER_FREE;
      }
    }

    // 3. Brief post-release wrong-key flash so quick mis-taps remain clearly visible
    for (const midi of this.wrongFlashUntil.keys()) {
      const idx = midi - 21;
      if (idx >= 0 && idx < 88) {
        outKeyStates[idx] = PRACTICE_KEY_WRONG;
      }
    }
  }

  getStats(): PracticeStats {
    const totalAttempts =
      this.mode === 'wait'
        ? this.correctHits + this.wrongHits
        : this.correctHits + this.wrongHits + this.missedNotes;
    const accuracyPct =
      totalAttempts > 0 ? Math.round((this.correctHits / totalAttempts) * 100) : 100;
    const totalSteps = this.plan.steps.length;
    const progressPct =
      this.plan.endTime > 0
        ? clamp(Math.round((this.songTime / this.plan.endTime) * 100), 0, 100)
        : 0;
    const pedalAccuracyPct =
      this.plan.pedalTimeline.hasSustainData && this.pedalSamplesTotal >= 3
        ? Math.round((this.pedalSamplesMatched / this.pedalSamplesTotal) * 100)
        : null;

    return {
      correctHits: this.correctHits,
      wrongHits: this.wrongHits,
      missedNotes: this.missedNotes,
      currentStreak: this.currentStreak,
      bestStreak: this.bestStreak,
      completedSteps: Math.min(this.completedSteps, totalSteps),
      totalSteps,
      accuracyPct,
      progressPct,
      practiceElapsedSec: this.practiceElapsedSec,
      pedalSamplesTotal: this.pedalSamplesTotal,
      pedalSamplesMatched: this.pedalSamplesMatched,
      pedalAccuracyPct,
    };
  }
}

function lowerBoundByTime<T extends { time: number }>(items: readonly T[], targetTime: number): number {
  let lo = 0;
  let hi = items.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (items[mid]!.time < targetTime) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/**
 * Returns normalized horizontal positions (0..1 across canvas width) for every key
 * in a 2D 88-key or 61-key piano layout, matching NotelooSceneRenderer pixel-for-pixel.
 */
export function get2DPianoKeyLayoutFractions(keyCount: PianoKeyCount): Key2DLayoutFraction[] {
  const { keys, totalWidth } = getPianoLayoutForCount(keyCount);
  const safeTotal = Math.max(0.1, totalWidth);
  return keys.map((k: PianoKeyGeometry) => {
    const visualWidth = k.isBlack ? k.width * KEY_2D_BLACK_WIDTH_SCALE : k.width * 0.94;
    const centerFrac = k.x / safeTotal + 0.5;
    const widthFrac = visualWidth / safeTotal;
    return {
      midi: k.midi,
      name: k.name,
      octave: k.octave,
      isBlack: k.isBlack,
      centerFrac,
      leftFrac: centerFrac - widthFrac * 0.5,
      widthFrac,
    };
  });
}

/**
 * Maps a normalized canvas coordinate (nx in 0..1 left-to-right, ny in 0..1 top-to-bottom)
 * to the struck MIDI key in a 2D 88-key or 61-key piano canvas, or null if above the keys.
 */
export function pick2DPianoKeyAtNormalizedPoint(
  nx: number,
  ny: number,
  keyCount: PianoKeyCount,
  keyHeight2D = 1,
): number | null {
  if (nx < 0 || nx > 1 || ny < 0 || ny > 1) return null;
  const clampedScale = clamp(keyHeight2D, MIN_KEY_2D_SCALE, MAX_KEY_2D_SCALE);
  const keyHeightFrac = (DEFAULT_KEY_2D_HEIGHT * clampedScale) / (2 * ORTHO_2D_HALF_H);
  const keyTopFrac = 1 - keyHeightFrac;
  if (ny < keyTopFrac) return null;

  // yLocal: 0 at bottom of keys, 1 at top hit-line
  const yLocal = clamp((1 - ny) / Math.max(1e-5, keyHeightFrac), 0, 1);
  const { keys, totalWidth } = getPianoLayoutForCount(keyCount);
  const localX = (nx - 0.5) * totalWidth;

  // Check black keys first because they render on top of white keys in the upper 62% of the keybed
  if (yLocal >= 1 - KEY_2D_BLACK_HEIGHT) {
    for (const k of keys) {
      if (!k.isBlack) continue;
      const halfW = (k.width * KEY_2D_BLACK_WIDTH_SCALE) * 0.54;
      if (localX >= k.x - halfW && localX <= k.x + halfW) {
        return k.midi;
      }
    }
  }

  // Fallback to white keys using full key step width so there are no dead click gaps
  let bestWhite: PianoKeyGeometry | null = null;
  let bestDist = Infinity;
  for (const k of keys) {
    if (k.isBlack) continue;
    const dist = Math.abs(localX - k.x);
    if (dist <= PIANO_KEY_STEP * 0.52 && dist < bestDist) {
      bestDist = dist;
      bestWhite = k;
    }
  }

  return bestWhite ? bestWhite.midi : null;
}
