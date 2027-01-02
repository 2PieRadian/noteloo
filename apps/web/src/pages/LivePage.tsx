import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { PianoAudioEngine } from '@noteloo/audio-engine';
import { useStudioStore } from '@noteloo/editor-core';
import {
  midiToNoteName,
  type LiveMidiNoteEvent,
} from '@noteloo/midi-engine';
import {
  DEFAULT_SCENE_CONFIG,
  applyPlatformThemeToSceneConfig,
  type AudioEngineConfig,
  type BackgroundImageFit,
  type LiveRecording,
  type MidiControlEvent,
  type MidiNote,
  type ParsedMidi,
  type PianoModelType,
} from '@noteloo/shared';
import { NotelooSceneRenderer } from '@noteloo/visual-engine';
import {
  Badge,
  Button,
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
  Tabs,
  TabsList,
  TabsTrigger,
} from '@noteloo/ui';
import {
  AlertTriangle,
  Disc3,
  Image as ImageIcon,
  Radio,
  Usb,
} from 'lucide-react';
import { LiveRecordingTransport } from '../components/live/LiveRecordingTransport.js';
import { LiveSavedRecordingsTab } from '../components/live/LiveSavedRecordingsTab.js';
import {
  LiveStageTelemetry,
  type LiveStageTelemetryHandle,
} from '../components/live/LiveStageTelemetry.js';
import {
  LiveVirtualKeyboardStrip,
  type LiveVirtualKeyboardStripHandle,
} from '../components/live/LiveVirtualKeyboardStrip.js';
import { Background2DControls, type Background2DPatch } from '../components/studio/Background2DControls.js';
import { useSharedWebMidi } from '../hooks/useSharedWebMidi.js';
import { createApiClient } from '../lib/apiClient.js';
import { useNotelooAuth } from '../lib/authProvider.js';
import {
  LIVE_RECORDINGS_QUERY_KEY,
  deleteLiveRecordingOptimistic,
  renameLiveRecordingOptimistic,
  saveLiveRecordingOptimistic,
} from '../lib/liveRecordingsOptimistic.js';
import { createStudioProjectHandoff } from '../lib/studioHandoff.js';
import { usePlatformTheme } from '../lib/themeProvider.js';
import { notifyToast } from '../lib/toast.js';

// QWERTY keyboard mapping centered on C4 (MIDI 60)
const QWERTY_TO_MIDI: Record<string, number> = {
  a: 60,
  w: 61,
  s: 62,
  e: 63,
  d: 64,
  f: 65,
  t: 66,
  g: 67,
  y: 68,
  h: 69,
  u: 70,
  j: 71,
  k: 72,
  o: 73,
  l: 74,
  p: 75,
  ';': 76,
};

export function LivePage(): React.JSX.Element {
  const { user, getToken } = useNotelooAuth();
  const { colors: themeColors } = usePlatformTheme();
  const api = useMemo(() => createApiClient(getToken), [getToken]);
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const activeTab: 'stage' | 'recordings' =
    searchParams.get('tab') === 'recordings' ? 'recordings' : 'stage';
  const activeTabRef = useRef(activeTab);
  activeTabRef.current = activeTab;

  const setActiveTab = (tab: 'stage' | 'recordings') => {
    setSearchParams(tab === 'recordings' ? { tab: 'recordings' } : {}, { replace: true });
  };

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const rendererRef = useRef<NotelooSceneRenderer | null>(null);
  const telemetryRef = useRef<LiveStageTelemetryHandle>(null);
  const keyboardStripRef = useRef<LiveVirtualKeyboardStripHandle>(null);
  const audioEngine = useMemo(() => new PianoAudioEngine(), []);
  const liveVelocitiesRef = useRef(new Float32Array(88));
  const physicallyHeldRef = useRef<Set<number>>(new Set());
  const sustainActiveRef = useRef(false);

  const [pianoModel, setPianoModel] = useState<PianoModelType>('concert-grand');
  const [liveViewMode, setLiveViewMode] = useState<'3d' | '2d-88' | '2d-61'>('3d');
  const [keyHeight2D, setKeyHeight2D] = useState(1);
  const [bg2DColor, setBg2DColor] = useState(DEFAULT_SCENE_CONFIG.environment.background2DColor);
  const [bg2DOpacity, setBg2DOpacity] = useState(DEFAULT_SCENE_CONFIG.environment.background2DOpacity);
  const [bg2DImageUrl, setBg2DImageUrl] = useState<string | null>(
    DEFAULT_SCENE_CONFIG.environment.background2DImageUrl,
  );
  const [bg2DImageOpacity, setBg2DImageOpacity] = useState(
    DEFAULT_SCENE_CONFIG.environment.background2DImageOpacity,
  );
  const [bg2DImageFit, setBg2DImageFit] = useState<BackgroundImageFit>(
    DEFAULT_SCENE_CONFIG.environment.background2DImageFit,
  );
  const [liveViewportSize, setLiveViewportSize] = useState({ width: 1280, height: 720 });
  const [highlightKeys3D, setHighlightKeys3D] = useState(false);
  const [highlightKeys2D, setHighlightKeys2D] = useState(true);
  const [audioPreset, setAudioPreset] = useState<AudioEngineConfig['preset']>(
    DEFAULT_SCENE_CONFIG.audio.preset,
  );
  const [noteRelease, setNoteRelease] = useState(DEFAULT_SCENE_CONFIG.audio.noteRelease);
  const [sustainLocked, setSustainLocked] = useState(false);
  const liveAudioConfig = useMemo(
    () => ({
      ...DEFAULT_SCENE_CONFIG.audio,
      preset: audioPreset,
      noteRelease,
      sustainMode: sustainLocked ? ('always' as const) : DEFAULT_SCENE_CONFIG.audio.sustainMode,
    }),
    [audioPreset, noteRelease, sustainLocked],
  );
  const liveAudioConfigRef = useRef(liveAudioConfig);
  liveAudioConfigRef.current = liveAudioConfig;

  // Recording live performance to MIDI
  const [isRecording, setIsRecording] = useState(false);
  const [recordingElapsedSec, setRecordingElapsedSec] = useState(0);
  const [recordedNoteCount, setRecordedNoteCount] = useState(0);
  const isRecordingRef = useRef(false);
  const recordStartPerfRef = useRef(0);
  const openRecordedNotesRef = useRef<Map<number, { startSec: number; velocity: number }>>(
    new Map(),
  );
  const finishedNotesRef = useRef<MidiNote[]>([]);
  const recordedSustainEventsRef = useRef<MidiControlEvent[]>([]);
  isRecordingRef.current = isRecording;

  const recordingsQuery = useQuery({
    queryKey: LIVE_RECORDINGS_QUERY_KEY,
    queryFn: api.listLiveRecordings,
  });

  const renameRecordingMutation = useMutation({
    mutationFn: ({ id, title }: { id: string; title: string }) =>
      renameLiveRecordingOptimistic({
        queryClient,
        id,
        title,
        updateRecording: api.updateLiveRecording,
      }),
    onSuccess: () => {
      notifyToast('Recording renamed', { variant: 'success' });
    },
    onError: (err) => {
      notifyToast('Could not rename recording', {
        description: err instanceof Error ? err.message : 'Server error',
        variant: 'error',
      });
    },
  });

  const deleteRecordingMutation = useMutation({
    mutationFn: (id: string) =>
      deleteLiveRecordingOptimistic({
        queryClient,
        id,
        deleteRecording: api.deleteLiveRecording,
      }),
    onSuccess: () => {
      notifyToast('Recording deleted', { variant: 'success' });
    },
    onError: (err) => {
      notifyToast('Could not delete recording', {
        description: err instanceof Error ? err.message : 'Server error',
        variant: 'error',
      });
    },
  });

  useEffect(() => {
    if (!isRecording) return;
    const timer = window.setInterval(() => {
      setRecordingElapsedSec((performance.now() - recordStartPerfRef.current) / 1000);
      setRecordedNoteCount(
        finishedNotesRef.current.length + openRecordedNotesRef.current.size,
      );
    }, 200);
    return () => window.clearInterval(timer);
  }, [isRecording]);

  const closeRecordedNote = useCallback((midi: number, endSec: number) => {
    const open = openRecordedNotesRef.current.get(midi);
    if (!open) return;
    const duration = Math.max(0.03, endSec - open.startSec);
    finishedNotesRef.current.push({
      id: `live-${finishedNotesRef.current.length}`,
      midi,
      name: midiToNoteName(midi),
      time: Number(open.startSec.toFixed(4)),
      duration: Number(duration.toFixed(4)),
      velocity: open.velocity,
      ticks: Math.round(open.startSec * 960),
      durationTicks: Math.max(10, Math.round(duration * 960)),
      trackIndex: 0,
      channel: 0,
      hand: midi < 60 ? 'left' : 'right',
    });
    openRecordedNotesRef.current.delete(midi);
  }, []);

  const triggerNoteOn = useCallback(
    (midi: number, velocity: number) => {
      physicallyHeldRef.current.add(midi);
      const idx = midi - 21;
      if (idx >= 0 && idx < 88) {
        liveVelocitiesRef.current[idx] = velocity;
      }
      if (activeTabRef.current === 'stage') {
        rendererRef.current?.pushLiveNoteOn(midi, velocity);
      }
      telemetryRef.current?.syncActiveNotes(liveVelocitiesRef.current);
      keyboardStripRef.current?.setKeyActive(midi, true);

      if (isRecordingRef.current) {
        const t = (performance.now() - recordStartPerfRef.current) / 1000;
        openRecordedNotesRef.current.set(midi, { startSec: Math.max(0, t), velocity });
      }

      if (audioEngine.isInitialized()) {
        audioEngine.noteOn(midi, velocity);
      } else {
        void audioEngine.ensureStarted(liveAudioConfigRef.current).then((ok) => {
          if (ok && physicallyHeldRef.current.has(midi)) {
            audioEngine.noteOn(midi, velocity);
          }
        });
      }
    },
    [audioEngine],
  );

  const triggerNoteOff = useCallback(
    (midi: number) => {
      physicallyHeldRef.current.delete(midi);
      const idx = midi - 21;
      if (idx >= 0 && idx < 88) {
        liveVelocitiesRef.current[idx] = 0;
      }
      rendererRef.current?.pushLiveNoteOff(midi);
      audioEngine.noteOff(midi);
      telemetryRef.current?.syncActiveNotes(liveVelocitiesRef.current);
      keyboardStripRef.current?.setKeyActive(midi, false);

      if (isRecordingRef.current) {
        const endSec = (performance.now() - recordStartPerfRef.current) / 1000;
        closeRecordedNote(midi, endSec);
      }
    },
    [audioEngine, closeRecordedNote],
  );

  const applyLiveSustain = useCallback(
    (down: boolean, velocity = down ? 1 : 0) => {
      sustainActiveRef.current = down;
      telemetryRef.current?.setSustainActive(down);
      audioEngine.setSustain(down);
      if (isRecordingRef.current) {
        const t = Math.max(0, (performance.now() - recordStartPerfRef.current) / 1000);
        recordedSustainEventsRef.current.push({
          time: Number(t.toFixed(4)),
          number: 64,
          value: Number(velocity.toFixed(3)),
          name: 'sustain',
        });
      }
    },
    [audioEngine],
  );

  const handleMidiEvent = useCallback(
    (ev: LiveMidiNoteEvent) => {
      if (ev.type === 'note-on') {
        triggerNoteOn(ev.midi, ev.velocity);
      } else if (ev.type === 'note-off') {
        triggerNoteOff(ev.midi);
      } else if (ev.type === 'sustain') {
        applyLiveSustain(Boolean(ev.sustainDown), ev.velocity);
      }
    },
    [triggerNoteOn, triggerNoteOff, applyLiveSustain],
  );

  const {
    support,
    connected,
    devices,
    selectedDeviceId,
    midiError,
    connect: connectSharedMidi,
    selectDevice: selectSharedMidiDevice,
  } = useSharedWebMidi({ onMidiEvent: handleMidiEvent });

  const handleBg2DChange = (patch: Background2DPatch) => {
    if (patch.background2DColor !== undefined) setBg2DColor(patch.background2DColor);
    if (patch.background2DOpacity !== undefined) setBg2DOpacity(patch.background2DOpacity);
    if (patch.background2DImageUrl !== undefined) setBg2DImageUrl(patch.background2DImageUrl);
    if (patch.background2DImageOpacity !== undefined) setBg2DImageOpacity(patch.background2DImageOpacity);
    if (patch.background2DImageFit !== undefined) setBg2DImageFit(patch.background2DImageFit);
  };

  // Mount live visualizer (upward-rising notes from keys to top)
  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    const sceneCfg = applyPlatformThemeToSceneConfig(structuredClone(DEFAULT_SCENE_CONFIG), themeColors);
    sceneCfg.piano.model = pianoModel;
    sceneCfg.camera.projection = liveViewMode === '3d' ? 'perspective' : '2d';
    sceneCfg.piano.keyCount2D = liveViewMode === '2d-61' ? 61 : 88;
    sceneCfg.piano.keyHeight2D = keyHeight2D;
    sceneCfg.piano.keyPressGlow = highlightKeys3D;
    sceneCfg.piano.keyPressGlow2D = highlightKeys2D;
    sceneCfg.environment.background2DColor = bg2DColor;
    sceneCfg.environment.background2DOpacity = bg2DOpacity;
    sceneCfg.environment.background2DImageUrl = bg2DImageUrl;
    sceneCfg.environment.background2DImageOpacity = bg2DImageOpacity;
    sceneCfg.environment.background2DImageFit = bg2DImageFit;
    const renderer = new NotelooSceneRenderer(canvas, sceneCfg, { interactive: true });
    renderer.setLiveNoteMode(true);
    rendererRef.current = renderer;

    const resizeObs = new ResizeObserver((entries) => {
      const r = entries[0]?.contentRect;
      if (r) {
        renderer.resize(r.width, r.height);
        setLiveViewportSize({
          width: Math.max(1, Math.round(r.width)),
          height: Math.max(1, Math.round(r.height)),
        });
      }
    });
    resizeObs.observe(container);

    let rafId = 0;
    let lastNow = performance.now();
    const tick = (now: number) => {
      rafId = requestAnimationFrame(tick);
      const dt = Math.min(0.05, Math.max(0.001, (now - lastNow) / 1000));
      lastNow = now;
      if (activeTabRef.current === 'stage') {
        renderer.updateAndRender(0, dt, liveVelocitiesRef.current);
      }
    };
    rafId = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(rafId);
      resizeObs.disconnect();
      renderer.dispose();
      rendererRef.current = null;
    };
  }, []);

  useEffect(() => {
    const renderer = rendererRef.current;
    if (!renderer) return;
    const sceneCfg = applyPlatformThemeToSceneConfig(structuredClone(DEFAULT_SCENE_CONFIG), themeColors);
    sceneCfg.piano.model = pianoModel;
    sceneCfg.camera.projection = liveViewMode === '3d' ? 'perspective' : '2d';
    sceneCfg.piano.keyCount2D = liveViewMode === '2d-61' ? 61 : 88;
    sceneCfg.piano.keyHeight2D = keyHeight2D;
    sceneCfg.piano.keyPressGlow = highlightKeys3D;
    sceneCfg.piano.keyPressGlow2D = highlightKeys2D;
    sceneCfg.environment.background2DColor = bg2DColor;
    sceneCfg.environment.background2DOpacity = bg2DOpacity;
    sceneCfg.environment.background2DImageUrl = bg2DImageUrl;
    sceneCfg.environment.background2DImageOpacity = bg2DImageOpacity;
    sceneCfg.environment.background2DImageFit = bg2DImageFit;
    renderer.applySceneConfig(sceneCfg);
  }, [
    pianoModel,
    liveViewMode,
    keyHeight2D,
    highlightKeys3D,
    highlightKeys2D,
    bg2DColor,
    bg2DOpacity,
    bg2DImageUrl,
    bg2DImageOpacity,
    bg2DImageFit,
    themeColors,
  ]);

  useEffect(() => {
    audioEngine.applyConfig(liveAudioConfig);
  }, [audioEngine, liveAudioConfig]);

  // Warm audio immediately if the tab AudioContext is already unlocked (e.g. returning from Studio)
  // and dispose only this page's audio engine on unmount while keeping shared Web MIDI connected.
  useEffect(() => {
    if (PianoAudioEngine.isContextRunning()) {
      void audioEngine.ensureStarted(liveAudioConfigRef.current);
    }
    return () => {
      audioEngine.dispose();
    };
  }, [audioEngine]);

  const handleStartRecording = useCallback(() => {
    finishedNotesRef.current = [];
    openRecordedNotesRef.current.clear();
    recordedSustainEventsRef.current = sustainActiveRef.current
      ? [{ time: 0, number: 64, value: 1, name: 'sustain' }]
      : [];
    recordStartPerfRef.current = performance.now();
    setRecordingElapsedSec(0);
    setRecordedNoteCount(0);
    setIsRecording(true);
    notifyToast('Live MIDI recording started', { variant: 'info' });
  }, []);

  const handleRestartRecording = useCallback(() => {
    finishedNotesRef.current = [];
    openRecordedNotesRef.current.clear();
    recordedSustainEventsRef.current = sustainActiveRef.current
      ? [{ time: 0, number: 64, value: 1, name: 'sustain' }]
      : [];
    recordStartPerfRef.current = performance.now();
    setRecordingElapsedSec(0);
    setRecordedNoteCount(0);
    setIsRecording(true);
    notifyToast('Recording restarted', {
      description: 'Previous take discarded — fresh recording started.',
      variant: 'info',
    });
  }, []);

  // QWERTY keyboard fallback & recording Space-to-restart shortcut
  useEffect(() => {
    const held = new Set<string>();
    let spaceHeldForSustain = false;
    const onKeyDown = (e: KeyboardEvent) => {
      if (activeTabRef.current !== 'stage') return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)
      ) {
        return;
      }
      if (e.code === 'Space') {
        if (isRecordingRef.current) {
          e.preventDefault();
          e.stopPropagation();
          if (!e.repeat) {
            handleRestartRecording();
          }
          return;
        }
        if (e.repeat) return;
        e.preventDefault();
        spaceHeldForSustain = true;
        applyLiveSustain(true, 1);
        return;
      }
      if (e.repeat) return;
      const midi = QWERTY_TO_MIDI[e.key.toLowerCase()];
      if (midi !== undefined && !held.has(e.key.toLowerCase())) {
        held.add(e.key.toLowerCase());
        triggerNoteOn(midi, 0.82);
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (activeTabRef.current !== 'stage' && held.size === 0 && !spaceHeldForSustain) return;
      if (e.code === 'Space') {
        if (spaceHeldForSustain) {
          e.preventDefault();
          spaceHeldForSustain = false;
          applyLiveSustain(false, 0);
          return;
        }
        if (isRecordingRef.current) {
          e.preventDefault();
          e.stopPropagation();
        }
        return;
      }
      const k = e.key.toLowerCase();
      const midi = QWERTY_TO_MIDI[k];
      if (midi !== undefined) {
        held.delete(k);
        triggerNoteOff(midi);
      }
    };
    const onBlur = () => {
      for (const k of held) {
        const midi = QWERTY_TO_MIDI[k];
        if (midi !== undefined) triggerNoteOff(midi);
      }
      held.clear();
      if (spaceHeldForSustain) {
        spaceHeldForSustain = false;
        applyLiveSustain(false, 0);
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('keyup', onKeyUp, true);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('keyup', onKeyUp, true);
      window.removeEventListener('blur', onBlur);
    };
  }, [triggerNoteOn, triggerNoteOff, applyLiveSustain, handleRestartRecording]);

  const handleConnectMidi = async () => {
    const res = await connectSharedMidi();
    if (!res.ok) return;
    notifyToast('Web MIDI connected', {
      description:
        res.devices.length > 0
          ? `${res.devices.length} MIDI input device(s) detected.`
          : 'No hardware keyboards plugged in yet — plug in USB MIDI anytime.',
      variant: 'success',
    });
  };

  const handleDiscardRecording = () => {
    finishedNotesRef.current = [];
    openRecordedNotesRef.current.clear();
    recordedSustainEventsRef.current = [];
    setIsRecording(false);
    setRecordingElapsedSec(0);
    setRecordedNoteCount(0);
    notifyToast('Recording discarded', { variant: 'info' });
  };

  const finalizeRecordedMidi = (): { parsed: ParsedMidi; duration: number; title: string } | null => {
    const stopSec = Math.max(0, (performance.now() - recordStartPerfRef.current) / 1000);
    for (const midi of Array.from(openRecordedNotesRef.current.keys())) {
      closeRecordedNote(midi, stopSec);
    }
    setIsRecording(false);
    setRecordingElapsedSec(0);
    setRecordedNoteCount(0);

    const notes = [...finishedNotesRef.current].sort((a, b) => a.time - b.time);
    const sustainEvents = [...recordedSustainEventsRef.current].sort((a, b) => a.time - b.time);
    if (notes.length === 0) {
      notifyToast('No notes recorded', {
        description: 'Play keys on your MIDI or on-screen keyboard while recording.',
        variant: 'warning',
      });
      return null;
    }

    const duration = Math.max(
      2,
      Math.ceil(
        Math.max(
          ...notes.map((n) => n.time + n.duration),
          ...sustainEvents.map((s) => s.time),
        ) + 1,
      ),
    );
    const title = `Live Take — ${new Date().toLocaleTimeString()}`;
    const parsed: ParsedMidi = {
      id: `live-${Date.now()}`,
      fileName: 'live-performance.mid',
      name: title,
      duration,
      ppq: 480,
      bpm: 120,
      timeSignature: [4, 4],
      tempos: [{ time: 0, ticks: 0, bpm: 120 }],
      tracks: [
        {
          index: 0,
          name: 'Live Keyboard',
          instrument: 'Acoustic Grand Piano',
          channel: 0,
          noteCount: notes.length,
          color: '#22D3EE',
          muted: false,
          solo: false,
          visible: true,
          hand: 'both',
          notes,
          sustainEvents,
        },
      ],
      totalNotes: notes.length,
      minPitch: Math.min(...notes.map((n) => n.midi)),
      maxPitch: Math.max(...notes.map((n) => n.midi)),
    };

    return { parsed, duration, title };
  };

  const openInstantInStudio = (params: {
    title: string;
    duration: number;
    midi: ParsedMidi;
    model: PianoModelType;
    preset: AudioEngineConfig['preset'];
  }) => {
    const scene = applyPlatformThemeToSceneConfig(structuredClone(DEFAULT_SCENE_CONFIG), themeColors);
    scene.piano.model = params.model;
    scene.audio.preset = params.preset;

    const { handoffId, draft } = createStudioProjectHandoff({
      userId: user?.id ?? 'local-user',
      title: params.title,
      duration: params.duration,
      midi: params.midi,
      scene,
      queryClient,
      createProject: api.createProject,
    });

    // Hydrate the Studio store synchronously so StudioPage renders on Frame 1 with zero spinner
    useStudioStore.getState().loadProject(draft);
    navigate('/studio/new', { state: { studioHandoffId: handoffId } });
  };

  const handleOpenRecordingInStudio = async (recording: LiveRecording) => {
    openInstantInStudio({
      title: recording.title,
      duration: Math.max(2, Math.ceil(recording.midi.duration + 1)),
      midi: recording.midi,
      model: recording.pianoModel ?? 'concert-grand',
      preset: recording.audioPreset ?? DEFAULT_SCENE_CONFIG.audio.preset,
    });
  };

  const handleStopRecording = (mode: 'save' | 'studio') => {
    const finalized = finalizeRecordedMidi();
    if (!finalized) return;

    const { parsed, duration, title } = finalized;

    // Immediately add the recording to the Live Saved Recordings list (0 ms) and persist in background
    const { persistedPromise } = saveLiveRecordingOptimistic({
      queryClient,
      userId: user?.id ?? 'local-user',
      input: {
        title,
        duration,
        midi: parsed,
        pianoModel,
        audioPreset,
      },
      createRecording: api.createLiveRecording,
      updateRecording: api.updateLiveRecording,
      deleteRecording: api.deleteLiveRecording,
      onError: (err) => {
        notifyToast('Could not save live recording', {
          description: err instanceof Error ? err.message : 'Server error',
          variant: 'error',
        });
      },
    });
    void persistedPromise.catch(() => undefined);

    if (mode === 'save') {
      notifyToast('Recording saved to Live Saved Recordings', {
        description: `${parsed.totalNotes} notes captured (${duration}s).`,
        variant: 'success',
      });
      return;
    }

    // Open Studio immediately in parallel with saving the live recording and creating the project
    openInstantInStudio({
      title,
      duration,
      midi: parsed,
      model: pianoModel,
      preset: audioPreset,
    });
  };

  const savedRecordingsCount = recordingsQuery.data?.length ?? 0;

  return (
    <div className="flex h-full flex-col overflow-hidden bg-[#09090B]">
      {/* Live MIDI Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[rgb(var(--noteloo-border-rgb)/0.75)] bg-[var(--noteloo-elevated)] px-5 py-3 sm:px-6">
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2.5">
          <div className="flex items-center gap-3">
            <Radio className="h-[18px] w-[18px] shrink-0 text-[var(--noteloo-primary)]" />
            <div>
              <h1 className="font-display text-[15px] font-semibold leading-tight tracking-[-0.015em] text-[var(--noteloo-text-primary)]">
                Live MIDI Performance
              </h1>
              <p className="mt-0.5 text-xs leading-snug text-[var(--noteloo-text-secondary)]">
                Connect a physical USB/Bluetooth MIDI keyboard or play via QWERTY / touch keys.
              </p>
            </div>
          </div>

          <Tabs
            value={activeTab}
            onValueChange={(v) => setActiveTab(v === 'recordings' ? 'recordings' : 'stage')}
          >
            <TabsList className="h-9 border-[rgb(var(--noteloo-border-rgb)/0.75)] bg-[var(--noteloo-background)]">
              <TabsTrigger value="stage" className="group gap-1.5 px-3 text-xs">
                <Radio className="h-3.5 w-3.5 text-[var(--noteloo-text-muted)] transition-colors group-data-[state=active]:text-[var(--noteloo-primary)]" />
                Live Stage
              </TabsTrigger>
              <TabsTrigger value="recordings" className="group gap-1.5 px-3 text-xs">
                <Disc3 className="h-3.5 w-3.5 text-[var(--noteloo-text-muted)] transition-colors group-data-[state=active]:text-[var(--noteloo-primary)]" />
                Live Saved Recordings
                <span className="ml-0.5 rounded bg-[rgb(var(--noteloo-border-rgb)/0.5)] px-1.5 py-0.5 font-mono text-[11px] leading-none tabular-nums text-[var(--noteloo-text-secondary)] transition-colors group-data-[state=active]:text-[var(--noteloo-text-primary)]">
                  {savedRecordingsCount}
                </span>
              </TabsTrigger>
            </TabsList>
          </Tabs>
        </div>

        {activeTab === 'stage' && (
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex h-9 items-center rounded-lg border border-[rgb(var(--noteloo-border-rgb)/0.85)] bg-[var(--noteloo-background)] p-1">
              <Button
                size="sm"
                variant={liveViewMode === '3d' ? 'secondary' : 'ghost'}
                className={`h-7 rounded-[6px] px-2.5 text-xs ${
                  liveViewMode === '3d'
                    ? 'border-transparent bg-[var(--noteloo-panel)] text-[var(--noteloo-text-primary)]'
                    : ''
                }`}
                onClick={() => setLiveViewMode('3d')}
              >
                3D Stage
              </Button>
              <Button
                size="sm"
                variant={liveViewMode === '2d-88' ? 'secondary' : 'ghost'}
                className={`h-7 rounded-[6px] px-2.5 text-xs ${
                  liveViewMode === '2d-88'
                    ? 'border-transparent bg-[var(--noteloo-panel)] text-[var(--noteloo-text-primary)]'
                    : ''
                }`}
                onClick={() => setLiveViewMode('2d-88')}
              >
                2D (88)
              </Button>
              <Button
                size="sm"
                variant={liveViewMode === '2d-61' ? 'secondary' : 'ghost'}
                className={`h-7 rounded-[6px] px-2.5 text-xs ${
                  liveViewMode === '2d-61'
                    ? 'border-transparent bg-[var(--noteloo-panel)] text-[var(--noteloo-text-primary)]'
                    : ''
                }`}
                onClick={() => setLiveViewMode('2d-61')}
              >
                2D (61)
              </Button>
            </div>

          {liveViewMode === '3d' ? (
            <Select
              value={pianoModel}
              onValueChange={(v) => setPianoModel(v as PianoModelType)}
            >
              <SelectTrigger className="h-9 w-36 border-[rgb(var(--noteloo-border-rgb)/0.85)] bg-[var(--noteloo-background)] text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="concert-grand">Concert Grand</SelectItem>
                <SelectItem value="studio-upright">Studio Upright</SelectItem>
                <SelectItem value="glass-futuristic">Glass Synth</SelectItem>
                <SelectItem value="minimal-matte">Minimal Matte</SelectItem>
              </SelectContent>
            </Select>
          ) : (
            <>
              <div className="flex h-9 items-center gap-2 rounded-lg border border-[rgb(var(--noteloo-border-rgb)/0.85)] bg-[var(--noteloo-background)] px-2.5">
                <span className="whitespace-nowrap text-xs text-[var(--noteloo-text-secondary)]">
                  Key Height
                </span>
                <Slider
                  aria-label="2D Key Height"
                  className="w-24"
                  value={[keyHeight2D]}
                  min={0.4}
                  max={2.5}
                  step={0.05}
                  onValueChange={([v]) => v !== undefined && setKeyHeight2D(v)}
                />
                <span
                  style={{ fontVariantNumeric: 'tabular-nums lining-nums' }}
                  className="w-9 text-right font-mono text-[11px] text-[var(--noteloo-text-primary)]"
                >
                  {keyHeight2D.toFixed(2)}×
                </span>
              </div>

              <Popover>
                <PopoverTrigger asChild>
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-9 gap-1.5 border-[rgb(var(--noteloo-border-rgb)/0.85)] bg-[var(--noteloo-background)] px-2.5 text-xs"
                    aria-label="2D Background Settings"
                  >
                    <ImageIcon className="h-3.5 w-3.5 text-[var(--noteloo-text-secondary)]" />
                    2D BG
                  </Button>
                </PopoverTrigger>
                <PopoverContent align="end" className="w-72 p-3.5 noteloo-interactive">
                  <div className="mb-2.5">
                    <p className="font-display text-xs font-semibold text-[#E4E4E7]">
                      2D Stage Background
                    </p>
                    <p className="text-[11px] text-[#A1A1AA]">
                      Customize the backdrop color, image, and opacity.
                    </p>
                  </div>
                  <Background2DControls
                    backgroundColor={bg2DColor}
                    backgroundOpacity={bg2DOpacity}
                    imageUrl={bg2DImageUrl}
                    imageOpacity={bg2DImageOpacity}
                    imageFit={bg2DImageFit}
                    viewportWidth={liveViewportSize.width}
                    viewportHeight={liveViewportSize.height}
                    keyHeight2D={keyHeight2D}
                    onChange={handleBg2DChange}
                  />
                </PopoverContent>
              </Popover>
            </>
          )}

          <div className="flex h-9 items-center gap-2 rounded-lg border border-[rgb(var(--noteloo-border-rgb)/0.85)] bg-[var(--noteloo-background)] px-2.5">
            <span className="whitespace-nowrap text-xs text-[var(--noteloo-text-secondary)]">
              Highlight Keys
            </span>
            <Switch
              aria-label="Highlight Pressed Keys"
              checked={liveViewMode === '3d' ? highlightKeys3D : highlightKeys2D}
              onCheckedChange={(v) =>
                liveViewMode === '3d' ? setHighlightKeys3D(v) : setHighlightKeys2D(v)
              }
            />
          </div>

          {connected && (
            <Select
              value={selectedDeviceId}
              onValueChange={selectSharedMidiDevice}
            >
              <SelectTrigger className="w-48">
                <SelectValue placeholder="All MIDI inputs" />
              </SelectTrigger>
              <SelectContent>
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
            variant="secondary"
            onClick={() => void handleConnectMidi()}
            className="h-9 gap-1.5 border-[rgb(var(--noteloo-border-rgb)/0.85)] bg-[var(--noteloo-panel)] px-3 text-xs font-medium text-[var(--noteloo-text-primary)] hover:bg-[var(--noteloo-panel-hover)]"
          >
            <Usb
              aria-hidden="true"
              className={`h-3.5 w-3.5 ${
                connected
                  ? 'text-[var(--noteloo-primary)]'
                  : 'text-[var(--noteloo-text-secondary)]'
              }`}
            />
            {connected ? 'Refresh MIDI' : 'Connect MIDI Keyboard'}
          </Button>

          <LiveRecordingTransport
            isRecording={isRecording}
            elapsedSec={recordingElapsedSec}
            recordedNoteCount={recordedNoteCount}
            onStartRecording={handleStartRecording}
            onStopAndSave={() => handleStopRecording('save')}
            onStopAndOpenInStudio={() => handleStopRecording('studio')}
            onDiscard={handleDiscardRecording}
          />
        </div>
        )}
      </div>

      {/* Live Saved Recordings Tab */}
      {activeTab === 'recordings' && (
        <LiveSavedRecordingsTab
          recordings={recordingsQuery.data ?? []}
          isLoading={recordingsQuery.isLoading}
          isError={recordingsQuery.isError}
          errorMessage={
            recordingsQuery.error instanceof Error ? recordingsQuery.error.message : undefined
          }
          onRetry={() => void recordingsQuery.refetch()}
          onBackToStage={() => setActiveTab('stage')}
          onOpenInStudio={handleOpenRecordingInStudio}
          onRename={async (id, title) => {
            await renameRecordingMutation.mutateAsync({ id, title });
          }}
          onDelete={async (id) => {
            await deleteRecordingMutation.mutateAsync(id);
          }}
          active={activeTab === 'recordings'}
        />
      )}

      {/* Live Stage Tab (kept mounted to preserve WebGL & MIDI connection) */}
      <div className={activeTab === 'stage' ? 'flex min-h-0 flex-1 flex-col' : 'hidden'}>
        {/* Compatibility / Permission Notice */}
        {(!support.supported || midiError) && (
          <div className="flex items-center justify-between gap-3 border-b border-[#F59E0B]/30 bg-[#F59E0B]/10 px-5 py-2 text-xs text-[#FCD34D]">
            <div className="flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>{midiError ?? support.reason}</span>
            </div>
            <Badge variant="secondary">QWERTY + Virtual Piano Active</Badge>
          </div>
        )}

        {/* 3D Live Stage */}
        <div ref={containerRef} className="relative min-h-0 flex-1">
          <canvas ref={canvasRef} className="block h-full w-full" />

          {/* Live Telemetry Overlay (direct DOM updates, zero React re-renders while playing) */}
          <LiveStageTelemetry
            ref={telemetryRef}
            connected={connected}
            deviceCount={devices.length}
          />
        </div>

        {/* Interactive Virtual / QWERTY Fallback Strip */}
        <LiveVirtualKeyboardStrip
          ref={keyboardStripRef}
          audioPreset={audioPreset}
          onAudioPresetChange={setAudioPreset}
          noteRelease={noteRelease}
          onNoteReleaseChange={setNoteRelease}
          sustainLocked={sustainLocked}
          onSustainLockedChange={setSustainLocked}
          onNoteOn={triggerNoteOn}
          onNoteOff={triggerNoteOff}
        />
      </div>
    </div>
  );
}
