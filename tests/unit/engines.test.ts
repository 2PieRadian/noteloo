import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  AudioEngineConfigSchema,
  AudioExportSettingsSchema,
  DEFAULT_PLATFORM_THEME_COLORS,
  DEFAULT_SCENE_CONFIG,
  DEMO_MIDI_CATALOG,
  EnvironmentConfigSchema,
  FallingNotesConfigSchema,
  PLATFORM_THEME_COLOR_FIELDS,
  PLATFORM_THEME_PRESETS,
  PianoConfigSchema,
  applyPlatformThemeToSceneConfig,
  buildDemoMidiBytes,
  buildTrackGainAutomation,
  computeMidiAcousticEndTime,
  derivePlatformThemeCssVars,
  hasMidiSustainPedalData,
  isAutoSustainHoldActive,
  normalizePlatformHex,
  repairMidiTextEncoding,
  resolveKeyBorderRadii,
  resolveSolidNoteColor,
  resolveSustainedAudioNotes,
  sanitizePlatformThemeColors,
  summarizeMidiPerformance,
  type AudioExportSettings,
  type Keyframe,
  type ParsedMidi,
} from '@noteloo/shared';
import {
  BLOG_POSTS,
  getAllBlogTagsWithCounts,
  getBlogPostBySlug,
} from '../../apps/web/src/content/blogPosts.js';
import {
  MidiParseError,
  PIANO_61_KEYS,
  PIANO_88_KEYS,
  PIANO_BLACK_KEY_DEPTH,
  PIANO_KEY_BY_MIDI,
  PIANO_WHITE_KEY_DEPTH,
  WebMidiManager,
  buildMidiIndex,
  buildMidiMetronomeBeats,
  exportParsedMidiToBytes,
  getMidiBpmAtTime,
  getMidiTimeSignatureAtTime,
  getPianoLayoutForCount,
  getSharedWebMidiManager,
  midiToNoteName,
  parseMidiArrayBuffer,
  queryVisibleNotes,
  type LiveMidiNoteEvent,
} from '@noteloo/midi-engine';
import { EffectsSimulationPool, createEffectInstance } from '@noteloo/effects-engine';
import {
  BG_2D_FRAGMENT,
  BG_2D_VERTEX,
  BLACK_KEY_REST_TOP_Y,
  NOTE_3D_BACK_RAIL_FRONT_Z,
  NOTE_3D_BLACK_INSIDE_FLOOR_Y,
  NOTE_3D_DEPTH,
  NOTE_3D_WHITE_INSIDE_FLOOR_Y,
  NOTE_COALESCE_THRESHOLD,
  NOTE_CONSECUTIVE_MIN_GAP_2D,
  NOTE_CONSECUTIVE_MIN_GAP_3D,
  NOTE_RECT_FRAGMENT,
  NOTE_RECT_VERTEX,
  NoteRectLayoutPool,
  PIANO_KEYBED_TOP_Y,
  PIANO_KEY_FINISH_PRESETS,
  WHITE_KEY_REST_TOP_Y,
  buildNextSameKeyMap,
  compute2DBackgroundMetrics,
  compute2DBlackKeyOutlineMetrics,
  compute2DBlackWindowDimensions,
  compute2DKeyMetrics,
  computeConsecutiveNoteGap,
  computeDefault2DCropRect,
  computeKeyPressAngle,
  createRoundedNoteGeometry,
  isNoteMaterialOpaque,
  moveCropRect,
  resizeCropRect,
  resolve2DBackgroundFitCode,
  resolve3DNotePlacement,
  resolve3DNoteZ,
  resolveNoteInstanceOpacity,
  resolvePressedKeyColor,
  resolvePressedKeyOpacity,
  resolveStudioFallingNoteTopY,
} from '@noteloo/visual-engine';
import {
  createCompiledKeyframeEvaluator,
  evaluateKeyframesAtTime,
  useStudioStore,
  createBlankLocalProject,
} from '@noteloo/editor-core';
import {
  AUDIO_EXPORT_FORMATS,
  ExportPipelineTracker,
  StageEtaEstimator,
  convertMidiToAudioFormats,
  encodePcmChannelsToAudioArtifact,
  estimateExportSizeMb,
  formatEtaSeconds,
  formatTimingMs,
  resolveExportDimensions,
  type AudioConversionProgressEvent,
} from '@noteloo/render-engine';
import {
  CONCERT_GRAND_ANCHOR_MIDIS,
  METRONOME_BUFFER_DURATION_SEC,
  METRONOME_VARIANTS_PER_BEAT,
  SALAMANDER_SAMPLE_MAP,
  buildMetronomeAudioBufferBank,
  createSoftCeilingCurve,
  decodeSalamanderWavPcm,
  getCachedRoomReverbIr,
  getConcertGrandPcmBank,
  getRichGrandPcmBank,
  putCachedSalamanderDecodedPcm,
  renderMidiMasterAudio,
  softLimitSample,
  synthesizeMetronomeHit,
} from '@noteloo/audio-engine';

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
            payload: {},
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

  it('exports ParsedMidi back to a valid Standard MIDI (.mid) binary with options', () => {
    const bytes = buildDemoMidiBytes('demo-midnight-nocturne');
    const parsed = parseMidiArrayBuffer(bytes.buffer.slice(0) as ArrayBuffer, 'nocturne.mid');
    parsed.tracks[0]!.sustainEvents = [
      { time: 0.25, number: 64, value: 1, name: 'sustain' },
      { time: 2.5, number: 64, value: 0, name: 'sustain' },
    ];

    // Full export round-trip
    const exported = exportParsedMidiToBytes(parsed, {
      fileName: 'My Nocturne Export',
      includeControlEvents: true,
    });
    expect(exported.fileName).toBe('My-Nocturne-Export.mid');
    expect(exported.trackCount).toBe(parsed.tracks.length);
    expect(exported.noteCount).toBe(parsed.totalNotes);
    expect(exported.controlEventCount).toBe(2);

    const reparsed = parseMidiArrayBuffer(
      exported.bytes.buffer.slice(
        exported.bytes.byteOffset,
        exported.bytes.byteOffset + exported.bytes.byteLength,
      ) as ArrayBuffer,
      exported.fileName,
    );
    expect(reparsed.totalNotes).toBe(parsed.totalNotes);
    expect(reparsed.tracks[0]?.sustainEvents.length).toBe(2);
    expect(reparsed.bpm).toBeCloseTo(parsed.bpm, 0);

    // Muted track filtering
    parsed.tracks[0]!.muted = true;
    const unmutedOnly = exportParsedMidiToBytes(parsed, { includeMutedTracks: false });
    expect(unmutedOnly.trackCount).toBe(1);
    expect(unmutedOnly.noteCount).toBe(parsed.tracks[1]!.notes.length);

    // Hand splitting on single combined track + range trimming
    parsed.tracks[0]!.muted = false;
    const singleTrack: ParsedMidi = {
      ...parsed,
      tracks: [
        {
          ...parsed.tracks[0]!,
          hand: 'both',
          notes: [...parsed.tracks[0]!.notes, ...parsed.tracks[1]!.notes].sort(
            (a, b) => a.time - b.time,
          ),
        },
      ],
    };
    const splitExport = exportParsedMidiToBytes(singleTrack, {
      splitByHand: true,
      startTime: 0,
      endTime: 4,
      includeControlEvents: false,
    });
    expect(splitExport.trackCount).toBe(2);
    expect(splitExport.controlEventCount).toBe(0);
    expect(splitExport.noteCount).toBeLessThan(parsed.totalNotes);

    // Throws cleanly if all tracks muted and excluded
    singleTrack.tracks[0]!.muted = true;
    expect(() =>
      exportParsedMidiToBytes(singleTrack, { includeMutedTracks: false }),
    ).toThrow(/No playable notes/i);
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

  it('persists shared Web MIDI connection and selected device across page unmounts and remounts', async () => {
    const sharedA = getSharedWebMidiManager();
    const sharedB = getSharedWebMidiManager();
    expect(sharedA).toBe(sharedB);
    sharedA.disconnect();

    let messageHandler: ((ev: MIDIMessageEvent) => void) | null = null;
    const fakeInput = {
      id: 'usb-kbd-1',
      name: 'Digital Piano USB',
      manufacturer: 'Yamaha',
      state: 'connected' as const,
      connection: 'open' as const,
      get onmidimessage() {
        return messageHandler;
      },
      set onmidimessage(fn: ((ev: MIDIMessageEvent) => void) | null) {
        messageHandler = fn;
      },
    };
    const fakeAccess = {
      inputs: new Map([['usb-kbd-1', fakeInput]]),
      onstatechange: null as (() => void) | null,
    };

    const prevWindow = (globalThis as { window?: unknown }).window;
    const prevNavigator = (globalThis as { navigator?: unknown }).navigator;
    Object.defineProperty(globalThis, 'window', {
      value: { isSecureContext: true },
      configurable: true,
    });
    Object.defineProperty(globalThis, 'navigator', {
      value: { requestMIDIAccess: vi.fn().mockResolvedValue(fakeAccess) },
      configurable: true,
    });

    try {
      const connStates: boolean[] = [];
      const unsubConn = sharedA.onConnectionChanged((c) => connStates.push(c));

      expect(sharedA.isConnected()).toBe(false);
      const res = await sharedA.requestAccess();
      expect(res.ok).toBe(true);
      expect(sharedA.isConnected()).toBe(true);
      expect(connStates).toEqual([true]);

      sharedA.selectDevice('usb-kbd-1');

      // Simulate LivePage subscribing, then unmounting when switching to Studio
      const firstMountEvents: LiveMidiNoteEvent[] = [];
      const unsubFirst = sharedA.onMidiEvent((e) => firstMountEvents.push(e));
      messageHandler?.({ data: new Uint8Array([0x90, 60, 100]), timeStamp: 100 } as unknown as MIDIMessageEvent);
      expect(firstMountEvents).toHaveLength(1);
      unsubFirst();

      // While on Studio (unsubscribed), connection & selected device stay intact
      expect(sharedB.isConnected()).toBe(true);
      expect(sharedB.getDevices()).toHaveLength(1);
      expect(sharedB.getSelectedDeviceId()).toBe('usb-kbd-1');

      // Simulate returning to LivePage: remounted page receives events immediately without reconnecting
      const secondMountEvents: LiveMidiNoteEvent[] = [];
      const unsubSecond = sharedB.onMidiEvent((e) => secondMountEvents.push(e));
      messageHandler?.({ data: new Uint8Array([0x90, 64, 96]), timeStamp: 200 } as unknown as MIDIMessageEvent);
      expect(firstMountEvents).toHaveLength(1);
      expect(secondMountEvents).toHaveLength(1);
      expect(secondMountEvents[0]?.midi).toBe(64);

      unsubSecond();
      unsubConn();
      sharedA.disconnect();
      expect(sharedA.isConnected()).toBe(false);
    } finally {
      Object.defineProperty(globalThis, 'window', { value: prevWindow, configurable: true });
      Object.defineProperty(globalThis, 'navigator', { value: prevNavigator, configurable: true });
    }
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

  it('supports customizable sustain modes and cross-channel CC 64 sharing without altering note duration', () => {
    const noPedalMidi: ParsedMidi = {
      id: 'no-pedal-test',
      fileName: 'no-pedal.mid',
      name: 'No Pedal Test',
      duration: 5,
      ppq: 480,
      bpm: 120,
      timeSignature: [4, 4],
      tempos: [{ time: 0, ticks: 0, bpm: 120 }],
      totalNotes: 3,
      minPitch: 48,
      maxPitch: 72,
      tracks: [
        {
          index: 0,
          name: 'Left Hand',
          instrument: 'Acoustic Grand Piano',
          channel: 0,
          noteCount: 2,
          color: '#8B5CF6',
          muted: false,
          solo: false,
          visible: true,
          hand: 'left',
          notes: [
            {
              id: 'b0',
              midi: 48,
              name: 'C3',
              time: 0.0,
              duration: 0.25,
              velocity: 0.8,
              ticks: 0,
              durationTicks: 240,
              trackIndex: 0,
              channel: 0,
              hand: 'left',
            },
            {
              id: 'b1',
              midi: 48,
              name: 'C3',
              time: 1.0,
              duration: 0.25,
              velocity: 0.8,
              ticks: 960,
              durationTicks: 240,
              trackIndex: 0,
              channel: 0,
              hand: 'left',
            },
          ],
          sustainEvents: [],
        },
        {
          index: 1,
          name: 'Right Hand',
          instrument: 'Acoustic Grand Piano',
          channel: 1,
          noteCount: 1,
          color: '#22D3EE',
          muted: false,
          solo: false,
          visible: true,
          hand: 'right',
          notes: [
            {
              id: 'r0',
              midi: 72,
              name: 'C5',
              time: 0.2,
              duration: 0.2,
              velocity: 0.85,
              ticks: 192,
              durationTicks: 192,
              trackIndex: 1,
              channel: 1,
              hand: 'right',
            },
          ],
          sustainEvents: [],
        },
      ],
    };

    // Auto mode extends notes on MIDIs without CC 64 while clamping repeated same-pitch notes
    const autoNotes = resolveSustainedAudioNotes(noPedalMidi, {
      sustainMode: 'auto',
      sustainAmount: 0.65,
    });
    expect(autoNotes[0]?.audioDuration).toBeCloseTo(1.0, 4); // C3 at 0.0 clamped by next C3 at 1.0
    expect(autoNotes[1]?.audioDuration).toBeGreaterThan(1.0); // C5 at 0.2 extended cleanly
    expect(autoNotes[2]?.audioDuration).toBeGreaterThan(1.0); // C3 at 1.0 extended cleanly

    // MIDI-only and Off modes keep exact written key durations when no CC 64 exists
    expect(
      resolveSustainedAudioNotes(noPedalMidi, { sustainMode: 'midi', sustainAmount: 0.65 }).map(
        (n) => n.audioDuration,
      ),
    ).toEqual([0.25, 0.2, 0.25]);
    expect(
      resolveSustainedAudioNotes(noPedalMidi, { sustainMode: 'off', sustainAmount: 1 }).map(
        (n) => n.audioDuration,
      ),
    ).toEqual([0.25, 0.2, 0.25]);

    // Cross-channel CC 64 events on Track 1 sustain Track 0 notes as well
    const crossChannelMidi: ParsedMidi = {
      ...noPedalMidi,
      tracks: [
        noPedalMidi.tracks[0]!,
        {
          ...noPedalMidi.tracks[1]!,
          sustainEvents: [
            { time: 0.0, number: 64, value: 1.0, name: 'sustain' },
            { time: 2.5, number: 64, value: 0.0, name: 'sustain' },
          ],
        },
      ],
    };
    const shared = resolveSustainedAudioNotes(crossChannelMidi, {
      sustainMode: 'midi',
      sustainAmount: 0.65,
    });
    expect(shared[0]?.audioDuration).toBeCloseTo(1.0, 4); // C3 at 0.0 -> next C3 at 1.0
    expect(shared[1]?.audioDuration).toBeCloseTo(2.3, 4); // C5 at 0.2 -> pedal up at 2.5
    expect(shared[2]?.audioDuration).toBeCloseTo(1.5, 4); // C3 at 1.0 -> pedal up at 2.5

    // sustainAmount = 0 must not disable MIDI CC 64 sustain in midi or auto modes
    expect(
      resolveSustainedAudioNotes(crossChannelMidi, { sustainMode: 'midi', sustainAmount: 0 }).map(
        (n) => n.audioDuration,
      ),
    ).toEqual(shared.map((n) => n.audioDuration));
    expect(
      resolveSustainedAudioNotes(crossChannelMidi, { sustainMode: 'auto', sustainAmount: 0 }).map(
        (n) => n.audioDuration,
      ),
    ).toEqual(shared.map((n) => n.audioDuration));

    // Helper checks for pedal presence and auto-hold UI visibility
    expect(hasMidiSustainPedalData(noPedalMidi)).toBe(false);
    expect(hasMidiSustainPedalData(crossChannelMidi)).toBe(true);
    expect(isAutoSustainHoldActive('auto', noPedalMidi)).toBe(true);
    expect(isAutoSustainHoldActive('auto', crossChannelMidi)).toBe(false);
    expect(isAutoSustainHoldActive('midi', noPedalMidi)).toBe(false);
    expect(isAutoSustainHoldActive('midi', crossChannelMidi)).toBe(false);
    expect(isAutoSustainHoldActive('always', crossChannelMidi)).toBe(true);
    expect(isAutoSustainHoldActive('off', noPedalMidi)).toBe(false);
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
    expect(useStudioStore.getState().project?.scene.piano.bodyColor).toBe('#FFFFFF');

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

    // Batched camera keyframes (position + target + fov) upsert cleanly and undo/remove in one step
    useStudioStore.getState().setLiveCameraPose({
      position: [12, 8, 9],
      target: [2, 1, -1],
      fov: 52,
    });
    expect(useStudioStore.getState().liveCameraPose).toEqual({
      position: [12, 8, 9],
      target: [2, 1, -1],
      fov: 52,
    });

    useStudioStore.getState().addKeyframes([
      { time: 2, property: 'camera.position', value: [12, 8, 9], easing: 'ease-in-out' },
      { time: 2, property: 'camera.target', value: [2, 1, -1], easing: 'ease-in-out' },
      { time: 2, property: 'camera.fov', value: 52, easing: 'ease-in-out' },
    ]);
    expect(useStudioStore.getState().project?.keyframes).toHaveLength(3);

    // Updating at the same timestamp replaces instead of stacking duplicates
    useStudioStore.getState().addKeyframes([
      { time: 2, property: 'camera.position', value: [-6, 10, 14], easing: 'ease-in-out' },
      { time: 2, property: 'camera.target', value: [0, 1, 0], easing: 'ease-in-out' },
      { time: 2, property: 'camera.fov', value: 45, easing: 'ease-in-out' },
    ]);
    const kfsAfterUpsert = useStudioStore.getState().project?.keyframes ?? [];
    expect(kfsAfterUpsert).toHaveLength(3);
    expect(kfsAfterUpsert.find((k) => k.property === 'camera.position')?.value).toEqual([-6, 10, 14]);

    // Single undo reverts the upsert back to the first pose
    useStudioStore.getState().undo();
    expect(
      useStudioStore.getState().project?.keyframes.find((k) => k.property === 'camera.position')?.value,
    ).toEqual([12, 8, 9]);

    // Toggling keyframes off preserves them while disabling playback evaluation
    useStudioStore.getState().setKeyframesEnabled(false);
    expect(useStudioStore.getState().project?.scene.keyframesEnabled).toBe(false);
    expect(useStudioStore.getState().project?.keyframes).toHaveLength(3);

    useStudioStore.getState().setKeyframesEnabled(true);
    expect(useStudioStore.getState().project?.scene.keyframesEnabled).toBe(true);

    // Removing all ids removes the full camera keyframe in one step
    const ids = (useStudioStore.getState().project?.keyframes ?? []).map((k) => k.id);
    useStudioStore.getState().removeKeyframes(ids);
    expect(useStudioStore.getState().project?.keyframes).toHaveLength(0);
  });

  it('normalizes and updates A-B loop bounds cleanly across setLoop and loadProject', () => {
    const proj = createBlankLocalProject('u-ab-loop');
    proj.duration = 24;
    proj.loopStart = 18;
    proj.loopEnd = 10; // inverted on load -> should recover cleanly
    useStudioStore.getState().loadProject(proj);

    expect(useStudioStore.getState().project?.loopStart).toBe(18);
    expect(useStudioStore.getState().project?.loopEnd).toBe(24);

    useStudioStore.getState().setLoop(true, 4.256, 12.754);
    expect(useStudioStore.getState().project?.loopEnabled).toBe(true);
    expect(useStudioStore.getState().project?.loopStart).toBe(4.26);
    expect(useStudioStore.getState().project?.loopEnd).toBe(12.75);

    // Clamps minimum 0.25s span and duration upper bound
    useStudioStore.getState().setLoop(true, 23.9, 25);
    expect(useStudioStore.getState().project?.loopStart).toBe(23.75);
    expect(useStudioStore.getState().project?.loopEnd).toBe(24);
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

    // Legacy audio config without release/sustain fields gets acoustic defaults
    const legacyAudio = AudioEngineConfigSchema.parse({
      preset: 'concert-grand',
      masterVolume: 0.9,
      reverbWet: 0.2,
      eqLow: 0,
      eqHigh: 1,
      playbackRate: 1,
    });
    expect(legacyAudio.noteRelease).toBeCloseTo(0.38, 4);
    expect(legacyAudio.sustainMode).toBe('auto');
    expect(legacyAudio.sustainAmount).toBeCloseTo(0.65, 4);
  });

  it('defaults falling notes to simple customizable rectangles without trails or default overlays', () => {
    expect(DEFAULT_SCENE_CONFIG.notes.colorMode).toBe('solid');
    expect(DEFAULT_SCENE_CONFIG.notes.solidColor).toBe('#EF4444');
    expect(DEFAULT_SCENE_CONFIG.notes.backgroundOpacity).toBe(1);
    expect(DEFAULT_SCENE_CONFIG.notes.velocityOpacity).toBe(false);
    expect(DEFAULT_SCENE_CONFIG.notes.trailLength).toBe(0);
    expect(DEFAULT_SCENE_CONFIG.effects).toHaveLength(0);

    expect(resolveNoteInstanceOpacity(false, 0.25)).toBe(1);
    expect(resolveNoteInstanceOpacity(true, 0.5)).toBeCloseTo(0.75, 5);
    expect(isNoteMaterialOpaque(1, false)).toBe(true);
    expect(isNoteMaterialOpaque(0.95, false)).toBe(false);
    expect(isNoteMaterialOpaque(1, true)).toBe(false);

    const { solidColor: _omittedSolidColor, ...notesWithoutSolid } = DEFAULT_SCENE_CONFIG.notes;
    expect(FallingNotesConfigSchema.parse(notesWithoutSolid).solidColor).toBe('#EF4444');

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
      whiteKeyBorderRadius: 10,
      blackKeyBorderRadius: 4,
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
    expect(parsed.whiteKeyBorderRadius).toBe(10);
    expect(parsed.blackKeyBorderRadius).toBe(4);
    expect(parsed.borderColorMode).toBe('note');
    expect(parsed.noteThickness).toBe(0.3);

    expect(DEFAULT_SCENE_CONFIG.notes.borderRadius).toBe(0);
    expect(DEFAULT_SCENE_CONFIG.notes.whiteKeyBorderRadius).toBe(0);
    expect(DEFAULT_SCENE_CONFIG.notes.blackKeyBorderRadius).toBe(0);
    expect(resolveKeyBorderRadii({ borderRadius: 7 })).toEqual({ white: 7, black: 7 });
    expect(
      resolveKeyBorderRadii({
        borderRadius: 7,
        whiteKeyBorderRadius: 12,
        blackKeyBorderRadius: 3,
      }),
    ).toEqual({ white: 12, black: 3 });
    expect(() =>
      FallingNotesConfigSchema.parse({ ...DEFAULT_SCENE_CONFIG.notes, borderRadius: -1 }),
    ).toThrow();
    expect(() =>
      FallingNotesConfigSchema.parse({ ...DEFAULT_SCENE_CONFIG.notes, borderRadius: 25 }),
    ).toThrow();
    expect(() =>
      FallingNotesConfigSchema.parse({ ...DEFAULT_SCENE_CONFIG.notes, whiteKeyBorderRadius: -1 }),
    ).toThrow();
    expect(() =>
      FallingNotesConfigSchema.parse({ ...DEFAULT_SCENE_CONFIG.notes, blackKeyBorderRadius: 25 }),
    ).toThrow();

    const proj = createBlankLocalProject('u-rounded');
    useStudioStore.getState().loadProject(proj);
    useStudioStore.getState().updateNotes({ whiteKeyBorderRadius: 12, blackKeyBorderRadius: 5 });
    expect(useStudioStore.getState().project?.scene.notes.whiteKeyBorderRadius).toBe(12);
    expect(useStudioStore.getState().project?.scene.notes.blackKeyBorderRadius).toBe(5);
    useStudioStore.getState().undo();
    expect(useStudioStore.getState().project?.scene.notes.whiteKeyBorderRadius).toBe(0);
    expect(useStudioStore.getState().project?.scene.notes.blackKeyBorderRadius).toBe(0);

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
    expect(NOTE_RECT_VERTEX).toContain('uWhiteKeyBorderRadius');
    expect(NOTE_RECT_VERTEX).toContain('uBlackKeyBorderRadius');
    expect(NOTE_RECT_VERTEX).toContain('aNoteNotch.w');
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

  it('never re-grows a double-pressed note after the second note finishes and increases consecutive spacing', () => {
    const midi: ParsedMidi = {
      id: 'double-note-test',
      fileName: 'double.mid',
      name: 'Double Note Regression',
      duration: 4,
      ppq: 480,
      bpm: 120,
      timeSignature: [4, 4],
      tempos: [{ time: 0, ticks: 0, bpm: 120 }],
      totalNotes: 4,
      minPitch: 48,
      maxPitch: 52,
      tracks: [
        {
          index: 0,
          name: 'Left Hand - Bass',
          instrument: 'Acoustic Grand Piano',
          channel: 0,
          noteCount: 4,
          color: '#22D3EE',
          muted: false,
          solo: false,
          visible: true,
          hand: 'left',
          notes: [
            // Double note on C3 (MIDI 48) where note1's duration extends past note2's release
            {
              id: 'lh-1',
              midi: 48,
              name: 'C3',
              time: 1.0,
              duration: 1.1,
              velocity: 0.85,
              ticks: 960,
              durationTicks: 1056,
              trackIndex: 0,
              channel: 0,
              hand: 'left',
            },
            {
              id: 'lh-2',
              midi: 48,
              name: 'C3',
              time: 1.3,
              duration: 0.25,
              velocity: 0.9,
              ticks: 1248,
              durationTicks: 240,
              trackIndex: 0,
              channel: 0,
              hand: 'left',
            },
            // Non-sudden two consecutive notes on E3 (MIDI 52) with a tiny 15ms gap
            {
              id: 'lh-3',
              midi: 52,
              name: 'E3',
              time: 2.0,
              duration: 0.285,
              velocity: 0.8,
              ticks: 1920,
              durationTicks: 273,
              trackIndex: 0,
              channel: 0,
              hand: 'left',
            },
            {
              id: 'lh-4',
              midi: 52,
              name: 'E3',
              time: 2.3,
              duration: 0.3,
              velocity: 0.82,
              ticks: 2208,
              durationTicks: 288,
              trackIndex: 0,
              channel: 0,
              hand: 'left',
            },
          ],
          sustainEvents: [],
        },
      ],
    };

    const index = buildMidiIndex(midi);
    const nextSameKey = buildNextSameKeyMap(index.notes);
    const pool = new NoteRectLayoutPool(32);
    const hitY = -3.3;
    const fallSpeed = 6.5 * 0.72;
    const minNoteGap = NOTE_CONSECUTIVE_MIN_GAP_2D;

    expect(NOTE_CONSECUTIVE_MIN_GAP_2D).toBeGreaterThanOrEqual(0.14);
    expect(NOTE_CONSECUTIVE_MIN_GAP_3D).toBeGreaterThanOrEqual(0.18);

    const simulateFrame = (songTime: number) => {
      const visible: typeof index.notes = [];
      const keyVels = new Float32Array(88);
      queryVisibleNotes(index, songTime, 4.0, 0.35, visible, keyVels);
      pool.reset();
      for (let i = 0; i < visible.length; i++) {
        const n = visible[i]!;
        const bottomY = hitY + (n.time - songTime) * fallSpeed;
        const noteLen = Math.max(0.14, n.duration * fallSpeed);
        const topY = resolveStudioFallingNoteTopY(
          n,
          bottomY,
          noteLen,
          fallSpeed,
          minNoteGap,
          nextSameKey,
          NOTE_COALESCE_THRESHOLD,
        );
        if (topY <= hitY) continue;
        const prevBottom = pool.peekLastBottomY(n.midi);
        const gapFromPrev =
          prevBottom !== null
            ? computeConsecutiveNoteGap(bottomY - prevBottom, minNoteGap)
            : minNoteGap;
        pool.pushOrdered(i, n.midi, bottomY, topY, hitY, gapFromPrev, NOTE_COALESCE_THRESHOLD);
      }
      return pool.items
        .slice(0, pool.count)
        .filter((r) => r.active)
        .map((r) => ({ midi: r.midi, bottomY: r.bottomY, topY: r.topY }));
    };

    // Before reaching piano (t = 0.8): both C3 notes visible with >= 0.15 spacing
    const beforeHit = simulateFrame(0.8).filter((r) => r.midi === 48);
    expect(beforeHit).toHaveLength(2);
    expect(beforeHit[1]!.bottomY - beforeHit[0]!.topY).toBeCloseTo(NOTE_CONSECUTIVE_MIN_GAP_2D, 5);

    // Non-sudden consecutive E3 notes (15ms MIDI gap = ~0.07 world units) are widened to minNoteGap
    const consecutiveE3 = simulateFrame(1.6).filter((r) => r.midi === 52);
    expect(consecutiveE3).toHaveLength(2);
    expect(consecutiveE3[1]!.bottomY - consecutiveE3[0]!.topY).toBeCloseTo(
      NOTE_CONSECUTIVE_MIN_GAP_2D,
      5,
    );

    // When second C3 note reaches piano (t = 1.3), first note has vanished
    const atSecondStrike = simulateFrame(1.3).filter((r) => r.midi === 48);
    expect(atSecondStrike).toHaveLength(1);
    expect(atSecondStrike[0]!.bottomY).toBeCloseTo(hitY, 5);

    // After second C3 note ends (t = 1.56) and even after pastTailSec expires (t = 1.95),
    // first C3 note (whose raw duration lasts until 2.1) must NEVER grow back up
    expect(simulateFrame(1.56).filter((r) => r.midi === 48)).toHaveLength(0);
    expect(simulateFrame(1.95).filter((r) => r.midi === 48)).toHaveLength(0);

    // Ultra-fast double tap (30ms apart) still leaves both notes visibly distinct
    const fastSep = 0.03 * fallSpeed;
    const fastGap = computeConsecutiveNoteGap(fastSep, minNoteGap);
    expect(fastGap).toBeGreaterThan(0.05);
    expect(fastGap).toBeLessThan(fastSep * 0.5);
  });

  it('validates, computes, stores, and keyframes customizable 2D piano key height', () => {
    expect(DEFAULT_SCENE_CONFIG.piano.keyHeight2D).toBe(1);
    expect(DEFAULT_SCENE_CONFIG.piano.keyFinish).toBe('matte');
    expect(DEFAULT_SCENE_CONFIG.piano.keyPressGlow).toBe(false);
    expect(DEFAULT_SCENE_CONFIG.piano.keyPressGlow2D).toBe(true);

    const parsedDefault = PianoConfigSchema.parse({
      model: 'concert-grand',
      bodyColor: '#FFFFFF',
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
    expect(parsedDefault.keyFinish).toBe('matte');
    expect(parsedDefault.keyPressGlow2D).toBe(true);

    expect(
      PianoConfigSchema.parse({ ...DEFAULT_SCENE_CONFIG.piano, keyFinish: 'shiny' }).keyFinish,
    ).toBe('shiny');
    expect(PIANO_KEY_FINISH_PRESETS.matte.useEnvMap).toBe(false);
    expect(PIANO_KEY_FINISH_PRESETS.shiny.useEnvMap).toBe(true);
    expect(PIANO_KEY_FINISH_PRESETS.shiny.clearcoat).toBeGreaterThan(0.5);
    expect(PIANO_KEY_FINISH_PRESETS.shiny.blackRoughness).toBeLessThan(
      PIANO_KEY_FINISH_PRESETS.matte.blackRoughness,
    );
    expect(PIANO_KEY_FINISH_PRESETS.shiny.whiteEnvIntensity).toBeLessThanOrEqual(0.5);
    expect(PIANO_KEY_FINISH_PRESETS.shiny.blackEnvIntensity).toBeLessThanOrEqual(0.5);
    expect(PIANO_KEY_FINISH_PRESETS.shiny.reflectivity).toBeLessThanOrEqual(0.65);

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

  it('pivots pressed 3D keys from the back hinge without sinking beneath the keybed chassis', () => {
    expect(computeKeyPressAngle(false, 0.16, 0)).toBe(0);
    expect(computeKeyPressAngle(true, 0.16, 0)).toBe(0);

    for (const travel of [0.05, 0.16, 0.25, 0.35]) {
      const whiteAngle = computeKeyPressAngle(false, travel, 1);
      const blackAngle = computeKeyPressAngle(true, travel, 1);

      expect(whiteAngle).toBeGreaterThan(0);
      expect(blackAngle).toBeGreaterThan(0);

      const whiteFrontTopY = WHITE_KEY_REST_TOP_Y - PIANO_WHITE_KEY_DEPTH * Math.sin(whiteAngle);
      const blackFrontTopY = BLACK_KEY_REST_TOP_Y - PIANO_BLACK_KEY_DEPTH * Math.sin(blackAngle);

      // Front tip must clearly depress below rest height while staying well above the keybed chassis
      expect(whiteFrontTopY).toBeLessThan(WHITE_KEY_REST_TOP_Y - 0.05);
      expect(whiteFrontTopY).toBeGreaterThan(PIANO_KEYBED_TOP_Y + 0.03);

      // Black keys must depress visibly while staying above unpressed white keys and the chassis
      expect(blackFrontTopY).toBeLessThan(BLACK_KEY_REST_TOP_Y - 0.04);
      expect(blackFrontTopY).toBeGreaterThan(WHITE_KEY_REST_TOP_Y + 0.02);
    }
  });

  it('notches 3D white-key note sides at adjacent black keys while extending the middle channel into the white key', () => {
    const geo = createRoundedNoteGeometry(6);
    expect(geo.getAttribute('aNotchRole')).toBeDefined();
    expect(geo.getAttribute('aSideNormal')).toBeDefined();
    geo.dispose();

    const d4 = PIANO_KEY_BY_MIDI.get(62)!; // D4: black keys on both sides (C#4, D#4)
    const c4 = PIANO_KEY_BY_MIDI.get(60)!; // C4: black key only on right (C#4)
    const e4 = PIANO_KEY_BY_MIDI.get(64)!; // E4: black key only on left (D#4)
    const cs4 = PIANO_KEY_BY_MIDI.get(61)!; // C#4: black key
    const c8 = PIANO_KEY_BY_MIDI.get(108)!; // C8: no adjacent black keys
    const fullWhiteNoteW = d4.width * 0.92;

    // 1. D4 above black keys -> full width rectangle, no notch
    const d4Above = resolve3DNotePlacement(d4, fullWhiteNoteW, 0.35, 0.95, PIANO_KEY_BY_MIDI, BLACK_KEY_REST_TOP_Y);
    expect(d4Above.visible).toBe(true);
    expect(d4Above.width).toBeCloseTo(fullWhiteNoteW, 5);
    expect(d4Above.leftInset).toBe(0);
    expect(d4Above.rightInset).toBe(0);
    expect(d4Above.wingLift).toBe(0);

    // 2. D4 straddling black keys -> sides stop at BLACK_KEY_REST_TOP_Y, middle goes inside white key
    const d4Straddle = resolve3DNotePlacement(d4, fullWhiteNoteW, 0.0, 0.8, PIANO_KEY_BY_MIDI, BLACK_KEY_REST_TOP_Y);
    expect(d4Straddle.visible).toBe(true);
    expect(d4Straddle.bottomY).toBe(NOTE_3D_WHITE_INSIDE_FLOOR_Y);
    expect(d4Straddle.bottomY).toBeLessThan(WHITE_KEY_REST_TOP_Y);
    expect(d4Straddle.bottomY).toBeGreaterThan(PIANO_KEYBED_TOP_Y);
    expect(d4Straddle.leftInset).toBeGreaterThan(0);
    expect(d4Straddle.rightInset).toBeGreaterThan(0);
    const stepWorldY = d4Straddle.bottomY + d4Straddle.wingLift * (d4Straddle.topY - d4Straddle.bottomY);
    expect(stepWorldY).toBeCloseTo(BLACK_KEY_REST_TOP_Y, 5);
    const stemLeft = d4Straddle.x - d4Straddle.width * 0.5 + d4Straddle.leftInset * d4Straddle.width;
    const stemRight = d4Straddle.x + d4Straddle.width * 0.5 - d4Straddle.rightInset * d4Straddle.width;
    expect(stemLeft).toBeGreaterThan(cs4.x + cs4.width * 0.5);
    expect(stemRight).toBeLessThan(PIANO_KEY_BY_MIDI.get(63)!.x - PIANO_KEY_BY_MIDI.get(63)!.width * 0.5);

    // 3. D4 tail below BLACK_KEY_REST_TOP_Y -> only narrow middle stem remains inside channel
    const d4Tail = resolve3DNotePlacement(d4, fullWhiteNoteW, 0.0, 0.25, PIANO_KEY_BY_MIDI, BLACK_KEY_REST_TOP_Y);
    expect(d4Tail.visible).toBe(true);
    expect(d4Tail.wingLift).toBe(0);
    expect(d4Tail.width).toBeCloseTo(stemRight - stemLeft, 5);

    // 4. C4 (right black key only) & E4 (left black key only)
    const c4Straddle = resolve3DNotePlacement(c4, fullWhiteNoteW, 0.0, 0.8, PIANO_KEY_BY_MIDI, BLACK_KEY_REST_TOP_Y);
    expect(c4Straddle.leftInset).toBe(0);
    expect(c4Straddle.rightInset).toBeGreaterThan(0);
    expect(c4Straddle.wingLift).toBeGreaterThan(0);

    const e4Straddle = resolve3DNotePlacement(e4, fullWhiteNoteW, 0.0, 0.8, PIANO_KEY_BY_MIDI, BLACK_KEY_REST_TOP_Y);
    expect(e4Straddle.leftInset).toBeGreaterThan(0);
    expect(e4Straddle.rightInset).toBe(0);
    expect(e4Straddle.wingLift).toBeGreaterThan(0);

    // 5. C8 (no black neighbors) & C#4 (black key) -> un-notched
    const c8Straddle = resolve3DNotePlacement(c8, fullWhiteNoteW, 0.0, 0.8, PIANO_KEY_BY_MIDI, BLACK_KEY_REST_TOP_Y);
    expect(c8Straddle.leftInset).toBe(0);
    expect(c8Straddle.rightInset).toBe(0);
    expect(c8Straddle.wingLift).toBe(0);
    expect(c8Straddle.bottomY).toBe(NOTE_3D_WHITE_INSIDE_FLOOR_Y);

    const cs4Hit = resolve3DNotePlacement(cs4, cs4.width * 0.92, 0.1, 0.8, PIANO_KEY_BY_MIDI, BLACK_KEY_REST_TOP_Y);
    expect(cs4Hit.visible).toBe(true);
    expect(cs4Hit.bottomY).toBe(NOTE_3D_BLACK_INSIDE_FLOOR_Y);
    expect(cs4Hit.wingLift).toBe(0);

    // 6. 3D falling note Z positions sit at the top/back edge of the keys flush with the back rail
    const whiteZ = resolve3DNoteZ(false);
    const blackZ = resolve3DNoteZ(true);
    expect(whiteZ - NOTE_3D_DEPTH * 0.5).toBeCloseTo(NOTE_3D_BACK_RAIL_FRONT_Z, 5);
    expect(blackZ - NOTE_3D_DEPTH * 0.5).toBeGreaterThanOrEqual(NOTE_3D_BACK_RAIL_FRONT_Z);
    expect(whiteZ).toBeLessThan(d4.z);
    expect(blackZ).toBeLessThan(cs4.z);
    expect(blackZ).toBeGreaterThan(whiteZ);
  });

  it('synthesizes click-free, decaying, stereo-soundboard Concert Grand PCM buffers across 88 keys', () => {
    const sr = 48000;
    const bank = getConcertGrandPcmBank(sr);
    expect(bank.sampleRate).toBe(sr);
    expect(bank.notes.size).toBe(CONCERT_GRAND_ANCHOR_MIDIS.length);

    for (const midi of CONCERT_GRAND_ANCHOR_MIDIS) {
      const pair = bank.notes.get(midi)!;
      expect(pair).toBeDefined();
      for (const layer of [pair.soft, pair.forte]) {
        expect(layer.length).toBeGreaterThan(sr * 0.6);
        // Zero-click smooth onset
        expect(layer[0]).toBe(0);

        let peak = 0;
        let earlySq = 0;
        let tailSq = 0;
        let nonFiniteCount = 0;
        const earlyLen = Math.floor(sr * 0.15);
        const tailStart = Math.max(earlyLen, layer.length - Math.floor(sr * 0.1));
        for (let i = 0; i < layer.length; i++) {
          const v = layer[i]!;
          if (!Number.isFinite(v)) nonFiniteCount += 1;
          const av = Math.abs(v);
          if (av > peak) peak = av;
          if (i < earlyLen) earlySq += v * v;
          if (i >= tailStart) tailSq += v * v;
        }
        expect(nonFiniteCount).toBe(0);
        expect(peak).toBeGreaterThan(0.08);
        expect(peak).toBeLessThanOrEqual(0.75);
        const earlyRms = Math.sqrt(earlySq / earlyLen);
        const tailRms = Math.sqrt(tailSq / (layer.length - tailStart));
        expect(tailRms).toBeLessThan(earlyRms * 0.25);
      }
    }

    // Bass strings sustain significantly longer than top treble strings
    const bassForte = bank.notes.get(21)!.forte;
    const trebleForte = bank.notes.get(106)!.forte;
    expect(bassForte.length).toBeGreaterThan(trebleForte.length * 4);

    // Stereo soundboard IR is decorrelated L vs R and energy-normalized
    expect(bank.soundboardIrL.length).toBe(bank.soundboardIrR.length);
    let irDiff = 0;
    let irEnergy = 0;
    let irNonFinite = 0;
    for (let i = 0; i < bank.soundboardIrL.length; i++) {
      const l = bank.soundboardIrL[i]!;
      const r = bank.soundboardIrR[i]!;
      if (!Number.isFinite(l) || !Number.isFinite(r)) irNonFinite += 1;
      irDiff += Math.abs(l - r);
      irEnergy += l * l + r * r;
    }
    expect(irNonFinite).toBe(0);
    expect(irDiff).toBeGreaterThan(0.1);
    expect(irEnergy * 0.5).toBeCloseTo(1, 1);

    // Verify all 30 Salamander Concert Grand MP3 sample assets exist in apps/web/public
    expect(SALAMANDER_SAMPLE_MAP).toHaveLength(30);
    for (const entry of SALAMANDER_SAMPLE_MAP) {
      const samplePath = resolve(
        process.cwd(),
        'apps/web/public/samples/concert-grand',
        entry.file,
      );
      expect(existsSync(samplePath)).toBe(true);
    }
  });

  it('provides Rich Grand Piano with deep bass fundamental warmth, controlled peak headroom, and soft-ceiling protection', () => {
    expect(DEFAULT_SCENE_CONFIG.audio.preset).toBe('salamander');
    expect(
      AudioEngineConfigSchema.parse({ ...DEFAULT_SCENE_CONFIG.audio, preset: 'rich-grand' }).preset,
    ).toBe('rich-grand');
    expect(
      AudioEngineConfigSchema.parse({ ...DEFAULT_SCENE_CONFIG.audio, preset: 'concert-grand' })
        .preset,
    ).toBe('concert-grand');

    const sr = 48000;
    const richBank = getRichGrandPcmBank(sr);
    const concertBank = getConcertGrandPcmBank(sr);
    expect(richBank.notes.size).toBe(CONCERT_GRAND_ANCHOR_MIDIS.length);

    for (const midi of CONCERT_GRAND_ANCHOR_MIDIS) {
      const pair = richBank.notes.get(midi)!;
      expect(pair).toBeDefined();
      for (const layer of [pair.soft, pair.forte]) {
        expect(layer[0]).toBe(0);
        let peak = 0;
        let nonFinite = 0;
        for (let i = 0; i < layer.length; i++) {
          const v = layer[i]!;
          if (!Number.isFinite(v)) nonFinite += 1;
          const av = Math.abs(v);
          if (av > peak) peak = av;
        }
        expect(nonFinite).toBe(0);
        expect(peak).toBeGreaterThan(0.05);
        expect(peak).toBeLessThanOrEqual(0.4);
      }
    }

    const goertzel = (samples: Float32Array, freq: number): number => {
      const n = Math.min(samples.length, Math.floor(sr * 0.45));
      const w = (2 * Math.PI * freq) / sr;
      const coeff = 2 * Math.cos(w);
      let s1 = 0;
      let s2 = 0;
      for (let i = 0; i < n; i++) {
        const s0 = samples[i]! + coeff * s1 - s2;
        s2 = s1;
        s1 = s0;
      }
      return Math.sqrt(Math.max(0, s1 * s1 + s2 * s2 - coeff * s1 * s2)) / (n * 0.5);
    };

    // Bass anchor (midi 26, D1 ~ 36.71Hz) should have much richer fundamental vs 6th harmonic than Concert Grand
    const bassF0 = 440 * Math.pow(2, (26 - 69) / 12);
    const richBass = richBank.notes.get(26)!.forte;
    const concertBass = concertBank.notes.get(26)!.forte;
    const richBassRatio = goertzel(richBass, bassF0) / Math.max(1e-6, goertzel(richBass, bassF0 * 6));
    const concertBassRatio =
      goertzel(concertBass, bassF0) / Math.max(1e-6, goertzel(concertBass, bassF0 * 6));
    expect(richBassRatio).toBeGreaterThan(concertBassRatio * 2);

    // Mid anchor (midi 61, C#4 ~ 277.18Hz) should have softer 4th harmonic punch than Concert Grand
    const midF0 = 440 * Math.pow(2, (61 - 69) / 12);
    const richMid = richBank.notes.get(61)!.forte;
    const concertMid = concertBank.notes.get(61)!.forte;
    const richMidRatio = goertzel(richMid, midF0) / Math.max(1e-6, goertzel(richMid, midF0 * 4));
    const concertMidRatio =
      goertzel(concertMid, midF0) / Math.max(1e-6, goertzel(concertMid, midF0 * 4));
    expect(richMidRatio).toBeGreaterThan(concertMidRatio * 1.5);

    // Soft-ceiling protection keeps normal signals 1:1 and never clips even on extreme overloads
    expect(softLimitSample(0.45, 0.62, 0.94)).toBeCloseTo(0.45, 6);
    expect(softLimitSample(4.5, 0.62, 0.94)).toBeLessThan(0.95);
    expect(softLimitSample(-4.5, 0.62, 0.94)).toBeGreaterThan(-0.95);
    const curve = createSoftCeilingCurve(0.62, 0.94, 4097);
    expect(curve).toHaveLength(4097);
    expect(curve[2048]).toBeCloseTo(0, 6);
    expect(curve[4096]!).toBeLessThan(0.95);
    expect(curve[0]!).toBeGreaterThan(-0.95);
  });

  it('supports distinct left and right hand pressed key colors across schema, scheduler, and store', () => {
    expect(DEFAULT_SCENE_CONFIG.piano.leftHandAccentGlowColor).toBe('#EF4444');
    expect(DEFAULT_SCENE_CONFIG.piano.accentGlowColor).toBe('#EF4444');

    const parsedWithoutLeft = PianoConfigSchema.parse({
      model: 'concert-grand',
      bodyColor: '#FFFFFF',
      whiteKeyColor: '#F4F4F5',
      blackKeyColor: '#18181B',
      accentGlowColor: '#8B5CF6',
      keyGlowIntensity: 1.4,
      keyTravelDepth: 0.16,
      roughness: 0.22,
      metalness: 0.45,
      showKeyLabels: false,
      reflectivity: 0.7,
    });
    expect(parsedWithoutLeft.leftHandAccentGlowColor).toBe('#EF4444');

    const customPiano = PianoConfigSchema.parse({
      ...DEFAULT_SCENE_CONFIG.piano,
      leftHandAccentGlowColor: '#10B981',
      accentGlowColor: '#EC4899',
    });
    expect(resolvePressedKeyColor(customPiano, 'left')).toBe('#10B981');
    expect(resolvePressedKeyColor(customPiano, 'right')).toBe('#EC4899');
    expect(
      resolvePressedKeyColor({ accentGlowColor: '#EC4899' }, 'left', '#F59E0B'),
    ).toBe('#F59E0B');

    const midi: ParsedMidi = {
      id: 'hand-press-test',
      fileName: 'hand-press-test.mid',
      name: 'Hand Press Test',
      duration: 2,
      ppq: 480,
      bpm: 120,
      timeSignature: [4, 4],
      tempos: [{ time: 0, ticks: 0, bpm: 120 }],
      tracks: [
        {
          index: 0,
          name: 'Left Track',
          instrument: 'Piano',
          channel: 0,
          noteCount: 2,
          color: '#22D3EE',
          muted: false,
          solo: false,
          visible: true,
          hand: 'left',
          notes: [
            {
              id: 'l-high',
              midi: 72, // C5 explicitly assigned to left hand
              name: 'C5',
              time: 0.2,
              duration: 0.6,
              velocity: 0.8,
              ticks: 192,
              durationTicks: 576,
              trackIndex: 0,
              channel: 0,
              hand: 'left',
            },
            {
              id: 'r-low',
              midi: 48, // C3 explicitly assigned to right hand
              name: 'C3',
              time: 0.2,
              duration: 0.6,
              velocity: 0.75,
              ticks: 192,
              durationTicks: 576,
              trackIndex: 0,
              channel: 0,
              hand: 'right',
            },
          ],
          sustainEvents: [],
        },
        {
          index: 1,
          name: 'Both Track',
          instrument: 'Piano',
          channel: 0,
          noteCount: 1,
          color: '#8B5CF6',
          muted: false,
          solo: false,
          visible: true,
          hand: 'both',
          notes: [
            {
              id: 'b-low',
              midi: 55, // G3 with 'both' falls back to < 60 => left
              name: 'G3',
              time: 0.2,
              duration: 0.6,
              velocity: 0.7,
              ticks: 192,
              durationTicks: 576,
              trackIndex: 1,
              channel: 0,
              hand: 'both',
            },
          ],
          sustainEvents: [],
        },
      ],
      totalNotes: 3,
      minPitch: 48,
      maxPitch: 72,
    };

    const index = buildMidiIndex(midi);
    const visible: typeof midi.tracks[0]['notes'] = [];
    const activeVels = new Float32Array(88);
    const activeHands = new Uint8Array(88);
    queryVisibleNotes(index, 0.4, 2.0, 0.2, visible, activeVels, activeHands);

    expect(activeHands[72 - 21]).toBe(1); // left
    expect(activeHands[48 - 21]).toBe(2); // right
    expect(activeHands[55 - 21]).toBe(1); // left fallback (< 60)

    const proj = createBlankLocalProject('u-left-press');
    useStudioStore.getState().loadProject(proj);
    expect(useStudioStore.getState().project?.scene.piano.leftHandAccentGlowColor).toBe('#EF4444');
    useStudioStore.getState().updatePiano({ leftHandAccentGlowColor: '#14B8A6' });
    expect(useStudioStore.getState().project?.scene.piano.leftHandAccentGlowColor).toBe('#14B8A6');
    useStudioStore.getState().undo();
    expect(useStudioStore.getState().project?.scene.piano.leftHandAccentGlowColor).toBe('#EF4444');
  });

  it('supports solid-mode white/black key colors and auto-syncs pressed key colors from Notes unless manually overridden in Piano', () => {
    expect(
      resolveSolidNoteColor(
        {
          solidColor: '#EF4444',
          solidSplitByKeyType: false,
          solidWhiteKeyColor: '#22C55E',
          solidBlackKeyColor: '#3B82F6',
        },
        true,
      ),
    ).toBe('#EF4444');

    const splitNotes = {
      colorMode: 'solid' as const,
      solidColor: '#EF4444',
      solidSplitByKeyType: true,
      solidWhiteKeyColor: '#22C55E',
      solidBlackKeyColor: '#3B82F6',
    };
    expect(resolveSolidNoteColor(splitNotes, false)).toBe('#22C55E');
    expect(resolveSolidNoteColor(splitNotes, true)).toBe('#3B82F6');

    const proj = createBlankLocalProject('u-sync-pressed');
    useStudioStore.getState().loadProject(proj);

    // 1. Changing Notes solidColor auto-updates both pressed key colors
    useStudioStore.getState().updateNotes({ solidColor: '#10B981' });
    let scene = useStudioStore.getState().project!.scene;
    expect(scene.piano.leftHandAccentGlowColor).toBe('#10B981');
    expect(scene.piano.accentGlowColor).toBe('#10B981');

    // 2. Enabling white/black split in solid mode highlights white vs black pressed keys accordingly
    useStudioStore.getState().updateNotes({
      solidSplitByKeyType: true,
      solidWhiteKeyColor: '#22C55E',
      solidBlackKeyColor: '#3B82F6',
    });
    scene = useStudioStore.getState().project!.scene;
    expect(resolvePressedKeyColor(scene.piano, 'left', '#EF4444', scene.notes, false)).toBe('#22C55E');
    expect(resolvePressedKeyColor(scene.piano, 'right', '#EF4444', scene.notes, true)).toBe('#3B82F6');

    // 3. Switching to Left/Right Hand mode syncs Left & Right pressed key colors independently
    useStudioStore.getState().updateNotes({
      colorMode: 'hand',
      leftHandColor: '#06B6D4',
      rightHandColor: '#EC4899',
    });
    scene = useStudioStore.getState().project!.scene;
    expect(scene.piano.leftHandAccentGlowColor).toBe('#06B6D4');
    expect(scene.piano.accentGlowColor).toBe('#EC4899');

    // 4. Manually overriding Left Hand in Piano locks only Left Hand while Right Hand keeps syncing
    useStudioStore.getState().updatePiano({ leftHandAccentGlowColor: '#FACC15' });
    useStudioStore.getState().updateNotes({
      leftHandColor: '#111827',
      rightHandColor: '#F97316',
    });
    scene = useStudioStore.getState().project!.scene;
    expect(scene.piano.customLeftHandPressedColor).toBe(true);
    expect(scene.piano.customRightHandPressedColor).toBe(false);
    expect(scene.piano.leftHandAccentGlowColor).toBe('#FACC15');
    expect(scene.piano.accentGlowColor).toBe('#F97316');

    // 5. Resetting custom override re-syncs from Notes immediately
    useStudioStore.getState().updatePiano({ customLeftHandPressedColor: false });
    scene = useStudioStore.getState().project!.scene;
    expect(scene.piano.leftHandAccentGlowColor).toBe('#111827');
  });

  it('generates phase-continuous metronome beats locked to MIDI tempo map and time signature', () => {
    const bytes = buildDemoMidiBytes('demo-midnight-nocturne');
    const baseMidi = parseMidiArrayBuffer(bytes.buffer.slice(0) as ArrayBuffer, 'nocturne.mid');
    const multiTempoMidi: ParsedMidi = {
      ...baseMidi,
      bpm: 120,
      timeSignature: [3, 4],
      tempos: [
        { time: 0, ticks: 0, bpm: 120 },
        { time: 0.75, ticks: 720, bpm: 60 },
      ],
    };

    expect(getMidiBpmAtTime(multiTempoMidi, 0.25)).toBe(120);
    expect(getMidiBpmAtTime(multiTempoMidi, 1.5)).toBe(60);

    const beats = buildMidiMetronomeBeats(multiTempoMidi, 2.75);
    expect(beats.map((b) => b.time)).toEqual([0, 0.5, 1.25, 2.25]);
    expect(beats.map((b) => b.isDownbeat)).toEqual([true, false, false, true]);
    expect(beats.map((b) => b.beatInBar)).toEqual([1, 2, 3, 1]);

    // Mid-song time signature changes (3/4 -> 6/8 at t=1.5s, 120 BPM) reset bar downbeat cleanly
    const multiMeterMidi: ParsedMidi = {
      ...baseMidi,
      bpm: 120,
      timeSignature: [3, 4],
      timeSignatures: [
        { time: 0, ticks: 0, numerator: 3, denominator: 4 },
        { time: 1.5, ticks: 1440, numerator: 6, denominator: 8 },
      ],
      tempos: [{ time: 0, ticks: 0, bpm: 120 }],
    };

    expect(getMidiTimeSignatureAtTime(multiMeterMidi, 0.5)).toEqual([3, 4]);
    expect(getMidiTimeSignatureAtTime(multiMeterMidi, 1.5)).toEqual([6, 8]);

    const meterBeats = buildMidiMetronomeBeats(multiMeterMidi, 3.0);
    // 0..1.5s in 3/4 @120 BPM: beats at 0, 0.5, 1.0 (1, 2, 3)
    // 1.5..3.0s in 6/8 @120 BPM (0.25s per eighth): beats at 1.5, 1.75, 2.0, 2.25, 2.5, 2.75, 3.0
    expect(meterBeats.map((b) => b.time)).toEqual([
      0, 0.5, 1.0, 1.5, 1.75, 2.0, 2.25, 2.5, 2.75, 3.0,
    ]);
    expect(meterBeats.map((b) => b.beatInBar)).toEqual([1, 2, 3, 1, 2, 3, 4, 5, 6, 1]);
    expect(meterBeats.map((b) => b.isDownbeat)).toEqual([
      true, false, false, true, false, false, false, false, false, true,
    ]);
  });

  it('defaults pressed-key opacity to 1 and resolves per-hand and white/black key color & opacity', () => {
    expect(DEFAULT_SCENE_CONFIG.piano.pressedKeyColorMode).toBe('hand');
    expect(DEFAULT_SCENE_CONFIG.piano.leftHandPressedOpacity).toBe(1);
    expect(DEFAULT_SCENE_CONFIG.piano.rightHandPressedOpacity).toBe(1);
    expect(DEFAULT_SCENE_CONFIG.piano.whiteKeyPressedOpacity).toBe(1);
    expect(DEFAULT_SCENE_CONFIG.piano.blackKeyPressedOpacity).toBe(1);

    expect(resolvePressedKeyOpacity({}, 'left')).toBe(1);
    expect(resolvePressedKeyOpacity({}, 'right')).toBe(1);
    expect(
      resolvePressedKeyOpacity({ leftHandPressedOpacity: 0.4, rightHandPressedOpacity: 0.9 }, 'left'),
    ).toBe(0.4);
    expect(
      resolvePressedKeyOpacity({ leftHandPressedOpacity: 0.4, rightHandPressedOpacity: 0.9 }, 'right'),
    ).toBe(0.9);

    const keyTypePiano = {
      ...DEFAULT_SCENE_CONFIG.piano,
      pressedKeyColorMode: 'key-type' as const,
      whiteKeyPressedColor: '#22D3EE',
      blackKeyPressedColor: '#8B5CF6',
      whiteKeyPressedOpacity: 0.85,
      blackKeyPressedOpacity: 0.55,
    };
    expect(resolvePressedKeyColor(keyTypePiano, 'left', '#EF4444', undefined, false)).toBe('#22D3EE');
    expect(resolvePressedKeyColor(keyTypePiano, 'right', '#EF4444', undefined, true)).toBe('#8B5CF6');
    expect(resolvePressedKeyOpacity(keyTypePiano, 'left', false)).toBe(0.85);
    expect(resolvePressedKeyOpacity(keyTypePiano, 'right', true)).toBe(0.55);
  });

  it('supports customizable 2D falling-notes background color, image, fit, and opacity options', () => {
    expect(DEFAULT_SCENE_CONFIG.environment.background2DColor).toBe('#000000');
    expect(DEFAULT_SCENE_CONFIG.environment.background2DOpacity).toBe(1);
    expect(DEFAULT_SCENE_CONFIG.environment.background2DImageUrl).toBeNull();
    expect(DEFAULT_SCENE_CONFIG.environment.background2DImageOpacity).toBe(1);
    expect(DEFAULT_SCENE_CONFIG.environment.background2DImageFit).toBe('cover');

    const legacyEnv = EnvironmentConfigSchema.parse({
      type: 'aurora',
      backgroundColor: '#09090B',
      accentColor: '#8B5CF6',
      secondaryAccentColor: '#22D3EE',
      customImageUrl: null,
      stageFloorReflective: true,
      floorOpacity: 0.72,
      starDensity: 1.0,
      auroraSpeed: 1.0,
    });
    expect(legacyEnv.background2DColor).toBe('#000000');
    expect(legacyEnv.background2DOpacity).toBe(1);
    expect(legacyEnv.background2DImageUrl).toBeNull();
    expect(legacyEnv.background2DImageOpacity).toBe(1);
    expect(legacyEnv.background2DImageFit).toBe('cover');

    expect(() =>
      EnvironmentConfigSchema.parse({ ...legacyEnv, background2DOpacity: 1.5 }),
    ).toThrow();
    expect(() =>
      EnvironmentConfigSchema.parse({ ...legacyEnv, background2DImageOpacity: -0.2 }),
    ).toThrow();

    // 2D falling-notes background covers exact area from top of 2D keys to top of ortho viewport (+5.0)
    const defaultMetrics = compute2DBackgroundMetrics(16 / 9, 1);
    const defaultKeys = compute2DKeyMetrics(1);
    expect(defaultMetrics.width).toBeCloseTo(10 * (16 / 9), 4);
    expect(defaultMetrics.height).toBeCloseTo(5.0 - defaultKeys.topY, 5);
    expect(defaultMetrics.centerY - defaultMetrics.height * 0.5).toBeCloseTo(defaultKeys.topY, 5);
    expect(defaultMetrics.centerY + defaultMetrics.height * 0.5).toBeCloseTo(5.0, 5);

    const tallKeysMetrics = compute2DBackgroundMetrics(9 / 16, 2.0);
    const tallKeys = compute2DKeyMetrics(2.0);
    expect(tallKeysMetrics.width).toBeCloseTo(10 * (9 / 16), 4);
    expect(tallKeysMetrics.centerY - tallKeysMetrics.height * 0.5).toBeCloseTo(tallKeys.topY, 5);
    expect(tallKeysMetrics.centerY + tallKeysMetrics.height * 0.5).toBeCloseTo(5.0, 5);

    expect(resolve2DBackgroundFitCode('cover')).toBe(0);
    expect(resolve2DBackgroundFitCode('contain')).toBe(1);
    expect(resolve2DBackgroundFitCode('stretch')).toBe(2);
    expect(BG_2D_VERTEX).toContain('vUv = uv');
    expect(BG_2D_FRAGMENT).toContain('uImageOpacity');
    expect(BG_2D_FRAGMENT).toContain('uBgOpacity');

    // Store normalization, undo/redo, and keyframe interpolation
    const proj = createBlankLocalProject('u-2d-bg');
    delete (proj.scene.environment as Partial<typeof proj.scene.environment>).background2DColor;
    delete (proj.scene.environment as Partial<typeof proj.scene.environment>).background2DOpacity;
    delete (proj.scene.environment as Partial<typeof proj.scene.environment>).background2DImageOpacity;
    useStudioStore.getState().loadProject(proj);
    expect(useStudioStore.getState().project?.scene.environment.background2DColor).toBe('#000000');
    expect(useStudioStore.getState().project?.scene.environment.background2DOpacity).toBe(1);
    expect(useStudioStore.getState().project?.scene.environment.background2DImageOpacity).toBe(1);

    useStudioStore.getState().updateEnvironment({
      background2DColor: '#1E1B4B',
      background2DOpacity: 0.75,
      background2DImageUrl: 'data:image/png;base64,AAA',
      background2DImageOpacity: 0.45,
      background2DImageFit: 'contain',
    });
    const updatedEnv = useStudioStore.getState().project!.scene.environment;
    expect(updatedEnv.background2DColor).toBe('#1E1B4B');
    expect(updatedEnv.background2DOpacity).toBe(0.75);
    expect(updatedEnv.background2DImageUrl).toBe('data:image/png;base64,AAA');
    expect(updatedEnv.background2DImageOpacity).toBe(0.45);
    expect(updatedEnv.background2DImageFit).toBe('contain');

    useStudioStore.getState().undo();
    expect(useStudioStore.getState().project?.scene.environment.background2DImageUrl).toBeNull();
    useStudioStore.getState().redo();
    expect(useStudioStore.getState().project?.scene.environment.background2DImageOpacity).toBe(0.45);

    const kfBg = evaluateKeyframesAtTime(
      DEFAULT_SCENE_CONFIG,
      [
        { id: 'bg1', time: 0, property: 'environment.background2DOpacity', value: 0.2, easing: 'linear' },
        { id: 'bg2', time: 4, property: 'environment.background2DOpacity', value: 1.0, easing: 'linear' },
        { id: 'im1', time: 0, property: 'environment.background2DImageOpacity', value: 0.0, easing: 'linear' },
        { id: 'im2', time: 4, property: 'environment.background2DImageOpacity', value: 0.8, easing: 'linear' },
      ],
      2,
    );
    expect(kfBg.environment.background2DOpacity).toBeCloseTo(0.6, 5);
    expect(kfBg.environment.background2DImageOpacity).toBeCloseTo(0.4, 5);
  });

  it('computes dynamic 2D black-window crop dimensions and clamps drag/resize crop boxes', () => {
    // 1. Dynamic black-window pixel dimensions adapt to both viewport size and keyHeight2D
    const winDefault = compute2DBlackWindowDimensions(1000, 600, 1.0);
    // At keyHeight2D = 1.0, keys take 1.7/10 = 17%, so black window takes 83% -> 498px
    expect(winDefault.widthPx).toBe(1000);
    expect(winDefault.heightPx).toBe(498);
    expect(winDefault.aspect).toBeCloseTo(1000 / 498, 4);

    const winTallKeys = compute2DBlackWindowDimensions(1000, 600, 2.0);
    // At keyHeight2D = 2.0, keys take 3.4/10 = 34%, so black window takes 66% -> 396px
    expect(winTallKeys.widthPx).toBe(1000);
    expect(winTallKeys.heightPx).toBe(396);
    expect(winTallKeys.aspect).toBeCloseTo(1000 / 396, 4);
    expect(winTallKeys.aspect).toBeGreaterThan(winDefault.aspect);

    const winShortKeys = compute2DBlackWindowDimensions(1080, 1920, 0.5);
    // At keyHeight2D = 0.5, keys take 0.85/10 = 8.5%, so black window takes 91.5% -> 1757px
    expect(winShortKeys.widthPx).toBe(1080);
    expect(winShortKeys.heightPx).toBe(Math.round(1920 * 0.915));
    expect(winShortKeys.aspect).toBeCloseTo(1080 / (1920 * 0.915), 4);

    // 2. Default crop rect matches exact aspect of the dynamic black window
    const tallImgCrop = computeDefault2DCropRect(1200, 1800, winDefault.aspect);
    expect(tallImgCrop.width).toBe(1200);
    expect(tallImgCrop.width / tallImgCrop.height).toBeCloseTo(winDefault.aspect, 5);
    expect(tallImgCrop.x).toBe(0);
    expect(tallImgCrop.y).toBeCloseTo((1800 - tallImgCrop.height) * 0.5, 5);

    const ultraWideCrop = computeDefault2DCropRect(3000, 900, winDefault.aspect);
    expect(ultraWideCrop.height).toBe(900);
    expect(ultraWideCrop.width / ultraWideCrop.height).toBeCloseTo(winDefault.aspect, 5);
    expect(ultraWideCrop.y).toBe(0);
    expect(ultraWideCrop.x).toBeCloseTo((3000 - ultraWideCrop.width) * 0.5, 5);

    // 3. Moving crop box clamps within source image bounds
    const movedUp = moveCropRect(tallImgCrop, -50, -5000, 1200, 1800);
    expect(movedUp.x).toBe(0);
    expect(movedUp.y).toBe(0);
    const movedDown = moveCropRect(tallImgCrop, 50, 5000, 1200, 1800);
    expect(movedDown.y + movedDown.height).toBeCloseTo(1800, 5);

    // 4. Resizing with locked black-window aspect maintains exact aspect and bounds
    const shrunk = resizeCropRect(
      tallImgCrop,
      'se',
      -400,
      -200,
      1200,
      1800,
      winDefault.aspect,
    );
    expect(shrunk.width).toBeLessThan(tallImgCrop.width);
    expect(shrunk.width / shrunk.height).toBeCloseTo(winDefault.aspect, 4);
    expect(shrunk.x + shrunk.width).toBeLessThanOrEqual(1200);
    expect(shrunk.y + shrunk.height).toBeLessThanOrEqual(1800);

    const edgeResized = resizeCropRect(shrunk, 'e', 200, 0, 1200, 1800, winDefault.aspect);
    expect(edgeResized.width / edgeResized.height).toBeCloseTo(winDefault.aspect, 4);

    // 5. Freeform resize works independently when aspect lock is off
    const freeform = resizeCropRect(shrunk, 'se', 100, 10, 1200, 1800, null);
    expect(freeform.width).toBeCloseTo(shrunk.width + 100, 5);
    expect(freeform.height).toBeCloseTo(shrunk.height + 10, 5);
  });
});

describe('MIDI-to-Audio Faithful Expression & Multi-Format Encoding', () => {
  function buildSmfWithExpression(): ArrayBuffer {
    // 120 BPM, PPQ = 480 => 1 beat (480 ticks) = 0.5s
    const trackEvents = [
      // t=0: Tempo 120 BPM (500,000 us/beat = 0x07A120)
      0x00, 0xff, 0x51, 0x03, 0x07, 0xa1, 0x20,
      // t=0: CC 7 (Volume = 100 -> ~0.7874)
      0x00, 0xb0, 7, 100,
      // t=0: CC 11 (Expression = 127 -> 1.0)
      0x00, 0xb0, 11, 127,
      // t=0: CC 67 (Soft pedal ON = 127 -> 1.0)
      0x00, 0xb0, 67, 127,
      // t=0: C4 (60) Note On vel=25 (delicate piano)
      0x00, 0x90, 60, 25,
      // delta 240 (t=0.25s): CC 66 (Sostenuto ON = 127) while C4 is still held
      0x81, 0x70, 0xb0, 66, 127,
      // delta 120 (t=0.375s): C4 Note Off (caught by Sostenuto!)
      0x78, 0x80, 60, 0,
      // delta 120 (t=0.5s): CC 67 Soft pedal OFF (0), E4 (64) Note On vel=110
      0x78, 0xb0, 67, 0,
      0x00, 0x90, 64, 110,
      // delta 0: CC 64 Sustain half-pedal (48 / 127 ~= 0.378)
      0x00, 0xb0, 64, 48,
      // delta 240 (t=0.75s): E4 Note Off (in half-pedal zone)
      0x81, 0x70, 0x80, 64, 0,
      // delta 240 (t=1.0s): CC 11 Expression swell down (64), CC 64 off (0)
      0x81, 0x70, 0xb0, 11, 64,
      0x00, 0xb0, 64, 0,
      // delta 480 (t=1.5s): CC 66 Sostenuto OFF (0)
      0x83, 0x60, 0xb0, 66, 0,
      // End of track
      0x00, 0xff, 0x2f, 0x00,
    ];
    const header = [
      0x4d, 0x54, 0x68, 0x64, // MThd
      0x00, 0x00, 0x00, 0x06, // len 6
      0x00, 0x00, // format 0
      0x00, 0x01, // 1 track
      0x01, 0xe0, // 480 ppq
    ];
    const len = trackEvents.length;
    const trackHeader = [
      0x4d, 0x54, 0x72, 0x6b, // MTrk
      (len >>> 24) & 0xff,
      (len >>> 16) & 0xff,
      (len >>> 8) & 0xff,
      len & 0xff,
    ];
    return new Uint8Array([...header, ...trackHeader, ...trackEvents]).buffer;
  }

  it('parses CC 64, CC 66 sostenuto, CC 67 soft pedal, CC 7 volume, CC 11 expression, and resolves performance audio', () => {
    const parsed = parseMidiArrayBuffer(buildSmfWithExpression(), 'expressive.mid');
    expect(parsed.tracks).toHaveLength(1);
    const track = parsed.tracks[0]!;

    expect(track.sustainEvents).toHaveLength(2);
    expect(track.controlEvents?.map((e) => e.number)).toEqual([7, 11, 67, 66, 64, 67, 11, 64, 66]);

    const summary = summarizeMidiPerformance(parsed);
    expect(summary.totalNotes).toBe(2);
    expect(summary.sustainEventsCount).toBe(2);
    expect(summary.hasHalfPedal).toBe(true);
    expect(summary.sostenutoEventsCount).toBe(2);
    expect(summary.softPedalEventsCount).toBe(2);
    expect(summary.volumeEventsCount).toBe(1);
    expect(summary.expressionEventsCount).toBe(2);
    expect(summary.minVelocity).toBeCloseTo(25 / 127, 2);
    expect(summary.maxVelocity).toBeCloseTo(110 / 127, 2);

    const audioNotes = resolveSustainedAudioNotes(parsed, {
      sustainMode: 'midi',
      sustainAmount: 0.65,
    });
    expect(audioNotes).toHaveLength(2);

    // C4 (0..0.375) caught by Sostenuto [0.25..1.5] -> rings until 1.5s, with soft pedal active!
    expect(audioNotes[0]!.midi).toBe(60);
    expect(audioNotes[0]!.softPedal).toBe(1);
    expect(audioNotes[0]!.audioDuration).toBeCloseTo(1.5, 2);

    // E4 (0.5..0.75) released in half-pedal zone -> partial damper brush releaseScale > 1
    expect(audioNotes[1]!.midi).toBe(64);
    expect(audioNotes[1]!.softPedal).toBeUndefined();
    expect(audioNotes[1]!.pedalReleaseScale).toBeGreaterThan(1.4);

    // CC 7 * CC 11 gain automation curve reflects initial volume and t=1.0 expression drop
    const gainCurve = buildTrackGainAutomation(track, parsed.tracks);
    expect(gainCurve.length).toBeGreaterThanOrEqual(2);
    expect(gainCurve[0]!.gain).toBeCloseTo(100 / 127, 2);
    expect(gainCurve[gainCurve.length - 1]!.gain).toBeCloseTo((100 / 127) * (64 / 127), 2);

    // Acoustic end time includes natural damper/reverb decay tail past final note
    const acousticEnd = computeMidiAcousticEndTime(parsed, {
      sustainMode: 'midi',
      noteReleaseSec: 0.4,
      reverbWet: 0.25,
    });
    expect(acousticEnd).toBeGreaterThan(parsed.duration);
  });

  it('validates AudioExportSettingsSchema and encodes Lossless FLAC, WAV, MP3, M4A, and AAC', async () => {
    const parsedSettings = AudioExportSettingsSchema.parse({
      formats: ['flac', 'wav', 'mp3', 'm4a', 'aac'],
      sampleRate: 48000,
      bitDepth: 24,
      bitrateKbps: 320,
    });
    expect(parsedSettings.formats).toHaveLength(5);
    expect(AUDIO_EXPORT_FORMATS.map((f) => f.format)).toEqual([
      'flac',
      'wav',
      'mp3',
      'm4a',
      'aac',
      'ogg',
    ]);

    const sampleRate = 48000;
    const frames = 9600; // 0.2s stereo
    const left = new Float32Array(frames);
    const right = new Float32Array(frames);
    for (let i = 0; i < frames; i++) {
      const val = Math.sin((2 * Math.PI * 440 * i) / sampleRate) * 0.35;
      left[i] = val;
      right[i] = val * 0.9;
    }

    const [flac, wav, mp3, m4a, aac] = await Promise.all([
      encodePcmChannelsToAudioArtifact([left, right], sampleRate, 'flac', {
        title: 'Test Piano',
        bitDepth: 24,
      }),
      encodePcmChannelsToAudioArtifact([left, right], sampleRate, 'wav', {
        title: 'Test Piano',
        bitDepth: 24,
      }),
      encodePcmChannelsToAudioArtifact([left, right], sampleRate, 'mp3', {
        title: 'Test Piano',
        bitrateKbps: 320,
      }),
      encodePcmChannelsToAudioArtifact([left, right], sampleRate, 'm4a', {
        title: 'Test Piano',
        bitrateKbps: 256,
      }),
      encodePcmChannelsToAudioArtifact([left, right], sampleRate, 'aac', {
        title: 'Test Piano',
        bitrateKbps: 256,
      }),
    ]);

    expect(flac.lossless).toBe(true);
    expect(flac.fileName).toBe('test-piano.flac');
    expect(String.fromCharCode(...flac.bytes.slice(0, 4))).toBe('fLaC');

    expect(wav.lossless).toBe(true);
    expect(wav.fileName).toBe('test-piano.wav');
    expect(String.fromCharCode(...wav.bytes.slice(0, 4))).toBe('RIFF');
    expect(String.fromCharCode(...wav.bytes.slice(8, 12))).toBe('WAVE');

    expect(mp3.lossless).toBe(false);
    expect(mp3.fileName).toBe('test-piano.mp3');
    expect(mp3.sizeBytes).toBeGreaterThan(2000);

    expect(m4a.fileName).toBe('test-piano.m4a');
    expect(String.fromCharCode(...m4a.bytes.slice(4, 8))).toBe('ftyp');

    expect(aac.fileName).toBe('test-piano.aac');
    // ADTS syncword 0xFFF
    expect(aac.bytes[0]).toBe(0xff);
    expect((aac.bytes[1]! & 0xf0)).toBe(0xf0);
  }, 20000);

  it('computes 2D black-key outline dimensions that keep crisp borders across aspects and key heights', () => {
    const layout88 = getPianoLayoutForCount(88);
    const layout61 = getPianoLayoutForCount(61);
    const blackKey88 = layout88.keys.find((k) => k.isBlack)!;

    // Desktop 16:9 (1280x720)
    const desktop = compute2DBlackKeyOutlineMetrics(
      blackKey88.width,
      layout88.totalWidth,
      16 / 9,
      1,
      720,
    );
    expect(desktop.outlineWidth).toBeGreaterThan(desktop.innerWidth);
    expect(desktop.outlineHeight).toBeGreaterThan(0.62);
    expect(desktop.outlineHeight).toBeLessThanOrEqual(1);
    expect(desktop.outlineCenterY + desktop.outlineHeight * 0.5).toBeCloseTo(1, 6);

    // Portrait 9:16 (720x1280): side border stays >= 1.25px in world/screen space
    const portrait = compute2DBlackKeyOutlineMetrics(
      blackKey88.width,
      layout88.totalWidth,
      9 / 16,
      1,
      1280,
    );
    const portraitWorldW = 10 * (9 / 16);
    const portraitScaleX = portraitWorldW / layout88.totalWidth;
    const portraitBorderPx = (portrait.borderLocalX * portraitScaleX / portraitWorldW) * 720;
    expect(portraitBorderPx).toBeGreaterThanOrEqual(1.249);

    // Tall vs short keyHeight2D scales bottom border inversely so world thickness stays consistent
    const tallKeys = compute2DBlackKeyOutlineMetrics(
      blackKey88.width,
      layout61.totalWidth,
      16 / 9,
      2.2,
      720,
    );
    const shortKeys = compute2DBlackKeyOutlineMetrics(
      blackKey88.width,
      layout61.totalWidth,
      16 / 9,
      0.5,
      720,
    );
    expect(tallKeys.borderLocalY).toBeLessThan(shortKeys.borderLocalY);
    expect(shortKeys.outlineHeight).toBeLessThanOrEqual(1);
  });

  it('synthesizes rich, click-free stereo studio woodblock metronome hits with round-robin variation', () => {
    const sr = 48000;
    const downbeat0 = synthesizeMetronomeHit(sr, true, 0);
    const downbeat1 = synthesizeMetronomeHit(sr, true, 1);
    const regular0 = synthesizeMetronomeHit(sr, false, 0);

    const expectedLen = Math.round(sr * METRONOME_BUFFER_DURATION_SEC);
    expect(downbeat0.left.length).toBe(expectedLen);
    expect(downbeat0.right.length).toBe(expectedLen);
    expect(regular0.left.length).toBe(expectedLen);

    const analyze = (l: Float32Array, r: Float32Array) => {
      let peak = 0;
      let earlyEnergy = 0;
      let tailEnergy = 0;
      let lrDiff = 0;
      const earlyEnd = Math.round(sr * 0.035);
      const tailStart = l.length - Math.round(sr * 0.015);
      for (let i = 0; i < l.length; i++) {
        const lv = l[i]!;
        const rv = r[i]!;
        expect(Number.isFinite(lv)).toBe(true);
        expect(Number.isFinite(rv)).toBe(true);
        peak = Math.max(peak, Math.abs(lv), Math.abs(rv));
        lrDiff += Math.abs(lv - rv);
        const e = 0.5 * (lv * lv + rv * rv);
        if (i < earlyEnd) earlyEnergy += e;
        if (i >= tailStart) tailEnergy += e;
      }
      return {
        peak,
        earlyRms: Math.sqrt(earlyEnergy / earlyEnd),
        tailRms: Math.sqrt(tailEnergy / (l.length - tailStart)),
        lrMeanDiff: lrDiff / l.length,
      };
    };

    const dbStats = analyze(downbeat0.left, downbeat0.right);
    const regStats = analyze(regular0.left, regular0.right);

    // Calibrated headroom and clear downbeat > regular beat accent
    expect(dbStats.peak).toBeGreaterThan(0.75);
    expect(dbStats.peak).toBeLessThan(0.97);
    expect(regStats.peak).toBeGreaterThan(0.45);
    expect(regStats.peak).toBeLessThan(dbStats.peak * 0.8);

    // Clean decay into studio air with zero-clamped end sample
    expect(dbStats.tailRms).toBeLessThan(dbStats.earlyRms * 0.05);
    expect(regStats.tailRms).toBeLessThan(regStats.earlyRms * 0.05);
    expect(downbeat0.left[expectedLen - 1]).toBe(0);
    expect(downbeat0.right[expectedLen - 1]).toBe(0);

    // Stereo room early reflections create non-zero L/R spatial ambience
    expect(dbStats.lrMeanDiff).toBeGreaterThan(0.001);
    expect(regStats.lrMeanDiff).toBeGreaterThan(0.0005);

    // Round-robin variants introduce subtle organic variation
    let variantDiff = 0;
    for (let i = 0; i < expectedLen; i++) {
      variantDiff += Math.abs(downbeat0.left[i]! - downbeat1.left[i]!);
    }
    expect(variantDiff / expectedLen).toBeGreaterThan(0.0005);

    // AudioBuffer bank construction populates downbeat and regular-beat variants
    const mockBuffers: Array<{ channels: Float32Array[]; length: number; sampleRate: number }> = [];
    const mockCtx = {
      sampleRate: 44100,
      createBuffer: (channels: number, length: number, sampleRate: number) => {
        const chData = Array.from({ length: channels }, () => new Float32Array(length));
        const buf = {
          channels: chData,
          length,
          sampleRate,
          getChannelData: (idx: number) => chData[idx]!,
        };
        mockBuffers.push(buf);
        return buf;
      },
    } as unknown as AudioContext;

    const bank = buildMetronomeAudioBufferBank(mockCtx);
    expect(bank.sampleRate).toBe(44100);
    expect(bank.downbeats).toHaveLength(METRONOME_VARIANTS_PER_BEAT);
    expect(bank.regularBeats).toHaveLength(METRONOME_VARIANTS_PER_BEAT);
    expect(mockBuffers).toHaveLength(METRONOME_VARIANTS_PER_BEAT * 2);
  });
});

describe('Export Progress, Accurate ETA & Rendering Optimizations', () => {
  it('starts strictly at 0%, redistributes skipped stage weights, and tracks exact stage timings', () => {
    const tracker = new ExportPipelineTracker(
      [
        { id: 'init', label: 'Initialize', weight: 10 },
        { id: 'samples', label: 'Samples', weight: 20 },
        { id: 'render', label: 'Render', weight: 60 },
        { id: 'finalize', label: 'Finalize', weight: 10 },
      ],
      1000,
    );

    tracker.skipStage('samples', 'Skipped');
    tracker.startStage('init', 'Starting...', 1000);
    const snap0 = tracker.snapshot(1000);
    expect(snap0.percent).toBe(0);
    expect(snap0.elapsedMs).toBe(0);
    expect(snap0.estimatedRemainingSec).toBeNull();

    tracker.completeStage('init', 'Ready', 1200);
    tracker.startStage('render', 'Frame 0/100', 1200);
    tracker.updateStage('render', 0.5, {
      detail: 'Frame 50/100',
      estimatedRemainingSec: 5,
      etaScope: 'overall',
      atMs: 3200,
    });
    const snapMid = tracker.snapshot(3200);
    // Active weights: 10 + 60 + 10 = 80; completed = 10 + 30 = 40 -> 50%
    expect(snapMid.percent).toBe(50);
    expect(snapMid.estimatedRemainingSec).toBe(5);
    expect(snapMid.etaScope).toBe('overall');

    // Progress must never regress even if a caller passes a lower stage progress
    tracker.updateStage('render', 0.25, { atMs: 3300 });
    expect(tracker.snapshot(3300).percent).toBeGreaterThanOrEqual(50);

    tracker.completeStage('render', 'Done', 5200);
    tracker.startStage('finalize', 'Writing MP4...', 5200);
    tracker.completeStage('finalize', 'Saved', 5500);
    const snapDone = tracker.completeAll('Export complete.', 5500);
    expect(snapDone.percent).toBe(100);

    const summary = tracker.buildSummary(5500);
    expect(summary.totalDurationMs).toBe(4500);
    expect(summary.stages.find((s) => s.id === 'init')?.durationMs).toBe(200);
    expect(summary.stages.find((s) => s.id === 'samples')?.status).toBe('skipped');
    expect(summary.stages.find((s) => s.id === 'render')?.durationMs).toBe(4000);
    expect(summary.stages.find((s) => s.id === 'finalize')?.durationMs).toBe(300);
  });

  it('returns null ETA until warm-up completes and estimates steady linear throughput accurately', () => {
    const est = new StageEtaEstimator({
      startMs: 0,
      minElapsedMs: 800,
      minUnits: 10,
      minFraction: 0.05,
    });

    expect(est.update(5, 100, 300)).toBeNull();
    expect(est.update(9, 100, 750)).toBeNull();

    const eta1 = est.update(20, 100, 1000);
    expect(eta1).not.toBeNull();
    expect(eta1!).toBeGreaterThan(3.2);
    expect(eta1!).toBeLessThan(4.8);

    const eta2 = est.update(50, 100, 2500);
    expect(eta2).not.toBeNull();
    expect(eta2!).toBeGreaterThan(2.0);
    expect(eta2!).toBeLessThan(3.5);

    expect(est.update(100, 100, 5000)).toBe(0);
    expect(formatTimingMs(450)).toBe('450ms');
    expect(formatTimingMs(12400)).toBe('12.4s');
    expect(formatTimingMs(92000)).toBe('1m 32s');
    expect(formatEtaSeconds(14.2)).toBe('~15s');
    expect(formatEtaSeconds(125)).toBe('~2m 05s');
  });

  it('caches fast deterministic room reverb impulse responses', () => {
    const ir1 = getCachedRoomReverbIr(48000, 1.25, 0.015);
    const ir2 = getCachedRoomReverbIr(48000, 1.25, 0.015);
    expect(ir1).toBe(ir2);
    expect(ir1.left.length).toBeGreaterThan(48000);
    expect(ir1.left[0]).toBe(0);
    expect(ir1.right[100]).toBe(0);
    let earlyEnergy = 0;
    let lateEnergy = 0;
    const pre = Math.round(48000 * 0.015);
    for (let i = 0; i < 2000; i++) {
      earlyEnergy += ir1.left[pre + i]! ** 2;
      lateEnergy += ir1.left[ir1.left.length - 1 - i]! ** 2;
    }
    expect(earlyEnergy).toBeGreaterThan(lateEnergy * 100);
  });

  it('evaluates compiled keyframes identically to evaluateKeyframesAtTime', () => {
    const kfs: Keyframe[] = [
      { id: 'k1', time: 0, property: 'camera.fov', value: 42, easing: 'linear' },
      { id: 'k2', time: 6, property: 'camera.fov', value: 66, easing: 'ease-in-out' },
      { id: 'k3', time: 0, property: 'camera.position', value: [0, 8, 12], easing: 'linear' },
      { id: 'k4', time: 4, property: 'camera.position', value: [6, 10, 14], easing: 'ease-out' },
      { id: 'k5', time: 1, property: 'lighting.keyLightIntensity', value: 1.0, easing: 'linear' },
      { id: 'k6', time: 5, property: 'lighting.keyLightIntensity', value: 2.6, easing: 'ease-in' },
      { id: 'k7', time: 0, property: 'piano.keyHeight2D', value: 0.8, easing: 'linear' },
      { id: 'k8', time: 6, property: 'piano.keyHeight2D', value: 1.6, easing: 'linear' },
      { id: 'k9', time: 0, property: 'environment.background2DOpacity', value: 0.2, easing: 'linear' },
      { id: 'k10', time: 6, property: 'environment.background2DOpacity', value: 0.9, easing: 'linear' },
    ];

    const compiled = createCompiledKeyframeEvaluator(DEFAULT_SCENE_CONFIG, kfs);
    expect(compiled.hasKeyframes).toBe(true);
    expect(compiled.hasCameraKeyframes).toBe(true);

    for (const t of [0, 0.5, 1.25, 2.75, 4.0, 5.5, 6.0, 8.0, 2.0]) {
      const ref = evaluateKeyframesAtTime(DEFAULT_SCENE_CONFIG, kfs, t);
      const fast = compiled.evaluate(t);
      expect(fast.camera.fov).toBeCloseTo(ref.camera.fov, 6);
      expect(fast.camera.position[0]).toBeCloseTo(ref.camera.position[0], 6);
      expect(fast.camera.position[1]).toBeCloseTo(ref.camera.position[1], 6);
      expect(fast.camera.position[2]).toBeCloseTo(ref.camera.position[2], 6);
      expect(fast.lighting.keyLightIntensity).toBeCloseTo(ref.lighting.keyLightIntensity, 6);
      expect(fast.piano.keyHeight2D).toBeCloseTo(ref.piano.keyHeight2D, 6);
      expect(fast.environment.background2DOpacity).toBeCloseTo(
        ref.environment.background2DOpacity,
        6,
      );
    }
  });

  it('encodes fast 16-bit, 24-bit, and 32-bit float WAV files accurately with chunk progress', async () => {
    const sr = 48000;
    const frames = 12000;
    const left = new Float32Array(frames);
    const right = new Float32Array(frames);
    for (let i = 0; i < frames; i++) {
      left[i] = Math.sin((2 * Math.PI * 440 * i) / sr) * 0.5;
      right[i] = Math.cos((2 * Math.PI * 660 * i) / sr) * 0.4;
    }

    for (const bitDepth of [16, 24, 32] as const) {
      let chunkCalls = 0;
      const art = await encodePcmChannelsToAudioArtifact([left, right], sr, 'wav', {
        title: `Fast Wav ${bitDepth}`,
        bitDepth,
        onChunkProgress: () => {
          chunkCalls++;
        },
      });

      expect(chunkCalls).toBeGreaterThan(0);
      expect(art.format).toBe('wav');
      expect(String.fromCharCode(...art.bytes.slice(0, 4))).toBe('RIFF');
      expect(String.fromCharCode(...art.bytes.slice(8, 12))).toBe('WAVE');

      const decoded = decodeSalamanderWavPcm(
        art.bytes.buffer.slice(art.bytes.byteOffset, art.bytes.byteOffset + art.bytes.byteLength),
      );
      expect(decoded).not.toBeNull();
      expect(decoded!.length).toBe(frames);
      expect(decoded!.sampleRate).toBe(sr);
      expect(decoded!.channels[0]![500]).toBeCloseTo(left[500]!, bitDepth === 16 ? 3 : 5);
      expect(decoded!.channels[1]![500]).toBeCloseTo(right[500]!, bitDepth === 16 ? 3 : 5);
    }
  });

  it('renders Salamander offline audio directly with monotonic 0..100% progress, full stage timings, and cancellation', async () => {
    const rawWav = readFileSync(
      resolve(process.cwd(), 'apps/web/public/samples/salamander/48khz24bit/C4v8.wav'),
    );
    const decodedC4 = decodeSalamanderWavPcm(
      rawWav.buffer.slice(rawWav.byteOffset, rawWav.byteOffset + rawWav.byteLength),
    );
    expect(decodedC4).not.toBeNull();
    putCachedSalamanderDecodedPcm('48khz24bit/C4v8.wav', decodedC4!);

    const demoBytes = buildDemoMidiBytes('demo-midnight-nocturne');
    const midi = parseMidiArrayBuffer(demoBytes.buffer.slice(0) as ArrayBuffer, 'nocturne.mid');

    const events: AudioConversionProgressEvent[] = [];
    const settings: AudioExportSettings = {
      formats: ['wav'],
      sampleRate: 48000,
      bitDepth: 24,
      bitrateKbps: 320,
      faithfulMidiMode: true,
      includeDecayTail: false,
      normalizePeak: true,
      preventClipping: true,
      startTime: 0,
      endTime: 3,
    };

    const result = await convertMidiToAudioFormats(
      midi,
      { ...DEFAULT_SCENE_CONFIG.audio, preset: 'salamander', reverbWet: 0 },
      settings,
      {
        title: 'Nocturne Fast Test',
        onProgress: (ev) => events.push(ev),
      },
    );

    expect(events.length).toBeGreaterThanOrEqual(5);
    expect(events[0]!.percent).toBe(0);
    expect(events[events.length - 1]!.percent).toBe(100);
    for (let i = 1; i < events.length; i++) {
      expect(events[i]!.percent).toBeGreaterThanOrEqual(events[i - 1]!.percent);
    }

    expect(result.artifacts).toHaveLength(1);
    expect(result.artifacts[0]!.sizeBytes).toBeGreaterThan(100_000);
    expect(result.peakDb).toBeGreaterThan(-40);
    expect(result.peakDb).toBeLessThanOrEqual(0);
    expect(result.timings.totalDurationMs).toBeGreaterThan(0);
    expect(result.timings.stages.length).toBeGreaterThanOrEqual(5);

    const abortCtrl = new AbortController();
    abortCtrl.abort();
    await expect(
      renderMidiMasterAudio(
        midi,
        { ...DEFAULT_SCENE_CONFIG.audio, preset: 'salamander', reverbWet: 0 },
        0,
        3,
        48000,
        { signal: abortCtrl.signal },
      ),
    ).rejects.toMatchObject({ name: 'AbortError' });
  });
});

describe('Platform Dynamic Color Theme & Engineering Blogs', () => {
  it('sanitizes platform color themes and derives complete CSS variable maps for all presets', () => {
    expect(PLATFORM_THEME_COLOR_FIELDS).toHaveLength(11);
    expect(PLATFORM_THEME_PRESETS).toHaveLength(20);
    expect(PLATFORM_THEME_PRESETS.some((p) => p.id === 'emerald-synth')).toBe(false);
    expect(PLATFORM_THEME_PRESETS.some((p) => p.id === 'oceanic-cobalt')).toBe(false);

    expect(normalizePlatformHex('8b5cf6', '#000000')).toBe('#8B5CF6');
    expect(normalizePlatformHex('#abc', '#000000')).toBe('#AABBCC');
    expect(normalizePlatformHex('not-a-color', '#8B5CF6')).toBe('#8B5CF6');

    const sanitized = sanitizePlatformThemeColors({
      primary: '#f43f5e',
      secondary: 'invalid',
      background: '#000',
    });
    expect(sanitized.primary).toBe('#F43F5E');
    expect(sanitized.secondary).toBe(DEFAULT_PLATFORM_THEME_COLORS.secondary);
    expect(sanitized.background).toBe('#000000');

    for (const preset of PLATFORM_THEME_PRESETS) {
      const vars = derivePlatformThemeCssVars(preset.colors);
      expect(vars['--noteloo-primary']).toBe(preset.colors.primary);
      expect(vars['--noteloo-secondary']).toBe(preset.colors.secondary);
      expect(vars['--noteloo-background']).toBe(preset.colors.background);
      expect(vars['--noteloo-primary-rgb']).toMatch(/^\d+ \d+ \d+$/);
      expect(vars['--noteloo-secondary-rgb']).toMatch(/^\d+ \d+ \d+$/);
      expect(vars['--noteloo-primary-hover']).toMatch(/^#[0-9A-F]{6}$/);
      expect(vars['--noteloo-primary-soft']).toMatch(/^#[0-9A-F]{6}$/);
      expect(vars['--primary']).toMatch(/^\d+ \d+% \d+%$/);
    }

    const crimson = PLATFORM_THEME_PRESETS.find((p) => p.id === 'crimson-studio')!;
    const themedProject = createBlankLocalProject('local-user', crimson.colors);
    expect(themedProject.scene.notes.solidColor).toBe(crimson.colors.primary);
    expect(themedProject.scene.notes.rightHandColor).toBe(crimson.colors.primary);
    expect(themedProject.scene.notes.leftHandColor).toBe(crimson.colors.secondary);
    expect(themedProject.scene.piano.accentGlowColor).toBe(crimson.colors.primary);

    const directThemed = applyPlatformThemeToSceneConfig(structuredClone(DEFAULT_SCENE_CONFIG), {
      primary: '#1DB954',
      secondary: '#2DD4BF',
    });
    expect(directThemed.notes.solidColor).toBe('#1DB954');
    expect(directThemed.notes.rightHandColor).toBe('#1DB954');
    expect(directThemed.notes.leftHandColor).toBe('#2DD4BF');
  });

  it('ships valid plain-English engineering blog posts with existing covers and zero code snippets', () => {
    expect(BLOG_POSTS.length).toBeGreaterThanOrEqual(3);

    const flagship = getBlogPostBySlug('how-we-optimized-browser-video-and-studio-audio-rendering');
    expect(flagship).toBeDefined();
    expect(flagship!.sections.length).toBeGreaterThanOrEqual(6);

    const tags = getAllBlogTagsWithCounts();
    expect(tags.length).toBeGreaterThanOrEqual(4);
    expect(tags.every((t) => t.count >= 1)).toBe(true);

    const slugs = new Set<string>();
    for (const post of BLOG_POSTS) {
      expect(slugs.has(post.slug)).toBe(false);
      slugs.add(post.slug);

      const coverPath = resolve(
        process.cwd(),
        'apps/web/public',
        post.coverImage.replace(/^\/+/, ''),
      );
      expect(existsSync(coverPath)).toBe(true);

      const sectionIds = new Set<string>();
      for (const section of post.sections) {
        expect(sectionIds.has(section.id)).toBe(false);
        sectionIds.add(section.id);

        for (const block of section.blocks) {
          const serialized = JSON.stringify(block);
          // Enforce zero code snippets / fenced code blocks in blog prose
          expect(serialized).not.toContain('```');
        }
      }
    }
  });
});

// Silence unused import lint if needed
void vi;
