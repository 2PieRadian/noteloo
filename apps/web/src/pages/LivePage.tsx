import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { PianoAudioEngine, preloadConcertGrandSamples } from '@noteloo/audio-engine';
import {
  WebMidiManager,
  checkWebMidiSupport,
  midiToNoteName,
  type LiveMidiNoteEvent,
  type MidiDeviceInfo,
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
  Circle,
  Disc3,
  ExternalLink,
  Image as ImageIcon,
  Loader2,
  Piano,
  Radio,
  Save,
  Trash2,
  Usb,
} from 'lucide-react';
import { LiveSavedRecordingsTab } from '../components/live/LiveSavedRecordingsTab.js';
import { Background2DControls, type Background2DPatch } from '../components/studio/Background2DControls.js';
import { createApiClient } from '../lib/apiClient.js';
import { useNotelooAuth } from '../lib/authProvider.js';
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

const ON_SCREEN_KEYS = Array.from({ length: 17 }, (_, i) => 60 + i); // C4..E5

export function LivePage(): React.JSX.Element {
  const { getToken } = useNotelooAuth();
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
  const audioEngine = useMemo(() => new PianoAudioEngine(), []);
  const midiManager = useMemo(() => new WebMidiManager(), []);
  const liveVelocitiesRef = useRef(new Float32Array(88));
  const physicallyHeldRef = useRef<Set<number>>(new Set());
  const sustainActiveRef = useRef(false);

  const support = useMemo(() => checkWebMidiSupport(), []);
  const [devices, setDevices] = useState<MidiDeviceInfo[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>('all');
  const [connected, setConnected] = useState(false);
  const [midiError, setMidiError] = useState<string | null>(null);
  const [sustainActive, setSustainActive] = useState(false);
  const [activeNoteNames, setActiveNoteNames] = useState<string[]>([]);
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
  const [savingRecordingMode, setSavingRecordingMode] = useState<'save' | 'studio' | null>(null);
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
    queryKey: ['live-recordings'],
    queryFn: api.listLiveRecordings,
  });

  const renameRecordingMutation = useMutation({
    mutationFn: ({ id, title }: { id: string; title: string }) =>
      api.updateLiveRecording(id, { title }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['live-recordings'] });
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
    mutationFn: api.deleteLiveRecording,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['live-recordings'] });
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

  const updateActiveNamesUi = () => {
    const names: string[] = [];
    for (let i = 0; i < 88; i++) {
      if (liveVelocitiesRef.current[i]! > 0.01) {
        names.push(midiToNoteName(i + 21));
      }
    }
    setActiveNoteNames(names);
  };

  const closeRecordedNote = (midi: number, endSec: number) => {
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
  };

  const triggerNoteOn = async (midi: number, velocity: number) => {
    physicallyHeldRef.current.add(midi);
    const idx = midi - 21;
    if (idx >= 0 && idx < 88) {
      liveVelocitiesRef.current[idx] = velocity;
    }
    updateActiveNamesUi();

    if (isRecordingRef.current) {
      const t = (performance.now() - recordStartPerfRef.current) / 1000;
      openRecordedNotesRef.current.set(midi, { startSec: Math.max(0, t), velocity });
    }

    await audioEngine.ensureStarted(liveAudioConfigRef.current);
    if (physicallyHeldRef.current.has(midi)) {
      audioEngine.noteOn(midi, velocity);
    }
  };

  const triggerNoteOff = (midi: number) => {
    physicallyHeldRef.current.delete(midi);
    const idx = midi - 21;
    if (idx >= 0 && idx < 88) {
      liveVelocitiesRef.current[idx] = 0;
    }
    audioEngine.noteOff(midi);
    updateActiveNamesUi();

    if (isRecordingRef.current) {
      const endSec = (performance.now() - recordStartPerfRef.current) / 1000;
      closeRecordedNote(midi, endSec);
    }
  };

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

  const applyLiveSustain = (down: boolean, velocity = down ? 1 : 0) => {
    sustainActiveRef.current = down;
    setSustainActive(down);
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
  };

  useEffect(() => {
    preloadConcertGrandSamples();
    const unsubDevices = midiManager.onDevicesChanged((list) => {
      setDevices(list);
    });
    const unsubEvents = midiManager.onMidiEvent((ev: LiveMidiNoteEvent) => {
      if (ev.type === 'note-on') {
        void triggerNoteOn(ev.midi, ev.velocity);
      } else if (ev.type === 'note-off') {
        triggerNoteOff(ev.midi);
      } else if (ev.type === 'sustain') {
        applyLiveSustain(Boolean(ev.sustainDown), ev.velocity);
      }
    });

    return () => {
      unsubDevices();
      unsubEvents();
      midiManager.disconnect();
      audioEngine.dispose();
    };
  }, []);

  // QWERTY keyboard fallback listeners
  useEffect(() => {
    const held = new Set<string>();
    const onKeyDown = (e: KeyboardEvent) => {
      if (activeTabRef.current !== 'stage') return;
      if (e.repeat) return;
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;
      if (e.code === 'Space') {
        e.preventDefault();
        applyLiveSustain(true, 1);
        return;
      }
      const midi = QWERTY_TO_MIDI[e.key.toLowerCase()];
      if (midi !== undefined && !held.has(e.key.toLowerCase())) {
        held.add(e.key.toLowerCase());
        void triggerNoteOn(midi, 0.82);
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (activeTabRef.current !== 'stage' && held.size === 0) return;
      if (e.code === 'Space') {
        e.preventDefault();
        applyLiveSustain(false, 0);
        return;
      }
      const k = e.key.toLowerCase();
      const midi = QWERTY_TO_MIDI[k];
      if (midi !== undefined) {
        held.delete(k);
        triggerNoteOff(midi);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, []);

  const handleConnectMidi = async () => {
    setMidiError(null);
    const res = await midiManager.requestAccess();
    if (!res.ok) {
      setMidiError(res.error);
      setConnected(false);
      return;
    }
    setDevices(res.devices);
    setConnected(true);
    notifyToast('Web MIDI connected', {
      description:
        res.devices.length > 0
          ? `${res.devices.length} MIDI input device(s) detected.`
          : 'No hardware keyboards plugged in yet — plug in USB MIDI anytime.',
      variant: 'success',
    });
  };

  const handleStartRecording = () => {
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

  const handleOpenRecordingInStudio = async (recording: LiveRecording) => {
    try {
      const scene = applyPlatformThemeToSceneConfig(structuredClone(DEFAULT_SCENE_CONFIG), themeColors);
      scene.piano.model = recording.pianoModel ?? 'concert-grand';
      scene.audio.preset = recording.audioPreset ?? DEFAULT_SCENE_CONFIG.audio.preset;
      const project = await api.createProject({
        title: recording.title,
        duration: Math.max(2, Math.ceil(recording.midi.duration + 1)),
        midi: recording.midi,
        scene,
      });
      void queryClient.invalidateQueries({ queryKey: ['projects'] });
      navigate(`/studio/${project.id}`);
    } catch (err) {
      notifyToast('Could not open recording in Studio', {
        description: err instanceof Error ? err.message : 'Server error',
        variant: 'error',
      });
    }
  };

  const handleStopRecording = async (mode: 'save' | 'studio') => {
    const finalized = finalizeRecordedMidi();
    if (!finalized) return;

    const { parsed, duration, title } = finalized;
    setSavingRecordingMode(mode);
    try {
      await api.createLiveRecording({
        title,
        duration,
        midi: parsed,
        pianoModel,
        audioPreset,
      });
      void queryClient.invalidateQueries({ queryKey: ['live-recordings'] });

      if (mode === 'save') {
        notifyToast('Recording saved to Live Saved Recordings', {
          description: `${parsed.totalNotes} notes captured (${duration}s).`,
          variant: 'success',
        });
        return;
      }

      const scene = applyPlatformThemeToSceneConfig(structuredClone(DEFAULT_SCENE_CONFIG), themeColors);
      scene.piano.model = pianoModel;
      scene.audio.preset = audioPreset;
      const project = await api.createProject({
        title,
        duration,
        midi: parsed,
        scene,
      });
      void queryClient.invalidateQueries({ queryKey: ['projects'] });
      navigate(`/studio/${project.id}`);
    } catch (err) {
      notifyToast(
        mode === 'save' ? 'Could not save live recording' : 'Could not open recording in Studio',
        {
          description: err instanceof Error ? err.message : 'Server error',
          variant: 'error',
        },
      );
    } finally {
      setSavingRecordingMode(null);
    }
  };

  const savedRecordingsCount = recordingsQuery.data?.length ?? 0;

  return (
    <div className="flex h-full flex-col overflow-hidden bg-[#09090B]">
      {/* Live MIDI Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#292933] bg-[#121216] px-5 py-3">
        <div className="flex flex-wrap items-center gap-4">
          <div className="flex items-center gap-3">
            <Radio className="h-5 w-5 text-[#22D3EE]" />
            <div>
              <h1 className="font-display text-base font-semibold text-[#E4E4E7]">
                Live MIDI Performance
              </h1>
              <p className="text-[11px] text-[#A1A1AA]">
                Connect a physical USB/Bluetooth MIDI keyboard or play via QWERTY / touch keys.
              </p>
            </div>
          </div>

          <Tabs
            value={activeTab}
            onValueChange={(v) => setActiveTab(v === 'recordings' ? 'recordings' : 'stage')}
          >
            <TabsList>
              <TabsTrigger value="stage" className="gap-1.5">
                <Radio className="h-3.5 w-3.5 text-[#22D3EE]" />
                Live Stage
              </TabsTrigger>
              <TabsTrigger value="recordings" className="gap-1.5">
                <Disc3 className="h-3.5 w-3.5 text-[#8B5CF6]" />
                Live Saved Recordings
                <Badge variant="secondary" className="ml-0.5 px-1.5 py-0 font-mono text-[10px]">
                  {savedRecordingsCount}
                </Badge>
              </TabsTrigger>
            </TabsList>
          </Tabs>
        </div>

        {activeTab === 'stage' && (
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center rounded-lg border border-[#292933] bg-[#09090B] p-0.5">
            <Button
              size="sm"
              variant={liveViewMode === '3d' ? 'default' : 'ghost'}
              className="h-7 px-2.5 text-xs"
              onClick={() => setLiveViewMode('3d')}
            >
              3D Stage
            </Button>
            <Button
              size="sm"
              variant={liveViewMode === '2d-88' ? 'default' : 'ghost'}
              className="h-7 px-2.5 text-xs"
              onClick={() => setLiveViewMode('2d-88')}
            >
              2D (88)
            </Button>
            <Button
              size="sm"
              variant={liveViewMode === '2d-61' ? 'default' : 'ghost'}
              className="h-7 px-2.5 text-xs"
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
              <SelectTrigger className="w-36">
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
              <div className="flex items-center gap-2 rounded-lg border border-[#292933] bg-[#09090B] px-2.5 py-1">
                <span className="whitespace-nowrap text-[11px] text-[#A1A1AA]">Key Height</span>
                <Slider
                  aria-label="2D Key Height"
                  className="w-24"
                  value={[keyHeight2D]}
                  min={0.4}
                  max={2.5}
                  step={0.05}
                  onValueChange={([v]) => v !== undefined && setKeyHeight2D(v)}
                />
                <span className="w-9 font-mono text-[10px] text-[#E4E4E7]">
                  {keyHeight2D.toFixed(2)}x
                </span>
              </div>

              <Popover>
                <PopoverTrigger asChild>
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-8 gap-1.5 px-2.5 text-xs"
                    aria-label="2D Background Settings"
                  >
                    <ImageIcon className="h-3.5 w-3.5 text-[#22D3EE]" />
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

          <div className="flex items-center gap-2 rounded-lg border border-[#292933] bg-[#09090B] px-2.5 py-1.5">
            <span className="whitespace-nowrap text-[11px] text-[#A1A1AA]">Highlight Keys</span>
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
              onValueChange={(id) => {
                setSelectedDeviceId(id);
                midiManager.selectDevice(id === 'all' ? null : id);
              }}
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
            variant={connected ? 'secondary' : 'default'}
            onClick={() => void handleConnectMidi()}
            className="gap-1.5"
          >
            <Usb className="h-3.5 w-3.5" />
            {connected ? 'Refresh MIDI' : 'Connect MIDI Keyboard'}
          </Button>

          {!isRecording ? (
            <Button
              size="sm"
              variant="cyan"
              disabled={savingRecordingMode !== null}
              onClick={handleStartRecording}
              className="gap-1.5"
            >
              {savingRecordingMode !== null ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  Saving...
                </>
              ) : (
                <>
                  <Circle className="h-3.5 w-3.5 fill-current" />
                  Record Take
                </>
              )}
            </Button>
          ) : (
            <div className="flex flex-wrap items-center gap-1.5">
              <Badge variant="destructive" className="font-mono text-[10px]">
                REC {Math.floor(recordingElapsedSec / 60)}:
                {String(Math.floor(recordingElapsedSec % 60)).padStart(2, '0')} •{' '}
                {recordedNoteCount} notes
              </Badge>
              <Button
                size="sm"
                variant="secondary"
                disabled={savingRecordingMode !== null}
                onClick={() => void handleStopRecording('save')}
                className="gap-1.5 border border-[#22D3EE]/40 text-[#22D3EE] hover:bg-[#22D3EE]/10"
                title="Stop recording and save to Live Saved Recordings"
              >
                <Save className="h-3.5 w-3.5" />
                Stop &amp; Save
              </Button>
              <Button
                size="sm"
                variant="default"
                disabled={savingRecordingMode !== null}
                onClick={() => void handleStopRecording('studio')}
                className="gap-1.5"
                title="Stop recording, save it, and open immediately in 3D Studio"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                Stop &amp; Open in Studio
              </Button>
              <Button
                size="icon-sm"
                variant="ghost"
                disabled={savingRecordingMode !== null}
                onClick={handleDiscardRecording}
                title="Discard current recording"
                className="text-[#A1A1AA] hover:text-[#EF4444]"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </Button>
            </div>
          )}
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

          {/* Live Telemetry Overlay */}
          <div className="pointer-events-none absolute left-4 top-4 flex flex-wrap items-center gap-2">
            <Badge variant={connected ? 'cyan' : 'secondary'}>
              {connected ? `MIDI Ready (${devices.length} devices)` : 'Virtual Keyboard Mode'}
            </Badge>
            {sustainActive && <Badge variant="default">Sustain Pedal Down</Badge>}
            {activeNoteNames.length > 0 && (
              <Badge variant="secondary" className="font-mono text-[#22D3EE]">
                {activeNoteNames.join(' ')}
              </Badge>
            )}
          </div>
        </div>

        {/* Interactive Virtual / QWERTY Fallback Strip */}
      <div className="border-t border-[#292933] bg-[#121216] px-4 py-3 noteloo-interactive">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-3 text-[11px] text-[#A1A1AA]">
          <span className="inline-flex items-center gap-1.5">
            <Piano className="h-3.5 w-3.5 text-[#8B5CF6]" />
            Interactive Piano Strip — Play with mouse, touch, or QWERTY keys (A–L, Space = Sustain)
          </span>
          <div className="flex flex-wrap items-center gap-3">
            <Select
              value={audioPreset}
              onValueChange={(v) => setAudioPreset(v as AudioEngineConfig['preset'])}
            >
              <SelectTrigger aria-label="Piano Sound Preset" className="h-7 w-44 text-[11px]">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="salamander">Salamander</SelectItem>
                <SelectItem value="reference-grand">Reference Grand Piano</SelectItem>
                <SelectItem value="rich-grand">Rich Grand Piano</SelectItem>
                <SelectItem value="concert-grand">Concert Grand Piano</SelectItem>
                <SelectItem value="electric-rhodes">Electric Rhodes</SelectItem>
                <SelectItem value="aurora-synth">Aurora Synth</SelectItem>
                <SelectItem value="soft-felt">Soft Felt Piano</SelectItem>
              </SelectContent>
            </Select>
            <div className="flex items-center gap-2 rounded-lg border border-[#292933] bg-[#09090B] px-2.5 py-1">
              <span className="whitespace-nowrap text-[11px] text-[#A1A1AA]">Release</span>
              <Slider
                aria-label="Acoustic Release"
                className="w-20"
                value={[noteRelease]}
                min={0.05}
                max={2.5}
                step={0.05}
                onValueChange={([v]) => v !== undefined && setNoteRelease(v)}
              />
              <span className="w-9 font-mono text-[10px] text-[#E4E4E7]">
                {noteRelease.toFixed(2)}s
              </span>
            </div>
            <div className="flex items-center gap-2 rounded-lg border border-[#292933] bg-[#09090B] px-2.5 py-1">
              <span className="whitespace-nowrap text-[11px] text-[#A1A1AA]">Hold Sustain</span>
              <Switch
                aria-label="Hold Sustain Pedal"
                checked={sustainLocked}
                onCheckedChange={(v) => setSustainLocked(v)}
              />
            </div>
            <span className="font-mono">Middle C = A (C4)</span>
          </div>
        </div>
        <div className="flex h-16 gap-1 overflow-x-auto">
          {ON_SCREEN_KEYS.map((midi) => {
            const name = midiToNoteName(midi);
            const isSharp = name.includes('#');
            const isActive = activeNoteNames.includes(name);
            return (
              <button
                key={midi}
                type="button"
                onMouseDown={() => void triggerNoteOn(midi, 0.85)}
                onMouseUp={() => triggerNoteOff(midi)}
                onMouseLeave={() => isActive && triggerNoteOff(midi)}
                className={`flex flex-1 min-w-[36px] flex-col items-center justify-end rounded-md border pb-1.5 font-mono text-[10px] transition-colors ${
                  isActive
                    ? 'border-[#22D3EE] bg-[#8B5CF6] text-white'
                    : isSharp
                      ? 'border-[#292933] bg-[#09090B] text-[#A1A1AA] hover:bg-[#1C1C23]'
                      : 'border-[#292933] bg-[#1C1C23] text-[#E4E4E7] hover:bg-[#292933]'
                }`}
              >
                {name}
              </button>
            );
          })}
        </div>
      </div>
      </div>
    </div>
  );
}
