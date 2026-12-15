import { describe, expect, it } from 'vitest';
import {
  PRACTICE_KEY_CORRECT,
  PRACTICE_KEY_NONE,
  PRACTICE_KEY_WAITING_LEFT,
  PRACTICE_KEY_WAITING_RIGHT,
  PRACTICE_KEY_WRONG,
  PracticeSessionEngine,
  buildPracticePlan,
  evaluatePedalCueAtTime,
  extractMidiPedalTimeline,
  get2DPianoKeyLayoutFractions,
  pick2DPianoKeyAtNormalizedPoint,
} from '@noteloo/midi-engine';
import { PianoAudioEngine } from '@noteloo/audio-engine';
import type { MidiControlEvent, MidiNote, ParsedMidi } from '@noteloo/shared';

function makeNote(
  id: string,
  midi: number,
  time: number,
  duration = 0.4,
  hand?: 'left' | 'right',
  trackIndex = 0,
): MidiNote {
  return {
    id,
    midi,
    name: `N${midi}`,
    time,
    duration,
    velocity: 0.8,
    ticks: Math.round(time * 960),
    durationTicks: Math.max(1, Math.round(duration * 960)),
    trackIndex,
    channel: 0,
    hand: hand ?? (midi < 60 ? 'left' : 'right'),
  };
}

function makeTestMidi(options: {
  notes?: MidiNote[];
  sustainEvents?: MidiControlEvent[];
  controlEvents?: MidiControlEvent[];
  duration?: number;
  bpm?: number;
}): ParsedMidi {
  const notes = options.notes ?? [
    makeNote('n1', 60, 1.0, 0.5, 'right'),
    makeNote('n2', 64, 1.01, 0.5, 'right'), // Chord with n1 (10ms apart)
    makeNote('n3', 48, 2.0, 0.5, 'left'),
    makeNote('n4', 60, 3.0, 0.5, 'right'),
    makeNote('n5', 60, 3.5, 0.4, 'right'), // Repeated C4
  ];
  const duration = options.duration ?? 4.5;
  return {
    id: 'test-practice-midi',
    fileName: 'practice-test.mid',
    name: 'Practice Test Piece',
    duration,
    ppq: 480,
    bpm: options.bpm ?? 120,
    timeSignature: [4, 4],
    tempos: [{ time: 0, ticks: 0, bpm: options.bpm ?? 120 }],
    tracks: [
      {
        index: 0,
        name: 'Piano',
        instrument: 'Acoustic Grand Piano',
        channel: 0,
        noteCount: notes.length,
        color: '#8B5CF6',
        muted: false,
        solo: false,
        visible: true,
        hand: 'both',
        notes,
        sustainEvents: options.sustainEvents ?? [],
        controlEvents: options.controlEvents ?? options.sustainEvents ?? [],
      },
    ],
    totalNotes: notes.length,
    minPitch: Math.min(...notes.map((n) => n.midi)),
    maxPitch: Math.max(...notes.map((n) => n.midi)),
  };
}

describe('Practice Pedal Timeline & Real-Time Cues', () => {
  it('returns no pedal markings when MIDI contains no CC 64 events', () => {
    const midi = makeTestMidi({});
    const timeline = extractMidiPedalTimeline(midi);
    expect(timeline.hasSustainData).toBe(false);
    const cue = evaluatePedalCueAtTime(timeline, 1.0);
    expect(cue.hasPedalData).toBe(false);
    expect(cue.phase).toBe('none');
    expect(cue.sustainExpected).toBe(false);
  });

  it('extracts sustain, half-pedal, quick re-pedal, soft, and sostenuto markings accurately', () => {
    const controls: MidiControlEvent[] = [
      { time: 1.0, number: 64, value: 1.0, name: 'sustain' },
      { time: 2.5, number: 64, value: 0.0, name: 'sustain' },
      // Quick legato re-pedal 0.12s later
      { time: 2.62, number: 64, value: 0.95, name: 'sustain' },
      { time: 4.0, number: 64, value: 0.0, name: 'sustain' },
      // Half-pedal segment
      { time: 5.5, number: 64, value: 0.35, name: 'sustain' },
      { time: 6.5, number: 64, value: 0.0, name: 'sustain' },
      // Soft & sostenuto pedals
      { time: 1.2, number: 67, value: 0.8, name: 'soft-pedal' },
      { time: 2.2, number: 67, value: 0.0, name: 'soft-pedal' },
      { time: 3.0, number: 66, value: 1.0, name: 'sostenuto' },
      { time: 3.8, number: 66, value: 0.0, name: 'sostenuto' },
    ];
    const midi = makeTestMidi({ controlEvents: controls, duration: 7.0 });
    const timeline = extractMidiPedalTimeline(midi);

    expect(timeline.hasSustainData).toBe(true);
    expect(timeline.hasSoftPedalData).toBe(true);
    expect(timeline.hasSostenutoData).toBe(true);
    expect(timeline.sustainSegments).toHaveLength(3);
    expect(timeline.sustainSegments[0]?.isQuickChangeFromPrev).toBe(false);
    expect(timeline.sustainSegments[1]?.isQuickChangeFromPrev).toBe(true);
    expect(timeline.sustainSegments[2]?.isHalfPedal).toBe(true);

    // Before first press: prepare-press lookahead
    const beforePress = evaluatePedalCueAtTime(timeline, 0.5);
    expect(beforePress.sustainExpected).toBe(false);
    expect(beforePress.phase).toBe('prepare-press');

    // Right at press onset
    const atPress = evaluatePedalCueAtTime(timeline, 1.05);
    expect(atPress.sustainExpected).toBe(true);
    expect(atPress.phase).toBe('press-now');

    // Mid-hold with soft pedal active
    const midHold = evaluatePedalCueAtTime(timeline, 1.6);
    expect(midHold.sustainExpected).toBe(true);
    expect(midHold.phase).toBe('hold');
    expect(midHold.softPedalExpected).toBe(true);

    // Quick legato re-pedal gap between 2.5 and 2.62
    const inRepedalGap = evaluatePedalCueAtTime(timeline, 2.56);
    expect(inRepedalGap.phase).toBe('repedal');
    expect(inRepedalGap.sustainExpected).toBe(false);

    // Quick re-pedal onset at 2.65
    const atRepedalOnset = evaluatePedalCueAtTime(timeline, 2.65);
    expect(atRepedalOnset.phase).toBe('repedal');
    expect(atRepedalOnset.sustainExpected).toBe(true);
    expect(atRepedalOnset.sostenutoExpected).toBe(false);

    // Sostenuto active at 3.2
    const atSostenuto = evaluatePedalCueAtTime(timeline, 3.2);
    expect(atSostenuto.sostenutoExpected).toBe(true);

    // Half-pedal at 5.8
    const atHalf = evaluatePedalCueAtTime(timeline, 5.8);
    expect(atHalf.sustainExpected).toBe(true);
    expect(atHalf.sustainHalfPedal).toBe(true);
  });
});

describe('Practice Plan Builder (88-key, 61-key, Hand Filter & Chord Clustering)', () => {
  it('clusters simultaneous chord notes while keeping repeated same-pitch notes in separate steps', () => {
    const midi = makeTestMidi({
      notes: [
        makeNote('c1', 60, 1.0, 0.3, 'right'),
        makeNote('e1', 64, 1.02, 0.3, 'right'), // within 35ms chord window -> same step
        makeNote('c2', 60, 1.03, 0.3, 'right'), // repeated C4 inside 35ms -> must split into next step
      ],
    });
    const plan = buildPracticePlan(midi, { keyCount: 88, handFilter: 'both' });
    expect(plan.steps).toHaveLength(2);
    expect(plan.steps[0]?.requiredPitches).toEqual([60, 64]);
    expect(plan.steps[1]?.requiredPitches).toEqual([60]);
  });

  it('scopes 61-key mode strictly to C2..C7 (36..96) and counts out-of-range notes without soft-locking', () => {
    const midi = makeTestMidi({
      notes: [
        makeNote('low', 24, 0.5, 0.4, 'left'), // C1 (outside 61-key)
        makeNote('mid', 60, 1.0, 0.4, 'right'), // C4 (inside 61-key)
        makeNote('high', 105, 1.5, 0.4, 'right'), // A7 (outside 61-key)
      ],
    });

    const plan88 = buildPracticePlan(midi, { keyCount: 88, handFilter: 'both' });
    expect(plan88.outOfRangeNoteCount).toBe(0);
    expect(plan88.steps).toHaveLength(3);

    const plan61 = buildPracticePlan(midi, { keyCount: 61, handFilter: 'both' });
    expect(plan61.minMidi).toBe(36);
    expect(plan61.maxMidi).toBe(96);
    expect(plan61.outOfRangeNoteCount).toBe(2);
    expect(plan61.steps).toHaveLength(1);
    expect(plan61.steps[0]?.requiredPitches).toEqual([60]);
    expect(plan61.accompanimentNotes).toHaveLength(2);
  });

  it('separates accompaniment hand when practicing Right Hand or Left Hand only', () => {
    const midi = makeTestMidi({});
    const rightPlan = buildPracticePlan(midi, { keyCount: 88, handFilter: 'right' });
    expect(rightPlan.allPlayableNotes.every((n) => n.hand === 'right')).toBe(true);
    expect(rightPlan.accompanimentNotes).toHaveLength(1);
    expect(rightPlan.accompanimentNotes[0]?.midi).toBe(48);

    const leftPlan = buildPracticePlan(midi, { keyCount: 88, handFilter: 'left' });
    expect(leftPlan.allPlayableNotes).toHaveLength(1);
    expect(leftPlan.allPlayableNotes[0]?.midi).toBe(48);
    expect(leftPlan.accompanimentNotes).toHaveLength(4);
  });
});

describe('PracticeSessionEngine — Wait Mode (Own Pace)', () => {
  it('freezes at required chord, rejects wrong keys, completes on all correct notes, and ends cleanly', () => {
    const midi = makeTestMidi({
      notes: [
        makeNote('c4', 60, 0.5, 0.4, 'right'),
        makeNote('e4', 64, 0.51, 0.4, 'right'),
        makeNote('c3', 48, 1.2, 0.4, 'left'),
      ],
      duration: 2.0,
    });
    const plan = buildPracticePlan(midi, { keyCount: 88, handFilter: 'both' });
    const engine = new PracticeSessionEngine(plan, 'wait');
    engine.start();

    // Advance 0.6s -> must freeze right at step 0 (t = 0.5)
    let adv = engine.advance(0.1, 1, 0.1);
    for (let k = 0; k < 6; k++) {
      adv = engine.advance(0.1, 1, 0.2 + k * 0.1);
    }
    expect(adv.songTime).toBeCloseTo(0.5, 4);
    expect(adv.isWaitingForInput).toBe(true);

    // Check key state overlay highlights waiting right-hand keys
    const keyStates = new Uint8Array(88);
    engine.fillKeyStates(keyStates, 1.0);
    expect(keyStates[60 - 21]).toBe(PRACTICE_KEY_WAITING_RIGHT);
    expect(keyStates[64 - 21]).toBe(PRACTICE_KEY_WAITING_RIGHT);

    // Press a wrong key -> must NOT advance, increments wrongHits, flashes wrong
    const wrongRes = engine.handleUserNoteOn(61, 0.8, 1.05);
    expect(wrongRes.outcome).toBe('wrong');
    expect(engine.getStats().wrongHits).toBe(1);
    adv = engine.advance(0.05, 1, 1.1);
    expect(adv.songTime).toBeCloseTo(0.5, 4);
    expect(adv.isWaitingForInput).toBe(true);
    engine.fillKeyStates(keyStates, 1.1);
    expect(keyStates[61 - 21]).toBe(PRACTICE_KEY_WRONG);

    // Press first note of chord (C4) -> partial hit, still waiting for E4
    const partialRes = engine.handleUserNoteOn(60, 0.85, 1.2);
    expect(partialRes.outcome).toBe('partial-hit');
    expect(engine.getIsWaitingForInput()).toBe(true);
    engine.fillKeyStates(keyStates, 1.2);
    expect(keyStates[60 - 21]).toBe(PRACTICE_KEY_CORRECT);
    expect(keyStates[64 - 21]).toBe(PRACTICE_KEY_WAITING_RIGHT);

    // Press second note of chord (E4) -> completes step 0 immediately!
    const completeRes = engine.handleUserNoteOn(64, 0.85, 1.25);
    expect(completeRes.outcome).toBe('step-completed');
    expect(engine.getIsWaitingForInput()).toBe(false);

    // Advance to step 1 (left-hand C3 at t=1.2)
    for (let k = 0; k < 10; k++) {
      adv = engine.advance(0.1, 1, 1.3 + k * 0.1);
    }
    expect(adv.songTime).toBeCloseTo(1.2, 4);
    expect(adv.isWaitingForInput).toBe(true);
    engine.fillKeyStates(keyStates, 2.3);
    expect(keyStates[48 - 21]).toBe(PRACTICE_KEY_WAITING_LEFT);

    // Press C3 -> finishes final step
    const finalHit = engine.handleUserNoteOn(48, 0.85, 2.35);
    expect(finalHit.outcome).toBe('step-completed');

    // Advance through remaining tail until endTime -> session completes cleanly!
    let completed = false;
    for (let k = 0; k < 20; k++) {
      adv = engine.advance(0.1, 1, 2.4 + k * 0.1);
      if (adv.justCompletedSong) {
        completed = true;
        break;
      }
    }
    expect(completed).toBe(true);
    expect(engine.getIsCompleted()).toBe(true);
    expect(engine.getIsRunning()).toBe(false);
    expect(engine.getStats().correctHits).toBe(3);
    expect(engine.getStats().wrongHits).toBe(1);
    expect(engine.getStats().accuracyPct).toBe(75);
  });

  it('requires a fresh key press for repeated notes and optionally enforces sustain pedal', () => {
    const midi = makeTestMidi({
      notes: [
        makeNote('r1', 60, 0.2, 0.2, 'right'),
        makeNote('r2', 60, 0.6, 0.2, 'right'),
      ],
      controlEvents: [
        { time: 0.15, number: 64, value: 1.0, name: 'sustain' },
        { time: 0.5, number: 64, value: 0.0, name: 'sustain' },
      ],
      duration: 1.2,
    });
    const plan = buildPracticePlan(midi, { keyCount: 88, handFilter: 'both' });
    const engine = new PracticeSessionEngine(plan, 'wait');
    engine.setRequirePedalInWait(true);
    engine.start();

    // Reach step 0 (t=0.2, pedal expected down)
    for (let k = 0; k < 4; k++) engine.advance(0.1, 1, k * 0.1);
    expect(engine.getIsWaitingForInput()).toBe(true);

    // Press C4 without pedal -> still waits for pedal!
    const hitWithoutPedal = engine.handleUserNoteOn(60, 0.8, 0.5);
    expect(hitWithoutPedal.outcome).toBe('partial-hit');
    expect(engine.getIsWaitingForPedal()).toBe(true);

    // Step on sustain pedal -> step 0 immediately completes!
    const pedalRes = engine.handleUserSustain(true);
    expect(pedalRes.stepCompletedNotes).toHaveLength(1);
    expect(engine.getIsWaitingForInput()).toBe(false);
    expect(engine.getIsWaitingForPedal()).toBe(false);

    // Keep C4 physically held while advancing to step 1 (repeated C4 at t=0.6) -> must still wait for fresh press!
    for (let k = 0; k < 6; k++) engine.advance(0.1, 1, 0.6 + k * 0.1);
    expect(engine.getSongTime()).toBeCloseTo(0.6, 4);
    expect(engine.getIsWaitingForInput()).toBe(true);

    engine.handleUserNoteOff(60);
    const freshHit = engine.handleUserNoteOn(60, 0.8, 1.3);
    expect(freshHit.outcome).toBe('step-completed');
  });
});

describe('PracticeSessionEngine — Play-Along Mode (Continuous Playback)', () => {
  it('never pauses for user input, grades hits/misses, respects playback speed, and loops cleanly', () => {
    const midi = makeTestMidi({
      notes: [
        makeNote('p1', 60, 0.5, 0.3, 'right'),
        makeNote('p2', 62, 1.0, 0.3, 'right'),
        makeNote('p3', 64, 1.5, 0.3, 'right'),
      ],
      duration: 2.0,
    });
    const plan = buildPracticePlan(midi, { keyCount: 88, handFilter: 'both' });
    const engine = new PracticeSessionEngine(plan, 'play-along');
    engine.start();

    // Advance at 0.1x speed for 1.0s real time -> 0.1s song time
    for (let k = 0; k < 10; k++) {
      const adv = engine.advance(0.1, 0.1, k * 0.1);
      expect(adv.isWaitingForInput).toBe(false);
    }
    expect(engine.getSongTime()).toBeCloseTo(0.1, 4);

    // Advance at 0.5x speed for 1.0s real time -> +0.5s song time (total 0.6s)
    for (let k = 0; k < 10; k++) {
      const adv = engine.advance(0.1, 0.5, 1.0 + k * 0.1);
      expect(adv.isWaitingForInput).toBe(false);
    }
    expect(engine.getSongTime()).toBeCloseTo(0.6, 3);

    // Hit p1 (C4 at 0.5s) right within window
    const hit1 = engine.handleUserNoteOn(60, 0.85, 2.0, 0.5);
    expect(hit1.outcome).toBe('correct');
    expect(engine.getStats().correctHits).toBe(1);

    // Skip p2 (D4) and keep advancing past its hit window at 2.0x speed
    for (let k = 0; k < 6; k++) {
      engine.advance(0.1, 2.0, 2.1 + k * 0.1);
    }
    // Song time is now ~1.7s -> p2 at 1.0s is missed
    expect(engine.getStats().missedNotes).toBeGreaterThanOrEqual(1);

    // Test A-B loop wrapping
    engine.seek(0.4);
    engine.setLoopRange(true, 0.4, 1.2);
    let wrapped = false;
    for (let k = 0; k < 12; k++) {
      const adv = engine.advance(0.1, 1.0, 2.0 + k * 0.1);
      if (adv.loopWrapped) {
        wrapped = true;
        break;
      }
    }
    expect(wrapped).toBe(true);
    expect(engine.getSongTime()).toBeGreaterThanOrEqual(0.4);
    expect(engine.getSongTime()).toBeLessThan(1.2);
  });
});

describe('2D Piano Layout Fractions, Key Hit-Testing & Audio Playback Mute', () => {
  it('computes accurate 2D key fractions and hit-testing for 88-key and 61-key keyboards', () => {
    const fracs88 = get2DPianoKeyLayoutFractions(88);
    const fracs61 = get2DPianoKeyLayoutFractions(61);
    expect(fracs88).toHaveLength(88);
    expect(fracs61).toHaveLength(61);
    expect(fracs61[0]?.midi).toBe(36);
    expect(fracs61[60]?.midi).toBe(96);

    // Clicking in falling-notes area above the keyboard returns null
    expect(pick2DPianoKeyAtNormalizedPoint(0.5, 0.3, 88, 1)).toBeNull();
    expect(pick2DPianoKeyAtNormalizedPoint(0.5, 0.3, 61, 1)).toBeNull();

    // Clicking the bottom center of Middle C (C4 = 60) returns 60 on both 88-key and 61-key
    const c4In88 = fracs88.find((k) => k.midi === 60)!;
    const c4In61 = fracs61.find((k) => k.midi === 60)!;
    expect(pick2DPianoKeyAtNormalizedPoint(c4In88.centerFrac, 0.96, 88, 1)).toBe(60);
    expect(pick2DPianoKeyAtNormalizedPoint(c4In61.centerFrac, 0.96, 61, 1)).toBe(60);

    // Clicking the upper portion of a black key (C#4 = 61) picks the black key, not white neighbor
    const cs4In61 = fracs61.find((k) => k.midi === 61)!;
    // Keybed occupies bottom 17% at keyHeight2D=1 (ny from 0.83 to 1.0); black key sits in upper 62% of keybed -> ny ~ 0.86
    expect(pick2DPianoKeyAtNormalizedPoint(cs4In61.centerFrac, 0.86, 61, 1)).toBe(61);
  });

  it('toggles MIDI playback notes mute flag independently on PianoAudioEngine', () => {
    const engine = new PianoAudioEngine();
    expect(engine.isPlaybackNotesMuted()).toBe(false);
    engine.setPlaybackNotesMuted(true);
    expect(engine.isPlaybackNotesMuted()).toBe(true);
    engine.setPlaybackNotesMuted(false);
    expect(engine.isPlaybackNotesMuted()).toBe(false);
    engine.dispose();
  });

  it('fills zero-allocation key state buffer cleanly when idle', () => {
    const engine = new PracticeSessionEngine(buildPracticePlan(null), 'wait');
    const buf = new Uint8Array(88).fill(9);
    engine.fillKeyStates(buf, 0);
    expect(Array.from(buf).every((v) => v === PRACTICE_KEY_NONE)).toBe(true);
  });
});
