import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { PianoAudioEngine, preloadSalamanderSamples } from '@noteloo/audio-engine';
import {
  MidiParseError,
  PRACTICE_KEY_WRONG,
  PracticeSessionEngine,
  WebMidiManager,
  buildMidiIndex,
  buildMidiMetronomeBeats,
  buildPracticePlan,
  checkWebMidiSupport,
  evaluatePedalCueAtTime,
  getMidiBpmAtTime,
  getMidiTimeSignatureAtTime,
  midiToNoteName,
  parseMidiArrayBuffer,
  pick2DPianoKeyAtNormalizedPoint,
  type LiveMidiNoteEvent,
  type MidiDeviceInfo,
  type PedalCueState,
  type PracticeHandFilter,
  type PracticeMode,
  type PracticeStats,
} from '@noteloo/midi-engine';
import {
  DEFAULT_SCENE_CONFIG,
  applyPlatformThemeToSceneConfig,
  type AudioEngineConfig,
  type BackgroundImageFit,
  type FallingNotesConfig,
  type ParsedMidi,
  type PianoKeyCount,
} from '@noteloo/shared';
import { NotelooSceneRenderer, type PracticeOverlayState } from '@noteloo/visual-engine';
import {
  Badge,
  Button,
  Input,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Slider,
  Switch,
  cn,
} from '@noteloo/ui';
import {
  AlertTriangle,
  FolderOpen,
  Gauge,
  Hand,
  Image as ImageIcon,
  Maximize2,
  Minimize2,
  Minus,
  Music,
  Pause,
  Piano,
  Play,
  Plus,
  Repeat,
  RotateCcw,
  SkipForward,
  SlidersHorizontal,
  Upload,
  Usb,
  Volume2,
  VolumeX,
} from 'lucide-react';
import {
  FallingPedalLane,
  PedalCueHud,
  SustainPedalIcon,
  type FallingPedalLaneHandle,
} from '../components/practice/PracticePedalGuide.js';
import {
  PracticeKeyboardOverlay,
  type TargetKeyCallout,
} from '../components/practice/PracticeKeyboardOverlay.js';
import { PracticeSummaryOverlay } from '../components/practice/PracticeSummaryOverlay.js';
import {
  Background2DControls,
  type Background2DPatch,
} from '../components/studio/Background2DControls.js';
import { createApiClient } from '../lib/apiClient.js';
import { useNotelooAuth } from '../lib/authProvider.js';
import { usePlatformTheme } from '../lib/themeProvider.js';
import { notifyToast } from '../lib/toast.js';

// QWERTY piano offsets relative to octave base (default C4 = MIDI 60)
const QWERTY_SEMITONE_OFFSETS: Record<string, number> = {
  a: 0,
  w: 1,
  s: 2,
  e: 3,
  d: 4,
  f: 5,
  t: 6,
  g: 7,
  y: 8,
  h: 9,
  u: 10,
  j: 11,
  k: 12,
  o: 13,
  l: 14,
  p: 15,
  ';': 16,
};

const QUICK_SPEED_PRESETS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2] as const;

function MetronomeIcon({ className }: { className?: string }): React.JSX.Element {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <path d="M5 20h14l-3.5-15h-7L5 20z" />
      <path d="M12 16l5-10" />
      <circle cx="15" cy="10" r="1.3" fill="currentColor" stroke="none" />
      <path d="M8.5 16h7" />
    </svg>
  );
}

function formatTimecode(sec: number): string {
  const safe = Math.max(0, sec);
  const m = Math.floor(safe / 60);
  const s = Math.floor(safe % 60);
  const tenths = Math.floor((safe * 10) % 10);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${tenths}`;
}

const EMPTY_PEDAL_CUE: PedalCueState = {
  hasPedalData: false,
  sustainExpected: false,
  sustainHalfPedal: false,
  sustainLevel: 0,
  softPedalExpected: false,
  sostenutoExpected: false,
  phase: 'none',
  instruction: 'No Pedal Markings',
  activeSegment: null,
  nextSegment: null,
  timeUntilNextChangeSec: null,
  holdProgress: 0,
  visibleSegments: [],
};

const EMPTY_STATS: PracticeStats = {
  correctHits: 0,
  wrongHits: 0,
  missedNotes: 0,
  currentStreak: 0,
  bestStreak: 0,
  completedSteps: 0,
  totalSteps: 0,
  accuracyPct: 100,
  progressPct: 0,
  practiceElapsedSec: 0,
  pedalSamplesTotal: 0,
  pedalSamplesMatched: 0,
  pedalAccuracyPct: null,
};

export function PracticePage(): React.JSX.Element {
  const { isLoaded, isSignedIn, user, getToken } = useNotelooAuth();
  const { colors: themeColors } = usePlatformTheme();
  const api = useMemo(() => createApiClient(getToken), [getToken]);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const stageWrapperRef = useRef<HTMLDivElement>(null);
  const canvasContainerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const rendererRef = useRef<NotelooSceneRenderer | null>(null);
  const pedalLaneRef = useRef<FallingPedalLaneHandle>(null);

  // Seekbar direct DOM refs for zero-overhead 60 FPS progress updates
  const seekTrackRef = useRef<HTMLDivElement>(null);
  const seekFillRef = useRef<HTMLDivElement>(null);
  const seekThumbRef = useRef<HTMLDivElement>(null);
  const timecodeRef = useRef<HTMLSpanElement>(null);

  // Two independent audio engines:
  // 1) midiAudioEngine: plays uploaded MIDI track + tempo-synced metronome (independently muteable!)
  // 2) userAudioEngine: optional browser synth monitor for user's own key presses (toggle off for physical piano speakers)
  const midiAudioEngine = useMemo(() => new PianoAudioEngine(), []);
  const userAudioEngine = useMemo(() => new PianoAudioEngine(), []);
  const midiManager = useMemo(() => new WebMidiManager(), []);
  const sessionEngineRef = useRef<PracticeSessionEngine>(new PracticeSessionEngine());

  // Loaded MIDI & Practice Mode configuration
  const [midi, setMidi] = useState<ParsedMidi | null>(null);
  const [songTitle, setSongTitle] = useState<string>('');
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const [practiceMode, setPracticeMode] = useState<PracticeMode>('wait');
  const [keyCount, setKeyCount] = useState<PianoKeyCount>(88);
  const [handFilter, setHandFilter] = useState<PracticeHandFilter>('both');
  const [isPlaying, setIsPlaying] = useState(false);
  const [showSummary, setShowSummary] = useState(false);

  // Audio, Speed, Tempo, Metronome & Loop state
  const [midiMuted, setMidiMuted] = useState(false);
  const [myPianoSound, setMyPianoSound] = useState(true);
  const [midiVolume, setMidiVolume] = useState(0.85);
  const [userPianoVolume, setUserPianoVolume] = useState(0.95);
  const [audioPreset, setAudioPreset] = useState<AudioEngineConfig['preset']>('salamander');
  const [playbackRate, setPlaybackRate] = useState(1);
  const [metronomeEnabled, setMetronomeEnabled] = useState(false);
  const [loopEnabled, setLoopEnabled] = useState(false);
  const [loopStart, setLoopStart] = useState(0);
  const [loopEnd, setLoopEnd] = useState(0);
  const [tempoPopoverOpen, setTempoPopoverOpen] = useState(false);

  // 2D Visual & Practice preferences (strictly 2D 88-key / 2D 61-key only)
  const [keyHeight2D, setKeyHeight2D] = useState(1.05);
  const [fallSpeed, setFallSpeed] = useState(6.2);
  const [noteColorMode, setNoteColorMode] = useState<FallingNotesConfig['colorMode']>('hand');
  const [showKeyLabels, setShowKeyLabels] = useState(true);
  const [showPedalLane, setShowPedalLane] = useState(true);
  const [requirePedalInWait, setRequirePedalInWait] = useState(false);
  const [qwertyEnabled, setQwertyEnabled] = useState(true);
  const [qwertyOctaveBase, setQwertyOctaveBase] = useState(60); // C4
  const [bg2DColor, setBg2DColor] = useState('#050508');
  const [bg2DOpacity, setBg2DOpacity] = useState(1);
  const [bg2DImageUrl, setBg2DImageUrl] = useState<string | null>(null);
  const [bg2DImageOpacity, setBg2DImageOpacity] = useState(1);
  const [bg2DImageFit, setBg2DImageFit] = useState<BackgroundImageFit>('cover');
  const [viewportSize, setViewportSize] = useState({ width: 1280, height: 720 });
  const [isFullscreen, setIsFullscreen] = useState(false);

  // Web MIDI Device state
  const webMidiSupport = useMemo(() => checkWebMidiSupport(), []);
  const [devices, setDevices] = useState<MidiDeviceInfo[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState('all');
  const [midiConnected, setMidiConnected] = useState(false);
  const [midiError, setMidiError] = useState<string | null>(null);
  const [userSustainDown, setUserSustainDown] = useState(false);

  // Live HUD state (throttled cleanly from RAF loop + immediate on user input)
  const [pedalCue, setPedalCue] = useState<PedalCueState>(EMPTY_PEDAL_CUE);
  const [stats, setStats] = useState<PracticeStats>(EMPTY_STATS);
  const [isWaitingForInput, setIsWaitingForInput] = useState(false);
  const [isWaitingForPedal, setIsWaitingForPedal] = useState(false);
  const [targetKeys, setTargetKeys] = useState<TargetKeyCallout[]>([]);
  const [wrongPitches, setWrongPitches] = useState<number[]>([]);
  const [midiBpmAtPlayhead, setMidiBpmAtPlayhead] = useState(120);
  const [timeSignature, setTimeSignature] = useState<[number, number]>([4, 4]);

  // Derived MIDI indexes & Practice plan
  const practicePlan = useMemo(
    () => buildPracticePlan(midi, { keyCount, handFilter }),
    [midi, keyCount, handFilter],
  );
  const midiIndex = useMemo(
    () =>
      midi
        ? buildMidiIndex(midi, {
            sustainMode: 'auto',
            sustainAmount: 0.65,
          })
        : null,
    [midi],
  );
  const audioNoteById = useMemo(() => {
    const map = new Map<string, (NonNullable<typeof midiIndex>['audioNotes'])[number]>();
    if (midiIndex) {
      for (const n of midiIndex.audioNotes) map.set(n.id, n);
    }
    return map;
  }, [midiIndex]);
  const metronomeBeats = useMemo(
    () => buildMidiMetronomeBeats(midi, practicePlan.endTime),
    [midi, practicePlan.endTime],
  );

  // Optional saved Studio Projects selector (same convenience as MIDI to Audio page)
  const projectsQuery = useQuery({
    queryKey: ['projects', user?.id ?? 'anon'],
    queryFn: api.listProjects,
    enabled: isLoaded && isSignedIn && Boolean(user?.id),
  });
  const projectsWithMidi = useMemo(
    () => (projectsQuery.data ?? []).filter((p) => p.noteCount > 0),
    [projectsQuery.data],
  );

  // Audio configs for both engines
  const midiAudioConfig = useMemo<AudioEngineConfig>(
    () => ({
      ...DEFAULT_SCENE_CONFIG.audio,
      preset: audioPreset,
      masterVolume: midiVolume,
      playbackRate,
      sustainMode: 'auto',
    }),
    [audioPreset, midiVolume, playbackRate],
  );
  const userAudioConfig = useMemo<AudioEngineConfig>(
    () => ({
      ...DEFAULT_SCENE_CONFIG.audio,
      preset: audioPreset,
      masterVolume: userPianoVolume,
      playbackRate: 1,
      sustainMode: 'midi',
    }),
    [audioPreset, userPianoVolume],
  );

  // Stable refs read inside 60 FPS RAF loop & MIDI callbacks
  const practiceModeRef = useRef(practiceMode);
  practiceModeRef.current = practiceMode;
  const keyCountRef = useRef(keyCount);
  keyCountRef.current = keyCount;
  const keyHeight2DRef = useRef(keyHeight2D);
  keyHeight2DRef.current = keyHeight2D;
  const fallSpeedRef = useRef(fallSpeed);
  fallSpeedRef.current = fallSpeed;
  const handFilterRef = useRef(handFilter);
  handFilterRef.current = handFilter;
  const playbackRateRef = useRef(playbackRate);
  playbackRateRef.current = playbackRate;
  const midiMutedRef = useRef(midiMuted);
  midiMutedRef.current = midiMuted;
  const myPianoSoundRef = useRef(myPianoSound);
  myPianoSoundRef.current = myPianoSound;
  const midiRef = useRef(midi);
  midiRef.current = midi;
  const practicePlanRef = useRef(practicePlan);
  practicePlanRef.current = practicePlan;
  const midiIndexRef = useRef(midiIndex);
  midiIndexRef.current = midiIndex;
  const audioNoteByIdRef = useRef(audioNoteById);
  audioNoteByIdRef.current = audioNoteById;
  const midiAudioConfigRef = useRef(midiAudioConfig);
  midiAudioConfigRef.current = midiAudioConfig;
  const userAudioConfigRef = useRef(userAudioConfig);
  userAudioConfigRef.current = userAudioConfig;
  const qwertyEnabledRef = useRef(qwertyEnabled);
  qwertyEnabledRef.current = qwertyEnabled;
  const qwertyOctaveBaseRef = useRef(qwertyOctaveBase);
  qwertyOctaveBaseRef.current = qwertyOctaveBase;
  const isPlayingRef = useRef(isPlaying);
  isPlayingRef.current = isPlaying;

  // Zero-allocation practice overlay buffer shared with NotelooSceneRenderer
  const practiceKeyStatesRef = useRef<Uint8Array>(new Uint8Array(88));
  const practiceOverlayRef = useRef<PracticeOverlayState>({
    keyStates: practiceKeyStatesRef.current,
    hitNoteIds: sessionEngineRef.current.hitNoteIds,
    waitingNoteIds: sessionEngineRef.current.waitingNoteIds,
    overrideKeyHighlights: true,
    isWaitingForInput: false,
    practiceHand: 'both',
  });

  // Pointer drag state for direct clicking/glissando on 2D piano keys
  const activePointerMidiRef = useRef<Map<number, number>>(new Map());
  const physicallyHeldRef = useRef<Set<number>>(new Set());
  const isScrubbingSeekRef = useRef(false);

  const syncSeekbarDom = useCallback((songSec: number, totalSec: number) => {
    const safeTotal = Math.max(0.01, totalSec);
    const pct = Math.min(100, Math.max(0, (songSec / safeTotal) * 100));
    if (seekFillRef.current) {
      seekFillRef.current.style.width = `${pct}%`;
    }
    if (seekThumbRef.current) {
      seekThumbRef.current.style.left = `${pct}%`;
    }
    if (timecodeRef.current) {
      timecodeRef.current.textContent = formatTimecode(songSec);
    }
  }, []);

  const syncHudSnapshot = useCallback((nowSec: number) => {
    const engine = sessionEngineRef.current;
    const plan = practicePlanRef.current;
    const songTime = engine.getSongTime();

    const cue = evaluatePedalCueAtTime(plan.pedalTimeline, songTime);
    setPedalCue(cue);
    setStats(engine.getStats());
    setIsWaitingForInput(engine.getIsWaitingForInput());
    setIsWaitingForPedal(engine.getIsWaitingForPedal());

    // Build target key callouts in Wait Mode
    if (engine.getMode() === 'wait' && !engine.getIsCompleted()) {
      const step = engine.getCurrentStep();
      if (step && (engine.getIsWaitingForInput() || step.time - songTime <= 0.14)) {
        const matched = engine.getMatchedPitchesInCurrentStep();
        setTargetKeys(
          step.requiredPitches.map((p) => ({
            midi: p,
            name: midiToNoteName(p),
            hand: step.pitchHands[p] ?? (p < 60 ? 'left' : 'right'),
            matched: matched.has(p),
          })),
        );
      } else {
        setTargetKeys([]);
      }
    } else {
      setTargetKeys([]);
    }

    // Extract active wrong-key pitches from keyStates buffer
    engine.fillKeyStates(practiceKeyStatesRef.current, nowSec);
    const wrong: number[] = [];
    for (let i = 0; i < 88; i++) {
      if (practiceKeyStatesRef.current[i] === PRACTICE_KEY_WRONG) {
        wrong.push(i + 21);
      }
    }
    setWrongPitches(wrong);

    const nextBpm = getMidiBpmAtTime(midiRef.current, songTime);
    setMidiBpmAtPlayhead((prev) => (Math.abs(prev - nextBpm) > 0.05 ? nextBpm : prev));
    const nextTs = getMidiTimeSignatureAtTime(midiRef.current, songTime);
    setTimeSignature((prev) =>
      prev[0] === nextTs[0] && prev[1] === nextTs[1] ? prev : nextTs,
    );
  }, []);

  // Sync Practice Plan into session engine when MIDI, 88/61 key count, or hand filter changes
  const prevMidiIdRef = useRef<string | null>(null);
  useEffect(() => {
    const engine = sessionEngineRef.current;
    const isNewMidi = (midi?.id ?? null) !== prevMidiIdRef.current;
    prevMidiIdRef.current = midi?.id ?? null;

    engine.loadPlan(practicePlan, { preserveTime: !isNewMidi });
    if (isNewMidi) {
      midiAudioEngine.pausePlayback();
      setIsPlaying(false);
      setShowSummary(false);
      setLoopEnabled(false);
      setLoopStart(0);
      setLoopEnd(practicePlan.endTime);
      syncSeekbarDom(0, practicePlan.endTime);
    }
    practiceOverlayRef.current.practiceHand = handFilter;
    syncHudSnapshot(performance.now() / 1000);
  }, [midi, practicePlan, handFilter, midiAudioEngine, syncSeekbarDom, syncHudSnapshot]);

  // Sync audio engines configuration
  useEffect(() => {
    midiAudioEngine.applyConfig(midiAudioConfig);
  }, [midiAudioEngine, midiAudioConfig]);

  useEffect(() => {
    userAudioEngine.applyConfig(userAudioConfig);
  }, [userAudioEngine, userAudioConfig]);

  useEffect(() => {
    midiAudioEngine.setPlaybackNotesMuted(midiMuted);
  }, [midiAudioEngine, midiMuted]);

  useEffect(() => {
    midiAudioEngine.setMetronomeBeats(metronomeBeats);
  }, [midiAudioEngine, metronomeBeats]);

  useEffect(() => {
    midiAudioEngine.setMetronomeEnabled(metronomeEnabled);
  }, [midiAudioEngine, metronomeEnabled]);

  useEffect(() => {
    sessionEngineRef.current.setRequirePedalInWait(requirePedalInWait);
  }, [requirePedalInWait]);

  useEffect(() => {
    sessionEngineRef.current.setLoopRange(loopEnabled, loopStart, loopEnd);
    midiAudioEngine.setLoopRange(loopEnabled, loopStart, loopEnd);
  }, [loopEnabled, loopStart, loopEnd, midiAudioEngine]);

  // Sync playback rate seamlessly in real time
  const applyPlaybackRate = useCallback(
    (nextRate: number) => {
      const clamped = Math.min(2, Math.max(0.25, Number(nextRate.toFixed(4))));
      setPlaybackRate(clamped);
      playbackRateRef.current = clamped;
      midiAudioEngine.setPlaybackRate(clamped);
    },
    [midiAudioEngine],
  );

  // Build 2D-only Scene Config helper
  const build2DSceneConfig = useCallback(() => {
    const cfg = applyPlatformThemeToSceneConfig(structuredClone(DEFAULT_SCENE_CONFIG), themeColors);
    cfg.camera.projection = '2d';
    cfg.piano.keyCount2D = keyCount;
    cfg.piano.keyHeight2D = keyHeight2D;
    cfg.piano.keyPressGlow2D = true;
    cfg.notes.fallSpeed = fallSpeed;
    cfg.notes.colorMode = noteColorMode;
    cfg.notes.borderWidth = 1.4;
    cfg.notes.borderRadius = 4;
    cfg.notes.whiteKeyBorderRadius = 4;
    cfg.notes.blackKeyBorderRadius = 4;
    cfg.environment.background2DColor = bg2DColor;
    cfg.environment.background2DOpacity = bg2DOpacity;
    cfg.environment.background2DImageUrl = bg2DImageUrl;
    cfg.environment.background2DImageOpacity = bg2DImageOpacity;
    cfg.environment.background2DImageFit = bg2DImageFit;
    return cfg;
  }, [
    keyCount,
    keyHeight2D,
    fallSpeed,
    noteColorMode,
    bg2DColor,
    bg2DOpacity,
    bg2DImageUrl,
    bg2DImageOpacity,
    bg2DImageFit,
    themeColors,
  ]);

  // Mount 2D NotelooSceneRenderer once & run 60 FPS practice simulation loop
  useEffect(() => {
    const canvas = canvasRef.current;
    const container = canvasContainerRef.current;
    if (!canvas || !container) return;

    const renderer = new NotelooSceneRenderer(canvas, build2DSceneConfig(), {
      interactive: false,
    });
    renderer.setLiveNoteMode(false);
    renderer.setPracticeOverlay(practiceOverlayRef.current);
    rendererRef.current = renderer;

    const resizeObserver = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (rect) {
        renderer.resize(rect.width, rect.height);
        setViewportSize({
          width: Math.max(1, Math.round(rect.width)),
          height: Math.max(1, Math.round(rect.height)),
        });
      }
    });
    resizeObserver.observe(container);

    let rafId = 0;
    let lastNow = performance.now();
    let lastHudSyncNow = 0;

    const tick = (nowMs: number) => {
      rafId = requestAnimationFrame(tick);
      const dt = Math.min(0.05, Math.max(0.001, (nowMs - lastNow) / 1000));
      lastNow = nowMs;
      const nowSec = nowMs / 1000;

      const engine = sessionEngineRef.current;
      const plan = practicePlanRef.current;
      const mode = engine.getMode();

      let externalSongTime: number | undefined;
      if (mode === 'play-along' && engine.getIsRunning()) {
        midiAudioEngine.pumpLookahead();
        externalSongTime = midiAudioEngine.getCurrentSongTime();
      }

      const adv = engine.advance(dt, playbackRateRef.current, nowSec, externalSongTime);

      // In Wait Mode, trigger crossed accompaniment-hand notes (and auto-completed early hits if user piano monitor is off)
      if (mode === 'wait' && !midiMutedRef.current) {
        for (const acc of adv.crossedAccompanimentNotes) {
          const playable = audioNoteByIdRef.current.get(acc.id) ?? acc;
          midiAudioEngine.triggerPlayableNote(playable, playbackRateRef.current);
        }
        if (!myPianoSoundRef.current) {
          for (const doneNote of adv.autoCompletedStepNotes) {
            const playable = audioNoteByIdRef.current.get(doneNote.id) ?? doneNote;
            midiAudioEngine.triggerPlayableNote(playable, playbackRateRef.current);
          }
        }
      }

      if (adv.loopWrapped) {
        renderer.resetEffects();
        if (mode === 'play-along' && midiIndexRef.current) {
          midiAudioEngine.seek(adv.songTime, midiIndexRef.current.audioNotes);
        }
      }

      if (adv.justCompletedSong) {
        midiAudioEngine.pausePlayback();
        setIsPlaying(false);
        setShowSummary(true);
        syncHudSnapshot(nowSec);
      }

      // Fill zero-allocation per-key highlights and render 2D frame
      engine.fillKeyStates(practiceKeyStatesRef.current, nowSec);
      practiceOverlayRef.current.isWaitingForInput = engine.getIsWaitingForInput();
      practiceOverlayRef.current.practiceHand = handFilterRef.current;
      renderer.updateAndRender(adv.songTime, dt);

      // Update 60 FPS falling pedal lane canvas & seekbar DOM directly
      pedalLaneRef.current?.drawFrame({
        timeline: plan.pedalTimeline,
        songTime: adv.songTime,
        fallSpeed: fallSpeedRef.current,
        keyHeight2D: keyHeight2DRef.current,
        userSustainDown: engine.getUserSustainDown(),
      });
      if (!isScrubbingSeekRef.current) {
        syncSeekbarDom(adv.songTime, plan.endTime);
      }

      // Throttle React HUD state updates to ~15 Hz for crisp telemetry without frame drops
      if (nowMs - lastHudSyncNow >= 65) {
        lastHudSyncNow = nowMs;
        syncHudSnapshot(nowSec);
      }
    };

    rafId = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(rafId);
      resizeObserver.disconnect();
      renderer.dispose();
      rendererRef.current = null;
    };
  }, []);

  // Re-apply 2D scene config & MIDI when settings or uploaded file change
  useEffect(() => {
    rendererRef.current?.applySceneConfig(build2DSceneConfig());
  }, [build2DSceneConfig]);

  useEffect(() => {
    rendererRef.current?.setMidi(midi);
  }, [midi]);

  // Trigger user key press (from hardware MIDI keyboard, direct 2D canvas click, or QWERTY)
  const triggerUserNoteOn = useCallback(
    async (midiNote: number, velocity: number) => {
      physicallyHeldRef.current.add(midiNote);
      const nowSec = performance.now() / 1000;
      const engine = sessionEngineRef.current;
      const res = engine.handleUserNoteOn(
        midiNote,
        velocity,
        nowSec,
        playbackRateRef.current,
      );

      // Play user's own piano monitor sound if enabled
      if (myPianoSoundRef.current) {
        await userAudioEngine.ensureStarted(userAudioConfigRef.current);
        if (physicallyHeldRef.current.has(midiNote)) {
          userAudioEngine.noteOn(midiNote, velocity);
        }
      } else if (
        engine.getMode() === 'wait' &&
        !midiMutedRef.current &&
        res.matchedNotes.length > 0
      ) {
        // When user piano monitor is off but MIDI sound is ON in Wait Mode, voice matched notes via MIDI engine
        await midiAudioEngine.ensureStarted(midiAudioConfigRef.current);
        for (const n of res.matchedNotes) {
          const playable = audioNoteByIdRef.current.get(n.id) ?? n;
          midiAudioEngine.triggerPlayableNote(playable, playbackRateRef.current);
        }
      }

      syncHudSnapshot(nowSec);
    },
    [midiAudioEngine, userAudioEngine, syncHudSnapshot],
  );

  const triggerUserNoteOff = useCallback(
    (midiNote: number) => {
      physicallyHeldRef.current.delete(midiNote);
      sessionEngineRef.current.handleUserNoteOff(midiNote);
      userAudioEngine.noteOff(midiNote);
    },
    [userAudioEngine],
  );

  const triggerUserSustain = useCallback(
    (down: boolean) => {
      setUserSustainDown(down);
      userAudioEngine.setSustain(down);
      const res = sessionEngineRef.current.handleUserSustain(down);
      if (
        res.stepCompletedNotes.length > 0 &&
        !myPianoSoundRef.current &&
        !midiMutedRef.current
      ) {
        for (const n of res.stepCompletedNotes) {
          const playable = audioNoteByIdRef.current.get(n.id) ?? n;
          midiAudioEngine.triggerPlayableNote(playable, playbackRateRef.current);
        }
      }
      syncHudSnapshot(performance.now() / 1000);
    },
    [midiAudioEngine, userAudioEngine, syncHudSnapshot],
  );

  // Connect Web MIDI lifecycle + dispose audio on unmount
  useEffect(() => {
    preloadSalamanderSamples();
    const unsubDevices = midiManager.onDevicesChanged((list) => {
      setDevices(list);
    });
    const unsubEvents = midiManager.onMidiEvent((ev: LiveMidiNoteEvent) => {
      if (ev.type === 'note-on') {
        void triggerUserNoteOn(ev.midi, ev.velocity);
      } else if (ev.type === 'note-off') {
        triggerUserNoteOff(ev.midi);
      } else if (ev.type === 'sustain') {
        triggerUserSustain(Boolean(ev.sustainDown));
      }
    });

    return () => {
      unsubDevices();
      unsubEvents();
      midiManager.disconnect();
      midiAudioEngine.dispose();
      userAudioEngine.dispose();
    };
  }, [midiManager, midiAudioEngine, userAudioEngine, triggerUserNoteOn, triggerUserNoteOff, triggerUserSustain]);

  const handleConnectMidi = async () => {
    setMidiError(null);
    const res = await midiManager.requestAccess();
    if (!res.ok) {
      setMidiError(res.error);
      setMidiConnected(false);
      return;
    }
    setDevices(res.devices);
    setMidiConnected(true);
    notifyToast('MIDI keyboard ready', {
      description:
        res.devices.length > 0
          ? `${res.devices.length} MIDI input device(s) connected.`
          : 'No hardware keyboards detected yet — plug in USB/Bluetooth MIDI anytime.',
      variant: 'success',
    });
  };

  // Start / Pause / Restart / Seek / Mode Switch transport controls
  const startPractice = useCallback(async () => {
    if (!midiRef.current) return;
    const engine = sessionEngineRef.current;
    setShowSummary(false);

    if (engine.getIsCompleted() || engine.getSongTime() >= practicePlanRef.current.endTime - 1e-3) {
      engine.reset(loopEnabled ? loopStart : 0);
      syncSeekbarDom(engine.getSongTime(), practicePlanRef.current.endTime);
    }

    await midiAudioEngine.ensureStarted(midiAudioConfigRef.current);
    if (myPianoSoundRef.current) {
      void userAudioEngine.ensureStarted(userAudioConfigRef.current);
    }

    engine.start();
    if (engine.getMode() === 'play-along' && midiIndexRef.current) {
      midiAudioEngine.setPlaybackNotesMuted(midiMutedRef.current);
      midiAudioEngine.startPlayback(
        midiIndexRef.current.audioNotes,
        engine.getSongTime(),
        playbackRateRef.current,
      );
    } else {
      midiAudioEngine.pausePlayback();
    }
    setIsPlaying(true);
    syncHudSnapshot(performance.now() / 1000);
  }, [loopEnabled, loopStart, midiAudioEngine, userAudioEngine, syncSeekbarDom, syncHudSnapshot]);

  const pausePractice = useCallback(() => {
    sessionEngineRef.current.pause();
    midiAudioEngine.pausePlayback();
    setIsPlaying(false);
    syncHudSnapshot(performance.now() / 1000);
  }, [midiAudioEngine, syncHudSnapshot]);

  const togglePlayPause = useCallback(() => {
    if (isPlayingRef.current) {
      pausePractice();
    } else {
      void startPractice();
    }
  }, [pausePractice, startPractice]);

  const restartPractice = useCallback(
    async (autoPlay = true) => {
      if (!midiRef.current) return;
      const startSec = loopEnabled ? loopStart : 0;
      midiAudioEngine.pausePlayback();
      sessionEngineRef.current.reset(startSec);
      rendererRef.current?.resetEffects();
      setShowSummary(false);
      syncSeekbarDom(startSec, practicePlanRef.current.endTime);
      syncHudSnapshot(performance.now() / 1000);
      if (autoPlay) {
        await startPractice();
      } else {
        setIsPlaying(false);
      }
    },
    [loopEnabled, loopStart, midiAudioEngine, startPractice, syncSeekbarDom, syncHudSnapshot],
  );

  const seekTo = useCallback(
    (sec: number) => {
      const plan = practicePlanRef.current;
      const clamped = Math.min(plan.endTime, Math.max(0, sec));
      const engine = sessionEngineRef.current;
      engine.seek(clamped);
      setShowSummary(false);
      rendererRef.current?.resetEffects();
      if (engine.getMode() === 'play-along' && midiIndexRef.current) {
        midiAudioEngine.seek(clamped, midiIndexRef.current.audioNotes);
      }
      syncSeekbarDom(clamped, plan.endTime);
      syncHudSnapshot(performance.now() / 1000);
    },
    [midiAudioEngine, syncSeekbarDom, syncHudSnapshot],
  );

  const handleModeChange = useCallback(
    async (nextMode: PracticeMode) => {
      if (nextMode === practiceModeRef.current) return;
      const wasRunning = isPlayingRef.current;
      setPracticeMode(nextMode);
      practiceModeRef.current = nextMode;
      setShowSummary(false);

      const engine = sessionEngineRef.current;
      engine.setMode(nextMode);

      if (wasRunning && midiRef.current) {
        if (nextMode === 'play-along' && midiIndexRef.current) {
          await midiAudioEngine.ensureStarted(midiAudioConfigRef.current);
          midiAudioEngine.setPlaybackNotesMuted(midiMutedRef.current);
          midiAudioEngine.startPlayback(
            midiIndexRef.current.audioNotes,
            engine.getSongTime(),
            playbackRateRef.current,
          );
        } else {
          midiAudioEngine.pausePlayback();
        }
      }
      syncHudSnapshot(performance.now() / 1000);
    },
    [midiAudioEngine, syncHudSnapshot],
  );

  const handleSkipWaitingStep = useCallback(() => {
    const engine = sessionEngineRef.current;
    if (engine.getMode() !== 'wait') return;
    const step = engine.getCurrentStep();
    if (!step) return;
    const nextStep = practicePlanRef.current.steps[step.index + 1];
    const targetSec = nextStep ? nextStep.time : practicePlanRef.current.endTime;
    seekTo(targetSec);
  }, [seekTo]);

  // Global keyboard shortcuts & QWERTY piano fallback
  useEffect(() => {
    const heldQwerty = new Map<string, number>();

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }

      if (e.code === 'Space') {
        e.preventDefault();
        if (!e.repeat) togglePlayPause();
        return;
      }

      if (e.key === 'Shift') {
        if (!e.repeat) triggerUserSustain(true);
        return;
      }

      const lower = e.key.toLowerCase();
      if (lower === 'm' && !e.repeat) {
        e.preventDefault();
        setMidiMuted((prev) => !prev);
        return;
      }
      if (lower === 'r' && !e.repeat && midiRef.current) {
        e.preventDefault();
        void restartPractice(true);
        return;
      }

      if (!qwertyEnabledRef.current) return;

      if (lower === 'z' && !e.repeat) {
        setQwertyOctaveBase((prev) => Math.max(36, prev - 12));
        return;
      }
      if (lower === 'x' && !e.repeat) {
        setQwertyOctaveBase((prev) => Math.min(84, prev + 12));
        return;
      }

      const offset = QWERTY_SEMITONE_OFFSETS[lower];
      if (offset !== undefined && !e.repeat && !heldQwerty.has(lower)) {
        const midiNote = qwertyOctaveBaseRef.current + offset;
        if (midiNote >= 21 && midiNote <= 108) {
          heldQwerty.set(lower, midiNote);
          void triggerUserNoteOn(midiNote, 0.82);
        }
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === 'Shift') {
        triggerUserSustain(false);
        return;
      }
      const lower = e.key.toLowerCase();
      const midiNote = heldQwerty.get(lower);
      if (midiNote !== undefined) {
        heldQwerty.delete(lower);
        triggerUserNoteOff(midiNote);
      }
    };

    const onBlur = () => {
      for (const midiNote of heldQwerty.values()) {
        triggerUserNoteOff(midiNote);
      }
      heldQwerty.clear();
      triggerUserSustain(false);
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    };
  }, [togglePlayPause, restartPractice, triggerUserNoteOn, triggerUserNoteOff, triggerUserSustain]);

  // MIDI file upload & Studio project loader
  const handleMidiFile = async (file: File) => {
    try {
      const buf = await file.arrayBuffer();
      const parsed = parseMidiArrayBuffer(buf, file.name);
      setMidi(parsed);
      setSongTitle(parsed.name || file.name.replace(/\.(mid|midi)$/i, ''));
      setMidiBpmAtPlayhead(parsed.bpm);
      setTimeSignature(parsed.timeSignature);
      notifyToast(`Loaded "${parsed.name}" for practice`, {
        description: `${parsed.totalNotes} notes • ${Math.round(parsed.bpm)} BPM`,
        variant: 'success',
      });
    } catch (err) {
      notifyToast('Invalid MIDI file', {
        description: err instanceof MidiParseError ? err.message : 'Unable to parse MIDI file.',
        variant: 'error',
      });
    }
  };

  const handleLoadProjectMidi = async (projectId: string) => {
    try {
      const proj = await api.getProject(projectId);
      if (!proj.midi) {
        notifyToast('Selected project has no MIDI data', { variant: 'warning' });
        return;
      }
      setMidi(proj.midi);
      setSongTitle(proj.title);
      setMidiBpmAtPlayhead(proj.midi.bpm);
      setTimeSignature(proj.midi.timeSignature);
      notifyToast(`Loaded "${proj.title}" into Practice`, { variant: 'success' });
    } catch (err) {
      notifyToast('Could not load Studio project MIDI', {
        description: err instanceof Error ? err.message : 'Request failed',
        variant: 'error',
      });
    }
  };

  // Direct pointer play on the 2D piano keys canvas
  const pickMidiFromPointerEvent = (e: React.PointerEvent<HTMLDivElement>): number | null => {
    const el = canvasContainerRef.current;
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const nx = (e.clientX - rect.left) / rect.width;
    const ny = (e.clientY - rect.top) / rect.height;
    return pick2DPianoKeyAtNormalizedPoint(nx, ny, keyCountRef.current, keyHeight2DRef.current);
  };

  const handleCanvasPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const hitMidi = pickMidiFromPointerEvent(e);
    if (hitMidi === null) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    activePointerMidiRef.current.set(e.pointerId, hitMidi);
    void triggerUserNoteOn(hitMidi, 0.85);
  };

  const handleCanvasPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const prevMidi = activePointerMidiRef.current.get(e.pointerId);
    if (prevMidi === undefined) return;
    const nextMidi = pickMidiFromPointerEvent(e);
    if (nextMidi === prevMidi) return;
    triggerUserNoteOff(prevMidi);
    if (nextMidi !== null) {
      activePointerMidiRef.current.set(e.pointerId, nextMidi);
      void triggerUserNoteOn(nextMidi, 0.85);
    } else {
      activePointerMidiRef.current.delete(e.pointerId);
    }
  };

  const handleCanvasPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const prevMidi = activePointerMidiRef.current.get(e.pointerId);
    if (prevMidi !== undefined) {
      activePointerMidiRef.current.delete(e.pointerId);
      triggerUserNoteOff(prevMidi);
    }
  };

  // Interactive seekbar scrubbing
  const computeSeekTimeFromClientX = (clientX: number): number => {
    const el = seekTrackRef.current;
    if (!el) return 0;
    const rect = el.getBoundingClientRect();
    const frac = Math.min(1, Math.max(0, (clientX - rect.left) / Math.max(1, rect.width)));
    return frac * practicePlanRef.current.endTime;
  };

  const handleSeekPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!midi) return;
    isScrubbingSeekRef.current = true;
    e.currentTarget.setPointerCapture(e.pointerId);
    seekTo(computeSeekTimeFromClientX(e.clientX));
  };

  const handleSeekPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isScrubbingSeekRef.current) return;
    seekTo(computeSeekTimeFromClientX(e.clientX));
  };

  const handleSeekPointerUp = () => {
    isScrubbingSeekRef.current = false;
  };

  // Fullscreen toggle
  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(document.fullscreenElement === stageWrapperRef.current);
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  const toggleFullscreen = async () => {
    const el = stageWrapperRef.current;
    if (!el) return;
    if (!document.fullscreenElement) {
      await el.requestFullscreen().catch(() => null);
    } else {
      await document.exitFullscreen().catch(() => null);
    }
  };

  const handleBg2DChange = (patch: Background2DPatch) => {
    if (patch.background2DColor !== undefined) setBg2DColor(patch.background2DColor);
    if (patch.background2DOpacity !== undefined) setBg2DOpacity(patch.background2DOpacity);
    if (patch.background2DImageUrl !== undefined) setBg2DImageUrl(patch.background2DImageUrl);
    if (patch.background2DImageOpacity !== undefined)
      setBg2DImageOpacity(patch.background2DImageOpacity);
    if (patch.background2DImageFit !== undefined) setBg2DImageFit(patch.background2DImageFit);
  };

  // Tempo/BPM math
  const effectiveBpm = Math.max(1, Math.round(midiBpmAtPlayhead * playbackRate));
  const minBpm = Math.max(15, Math.round(midiBpmAtPlayhead * 0.25));
  const maxBpm = Math.min(480, Math.round(midiBpmAtPlayhead * 2));
  const [bpmDraft, setBpmDraft] = useState(String(effectiveBpm));
  useEffect(() => {
    setBpmDraft(String(effectiveBpm));
  }, [effectiveBpm]);

  const applyTargetBpm = (targetBpm: number) => {
    const clamped = Math.min(maxBpm, Math.max(minBpm, targetBpm));
    applyPlaybackRate(clamped / Math.max(1, midiBpmAtPlayhead));
  };

  const handleSetLoopA = () => {
    const t = Number(sessionEngineRef.current.getSongTime().toFixed(2));
    const end = loopEnd <= t + 0.5 ? Math.min(practicePlan.endTime, Math.max(t + 4, t + 0.5)) : loopEnd;
    setLoopStart(t);
    setLoopEnd(end);
    setLoopEnabled(true);
    notifyToast('Practice loop A set', {
      description: `${formatTimecode(t)} → ${formatTimecode(end)}`,
      variant: 'info',
    });
  };

  const handleSetLoopB = () => {
    const t = Number(sessionEngineRef.current.getSongTime().toFixed(2));
    const start = loopStart >= t - 0.5 ? Math.max(0, t - 4) : loopStart;
    setLoopStart(start);
    setLoopEnd(t);
    setLoopEnabled(true);
    notifyToast('Practice loop B set', {
      description: `${formatTimecode(start)} → ${formatTimecode(t)}`,
      variant: 'info',
    });
  };

  const portalContainer = isFullscreen ? stageWrapperRef.current ?? undefined : undefined;
  const durationDisplay = formatTimecode(practicePlan.endTime);
  const pedalSegments = practicePlan.pedalTimeline.sustainSegments;

  return (
    <div
      ref={stageWrapperRef}
      onDragOver={(e) => {
        e.preventDefault();
        setIsDraggingFile(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setIsDraggingFile(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        e.stopPropagation();
        setIsDraggingFile(false);
        const file = e.dataTransfer.files?.[0];
        if (file) void handleMidiFile(file);
      }}
      className="flex h-full flex-col overflow-hidden bg-[#09090B] text-[#E4E4E7] noteloo-interactive"
    >
      <input
        ref={fileInputRef}
        type="file"
        accept=".mid,.midi,audio/midi,audio/x-midi"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) void handleMidiFile(file);
          e.target.value = '';
        }}
      />

      {/* Practice Header Bar */}
      <header className="flex flex-col gap-2.5 border-b border-[#292933] bg-[#121216] px-4 py-3">
        {/* Top Row: Page Title (Left) & Song / Stage Utilities (Right) */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0 space-y-0.5">
            <h1 className="font-display text-sm font-semibold tracking-tight text-[#E4E4E7]">
              Piano Practice
            </h1>
            <p className="text-[11px] text-[#A1A1AA]">
              {practiceMode === 'wait'
                ? 'Wait Mode — notes advance only when you press the right keys'
                : 'Play-Along Mode — continuous playback with muteable MIDI & tempo control'}
            </p>
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <Button
              size="sm"
              variant={midi ? 'secondary' : 'default'}
              onClick={() => fileInputRef.current?.click()}
              className="h-8 gap-1.5 text-xs"
            >
              <Upload className="h-3.5 w-3.5" />
              {midi ? 'Change MIDI' : 'Upload MIDI'}
            </Button>

            {/* Practice & 2D Settings Popover */}
            <Popover>
              <PopoverTrigger asChild>
                <Button
                  size="sm"
                  variant="outline"
                  className="h-8 gap-1.5 px-2.5 text-xs"
                  aria-label="Practice Settings"
                >
                  <SlidersHorizontal className="h-3.5 w-3.5 text-[#8B5CF6]" />
                  Settings
                </Button>
              </PopoverTrigger>
              <PopoverContent
                align="end"
                container={portalContainer}
                className="w-80 space-y-3.5 p-4 noteloo-interactive"
              >
                <div>
                  <p className="font-display text-xs font-semibold text-[#E4E4E7]">
                    2D Practice Settings
                  </p>
                  <p className="text-[11px] text-[#A1A1AA]">
                    Customize falling notes, 2D keyboard geometry, pedal rules, and backdrop.
                  </p>
                </div>

                <div className="space-y-2.5">
                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-[#A1A1AA]">Note Fall Speed</span>
                      <span className="font-mono text-[#E4E4E7]">{fallSpeed.toFixed(1)}</span>
                    </div>
                    <Slider
                      aria-label="Note Fall Speed"
                      value={[fallSpeed]}
                      min={3}
                      max={12}
                      step={0.2}
                      onValueChange={([v]) => v !== undefined && setFallSpeed(v)}
                    />
                  </div>

                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-[#A1A1AA]">2D Key Height</span>
                      <span className="font-mono text-[#E4E4E7]">{keyHeight2D.toFixed(2)}x</span>
                    </div>
                    <Slider
                      aria-label="2D Key Height"
                      value={[keyHeight2D]}
                      min={0.5}
                      max={2.2}
                      step={0.05}
                      onValueChange={([v]) => v !== undefined && setKeyHeight2D(v)}
                    />
                  </div>

                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] text-[#A1A1AA]">Note Color Scheme</span>
                    <Select
                      value={noteColorMode}
                      onValueChange={(v) => setNoteColorMode(v as FallingNotesConfig['colorMode'])}
                    >
                      <SelectTrigger className="h-7 w-36 text-xs">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent container={portalContainer}>
                        <SelectItem value="hand">By Hand (L / R)</SelectItem>
                        <SelectItem value="track">By MIDI Track</SelectItem>
                        <SelectItem value="pitch-gradient">Pitch Gradient</SelectItem>
                        <SelectItem value="solid">Single Color</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="flex items-center justify-between border-t border-[#292933] pt-2.5">
                    <div>
                      <p className="text-xs text-[#E4E4E7]">Require Sustain Pedal</p>
                      <p className="text-[10px] text-[#A1A1AA]">
                        In Wait Mode, wait for sustain pedal when MIDI calls for pedal
                      </p>
                    </div>
                    <Switch
                      aria-label="Require Sustain Pedal in Wait Mode"
                      checked={requirePedalInWait}
                      onCheckedChange={setRequirePedalInWait}
                    />
                  </div>

                  <div className="flex items-center justify-between">
                    <span className="text-xs text-[#E4E4E7]">Show Falling Pedal Lane</span>
                    <Switch
                      aria-label="Show Falling Pedal Lane"
                      checked={showPedalLane}
                      onCheckedChange={setShowPedalLane}
                    />
                  </div>

                  <div className="flex items-center justify-between">
                    <span className="text-xs text-[#E4E4E7]">Show Octave Key Labels</span>
                    <Switch
                      aria-label="Show Octave Key Labels"
                      checked={showKeyLabels}
                      onCheckedChange={setShowKeyLabels}
                    />
                  </div>

                  <div className="flex items-center justify-between">
                    <div>
                      <p className="text-xs text-[#E4E4E7]">QWERTY Keyboard Input</p>
                      <p className="text-[10px] text-[#A1A1AA]">
                        A–; plays notes ({midiToNoteName(qwertyOctaveBase)}), Z/X shifts octave,
                        Shift = Pedal
                      </p>
                    </div>
                    <Switch
                      aria-label="Enable QWERTY Piano Input"
                      checked={qwertyEnabled}
                      onCheckedChange={setQwertyEnabled}
                    />
                  </div>
                </div>

                <div className="border-t border-[#292933] pt-3">
                  <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-[#E4E4E7]">
                    <ImageIcon className="h-3.5 w-3.5 text-[#22D3EE]" />
                    2D Backdrop
                  </div>
                  <Background2DControls
                    backgroundColor={bg2DColor}
                    backgroundOpacity={bg2DOpacity}
                    imageUrl={bg2DImageUrl}
                    imageOpacity={bg2DImageOpacity}
                    imageFit={bg2DImageFit}
                    viewportWidth={viewportSize.width}
                    viewportHeight={viewportSize.height}
                    keyHeight2D={keyHeight2D}
                    onChange={handleBg2DChange}
                    portalContainer={portalContainer}
                  />
                </div>
              </PopoverContent>
            </Popover>

            <Button
              size="icon-sm"
              variant="outline"
              className="h-8 w-8"
              onClick={() => void toggleFullscreen()}
              aria-label="Toggle fullscreen practice stage"
              title={isFullscreen ? 'Exit Fullscreen' : 'Fullscreen'}
            >
              {isFullscreen ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
            </Button>
          </div>
        </div>

        {/* Bottom Row: MIDI File Name (Left) & All Practice Controls (Right) */}
        <div className="flex flex-wrap items-center justify-between gap-2.5 border-t border-[#292933]/70 pt-2.5">
          <div className="flex min-w-0 items-center gap-2">
            {midi ? (
              <Badge
                variant="secondary"
                className="inline-flex h-8 max-w-[320px] items-center gap-1.5 px-2.5 font-mono text-xs text-[#22D3EE]"
                title={midi.fileName || songTitle}
              >
                <Music className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">{songTitle}</span>
              </Badge>
            ) : (
              <span className="text-xs text-[#A1A1AA]">No MIDI loaded</span>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2">
            {/* Practice Mode Switcher */}
            <div
              className="flex h-8 items-center rounded-lg border border-[#292933] bg-[#09090B] p-0.5"
              role="group"
              aria-label="Practice Mode"
            >
              <Button
                size="sm"
                variant={practiceMode === 'wait' ? 'default' : 'ghost'}
                className="h-7 px-2.5 text-xs"
                onClick={() => void handleModeChange('wait')}
                title="Notes wait at the hit-line until you press the correct piano keys"
              >
                Wait Mode
              </Button>
              <Button
                size="sm"
                variant={practiceMode === 'play-along' ? 'default' : 'ghost'}
                className="h-7 px-2.5 text-xs"
                onClick={() => void handleModeChange('play-along')}
                title="MIDI plays continuously so you can play along at any speed or mute the MIDI sound"
              >
                Play-Along
              </Button>
            </div>

            {/* Strictly 2D 88-Key & 2D 61-Key Selector */}
            <div
              className="flex h-8 items-center rounded-lg border border-[#292933] bg-[#09090B] p-0.5"
              role="group"
              aria-label="2D Keyboard Size"
            >
              <Button
                size="sm"
                variant={keyCount === 88 ? 'cyan' : 'ghost'}
                className="h-7 px-2.5 text-xs"
                onClick={() => setKeyCount(88)}
              >
                2D (88)
              </Button>
              <Button
                size="sm"
                variant={keyCount === 61 ? 'cyan' : 'ghost'}
                className="h-7 px-2.5 text-xs"
                onClick={() => setKeyCount(61)}
              >
                2D (61)
              </Button>
            </div>

            {/* Hand Filter */}
            <Select
              value={handFilter}
              onValueChange={(v) => setHandFilter(v as PracticeHandFilter)}
            >
              <SelectTrigger aria-label="Practice Hand" className="h-8 w-[128px] text-xs">
                <Hand className="mr-1 h-3.5 w-3.5 text-[#22D3EE]" />
                <SelectValue />
              </SelectTrigger>
              <SelectContent container={portalContainer}>
                <SelectItem value="both">Both Hands</SelectItem>
                <SelectItem value="right">Right Hand</SelectItem>
                <SelectItem value="left">Left Hand</SelectItem>
              </SelectContent>
            </Select>

            {/* Hardware MIDI Device Selector & Connect */}
            {midiConnected && (
              <Select
                value={selectedDeviceId}
                onValueChange={(id) => {
                  setSelectedDeviceId(id);
                  midiManager.selectDevice(id === 'all' ? null : id);
                }}
              >
                <SelectTrigger aria-label="MIDI Input Device" className="h-8 w-44 text-xs">
                  <SelectValue placeholder="All MIDI inputs" />
                </SelectTrigger>
                <SelectContent container={portalContainer}>
                  <SelectItem value="all">All MIDI Devices ({devices.length})</SelectItem>
                  {devices.map((d) => (
                    <SelectItem key={d.id} value={d.id}>
                      {d.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}

            <Button
              size="sm"
              variant={midiConnected ? 'secondary' : 'outline'}
              onClick={() => void handleConnectMidi()}
              className="h-8 gap-1.5 text-xs"
            >
              <Usb className="h-3.5 w-3.5 text-[#22D3EE]" />
              {midiConnected ? `MIDI (${devices.length})` : 'Connect Piano'}
            </Button>
          </div>
        </div>
      </header>

      {/* Web MIDI Compatibility / Permission Notice */}
      {(!webMidiSupport.supported || midiError) && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#F59E0B]/30 bg-[#F59E0B]/10 px-4 py-1.5 text-xs text-[#FCD34D]">
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
            <span>{midiError ?? webMidiSupport.reason}</span>
          </div>
          <Badge variant="secondary" className="text-[10px]">
            Click 2D Keys or Use QWERTY (A–; / Shift = Pedal)
          </Badge>
        </div>
      )}

      {/* Main 2D Practice Viewport (88-Key or 61-Key Only) */}
      <div
        ref={canvasContainerRef}
        onPointerDown={handleCanvasPointerDown}
        onPointerMove={handleCanvasPointerMove}
        onPointerUp={handleCanvasPointerUp}
        onPointerCancel={handleCanvasPointerUp}
        className={cn(
          'relative min-h-0 flex-1 overflow-hidden bg-[#050508]',
          isDraggingFile && 'ring-2 ring-inset ring-[#8B5CF6]',
        )}
      >
        <canvas ref={canvasRef} className="block h-full w-full cursor-pointer" />

        {/* Synchronized 60 FPS Falling Pedal Guide Strip (shown whenever MIDI has pedal data) */}
        <FallingPedalLane
          ref={pedalLaneRef}
          visible={Boolean(midi && showPedalLane && practicePlan.pedalTimeline.hasSustainData)}
          keyHeight2D={keyHeight2D}
        />

        {/* 2D Keyboard Labels + Wait-Mode Target Key Callouts */}
        <PracticeKeyboardOverlay
          keyCount={keyCount}
          keyHeight2D={keyHeight2D}
          showKeyLabels={showKeyLabels}
          targetKeys={midi ? targetKeys : []}
          wrongPitches={wrongPitches}
        />

        {/* Top HUD Overlays when a MIDI is loaded */}
        {midi && (
          <div className="pointer-events-none absolute left-3 right-3 top-3 z-20 flex flex-wrap items-start justify-between gap-2">
            <div
              className="pointer-events-auto flex flex-wrap items-center gap-2"
              style={{
                marginLeft:
                  showPedalLane && practicePlan.pedalTimeline.hasSustainData ? '56px' : undefined,
              }}
            >
              {/* Live Pedal Guidance HUD */}
              <PedalCueHud
                cue={pedalCue}
                userSustainDown={userSustainDown}
                waitingForPedal={isWaitingForPedal}
              />

              {/* Active Wait-Mode Prompt or Playback Status */}
              {practiceMode === 'wait' && isWaitingForInput && targetKeys.length > 0 && (
                <div className="flex items-center gap-2 rounded-lg border border-[#F59E0B]/60 bg-[#121216]/90 px-3 py-1.5 backdrop-blur-md">
                  <span className="text-[11px] font-medium text-[#FCD34D]">
                    {isWaitingForPedal ? 'Hold Pedal' : 'Play Keys:'}
                  </span>
                  <span className="font-mono text-xs font-semibold text-[#E4E4E7]">
                    {targetKeys
                      .filter((t) => !t.matched)
                      .map((t) => t.name)
                      .join(' + ') || 'Done'}
                  </span>
                </div>
              )}

              {!isPlaying && !showSummary && (
                <div className="flex items-center gap-2 rounded-lg border border-[#8B5CF6]/45 bg-[#121216]/90 px-3 py-1.5 text-xs text-[#C4B5FD] backdrop-blur-md">
                  <Play className="h-3.5 w-3.5 fill-current" />
                  Press Play (Space) to practice
                </div>
              )}

              {midiMuted && (
                <Badge
                  variant="secondary"
                  className="border border-[#22D3EE]/40 bg-[#083344]/85 px-2.5 py-1 text-[11px] text-[#67E8F9]"
                >
                  <VolumeX className="mr-1 h-3 w-3" />
                  MIDI Muted — Visual Reference
                </Badge>
              )}

              {keyCount === 61 && practicePlan.outOfRangeNoteCount > 0 && (
                <Badge
                  variant="secondary"
                  className="border border-[#F59E0B]/35 bg-[#121216]/90 px-2 py-1 text-[10px] text-[#FCD34D]"
                  title="Notes outside C2–C7 are automatically skipped in 61-key Wait Mode so you never get stuck."
                >
                  {practicePlan.outOfRangeNoteCount} out-of-range notes skipped (61-key)
                </Badge>
              )}
            </div>

            {/* Live Accuracy, Streak & Progress HUD */}
            <div className="pointer-events-auto flex items-center gap-2 rounded-lg border border-[#292933] bg-[#121216]/85 px-3 py-1.5 font-mono text-[11px] backdrop-blur-md">
              <div className="flex items-center gap-1.5">
                <span className="text-[#A1A1AA]">ACC</span>
                <span className="font-semibold text-[#86EFAC]">{stats.accuracyPct}%</span>
              </div>
              <span className="h-3 w-px bg-[#292933]" aria-hidden="true" />
              <div className="flex items-center gap-1.5">
                <span className="text-[#A1A1AA]">STREAK</span>
                <span className="font-semibold text-[#22D3EE]">{stats.currentStreak}</span>
              </div>
              <span className="h-3 w-px bg-[#292933]" aria-hidden="true" />
              <div className="flex items-center gap-1.5">
                <span className="text-[#A1A1AA]">STEP</span>
                <span className="text-[#E4E4E7]">
                  {stats.completedSteps}/{stats.totalSteps}
                </span>
              </div>
            </div>
          </div>
        )}

        {/* Empty Upload Dropzone (positioned over falling-notes area while 2D piano keys remain playable below!) */}
        {!midi && (
          <div
            className="pointer-events-none absolute inset-x-0 top-0 z-20 flex items-center justify-center p-6"
            style={{ bottom: `${((keyHeight2D * 1.7) / 10) * 100}%` }}
          >
            <div
              className={cn(
                'pointer-events-auto flex w-full max-w-xl flex-col items-center rounded-2xl border-2 border-dashed p-7 text-center backdrop-blur-md transition-colors',
                isDraggingFile
                  ? 'border-[#8B5CF6] bg-[#8B5CF6]/15'
                  : 'border-[#292933] bg-[#121216]/92',
              )}
            >
              <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-xl border border-[#8B5CF6]/40 bg-[#8B5CF6]/15 text-[#C4B5FD]">
                <Music className="h-6 w-6" />
              </div>
              <h2 className="font-display text-lg font-semibold text-[#E4E4E7]">
                Upload a MIDI file to start practicing
              </h2>
              <p className="mt-1 max-w-md text-xs text-[#A1A1AA]">
                Connect your USB/Bluetooth piano and play at your own pace with Wait Mode, live
                pedal cues, or Play-Along mode with muteable MIDI audio and speed control.
              </p>

              <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                <Button onClick={() => fileInputRef.current?.click()} className="gap-2">
                  <Upload className="h-4 w-4" />
                  Choose MIDI File (.mid)
                </Button>

                {projectsWithMidi.length > 0 && (
                  <Select onValueChange={(id) => void handleLoadProjectMidi(id)}>
                    <SelectTrigger className="h-9 w-48 text-xs">
                      <FolderOpen className="mr-1.5 h-3.5 w-3.5 text-[#22D3EE]" />
                      <SelectValue placeholder="From Studio Project..." />
                    </SelectTrigger>
                    <SelectContent container={portalContainer}>
                      {projectsWithMidi.map((p) => (
                        <SelectItem key={p.id} value={p.id}>
                          {p.title} ({p.noteCount} notes)
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              </div>

              <div className="mt-5 flex flex-wrap items-center justify-center gap-1.5">
                <Badge variant="secondary" className="text-[10px]">
                  Wait Mode (Own Pace)
                </Badge>
                <Badge variant="secondary" className="text-[10px]">
                  Play-Along + Mute MIDI
                </Badge>
                <Badge variant="secondary" className="text-[10px]">
                  MIDI Pedal Prompts
                </Badge>
                <Badge variant="secondary" className="text-[10px]">
                  0.25x – 2.0x Tempo
                </Badge>
                <Badge variant="cyan" className="text-[10px]">
                  2D 88 &amp; 61 Keys
                </Badge>
              </div>
              <p className="mt-3 text-[11px] text-[#71717A]">
                Tip: Drag &amp; drop any `.mid` or `.midi` file here — you can already test the 2D
                piano keys below!
              </p>
            </div>
          </div>
        )}

        {/* Drag-and-drop overlay when replacing an already loaded MIDI */}
        {midi && isDraggingFile && (
          <div className="pointer-events-none absolute inset-0 z-30 flex items-center justify-center bg-[#09090B]/75 backdrop-blur-sm">
            <div className="rounded-xl border-2 border-dashed border-[#8B5CF6] bg-[#121216]/95 px-6 py-4 text-center">
              <Upload className="mx-auto mb-2 h-6 w-6 text-[#C4B5FD]" />
              <p className="font-display text-sm font-semibold text-[#E4E4E7]">
                Drop `.mid` / `.midi` file to load into Practice
              </p>
            </div>
          </div>
        )}

        {/* Completion Summary Overlay when song ends */}
        {midi && showSummary && (
          <PracticeSummaryOverlay
            songTitle={songTitle}
            mode={practiceMode}
            playbackRate={playbackRate}
            stats={stats}
            onRestart={() => void restartPractice(true)}
            onSwitchMode={(nextMode) => {
              void handleModeChange(nextMode).then(() => restartPractice(true));
            }}
            onUploadAnother={() => fileInputRef.current?.click()}
            onClose={() => setShowSummary(false)}
          />
        )}
      </div>

      {/* Bottom Practice Transport, Audio Mute, Tempo/Speed & Pedal Deck */}
      <footer className="border-t border-[#292933] bg-[#121216] px-4 py-2.5">
        {/* Row 1: Interactive Seekbar with Pedal Passage Markers & A-B Loop */}
        <div className="mb-2.5 flex items-center gap-3">
          <span
            ref={timecodeRef}
            className="w-14 shrink-0 font-mono text-[11px] font-medium text-[#E4E4E7]"
          >
            00:00.0
          </span>

          <div
            ref={seekTrackRef}
            role="slider"
            aria-label="Practice timeline seekbar"
            aria-valuemin={0}
            aria-valuemax={Number(practicePlan.endTime.toFixed(2))}
            tabIndex={0}
            onPointerDown={handleSeekPointerDown}
            onPointerMove={handleSeekPointerMove}
            onPointerUp={handleSeekPointerUp}
            className={cn(
              'relative flex h-5 flex-1 items-center',
              midi ? 'cursor-pointer' : 'cursor-default opacity-50',
            )}
          >
            <div className="relative h-1.5 w-full overflow-hidden rounded-full bg-[#1C1C23]">
              {/* Subtle sustain-pedal passage markers along the track */}
              {practicePlan.endTime > 0 &&
                pedalSegments.map((seg, idx) => {
                  const leftPct = (seg.start / practicePlan.endTime) * 100;
                  const widthPct = Math.max(
                    0.35,
                    ((seg.end - seg.start) / practicePlan.endTime) * 100,
                  );
                  return (
                    <div
                      key={idx}
                      className="pointer-events-none absolute bottom-0 top-0 bg-[#22D3EE]/30"
                      style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                    />
                  );
                })}

              {/* A-B Loop Range Highlight */}
              {loopEnabled && practicePlan.endTime > 0 && (
                <div
                  className="pointer-events-none absolute bottom-0 top-0 border-x border-[#22D3EE] bg-[#22D3EE]/25"
                  style={{
                    left: `${(loopStart / practicePlan.endTime) * 100}%`,
                    width: `${Math.max(1, ((loopEnd - loopStart) / practicePlan.endTime) * 100)}%`,
                  }}
                />
              )}

              {/* Active progress fill */}
              <div
                ref={seekFillRef}
                className="pointer-events-none absolute bottom-0 left-0 top-0 bg-[#8B5CF6]"
                style={{ width: '0%' }}
              />
            </div>

            {/* Playhead thumb */}
            <div
              ref={seekThumbRef}
              className="pointer-events-none absolute top-1/2 h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-[#E4E4E7] bg-[#8B5CF6] shadow-md"
              style={{ left: '0%' }}
            />
          </div>

          <span className="w-14 shrink-0 text-right font-mono text-[11px] text-[#A1A1AA]">
            {durationDisplay}
          </span>
        </div>

        {/* Row 2: Transport + Mute MIDI + My Piano + Speed/Tempo + Metronome + Loop + Pedal */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          {/* Left: Playback Transport */}
          <div className="flex items-center gap-1.5">
            <Button
              size="sm"
              disabled={!midi}
              onClick={togglePlayPause}
              className="h-8 gap-1.5 px-3 text-xs"
              title="Play / Pause (Space)"
            >
              {isPlaying ? (
                <>
                  <Pause className="h-3.5 w-3.5" />
                  Pause
                </>
              ) : (
                <>
                  <Play className="h-3.5 w-3.5 fill-current" />
                  {stats.progressPct > 0 && !showSummary ? 'Resume' : 'Start Practice'}
                </>
              )}
            </Button>

            <Button
              size="icon-sm"
              variant="secondary"
              disabled={!midi}
              onClick={() => void restartPractice(false)}
              title="Restart from beginning (R)"
              aria-label="Restart practice"
            >
              <RotateCcw className="h-3.5 w-3.5" />
            </Button>

            {practiceMode === 'wait' && (
              <Button
                size="sm"
                variant="ghost"
                disabled={!midi || !isWaitingForInput}
                onClick={handleSkipWaitingStep}
                className="h-8 gap-1 px-2 text-xs text-[#A1A1AA] hover:text-[#E4E4E7]"
                title="Skip current waiting chord/note"
              >
                <SkipForward className="h-3.5 w-3.5" />
                Skip
              </Button>
            )}

            {/* A-B Loop Popover */}
            <Popover>
              <PopoverTrigger asChild>
                <Button
                  size="sm"
                  variant={loopEnabled ? 'cyan' : 'ghost'}
                  disabled={!midi}
                  className="h-8 gap-1 px-2.5 text-xs"
                  title="Loop a tricky passage (A–B Loop)"
                >
                  <Repeat className="h-3.5 w-3.5" />
                  Loop
                </Button>
              </PopoverTrigger>
              <PopoverContent
                align="start"
                container={portalContainer}
                className="w-64 space-y-3 p-3.5 noteloo-interactive"
              >
                <div className="flex items-center justify-between">
                  <span className="font-display text-xs font-semibold text-[#E4E4E7]">
                    Section A–B Loop
                  </span>
                  <Switch
                    aria-label="Enable A-B Loop"
                    checked={loopEnabled}
                    onCheckedChange={(v) => {
                      if (v && loopEnd <= loopStart + 0.2) {
                        setLoopStart(0);
                        setLoopEnd(practicePlan.endTime);
                      }
                      setLoopEnabled(v);
                    }}
                  />
                </div>
                <div className="flex items-center justify-between font-mono text-[11px] text-[#A1A1AA]">
                  <span>A: {formatTimecode(loopStart)}</span>
                  <span>B: {formatTimecode(loopEnd)}</span>
                </div>
                <div className="grid grid-cols-3 gap-1.5">
                  <Button size="sm" variant="secondary" className="h-7 text-xs" onClick={handleSetLoopA}>
                    Set A
                  </Button>
                  <Button size="sm" variant="secondary" className="h-7 text-xs" onClick={handleSetLoopB}>
                    Set B
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-7 text-xs"
                    onClick={() => {
                      setLoopEnabled(false);
                      setLoopStart(0);
                      setLoopEnd(practicePlan.endTime);
                    }}
                  >
                    Clear
                  </Button>
                </div>
              </PopoverContent>
            </Popover>
          </div>

          {/* Center: Prominent Mute MIDI Sound + My Piano Sound + Audio Mix */}
          <div className="flex flex-wrap items-center gap-1.5">
            <Button
              size="sm"
              variant={midiMuted ? 'destructive' : 'secondary'}
              onClick={() => setMidiMuted((prev) => !prev)}
              className={cn(
                'h-8 gap-1.5 px-2.5 text-xs',
                midiMuted && 'border border-[#EF4444]/60',
              )}
              title="Mute uploaded MIDI track so you can practice falling notes silently and hear only your piano (M)"
            >
              {midiMuted ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5 text-[#22D3EE]" />}
              {midiMuted ? 'MIDI Muted' : 'MIDI Sound'}
            </Button>

            <Button
              size="sm"
              variant={myPianoSound ? 'secondary' : 'ghost'}
              onClick={() => setMyPianoSound((prev) => !prev)}
              className="h-8 gap-1.5 border border-[#292933] px-2.5 text-xs"
              title="Play Noteloo's browser piano synth when you press keys. Turn OFF if listening to your digital piano's own speakers."
            >
              <Piano className={cn('h-3.5 w-3.5', myPianoSound ? 'text-[#8B5CF6]' : 'text-[#71717A]')} />
              {myPianoSound ? 'My Piano: On' : 'My Piano: Off'}
            </Button>

            <Popover>
              <PopoverTrigger asChild>
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-8 px-2 text-xs text-[#A1A1AA] hover:text-[#E4E4E7]"
                  title="Audio Sound Preset & Volume Mix"
                >
                  Mix
                </Button>
              </PopoverTrigger>
              <PopoverContent
                align="center"
                container={portalContainer}
                className="w-72 space-y-3 p-3.5 noteloo-interactive"
              >
                <p className="font-display text-xs font-semibold text-[#E4E4E7]">
                  Practice Audio Mix
                </p>
                <div className="space-y-1">
                  <span className="text-[11px] text-[#A1A1AA]">Piano Sound Preset</span>
                  <Select
                    value={audioPreset}
                    onValueChange={(v) => setAudioPreset(v as AudioEngineConfig['preset'])}
                  >
                    <SelectTrigger className="h-8 text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent container={portalContainer}>
                      <SelectItem value="salamander">Salamander Grand</SelectItem>
                      <SelectItem value="reference-grand">Reference Grand</SelectItem>
                      <SelectItem value="rich-grand">Rich Grand</SelectItem>
                      <SelectItem value="concert-grand">Concert Grand</SelectItem>
                      <SelectItem value="electric-rhodes">Electric Rhodes</SelectItem>
                      <SelectItem value="soft-felt">Soft Felt Piano</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="text-[#A1A1AA]">MIDI Backing Volume</span>
                    <span className="font-mono text-[#E4E4E7]">
                      {midiMuted ? 'Muted' : `${Math.round(midiVolume * 100)}%`}
                    </span>
                  </div>
                  <Slider
                    aria-label="MIDI Backing Volume"
                    value={[midiVolume]}
                    min={0}
                    max={1.5}
                    step={0.05}
                    onValueChange={([v]) => v !== undefined && setMidiVolume(v)}
                  />
                </div>
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="text-[#A1A1AA]">My Piano Monitor Volume</span>
                    <span className="font-mono text-[#E4E4E7]">
                      {myPianoSound ? `${Math.round(userPianoVolume * 100)}%` : 'Off'}
                    </span>
                  </div>
                  <Slider
                    aria-label="My Piano Monitor Volume"
                    value={[userPianoVolume]}
                    min={0}
                    max={1.5}
                    step={0.05}
                    onValueChange={([v]) => v !== undefined && setUserPianoVolume(v)}
                  />
                </div>
              </PopoverContent>
            </Popover>
          </div>

          {/* Right: Speed, Tempo (BPM), Metronome & Interactive Sustain Pedal */}
          <div className="flex flex-wrap items-center gap-1.5">
            {/* Tempo BPM Popover */}
            <Popover open={tempoPopoverOpen} onOpenChange={setTempoPopoverOpen}>
              <PopoverTrigger asChild>
                <Button
                  size="sm"
                  variant="outline"
                  className="h-8 gap-1.5 px-2.5 font-mono text-xs"
                  title="Adjust MIDI tempo (BPM) and playback speed"
                >
                  <Gauge className="h-3.5 w-3.5 text-[#22D3EE]" />
                  <span>{effectiveBpm} BPM</span>
                  <span className="text-[#71717A]">
                    · {timeSignature[0]}/{timeSignature[1]}
                  </span>
                </Button>
              </PopoverTrigger>
              <PopoverContent
                align="end"
                container={portalContainer}
                className="w-72 space-y-3 p-3.5 noteloo-interactive"
              >
                <div className="flex items-center justify-between">
                  <span className="font-display text-xs font-semibold text-[#E4E4E7]">
                    Tempo &amp; Speed
                  </span>
                  <span className="font-mono text-[10px] text-[#A1A1AA]">
                    Original {Math.round(midiBpmAtPlayhead)} BPM
                  </span>
                </div>

                <div className="flex items-center gap-1.5">
                  <Button
                    size="icon-sm"
                    variant="secondary"
                    onClick={() => applyTargetBpm(effectiveBpm - 5)}
                    aria-label="Decrease tempo by 5 BPM"
                  >
                    <Minus className="h-3 w-3" />
                  </Button>
                  <Input
                    type="number"
                    min={minBpm}
                    max={maxBpm}
                    value={bpmDraft}
                    aria-label="Practice Tempo BPM"
                    onChange={(e) => {
                      setBpmDraft(e.target.value);
                      const parsed = Number(e.target.value);
                      if (Number.isFinite(parsed) && parsed >= minBpm && parsed <= maxBpm) {
                        applyTargetBpm(parsed);
                      }
                    }}
                    onBlur={() => {
                      const parsed = Number(bpmDraft);
                      if (Number.isFinite(parsed) && parsed > 0) applyTargetBpm(parsed);
                      else setBpmDraft(String(effectiveBpm));
                    }}
                    className="h-7 flex-1 select-text text-center font-mono text-xs"
                  />
                  <Button
                    size="icon-sm"
                    variant="secondary"
                    onClick={() => applyTargetBpm(effectiveBpm + 5)}
                    aria-label="Increase tempo by 5 BPM"
                  >
                    <Plus className="h-3 w-3" />
                  </Button>
                </div>

                <div className="space-y-1">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="text-[#A1A1AA]">Speed Multiplier</span>
                    <span className="font-mono text-[#22D3EE]">
                      {Math.round(playbackRate * 100)}% ({Number(playbackRate.toFixed(2))}x)
                    </span>
                  </div>
                  <Slider
                    aria-label="Practice Speed Slider"
                    value={[playbackRate]}
                    min={0.25}
                    max={2}
                    step={0.05}
                    onValueChange={([v]) => v !== undefined && applyPlaybackRate(v)}
                  />
                </div>

                <div className="flex flex-wrap gap-1">
                  {QUICK_SPEED_PRESETS.map((rate) => (
                    <Button
                      key={rate}
                      size="sm"
                      variant={Math.abs(playbackRate - rate) < 0.01 ? 'default' : 'secondary'}
                      className="h-6 px-2 font-mono text-[10px]"
                      onClick={() => applyPlaybackRate(rate)}
                    >
                      {rate}x
                    </Button>
                  ))}
                </div>

                <div className="flex justify-end">
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-6 gap-1 px-2 text-[10px]"
                    disabled={Math.abs(playbackRate - 1) <= 0.005}
                    onClick={() => applyPlaybackRate(1)}
                  >
                    <RotateCcw className="h-2.5 w-2.5" />
                    Reset to 1.0x
                  </Button>
                </div>
              </PopoverContent>
            </Popover>

            {/* Quick Speed Dropdown right on the bar */}
            <Select
              value={
                QUICK_SPEED_PRESETS.some((r) => Math.abs(r - playbackRate) < 0.005)
                  ? String(
                      QUICK_SPEED_PRESETS.find((r) => Math.abs(r - playbackRate) < 0.005) ?? 1,
                    )
                  : 'custom'
              }
              onValueChange={(v) => {
                if (v !== 'custom') applyPlaybackRate(Number(v));
              }}
            >
              <SelectTrigger aria-label="Practice Speed" className="h-8 w-[76px] font-mono text-xs">
                <span>{Number(playbackRate.toFixed(2))}x</span>
              </SelectTrigger>
              <SelectContent container={portalContainer}>
                {QUICK_SPEED_PRESETS.map((rate) => (
                  <SelectItem key={rate} value={String(rate)}>
                    {rate === 1 ? '1.0x (100%)' : `${rate}x (${Math.round(rate * 100)}%)`}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>

            {/* Tempo-Synced Metronome (works in Play-Along even when MIDI sound is muted!) */}
            <Button
              size="sm"
              variant={metronomeEnabled ? 'cyan' : 'ghost'}
              className="h-8 gap-1.5 border border-[#292933] px-2.5 text-xs"
              disabled={practiceMode === 'wait'}
              onClick={() => {
                void midiAudioEngine.ensureStarted(midiAudioConfigRef.current);
                setMetronomeEnabled((prev) => !prev);
              }}
              title={
                practiceMode === 'wait'
                  ? 'Metronome is available in Play-Along Mode'
                  : 'Toggle tempo-synced studio metronome (stays audible even when MIDI sound is muted)'
              }
            >
              <MetronomeIcon className="h-3.5 w-3.5" />
              Metronome
            </Button>

            {/* Holdable Virtual Sustain Pedal Button (also mirrors hardware CC 64 pedal!) */}
            <Button
              size="sm"
              variant={userSustainDown ? 'cyan' : 'outline'}
              onPointerDown={() => triggerUserSustain(true)}
              onPointerUp={() => triggerUserSustain(false)}
              onPointerLeave={() => userSustainDown && triggerUserSustain(false)}
              className="h-8 gap-1.5 px-2.5 text-xs"
              title="Hold mouse, press Shift, or step on your piano's sustain pedal (CC 64)"
            >
              <SustainPedalIcon down={userSustainDown} className="h-3.5 w-3.5" />
              {userSustainDown ? 'Pedal Down' : 'Pedal'}
            </Button>
          </div>
        </div>
      </footer>
    </div>
  );
}
