import { describe, expect, it, vi } from 'vitest';
import {
  AudioEngineConfigSchema,
  DEFAULT_SCENE_CONFIG,
  DEMO_MIDI_CATALOG,
  FallingNotesConfigSchema,
  PianoConfigSchema,
  buildDemoMidiBytes,
  repairMidiTextEncoding,
  resolveSustainedAudioNotes,
  type ParsedMidi,
} from '@noteloo/shared';
import {
  MidiParseError,
  PIANO_61_KEYS,
  PIANO_88_KEYS,
  WebMidiManager,
  buildMidiIndex,
  getPianoLayoutForCount,
  midiToNoteName,
  parseMidiArrayBuffer,
  queryVisibleNotes,
  type LiveMidiNoteEvent,
} from '@noteloo/midi-engine';
import { EffectsSimulationPool, createEffectInstance } from '@noteloo/effects-engine';
import {
  NOTE_RECT_FRAGMENT,
  NOTE_RECT_VERTEX,
  compute2DKeyMetrics,
  createRoundedNoteGeometry,
} from '@noteloo/visual-engine';
import { NoteRectLayoutPool } from '@noteloo/visual-engine';
import { evaluateKeyframesAtTime, useStudioStore, createBlankLocalProject } from '@noteloo/editor-core';
import { estimateExportSizeMb, resolveExportDimensions } from '@noteloo/render-engine';

describe('MIDI Engine & 88-Key Layout', () => {
  it('generates exact 88 piano keys (A0..C8) and 61 piano keys (C2..C7)', () => {
    expect(PIANO_88_KEYS).toHaveLength(88);
    expect(PIANO_88_KEYS[0]?.midi).toBe(21);
    expect(PIANO_88_KEYS[0]?.name).toBe('A0');
    expect(PIANO_88_KEYS[87]?.midi).toBe(108);
    expect(PIANO_88_KEYS[87]?.name).toBe('C8');
    expect(midiToNoteName(60)).toBe('C4');

    expect(PIANO_61_KEYS).toHaveLength(61);
    expect(PIANO_61_KEYS[0]?.midi).toBe(36);
    expect(PIANO_61_KEYS[0]?.name).toBe('C2');
    expect(PIANO_61_KEYS[60]?.midi).toBe(96);
    expect(PIANO_61_KEYS[60]?.name).toBe('C7');
    expect(getPianoLayoutForCount(61).keys).toHaveLength(61);
    expect(getPianoLayoutForCount(88).keys).toHaveLength(88);
  });

  it('parses all built-in demo MIDI binary files cleanly', () => {
    for (const demo of DEMO_MIDI_CATALOG) {
      const bytes = buildDemoMidiBytes(demo.id);
      const parsed = parseMidiArrayBuffer(bytes.buffer.slice(0) as ArrayBuffer, demo.fileName);
      expect(parsed.tracks.length).toBeGreaterThanOrEqual(2);
      expect(parsed.tracks[0]?.name).toBe('Left Hand - Bass');
      expect(parsed.tracks[1]?.name).toBe('Right Hand - Melody');
      expect(parsed.totalNotes).toBeGreaterThan(20);
      expect(parsed.bpm).toBeCloseTo(demo.bpm, 0);
    }
  });

  it('repairs UTF-8-as-Latin-1 mojibake and strips stray control glyphs in MIDI text', () => {
    expect(repairMidiTextEncoding('Left Hand \u00e2\u0080\u0094 Bass')).toBe('Left Hand — Bass');
    expect(repairMidiTextEncoding('Track\u0080\u0094Name')).toBe('Track Name');
    expect(repairMidiTextEncoding('Left Hand - Bass')).toBe('Left Hand - Bass');

    const bytes = buildDemoMidiBytes('demo-midnight-nocturne');
    const parsed = parseMidiArrayBuffer(bytes.buffer.slice(0) as ArrayBuffer, 'nocturne.mid');
    const legacyProj = createBlankLocalProject('u-mojibake');
    legacyProj.midi = {
      ...parsed,
      name: 'Left Hand \u00e2\u0080\u0094 Bass',
      tracks: parsed.tracks.map((tr, i) => ({
        ...tr,
        name: i === 0 ? 'Left Hand \u00e2\u0080\u0094 Bass' : 'Right Hand \u00e2\u0080\u0094 Melody',
      })),
    };
    legacyProj.timelineTracks = [
      {
        id: 'tl-midi-0',
        kind: 'midi',
        name: 'Left Hand \u00e2\u0080\u0094 Bass',
        muted: false,
        locked: false,
        color: '#8B5CF6',
        clips: [
          {
            id: 'clip-0',
            trackId: 'tl-midi-0',
            label: 'Left Hand \u00e2\u0080\u0094 Bass (16 notes)',
            startTime: 0,
            endTime: 10,
            color: '#8B5CF6',
          },
        ],
      },
    ];
    useStudioStore.getState().loadProject(legacyProj);
    const loaded = useStudioStore.getState().project!;
    expect(loaded.midi?.name).toBe('Left Hand — Bass');
    expect(loaded.midi?.tracks[0]?.name).toBe('Left Hand — Bass');
    expect(loaded.timelineTracks[0]?.name).toBe('Left Hand — Bass');
    expect(loaded.timelineTracks[0]?.clips[0]?.label).toBe('Left Hand — Bass (16 notes)');
  });

  it('rejects empty or non-MIDI buffers with clear MidiParseError codes', () => {
    expect(() => parseMidiArrayBuffer(new ArrayBuffer(0), 'empty.mid')).toThrowError(
      MidiParseError,
    );
    const bad = new TextEncoder().encode('NOT_A_MIDI_FILE').buffer;
    try {
      parseMidiArrayBuffer(bad, 'bad.mid');
      expect.fail('Expected MidiParseError');
    } catch (err) {
      expect(err).toBeInstanceOf(MidiParseError);
      expect((err as MidiParseError).code).toBe('INVALID_HEADER');
    }
  });

  it('queries visible falling notes and active key velocities accurately', () => {
    const bytes = buildDemoMidiBytes('demo-midnight-nocturne');
    const parsed = parseMidiArrayBuffer(bytes.buffer.slice(0) as ArrayBuffer, 'nocturne.mid');
    const index = buildMidiIndex(parsed);

    const visible: typeof index.notes = [];
    const keyVels = new Float32Array(88);
    queryVisibleNotes(index, 0.05, 3.0, 0.25, visible, keyVels);

    expect(visible.length).toBeGreaterThan(0);
    const activeCount = Array.from(keyVels).filter((v) => v > 0).length;
    expect(activeCount).toBeGreaterThan(0);
  });

  it('respects track mute and solo filtering in MIDI index', () => {
    const bytes = buildDemoMidiBytes('demo-midnight-nocturne');
    const parsed = parseMidiArrayBuffer(bytes.buffer.slice(0) as ArrayBuffer, 'nocturne.mid');
    parsed.tracks[0]!.muted = true;
    const mutedIdx = buildMidiIndex(parsed);
    expect(mutedIdx.notes.every((n) => n.trackIndex === 1)).toBe(true);

    parsed.tracks[0]!.muted = false;
    parsed.tracks[0]!.solo = true;
    const soloIdx = buildMidiIndex(parsed);
    expect(soloIdx.notes.every((n) => n.trackIndex === 0)).toBe(true);
  });
});

describe('Live Web MIDI Input & Sustain Pedal', () => {
  it('emits physical note-off immediately on key release while emitting sustain pedal events for audio', () => {
    const mgr = new WebMidiManager();
    const events: LiveMidiNoteEvent[] = [];
    mgr.onMidiEvent((e) => events.push(e));

    const mkMsg = (bytes: number[], timeStamp = 10) =>
      ({ data: new Uint8Array(bytes), timeStamp }) as unknown as MIDIMessageEvent;

    // Sustain down (CC 64 = 127)
    mgr.handleMidiMessage('dev1', mkMsg([0xb0, 64, 127], 10));
    // Note On C4 vel 100
    mgr.handleMidiMessage('dev1', mkMsg([0x90, 60, 100], 20));
    // Physical Note Off while sustain is down (key must release visually immediately!)
    mgr.handleMidiMessage('dev1', mkMsg([0x90, 60, 0], 30));

    const noteOffsAfterRelease = events.filter((e) => e.type === 'note-off');
    expect(noteOffsAfterRelease).toHaveLength(1);
    expect(noteOffsAfterRelease[0]?.midi).toBe(60);
    expect(noteOffsAfterRelease[0]?.timestamp).toBe(30);

    // Sustain up -> emits sustain=false without duplicate note-off
    mgr.handleMidiMessage('dev1', mkMsg([0xb0, 64, 0], 40));
    const sustainEvents = events.filter((e) => e.type === 'sustain');
    expect(sustainEvents.map((e) => e.sustainDown)).toEqual([true, false]);
    expect(events.filter((e) => e.type === 'note-off')).toHaveLength(1);
  });

  it('keeps falling-note key-press visuals strictly to MIDI key duration while extending audio duration for sustain', () => {
    const midi: ParsedMidi = {
      id: 'sus-test',
      fileName: 'sus.mid',
      name: 'Sustain Separation Test',
      duration: 4,
      ppq: 480,
      bpm: 120,
      timeSignature: [4, 4],
      tempos: [{ time: 0, ticks: 0, bpm: 120 }],
      totalNotes: 4,
      minPitch: 60,
      maxPitch: 67,
      tracks: [
        {
          index: 0,
          name: 'Piano',
          instrument: 'Acoustic Grand Piano',
          channel: 0,
          noteCount: 4,
          color: '#8B5CF6',
          muted: false,
          solo: false,
          visible: true,
          hand: 'right',
          notes: [
            // C4 pressed 0.1..0.3, sustained by pedal [0.0..2.0], re-struck at 1.2
            {
              id: 'n0',
              midi: 60,
              name: 'C4',
              time: 0.1,
              duration: 0.2,
              velocity: 0.8,
              ticks: 96,
              durationTicks: 192,
              trackIndex: 0,
              channel: 0,
              hand: 'right',
            },
            // E4 pressed 0.2..0.4, sustained until pedal up at 2.0
            {
              id: 'n1',
              midi: 64,
              name: 'E4',
              time: 0.2,
              duration: 0.2,
              velocity: 0.75,
              ticks: 192,
              durationTicks: 192,
              trackIndex: 0,
              channel: 0,
              hand: 'right',
            },
            // C4 re-struck 1.2..1.4 while pedal still down -> sustains to 2.0
            {
              id: 'n2',
              midi: 60,
              name: 'C4',
              time: 1.2,
              duration: 0.2,
              velocity: 0.85,
              ticks: 1152,
              durationTicks: 192,
              trackIndex: 0,
              channel: 0,
              hand: 'right',
            },
            // G4 pressed 2.2..2.5 while pedal is up -> no sustain extension
            {
              id: 'n3',
              midi: 67,
              name: 'G4',
              time: 2.2,
              duration: 0.3,
              velocity: 0.7,
              ticks: 2112,
              durationTicks: 288,
              trackIndex: 0,
              channel: 0,
              hand: 'right',
            },
          ],
          sustainEvents: [
            { time: 0.0, number: 64, value: 1.0, name: 'sustain' },
            { time: 2.0, number: 64, value: 0.0, name: 'sustain' },
          ],
        },
      ],
    };

    const index = buildMidiIndex(midi);

    // Visual notes keep exact physical key-press duration
    expect(index.notes.map((n) => n.duration)).toEqual([0.2, 0.2, 0.2, 0.3]);

    // At t = 0.8 (after key release, while pedal is down), E4 and C4 are NOT pressed visually
    const visible: typeof index.notes = [];
    const activeVels = new Float32Array(88);
    queryVisibleNotes(index, 0.8, 2.0, 0.1, visible, activeVels);
    expect(activeVels[60 - 21]).toBe(0);
    expect(activeVels[64 - 21]).toBe(0);

    // Audio notes sustain across CC 64 hold (and clamp re-struck same pitch at 1.2)
    const audioNotes = resolveSustainedAudioNotes(midi);
    expect(audioNotes[0]?.audioDuration).toBeCloseTo(1.1, 4); // 0.1 -> 1.2 (next C4)
    expect(audioNotes[1]?.audioDuration).toBeCloseTo(1.8, 4); // 0.2 -> 2.0 (pedal up)
    expect(audioNotes[2]?.audioDuration).toBeCloseTo(0.8, 4); // 1.2 -> 2.0 (pedal up)
    expect(audioNotes[3]?.audioDuration).toBeCloseTo(0.3, 4); // 2.2 -> 2.5 (pedal up, no extension)
    expect(index.audioNotes.map((n) => n.audioDuration)).toEqual(
      audioNotes.map((n) => n.audioDuration),
    );
  });
});

describe('Effects Engine, Keyframes, Undo/Redo & Render Math', () => {
  it('simulates pooled particles deterministically without allocations', () => {
    const pool = new EffectsSimulationPool(100);
    const fx = createEffectInstance('aurora-particles', { intensity: 1.5 });
    pool.spawnForKeyPress(0, 0.2, 0, 0.9, fx, 1.0);
    const activeAfterSpawn = pool.step(0.016);
    expect(activeAfterSpawn).toBeGreaterThan(0);

    // Step past max duration so particles expire cleanly
    for (let i = 0; i < 120; i++) pool.step(0.05);
    expect(pool.step(0.016)).toBe(0);
  });

  it('interpolates camera keyframes with easing and supports studio undo/redo', () => {
    const proj = createBlankLocalProject('u1');
    useStudioStore.getState().loadProject(proj);

    useStudioStore.getState().updatePiano({ bodyColor: '#222233' });
    expect(useStudioStore.getState().project?.scene.piano.bodyColor).toBe('#222233');

    useStudioStore.getState().undo();
    expect(useStudioStore.getState().project?.scene.piano.bodyColor).toBe('#121216');

    useStudioStore.getState().redo();
    expect(useStudioStore.getState().project?.scene.piano.bodyColor).toBe('#222233');

    const interpolated = evaluateKeyframesAtTime(
      proj.scene,
      [
        { id: 'k1', time: 0, property: 'camera.fov', value: 40, easing: 'linear' },
        { id: 'k2', time: 10, property: 'camera.fov', value: 60, easing: 'linear' },
      ],
      5,
    );
    expect(interpolated.camera.fov).toBeCloseTo(50, 4);
  });

  it('computes export dimensions across aspect ratios and resolutions', () => {
    expect(resolveExportDimensions('16:9', '1080p')).toEqual({ width: 1920, height: 1080 });
    expect(resolveExportDimensions('9:16', '1080p')).toEqual({ width: 1080, height: 1920 });
    expect(resolveExportDimensions('1:1', '1080p')).toEqual({ width: 1080, height: 1080 });
    expect(resolveExportDimensions('16:9', '4k')).toEqual({ width: 3840, height: 2160 });
    expect(estimateExportSizeMb(60, 16, 192, 60)).toBeGreaterThan(50);
  });

  it('validates masterVolume up to 2x gain in AudioEngineConfigSchema', () => {
    expect(
      AudioEngineConfigSchema.parse({ ...DEFAULT_SCENE_CONFIG.audio, masterVolume: 2 }).masterVolume,
    ).toBe(2);
    expect(() =>
      AudioEngineConfigSchema.parse({ ...DEFAULT_SCENE_CONFIG.audio, masterVolume: 2.05 }),
    ).toThrow();
    expect(() =>
      AudioEngineConfigSchema.parse({ ...DEFAULT_SCENE_CONFIG.audio, masterVolume: -0.1 }),
    ).toThrow();
  });

  it('defaults falling notes to simple customizable rectangles without trails or default overlays', () => {
    expect(DEFAULT_SCENE_CONFIG.notes.trailLength).toBe(0);
    expect(DEFAULT_SCENE_CONFIG.effects).toHaveLength(0);

    const legacyProj = createBlankLocalProject('u-legacy');
    legacyProj.scene.effects = [
      {
        id: 'fx-musical-light-pulses',
        effectId: 'musical-light-pulses',
        name: 'Musical Light Pulses',
        enabled: true,
        blendMode: 'additive',
        params: createEffectInstance('musical-light-pulses').params,
      },
      createEffectInstance('dust-sparkles'),
    ];
    useStudioStore.getState().loadProject(legacyProj);
    expect(useStudioStore.getState().project?.scene.effects).toHaveLength(1);
    expect(useStudioStore.getState().project?.scene.effects[0]?.effectId).toBe('dust-sparkles');

    const parsed = FallingNotesConfigSchema.parse({
      ...DEFAULT_SCENE_CONFIG.notes,
      colorMode: 'solid',
      solidColor: '#FF5500',
      backgroundMode: 'custom',
      backgroundColor: '#101018',
      backgroundOpacity: 0.4,
      borderWidth: 3,
      borderRadius: 8,
      borderColorMode: 'note',
      borderColor: '#FFFFFF',
      borderOpacity: 0.9,
      noteThickness: 0.3,
    });
    expect(parsed.colorMode).toBe('solid');
    expect(parsed.backgroundMode).toBe('custom');
    expect(parsed.backgroundOpacity).toBe(0.4);
    expect(parsed.borderWidth).toBe(3);
    expect(parsed.borderRadius).toBe(8);
    expect(parsed.borderColorMode).toBe('note');
    expect(parsed.noteThickness).toBe(0.3);

    expect(DEFAULT_SCENE_CONFIG.notes.borderRadius).toBe(0);
    expect(() =>
      FallingNotesConfigSchema.parse({ ...DEFAULT_SCENE_CONFIG.notes, borderRadius: -1 }),
    ).toThrow();
    expect(() =>
      FallingNotesConfigSchema.parse({ ...DEFAULT_SCENE_CONFIG.notes, borderRadius: 25 }),
    ).toThrow();

    const proj = createBlankLocalProject('u-rounded');
    useStudioStore.getState().loadProject(proj);
    useStudioStore.getState().updateNotes({ borderRadius: 12 });
    expect(useStudioStore.getState().project?.scene.notes.borderRadius).toBe(12);
    useStudioStore.getState().undo();
    expect(useStudioStore.getState().project?.scene.notes.borderRadius).toBe(0);

    const geo = createRoundedNoteGeometry(6);
    const posAttr = geo.getAttribute('position');
    const idx = geo.getIndex();
    expect(posAttr.count).toBeGreaterThan(20);
    expect(geo.getAttribute('aQuadSign')).toBeDefined();
    expect(geo.getAttribute('aArcDir')).toBeDefined();
    expect(geo.getAttribute('aZSign')).toBeDefined();
    expect(geo.getAttribute('aFaceKind')).toBeDefined();
    expect(idx).not.toBeNull();
    for (let i = 0; i < idx!.count; i++) {
      expect(idx!.getX(i)).toBeLessThan(posAttr.count);
    }
    expect(NOTE_RECT_VERTEX).toContain('uBorderRadius');
    expect(NOTE_RECT_FRAGMENT).toContain('vRadius');
    geo.dispose();
  });

  it('prevents overlapping rectangles on double-pressed keys in both ordered and live layout modes', () => {
    const pool = new NoteRectLayoutPool(32);
    const hitY = -3.3;
    const minGap = 0.035;

    // 1. Ordered Studio notes: overlapping double-press on MIDI 60 + simultaneous strike on MIDI 64 + unaffected MIDI 67
    pool.reset();
    pool.pushOrdered(0, 60, -2.0, -0.5, hitY, minGap); // overlaps next C4
    pool.pushOrdered(1, 60, -1.2, 0.2, hitY, minGap); // second C4 press
    pool.pushOrdered(2, 64, -2.0, -1.1, hitY, minGap); // simultaneous E4 (shorter)
    pool.pushOrdered(3, 64, -2.0, -0.4, hitY, minGap); // simultaneous E4 (longer)
    pool.pushOrdered(4, 67, -2.0, -0.5, hitY, minGap); // unrelated G4

    const active = pool.items.slice(0, pool.count).filter((r) => r.active);
    const c4Rects = active.filter((r) => r.midi === 60);
    expect(c4Rects).toHaveLength(2);
    expect(c4Rects[0]!.bottomY).toBeCloseTo(-2.0, 5);
    expect(c4Rects[0]!.topY).toBeCloseTo(-1.2 - minGap, 5);
    expect(c4Rects[1]!.bottomY).toBeCloseTo(-1.2, 5);
    expect(c4Rects[1]!.topY).toBeCloseTo(0.2, 5);
    expect(c4Rects[0]!.topY).toBeLessThanOrEqual(c4Rects[1]!.bottomY - minGap + 1e-6);

    const e4Rects = active.filter((r) => r.midi === 64);
    expect(e4Rects).toHaveLength(1);
    expect(e4Rects[0]!.topY).toBeCloseTo(-0.4, 5);

    const g4Rects = active.filter((r) => r.midi === 67);
    expect(g4Rects).toHaveLength(1);
    expect(g4Rects[0]!.topY).toBeCloseTo(-0.5, 5);

    // 2. Previous note already past hitY disappears cleanly as second press reaches hitY
    pool.reset();
    pool.pushOrdered(0, 60, -4.0, -2.5, hitY, minGap);
    pool.pushOrdered(1, 60, -3.28, -2.0, hitY, minGap);
    const activeNearHit = pool.items.slice(0, pool.count).filter((r) => r.active);
    expect(activeNearHit).toHaveLength(1);
    expect(activeNearHit[0]!.sourceIndex).toBe(1);

    // 3. Unordered Live bars: rapid double-press where second bar min height would overlap first bar
    pool.reset();
    pool.pushUnordered(0, 60, hitY + 0.06, hitY + 0.18); // older bar rising up
    pool.pushUnordered(1, 60, hitY, hitY + 0.12); // newer bar at hit line
    pool.resolveUnordered(hitY, minGap);

    const liveActive = pool.items
      .slice(0, pool.count)
      .filter((r) => r.active && r.midi === 60)
      .sort((a, b) => a.bottomY - b.bottomY);
    expect(liveActive).toHaveLength(2);
    expect(liveActive[0]!.bottomY).toBeCloseTo(hitY, 5);
    expect(liveActive[0]!.topY).toBeCloseTo(hitY + 0.06 - minGap, 5);
    expect(liveActive[1]!.bottomY).toBeCloseTo(hitY + 0.06, 5);
    expect(liveActive[1]!.topY).toBeCloseTo(hitY + 0.18, 5);
  });

  it('validates, computes, stores, and keyframes customizable 2D piano key height', () => {
    expect(DEFAULT_SCENE_CONFIG.piano.keyHeight2D).toBe(1);

    const parsedDefault = PianoConfigSchema.parse({
      model: 'concert-grand',
      bodyColor: '#121216',
      whiteKeyColor: '#F4F4F5',
      blackKeyColor: '#18181B',
      accentGlowColor: '#8B5CF6',
      keyPressGlow: true,
      keyGlowIntensity: 1.4,
      keyTravelDepth: 0.16,
      roughness: 0.22,
      metalness: 0.45,
      showKeyLabels: false,
      reflectivity: 0.7,
    });
    expect(parsedDefault.keyCount2D).toBe(88);
    expect(parsedDefault.keyHeight2D).toBe(1);

    expect(
      PianoConfigSchema.parse({ ...DEFAULT_SCENE_CONFIG.piano, keyHeight2D: 2.2 }).keyHeight2D,
    ).toBe(2.2);
    expect(() =>
      PianoConfigSchema.parse({ ...DEFAULT_SCENE_CONFIG.piano, keyHeight2D: 0.2 }),
    ).toThrow();
    expect(() =>
      PianoConfigSchema.parse({ ...DEFAULT_SCENE_CONFIG.piano, keyHeight2D: 3.0 }),
    ).toThrow();

    expect(compute2DKeyMetrics(1)).toEqual({ bottomY: -5.0, heightWorld: 1.7, topY: -3.3 });
    expect(compute2DKeyMetrics(2).heightWorld).toBeCloseTo(3.4, 5);
    expect(compute2DKeyMetrics(2).topY).toBeCloseTo(-1.6, 5);
    expect(compute2DKeyMetrics(0.5).heightWorld).toBeCloseTo(0.85, 5);
    expect(compute2DKeyMetrics(0.5).topY).toBeCloseTo(-4.15, 5);
    expect(compute2DKeyMetrics(0.1).heightWorld).toBeCloseTo(1.7 * 0.4, 5);
    expect(compute2DKeyMetrics(5.0).heightWorld).toBeCloseTo(1.7 * 2.5, 5);

    const proj = createBlankLocalProject('u-2d-height');
    delete (proj.scene.piano as Partial<typeof proj.scene.piano>).keyHeight2D;
    useStudioStore.getState().loadProject(proj);
    expect(useStudioStore.getState().project?.scene.piano.keyHeight2D).toBe(1);

    useStudioStore.getState().updatePiano({ keyHeight2D: 1.75 });
    expect(useStudioStore.getState().project?.scene.piano.keyHeight2D).toBe(1.75);
    useStudioStore.getState().undo();
    expect(useStudioStore.getState().project?.scene.piano.keyHeight2D).toBe(1);
    useStudioStore.getState().redo();
    expect(useStudioStore.getState().project?.scene.piano.keyHeight2D).toBe(1.75);

    const kfResolved = evaluateKeyframesAtTime(
      DEFAULT_SCENE_CONFIG,
      [
        { id: 'kh1', time: 0, property: 'piano.keyHeight2D', value: 0.8, easing: 'linear' },
        { id: 'kh2', time: 4, property: 'piano.keyHeight2D', value: 1.6, easing: 'linear' },
      ],
      2,
    );
    expect(kfResolved.piano.keyHeight2D).toBeCloseTo(1.2, 5);
  });
});

// Silence unused import lint if needed
void vi;
