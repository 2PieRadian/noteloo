import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { PianoAudioEngine } from '@noteloo/audio-engine';
import { useStudioStore } from '@noteloo/editor-core';
import { buildMidiIndex, getMidiBpmAtTime, getMidiTimeSignatureAtTime } from '@noteloo/midi-engine';
import {
  Button,
  Input,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  Slider,
  Switch,
} from '@noteloo/ui';
import {
  ChevronDown,
  ChevronUp,
  Diamond,
  Gauge,
  Minus,
  Pause,
  Play,
  Plus,
  Repeat,
  RotateCcw,
  Square,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { notifyToast } from '../../lib/toast.js';
import { PianoLoadingStatus } from '../PianoLoadingStatus.js';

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
  const totalCs = Math.max(0, Math.round(sec * 100));
  const m = Math.floor(totalCs / 6000);
  const s = Math.floor((totalCs % 6000) / 100);
  const cs = totalCs % 100;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
}

function formatRulerTick(sec: number, showDecimals: boolean): string {
  const totalCs = Math.max(0, Math.round(sec * 100));
  const m = Math.floor(totalCs / 6000);
  const s = Math.floor((totalCs % 6000) / 100);
  const cs = totalCs % 100;
  if (showDecimals || (cs !== 0 && sec < 60)) {
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
  }
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

interface RulerTick {
  sec: number;
  pct: number;
  major: boolean;
  label?: string;
}

const NICE_TICK_STEPS = [0.5, 1, 2, 5, 10, 15, 20, 30, 60, 120, 300];

function buildRulerTicks(duration: number, zoom: number): RulerTick[] {
  const safeDuration = Math.max(1, duration);
  const targetMajorCount = Math.max(4, Math.min(16, Math.round(8 * Math.max(1, zoom))));
  const rawStep = safeDuration / targetMajorCount;
  const majorStep =
    NICE_TICK_STEPS.find((step) => step >= rawStep) ?? NICE_TICK_STEPS[NICE_TICK_STEPS.length - 1]!;
  const minorSubdivisions = majorStep >= 10 ? 2 : majorStep >= 2 ? 2 : 1;
  const minorStep = majorStep / minorSubdivisions;
  const showDecimals = majorStep < 1;

  const ticks: RulerTick[] = [];
  const totalSteps = Math.floor(safeDuration / minorStep + 1e-6);

  for (let i = 0; i <= totalSteps; i++) {
    const sec = Number((i * minorStep).toFixed(3));
    if (sec > safeDuration + 1e-4) break;
    const pct = Math.min(100, Math.max(0, (sec / safeDuration) * 100));
    const isMajor = i % minorSubdivisions === 0;
    ticks.push({
      sec,
      pct,
      major: isMajor,
      label: isMajor ? formatRulerTick(sec, showDecimals) : undefined,
    });
  }

  return ticks;
}

export function StudioTimeline({
  audioEngine,
  timeUiListenerRef,
  onSeek,
}: {
  audioEngine: PianoAudioEngine;
  timeUiListenerRef: React.MutableRefObject<((sec: number) => void) | null>;
  onSeek: (sec: number) => void;
}): React.JSX.Element {
  const project = useStudioStore((s) => s.project);
  const isPlaying = useStudioStore((s) => s.isPlaying);
  const metronomeEnabled = useStudioStore((s) => s.metronomeEnabled);
  const bottomPanelOpen = useStudioStore((s) => s.bottomPanelOpen);
  const timelineZoom = useStudioStore((s) => s.timelineZoom);
  const liveCameraPose = useStudioStore((s) => s.liveCameraPose);
  const setPlaying = useStudioStore((s) => s.setPlaying);
  const toggleMetronome = useStudioStore((s) => s.toggleMetronome);
  const setPlayheadSec = useStudioStore((s) => s.setPlayheadSec);
  const togglePanel = useStudioStore((s) => s.togglePanel);
  const setTimelineZoom = useStudioStore((s) => s.setTimelineZoom);
  const setLoop = useStudioStore((s) => s.setLoop);
  const setKeyframesEnabled = useStudioStore((s) => s.setKeyframesEnabled);
  const updateAudio = useStudioStore((s) => s.updateAudio);
  const addKeyframes = useStudioStore((s) => s.addKeyframes);
  const removeKeyframes = useStudioStore((s) => s.removeKeyframes);

  const keyframeGroups = useMemo(() => {
    const kfs = project?.keyframes ?? [];
    const byTime = new Map<string, { time: number; ids: string[]; properties: string[] }>();
    for (const kf of kfs) {
      const key = kf.time.toFixed(2);
      const existing = byTime.get(key);
      if (existing) {
        existing.ids.push(kf.id);
        existing.properties.push(kf.property);
      } else {
        byTime.set(key, { time: kf.time, ids: [kf.id], properties: [kf.property] });
      }
    }
    return Array.from(byTime.values());
  }, [project?.keyframes]);

  const duration = Math.max(10, project?.duration ?? 10);

  const rulerTicks = useMemo(
    () => buildRulerTicks(duration, timelineZoom),
    [duration, timelineZoom],
  );

  const seekBarRef = useRef<HTMLDivElement>(null);
  const seekTrackRef = useRef<HTMLDivElement>(null);
  const seekFillRef = useRef<HTMLDivElement>(null);
  const seekThumbRef = useRef<HTMLDivElement>(null);
  const timecodeElRef = useRef<HTMLSpanElement>(null);
  const playheadNeedleRef = useRef<HTMLDivElement>(null);
  const rulerTrackRef = useRef<HTMLDivElement>(null);
  const currentTimeRef = useRef(0);
  const isMountedRef = useRef(true);
  const playRequestSeqRef = useRef(0);
  const midiRef = useRef(project?.midi ?? null);
  midiRef.current = project?.midi ?? null;

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      playRequestSeqRef.current += 1;
    };
  }, []);

  useEffect(() => {
    playRequestSeqRef.current += 1;
  }, [project?.id]);

  const [hoverPreview, setHoverPreview] = useState<{ sec: number; pct: number } | null>(null);
  const [tempoOpen, setTempoOpen] = useState(false);
  const [loopPopoverOpen, setLoopPopoverOpen] = useState(false);

  const loopMax = Math.max(0.5, project?.duration ?? duration);
  const loopMinSpan = Math.min(0.25, loopMax);
  const loopStart = Math.max(0, Math.min(loopMax - loopMinSpan, project?.loopStart ?? 0));
  const loopEnd = Math.max(
    loopStart + loopMinSpan,
    Math.min(
      loopMax,
      (project?.loopEnd ?? 0) > (project?.loopStart ?? 0) ? (project?.loopEnd ?? loopMax) : loopMax,
    ),
  );

  const [midiBpmAtPlayhead, setMidiBpmAtPlayhead] = useState(() =>
    getMidiBpmAtTime(project?.midi ?? null, 0),
  );
  const [[tsNumerator, tsDenominator], setActiveTimeSig] = useState<[number, number]>(() =>
    getMidiTimeSignatureAtTime(project?.midi ?? null, 0),
  );
  const activeBpmRef = useRef(midiBpmAtPlayhead);
  const activeTsRef = useRef<[number, number]>([tsNumerator, tsDenominator]);

  const syncPlayheadDom = useCallback(
    (sec: number) => {
      const clamped = Math.min(duration, Math.max(0, sec));
      currentTimeRef.current = clamped;
      const pct = Math.min(100, Math.max(0, (clamped / duration) * 100));
      const thumbPos = `calc(${pct}% + ${(0.5 - pct / 100) * 14}px)`;

      if (timecodeElRef.current) {
        timecodeElRef.current.textContent = formatTimecode(clamped);
      }
      if (playheadNeedleRef.current) {
        playheadNeedleRef.current.style.left = `${pct}%`;
      }
      if (seekFillRef.current) {
        seekFillRef.current.style.width = thumbPos;
      }
      if (seekThumbRef.current) {
        seekThumbRef.current.style.left = thumbPos;
      }
      if (seekTrackRef.current) {
        seekTrackRef.current.setAttribute('aria-valuenow', String(Number(clamped.toFixed(2))));
      }

      const nextBpm = getMidiBpmAtTime(midiRef.current, clamped);
      if (Math.abs(nextBpm - activeBpmRef.current) > 1e-4) {
        activeBpmRef.current = nextBpm;
        React.startTransition(() => {
          setMidiBpmAtPlayhead(nextBpm);
        });
      }
      const [nextNum, nextDen] = getMidiTimeSignatureAtTime(midiRef.current, clamped);
      if (nextNum !== activeTsRef.current[0] || nextDen !== activeTsRef.current[1]) {
        activeTsRef.current = [nextNum, nextDen];
        React.startTransition(() => {
          setActiveTimeSig([nextNum, nextDen]);
        });
      }
    },
    [duration],
  );

  useEffect(() => {
    timeUiListenerRef.current = syncPlayheadDom;
    return () => {
      if (timeUiListenerRef.current === syncPlayheadDom) {
        timeUiListenerRef.current = null;
      }
    };
  }, [syncPlayheadDom, timeUiListenerRef]);

  useEffect(() => {
    syncPlayheadDom(useStudioStore.getState().playheadSec);
  }, [syncPlayheadDom, project?.id, project?.midi, bottomPanelOpen]);
  const timeSignatureLabel = `${tsNumerator}/${tsDenominator}`;
  const playbackRate = project?.scene.audio.playbackRate ?? 1;
  const effectiveBpmExact = Math.max(1, midiBpmAtPlayhead * playbackRate);
  const effectiveBpm = Math.max(1, Math.round(effectiveBpmExact));
  const effectiveBpmDisplay =
    Math.abs(effectiveBpmExact - Math.round(effectiveBpmExact)) < 0.05
      ? String(Math.round(effectiveBpmExact))
      : effectiveBpmExact.toFixed(1);
  const midiBaseBpmDisplay =
    Math.abs(midiBpmAtPlayhead - Math.round(midiBpmAtPlayhead)) < 0.05
      ? String(Math.round(midiBpmAtPlayhead))
      : midiBpmAtPlayhead.toFixed(1);
  const minBpm = Math.max(15, Math.round(midiBpmAtPlayhead * 0.25));
  const maxBpm = Math.min(480, Math.round(midiBpmAtPlayhead * 2));
  const [tempoDraft, setTempoDraft] = useState(effectiveBpmDisplay);

  useEffect(() => {
    setTempoDraft(effectiveBpmDisplay);
  }, [effectiveBpmDisplay]);

  const applyPlaybackRate = useCallback(
    (rate: number) => {
      const clampedRate = Math.min(2, Math.max(0.25, Number(rate.toFixed(6))));
      updateAudio({ playbackRate: clampedRate });
      audioEngine.setPlaybackRate(clampedRate);
    },
    [audioEngine, updateAudio],
  );

  const applyTargetBpm = useCallback(
    (targetBpm: number) => {
      const clampedBpm = Math.min(maxBpm, Math.max(minBpm, targetBpm));
      applyPlaybackRate(clampedBpm / midiBpmAtPlayhead);
    },
    [applyPlaybackRate, maxBpm, midiBpmAtPlayhead, minBpm],
  );

  const seekTo = useCallback(
    (sec: number) => {
      const clamped = Math.min(duration, Math.max(0, sec));
      syncPlayheadDom(clamped);
      onSeek(clamped);
      setPlayheadSec(clamped);
    },
    [duration, onSeek, setPlayheadSec, syncPlayheadDom],
  );

  const getAnchorSec = useCallback(() => {
    const raw = isPlaying ? currentTimeRef.current : useStudioStore.getState().playheadSec;
    return Number(Math.min(loopMax, Math.max(0, raw)).toFixed(2));
  }, [isPlaying, loopMax]);

  const handleSetLoopA = useCallback(() => {
    const a = Math.min(loopMax - loopMinSpan, getAnchorSec());
    const b =
      loopEnd <= a + loopMinSpan ? Math.min(loopMax, Math.max(a + loopMinSpan, a + 4)) : loopEnd;
    setLoop(true, a, b);
    notifyToast('Loop A set', {
      description: `${formatTimecode(a)} → ${formatTimecode(b)}`,
      variant: 'success',
    });
  }, [getAnchorSec, loopEnd, loopMax, loopMinSpan, setLoop]);

  const handleSetLoopB = useCallback(() => {
    const b = Math.max(loopMinSpan, getAnchorSec());
    const a =
      loopStart >= b - loopMinSpan ? Math.max(0, Math.min(b - loopMinSpan, b - 4)) : loopStart;
    setLoop(true, a, b);
    notifyToast('Loop B set', {
      description: `${formatTimecode(a)} → ${formatTimecode(b)}`,
      variant: 'success',
    });
  }, [getAnchorSec, loopMinSpan, loopStart, setLoop]);

  const handleResetLoop = useCallback(() => {
    setLoop(false, 0, loopMax);
    notifyToast('A-B loop reset', {
      description: 'Restored full track range',
      variant: 'info',
    });
  }, [loopMax, setLoop]);

  useEffect(() => {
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
      if (e.key.toLowerCase() === 'l') {
        const proj = useStudioStore.getState().project;
        if (!proj) return;
        e.preventDefault();
        setLoop(!proj.loopEnabled);
      } else if (e.key === '[') {
        e.preventDefault();
        handleSetLoopA();
      } else if (e.key === ']') {
        e.preventDefault();
        handleSetLoopB();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleSetLoopA, handleSetLoopB, setLoop]);

  useEffect(() => {
    const el = seekBarRef.current;
    if (!el) return;
    const handleWheel = (e: WheelEvent) => {
      e.preventDefault();
      const primaryDelta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : -e.deltaY;
      if (primaryDelta === 0) return;
      const direction = primaryDelta > 0 ? 1 : -1;
      const step = e.shiftKey ? 0.25 : Math.min(5, Math.max(0.5, duration * 0.01));
      seekTo(currentTimeRef.current + direction * step);
    };
    el.addEventListener('wheel', handleWheel, { passive: false });
    return () => el.removeEventListener('wheel', handleWheel);
  }, [duration, seekTo]);

  if (!project) return <div />;

  const initialClamped = Math.min(duration, Math.max(0, currentTimeRef.current));
  const playheadPct = Math.min(100, Math.max(0, (initialClamped / duration) * 100));
  const loopStartPct = Math.min(100, Math.max(0, (loopStart / duration) * 100));
  const loopEndPct = Math.min(100, Math.max(loopStartPct, (loopEnd / duration) * 100));
  const isCustomLoopRange = loopStart > 0.05 || loopEnd < loopMax - 0.05;

  const startDragSeekbar = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    const updateFromClientX = (clientX: number) => {
      const el = seekTrackRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const usableW = Math.max(1, rect.width - 14);
      const ratio = Math.min(1, Math.max(0, (clientX - (rect.left + 7)) / usableW));
      seekTo(Number((ratio * duration).toFixed(2)));
    };
    updateFromClientX(e.clientX);
    const onMove = (ev: PointerEvent) => updateFromClientX(ev.clientX);
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const startDragLoopMarker = (which: 'A' | 'B', e: React.PointerEvent) => {
    e.stopPropagation();
    e.preventDefault();
    const updateFromClientX = (clientX: number) => {
      const el = rulerTrackRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0) return;
      const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
      const sec = Number((ratio * duration).toFixed(2));
      if (which === 'A') {
        const nextA = Math.min(loopEnd - loopMinSpan, Math.max(0, sec));
        setLoop(true, nextA, loopEnd);
      } else {
        const nextB = Math.max(loopStart + loopMinSpan, Math.min(loopMax, sec));
        setLoop(true, loopStart, nextB);
      }
    };
    updateFromClientX(e.clientX);
    const onMove = (ev: PointerEvent) => updateFromClientX(ev.clientX);
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const handleTogglePlay = async () => {
    if (isPlaying) {
      playRequestSeqRef.current += 1;
      const paused = audioEngine.pausePlayback();
      setPlayheadSec(paused);
      setPlaying(false);
    } else {
      const reqId = ++playRequestSeqRef.current;
      const idx = buildMidiIndex(project.midi, {
        sustainMode: project.scene.audio.sustainMode,
        sustainAmount: project.scene.audio.sustainAmount,
      });
      const started = await audioEngine.ensureStarted(project.scene.audio);
      if (!started || !isMountedRef.current || playRequestSeqRef.current !== reqId) {
        return;
      }
      let startAt = currentTimeRef.current >= duration ? 0 : currentTimeRef.current;
      if (project.loopEnabled && loopEnd > loopStart) {
        if (startAt < loopStart || startAt >= loopEnd) {
          startAt = loopStart;
          syncPlayheadDom(startAt);
          onSeek(startAt);
          setPlayheadSec(startAt);
        }
      }
      audioEngine.startPlayback(idx.audioNotes, startAt, project.scene.audio.playbackRate);
      setPlaying(true);
    }
  };

  const handleStop = () => {
    playRequestSeqRef.current += 1;
    audioEngine.pausePlayback();
    syncPlayheadDom(0);
    onSeek(0);
    setPlayheadSec(0);
    setPlaying(false);
  };

  const handleRulerClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
    seekTo(ratio * duration);
  };

  const handleSeekBarMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0) return;
    const usableW = Math.max(1, rect.width - 14);
    const ratio = Math.min(1, Math.max(0, (e.clientX - (rect.left + 7)) / usableW));
    const visualPct = Math.min(100, Math.max(0, ((e.clientX - rect.left) / rect.width) * 100));
    setHoverPreview({ sec: ratio * duration, pct: visualPct });
  };

  const handleAddCameraKeyframe = () => {
    const anchorSec = Number(
      Math.min(
        duration,
        Math.max(0, isPlaying ? currentTimeRef.current : useStudioStore.getState().playheadSec),
      ).toFixed(2),
    );
    const pose = liveCameraPose ?? {
      position: project.scene.camera.position,
      target: project.scene.camera.target,
      fov: project.scene.camera.fov,
    };
    addKeyframes([
      {
        time: anchorSec,
        property: 'camera.position',
        value: [...pose.position],
        easing: 'ease-in-out',
      },
      {
        time: anchorSec,
        property: 'camera.target',
        value: [...pose.target],
        easing: 'ease-in-out',
      },
      {
        time: anchorSec,
        property: 'camera.fov',
        value: pose.fov,
        easing: 'ease-in-out',
      },
    ]);
    notifyToast('Camera keyframe added', {
      description: `Anchored at ${formatTimecode(anchorSec)}`,
      variant: 'success',
    });
  };

  const keyframesEnabled = project.scene.keyframesEnabled ?? true;

  return (
    <div className="flex select-none flex-col border-t border-[#292933] bg-[#121216] noteloo-interactive">
      {/* Timeline Transport Header */}
      <div className="flex flex-col gap-2 border-b border-[#292933] bg-[#121216] px-3 py-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          {/* Left: Drawer Toggle + Transport Controls + Timecode */}
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="icon-sm"
              variant="ghost"
              onClick={() => togglePanel('bottom')}
              aria-label="Toggle timeline panel"
            >
              {bottomPanelOpen ? (
                <ChevronDown className="h-4 w-4" />
              ) : (
                <ChevronUp className="h-4 w-4" />
              )}
            </Button>

            <div className="flex items-center gap-1 rounded-full border border-[#292933] bg-[#0B0B0F] p-0.5">
              <Button
                size="icon-sm"
                variant="ghost"
                className="h-7 w-7 rounded-full"
                onClick={handleStop}
                aria-label="Stop"
              >
                <Square className="h-3 w-3" />
              </Button>
              <Button
                size="sm"
                variant="default"
                className="h-7 rounded-full px-3.5 gap-1.5 text-xs"
                onClick={() => void handleTogglePlay()}
              >
                {isPlaying ? (
                  <>
                    <Pause className="h-3.5 w-3.5" />
                    Pause
                  </>
                ) : (
                  <>
                    <Play className="h-3.5 w-3.5" />
                    Play
                  </>
                )}
              </Button>
            </div>

            <div className="flex items-center gap-1 rounded-md border border-[#292933] bg-[#0B0B0F] px-2.5 py-1 font-mono text-xs tabular-nums">
              <span ref={timecodeElRef} className="font-semibold text-[#E4E4E7]">
                {formatTimecode(initialClamped)}
              </span>
              <span className="text-[#52525B]">/</span>
              <span className="text-[#A1A1AA]">{formatTimecode(duration)}</span>
            </div>

            <PianoLoadingStatus preset={project.scene.audio.preset} />
          </div>

          {/* Right: Playback Tempo, Time Signature, Speed & Metronome */}
          <div className="flex items-center gap-1 rounded-md border border-[#292933] bg-[#0B0B0F] p-0.5">
            <Popover open={tempoOpen} onOpenChange={setTempoOpen}>
              <PopoverTrigger asChild>
                <Button
                  size="sm"
                  variant={Math.abs(playbackRate - 1) > 0.005 ? 'cyan' : 'ghost'}
                  className="h-6 px-2 gap-1 font-mono text-[11px]"
                  title={`Tempo: ${effectiveBpmDisplay} BPM (MIDI base: ${midiBaseBpmDisplay} BPM · ${timeSignatureLabel})`}
                >
                  <Gauge className="h-3 w-3" />
                  {effectiveBpmDisplay} BPM
                </Button>
              </PopoverTrigger>
              <PopoverContent align="end" className="w-64 space-y-3 p-3 noteloo-interactive">
                <div className="flex items-center justify-between">
                  <span className="font-display text-xs font-semibold text-[#E4E4E7]">
                    Tempo (BPM)
                  </span>
                  <span className="font-mono text-[10px] text-[#A1A1AA]">
                    MIDI {midiBaseBpmDisplay} · {timeSignatureLabel}
                  </span>
                </div>

                <div className="flex items-center gap-1.5">
                  <Button
                    size="icon-sm"
                    variant="secondary"
                    onClick={() => applyTargetBpm(effectiveBpm - 5)}
                    aria-label="Decrease tempo by 5 BPM"
                    title="-5 BPM"
                  >
                    <Minus className="h-3 w-3" />
                  </Button>
                  <Input
                    type="number"
                    min={minBpm}
                    max={maxBpm}
                    value={tempoDraft}
                    aria-label="Tempo BPM"
                    onChange={(e) => {
                      const raw = e.target.value;
                      setTempoDraft(raw);
                      const parsed = Number(raw);
                      if (Number.isFinite(parsed) && parsed >= minBpm && parsed <= maxBpm) {
                        applyTargetBpm(parsed);
                      }
                    }}
                    onBlur={() => {
                      const parsed = Number(tempoDraft);
                      if (Number.isFinite(parsed) && parsed > 0) {
                        applyTargetBpm(parsed);
                      } else {
                        setTempoDraft(String(effectiveBpm));
                      }
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        const parsed = Number(tempoDraft);
                        if (Number.isFinite(parsed) && parsed > 0) {
                          applyTargetBpm(parsed);
                        }
                        setTempoOpen(false);
                      }
                    }}
                    className="h-7 flex-1 select-text text-center font-mono text-xs"
                  />
                  <Button
                    size="icon-sm"
                    variant="secondary"
                    onClick={() => applyTargetBpm(effectiveBpm + 5)}
                    aria-label="Increase tempo by 5 BPM"
                    title="+5 BPM"
                  >
                    <Plus className="h-3 w-3" />
                  </Button>
                </div>

                <Slider
                  value={[effectiveBpm]}
                  min={minBpm}
                  max={maxBpm}
                  step={1}
                  onValueChange={([val]) => {
                    if (typeof val === 'number') {
                      applyTargetBpm(val);
                    }
                  }}
                  aria-label="Tempo BPM slider"
                />

                <div className="flex items-center justify-between text-[10px] text-[#A1A1AA]">
                  <span className="font-mono">{minBpm} BPM</span>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-6 px-2 gap-1 text-[10px]"
                    disabled={Math.abs(playbackRate - 1) <= 0.005}
                    onClick={() => applyPlaybackRate(1)}
                  >
                    <RotateCcw className="h-2.5 w-2.5" />
                    Reset ({midiBaseBpmDisplay})
                  </Button>
                  <span className="font-mono">{maxBpm} BPM</span>
                </div>
              </PopoverContent>
            </Popover>

            <span className="h-3.5 w-px bg-[#292933]" aria-hidden="true" />

            <span
              className="inline-flex h-6 items-center px-2 font-mono text-[11px] text-[#A1A1AA]"
              title={
                project.midi
                  ? `MIDI Time Signature at playhead: ${timeSignatureLabel}`
                  : 'Default Time Signature: 4/4'
              }
            >
              {timeSignatureLabel}
            </span>

            <span className="h-3.5 w-px bg-[#292933]" aria-hidden="true" />

            <Select
              value={String(playbackRate)}
              onValueChange={(v) => applyPlaybackRate(Number(v))}
            >
              <SelectTrigger className="h-6 w-[66px] border-0 bg-transparent px-1.5 font-mono text-[11px] shadow-none hover:bg-[#1C1C23]">
                <span>{Number(playbackRate.toFixed(2))}x</span>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="0.25">0.25x</SelectItem>
                <SelectItem value="0.5">0.5x</SelectItem>
                <SelectItem value="0.75">0.75x</SelectItem>
                <SelectItem value="1">1.0x</SelectItem>
                <SelectItem value="1.25">1.25x</SelectItem>
                <SelectItem value="1.5">1.5x</SelectItem>
                <SelectItem value="2">2.0x</SelectItem>
              </SelectContent>
            </Select>

            <span className="h-3.5 w-px bg-[#292933]" aria-hidden="true" />

            <Button
              size="sm"
              variant={metronomeEnabled ? 'cyan' : 'ghost'}
              className="h-6 px-2 gap-1 text-[11px]"
              onClick={() => {
                void audioEngine.ensureStarted(project.scene.audio);
                toggleMetronome();
              }}
              title={`Metronome synced to MIDI tempo (${effectiveBpmDisplay} BPM · ${timeSignatureLabel})`}
              aria-pressed={metronomeEnabled}
            >
              <MetronomeIcon className="h-3 w-3" />
              Metronome · {timeSignatureLabel}
            </Button>
          </div>
        </div>

        {/* Center MIDI Seekbar (click, drag, or scroll to scrub) */}
        <div
          ref={seekBarRef}
          onMouseMove={handleSeekBarMouseMove}
          onMouseLeave={() => setHoverPreview(null)}
          title="Click, drag, or scroll to seek MIDI (hold Shift for fine scrub)"
          className="relative flex w-full items-center"
        >
          {hoverPreview && (
            <div
              className="pointer-events-none absolute -top-7 z-20 -translate-x-1/2 rounded border border-[#292933] bg-[#09090B]/95 px-1.5 py-0.5 font-mono text-[10px] text-[#E4E4E7] shadow-md"
              style={{ left: `${hoverPreview.pct}%` }}
            >
              {formatTimecode(hoverPreview.sec)}
            </div>
          )}
          {(project.loopEnabled || isCustomLoopRange) && (
            <div
              className="pointer-events-none absolute top-1/2 z-10 h-2 -translate-y-1/2 rounded-full transition-colors"
              style={{
                left: `calc(${loopStartPct}% + ${(0.5 - loopStartPct / 100) * 14}px)`,
                right: `calc(${100 - loopEndPct}% - ${(0.5 - loopEndPct / 100) * 14}px)`,
                minWidth: '2px',
                backgroundColor: project.loopEnabled
                  ? 'rgba(34, 211, 238, 0.3)'
                  : 'rgba(34, 211, 238, 0.12)',
                borderLeft: '2px solid #22D3EE',
                borderRight: '2px solid #22D3EE',
              }}
            />
          )}
          <div
            ref={seekTrackRef}
            role="slider"
            tabIndex={0}
            aria-label="Seek MIDI playback"
            aria-valuemin={0}
            aria-valuemax={duration}
            aria-valuenow={Number(initialClamped.toFixed(2))}
            onPointerDown={startDragSeekbar}
            onKeyDown={(e) => {
              const step = e.shiftKey ? 0.25 : 1;
              if (e.key === 'ArrowRight') {
                e.preventDefault();
                seekTo(currentTimeRef.current + step);
              } else if (e.key === 'ArrowLeft') {
                e.preventDefault();
                seekTo(currentTimeRef.current - step);
              } else if (e.key === 'Home') {
                e.preventDefault();
                seekTo(0);
              } else if (e.key === 'End') {
                e.preventDefault();
                seekTo(duration);
              }
            }}
            className="relative flex w-full cursor-pointer touch-none select-none items-center py-1.5"
          >
            <div className="relative h-1.5 w-full overflow-hidden rounded-full bg-[#292933]">
              <div
                ref={seekFillRef}
                className="absolute inset-y-0 left-0 bg-[#8B5CF6]"
                style={{ width: `calc(${playheadPct}% + ${(0.5 - playheadPct / 100) * 14}px)` }}
              />
            </div>
            <div
              ref={seekThumbRef}
              className="pointer-events-none absolute top-1/2 z-20 h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border border-[#8B5CF6] bg-[#E4E4E7] shadow"
              style={{ left: `calc(${playheadPct}% + ${(0.5 - playheadPct / 100) * 14}px)` }}
            />
          </div>
        </div>
      </div>

      {/* Expandable Functional Timeline (Ruler + Zoom, A-B Loop, Camera Keyframes) */}
      {bottomPanelOpen && (
        <div
          className={`noteloo-timeline-scroll max-h-44 overflow-y-auto bg-[#09090B] ${
            timelineZoom > 1 ? 'overflow-x-auto' : 'overflow-x-hidden'
          }`}
        >
          <div
            className="relative min-w-full"
            style={{ width: `${Math.max(100, timelineZoom * 100)}%` }}
          >
            {/* Sticky Time Ruler + Zoom */}
            <div className="sticky top-0 z-30 flex h-9 items-center border-b border-[#292933] bg-[#0D0D12]">
              <div className="sticky left-0 z-50 flex h-full w-72 shrink-0 items-center justify-between gap-2 border-r border-[#292933] bg-[#101016] px-2.5">
                <div className="flex items-center gap-2">
                  <span className="font-display text-[11px] font-semibold tracking-tight text-[#E4E4E7]">
                    Timeline
                  </span>
                  <span className="font-mono text-[10px] tabular-nums text-[#71717A]">
                    {formatTimecode(duration)}
                  </span>
                </div>
                <div className="flex items-center gap-0.5 rounded border border-[#292933] bg-[#0B0B0F] px-0.5 py-0.5">
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    className="h-5 w-5"
                    onClick={() => setTimelineZoom(timelineZoom - 0.25)}
                    aria-label="Zoom out timeline"
                  >
                    <ZoomOut className="h-3 w-3" />
                  </Button>
                  <span className="w-9 text-center font-mono text-[10px] tabular-nums text-[#A1A1AA]">
                    {Math.round(timelineZoom * 100)}%
                  </span>
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    className="h-5 w-5"
                    onClick={() => setTimelineZoom(timelineZoom + 0.25)}
                    aria-label="Zoom in timeline"
                  >
                    <ZoomIn className="h-3 w-3" />
                  </Button>
                </div>
              </div>
              <div className="h-full min-w-0 flex-1 bg-[#0A0A0F] px-3">
                <div
                  ref={rulerTrackRef}
                  onClick={handleRulerClick}
                  className="relative h-full w-full cursor-pointer"
                  title="Click anywhere on the ruler to seek"
                >
                  {rulerTicks.map((tick) => {
                    const alignClass =
                      tick.pct < 3
                        ? 'translate-x-0'
                        : tick.pct > 94
                          ? '-translate-x-full'
                          : '-translate-x-1/2';
                    return (
                      <React.Fragment key={tick.sec}>
                        <div
                          className={`pointer-events-none absolute bottom-0 w-px ${
                            tick.major ? 'h-2.5 bg-[#3F3F4E]' : 'h-1.5 bg-[#272732]'
                          }`}
                          style={{ left: `${tick.pct}%` }}
                        />
                        {tick.major && tick.label && (
                          <span
                            className={`pointer-events-none absolute top-2 font-mono text-[10px] tabular-nums text-[#A1A1AA] ${alignClass}`}
                            style={{ left: `${tick.pct}%` }}
                          >
                            {tick.label}
                          </span>
                        )}
                      </React.Fragment>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Functional Lanes + Vertical Grid Overlay */}
            <div className="relative">
              {/* Vertical Gridlines & Active Loop Column */}
              <div className="pointer-events-none absolute inset-y-0 left-72 right-0 z-0 px-3">
                <div className="relative h-full w-full">
                  {rulerTicks
                    .filter((t) => t.major && t.pct > 0 && t.pct < 100)
                    .map((t) => (
                      <div
                        key={t.sec}
                        className="absolute inset-y-0 w-px bg-[#292933]/40"
                        style={{ left: `${t.pct}%` }}
                      />
                    ))}
                  {(project.loopEnabled || isCustomLoopRange) && (
                    <div
                      className="absolute inset-y-0 border-x border-[#22D3EE]/30"
                      style={{
                        left: `${loopStartPct}%`,
                        width: `${Math.max(0.5, loopEndPct - loopStartPct)}%`,
                        backgroundColor: project.loopEnabled
                          ? 'rgba(34, 211, 238, 0.06)'
                          : 'rgba(34, 211, 238, 0.025)',
                      }}
                    />
                  )}
                </div>
              </div>

              {/* Row 1: A-B Loop (All Loop Controls + Draggable A/B Handles) */}
              <div className="flex h-9 items-center border-b border-[#292933]/70 bg-[#0B0B10]/80">
                <div className="sticky left-0 z-40 flex h-full w-72 shrink-0 items-center justify-between gap-1 border-r border-[#292933] bg-[#121218] px-2.5">
                  <div className="flex items-center gap-0.5">
                    <Button
                      size="sm"
                      variant={project.loopEnabled ? 'cyan' : 'ghost'}
                      className="h-6 px-2 gap-1 text-[11px]"
                      onClick={() => setLoop(!project.loopEnabled)}
                      title="Toggle A-B loop playback (L)"
                      aria-pressed={project.loopEnabled}
                    >
                      <Repeat className="h-3 w-3" />
                      {isCustomLoopRange ? 'A-B' : 'Loop'}
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-6 px-1.5 font-mono text-[10px] text-[#22D3EE] hover:text-[#22D3EE]"
                      onClick={handleSetLoopA}
                      title="Set Loop Start (A) at playhead ([)"
                    >
                      A
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-6 px-1.5 font-mono text-[10px] text-[#22D3EE] hover:text-[#22D3EE]"
                      onClick={handleSetLoopB}
                      title="Set Loop End (B) at playhead (])"
                    >
                      B
                    </Button>
                  </div>

                  <Popover open={loopPopoverOpen} onOpenChange={setLoopPopoverOpen}>
                    <PopoverTrigger asChild>
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-6 px-1.5 font-mono text-[10px] tabular-nums text-[#A1A1AA] hover:text-[#E4E4E7]"
                        title="Edit A-B loop start and end times"
                      >
                        {formatTimecode(loopStart)}–{formatTimecode(loopEnd)}
                      </Button>
                    </PopoverTrigger>
                    <PopoverContent
                      align="start"
                      className="w-72 space-y-3 p-3 noteloo-interactive"
                    >
                      <div className="flex items-center justify-between">
                        <div>
                          <p className="font-display text-xs font-semibold text-[#E4E4E7]">
                            A-B Loop Range
                          </p>
                          <p className="text-[10px] text-[#A1A1AA]">
                            Repeat a section between A and B. Shortcuts: L, [, ]
                          </p>
                        </div>
                        <Switch
                          aria-label="Enable A-B loop"
                          checked={project.loopEnabled}
                          onCheckedChange={(checked) => setLoop(checked)}
                        />
                      </div>

                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between text-[11px]">
                          <span className="font-mono font-semibold text-[#22D3EE]">
                            A (Start): {formatTimecode(loopStart)}
                          </span>
                          <div className="flex items-center gap-1">
                            <Button
                              size="sm"
                              variant="ghost"
                              className="h-5 px-1.5 font-mono text-[10px]"
                              onClick={() =>
                                setLoop(project.loopEnabled, Math.max(0, loopStart - 0.5), loopEnd)
                              }
                            >
                              -0.5s
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              className="h-5 px-1.5 font-mono text-[10px]"
                              onClick={() =>
                                setLoop(
                                  project.loopEnabled,
                                  Math.min(loopEnd - loopMinSpan, loopStart + 0.5),
                                  loopEnd,
                                )
                              }
                            >
                              +0.5s
                            </Button>
                            <Button
                              size="sm"
                              variant="secondary"
                              className="h-5 px-1.5 text-[10px]"
                              onClick={handleSetLoopA}
                            >
                              Playhead
                            </Button>
                          </div>
                        </div>
                        <Slider
                          aria-label="Loop A start time"
                          min={0}
                          max={Math.max(0.05, loopEnd - loopMinSpan)}
                          step={0.05}
                          value={[loopStart]}
                          onValueChange={([v]) => {
                            if (typeof v === 'number') {
                              setLoop(true, v, loopEnd);
                            }
                          }}
                        />
                      </div>

                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between text-[11px]">
                          <span className="font-mono font-semibold text-[#22D3EE]">
                            B (End): {formatTimecode(loopEnd)}
                          </span>
                          <div className="flex items-center gap-1">
                            <Button
                              size="sm"
                              variant="ghost"
                              className="h-5 px-1.5 font-mono text-[10px]"
                              onClick={() =>
                                setLoop(
                                  project.loopEnabled,
                                  loopStart,
                                  Math.max(loopStart + loopMinSpan, loopEnd - 0.5),
                                )
                              }
                            >
                              -0.5s
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              className="h-5 px-1.5 font-mono text-[10px]"
                              onClick={() =>
                                setLoop(
                                  project.loopEnabled,
                                  loopStart,
                                  Math.min(loopMax, loopEnd + 0.5),
                                )
                              }
                            >
                              +0.5s
                            </Button>
                            <Button
                              size="sm"
                              variant="secondary"
                              className="h-5 px-1.5 text-[10px]"
                              onClick={handleSetLoopB}
                            >
                              Playhead
                            </Button>
                          </div>
                        </div>
                        <Slider
                          aria-label="Loop B end time"
                          min={Math.min(loopMax - 0.05, loopStart + loopMinSpan)}
                          max={loopMax}
                          step={0.05}
                          value={[loopEnd]}
                          onValueChange={([v]) => {
                            if (typeof v === 'number') {
                              setLoop(true, loopStart, v);
                            }
                          }}
                        />
                      </div>

                      <div className="flex items-center justify-between border-t border-[#292933] pt-2">
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-6 px-2 text-[10px]"
                          onClick={() => seekTo(loopStart)}
                        >
                          Jump to A
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-6 px-2 gap-1 text-[10px]"
                          disabled={!project.loopEnabled && !isCustomLoopRange}
                          onClick={handleResetLoop}
                        >
                          <RotateCcw className="h-2.5 w-2.5" />
                          Reset Full
                        </Button>
                      </div>
                    </PopoverContent>
                  </Popover>
                </div>

                <div className="relative z-10 h-full min-w-0 flex-1 px-3">
                  <div
                    onClick={handleRulerClick}
                    className="relative h-full w-full cursor-pointer"
                    title="Drag A or B handles to set loop range, or click to seek"
                  >
                    <div
                      className="pointer-events-none absolute inset-y-1.5 rounded border transition-colors"
                      style={{
                        left: `${loopStartPct}%`,
                        width: `${Math.max(0.5, loopEndPct - loopStartPct)}%`,
                        borderColor: project.loopEnabled
                          ? 'rgba(34, 211, 238, 0.6)'
                          : 'rgba(34, 211, 238, 0.22)',
                        backgroundColor: project.loopEnabled
                          ? 'rgba(34, 211, 238, 0.16)'
                          : 'rgba(34, 211, 238, 0.05)',
                      }}
                    />
                    <button
                      type="button"
                      onPointerDown={(e) => startDragLoopMarker('A', e)}
                      onClick={(e) => e.stopPropagation()}
                      title={`Drag Loop A (${formatTimecode(loopStart)})`}
                      className={`absolute top-1/2 z-20 flex h-5 -translate-x-1/2 -translate-y-1/2 cursor-ew-resize items-center rounded px-1.5 font-mono text-[9px] font-bold shadow transition-colors ${
                        project.loopEnabled
                          ? 'bg-[#22D3EE] text-[#09090B] hover:bg-[#67E8F9]'
                          : 'border border-[#22D3EE]/50 bg-[#121218] text-[#22D3EE] hover:bg-[#22D3EE] hover:text-[#09090B]'
                      }`}
                      style={{ left: `${loopStartPct}%` }}
                    >
                      A
                    </button>
                    <button
                      type="button"
                      onPointerDown={(e) => startDragLoopMarker('B', e)}
                      onClick={(e) => e.stopPropagation()}
                      title={`Drag Loop B (${formatTimecode(loopEnd)})`}
                      className={`absolute top-1/2 z-20 flex h-5 -translate-x-1/2 -translate-y-1/2 cursor-ew-resize items-center rounded px-1.5 font-mono text-[9px] font-bold shadow transition-colors ${
                        project.loopEnabled
                          ? 'bg-[#22D3EE] text-[#09090B] hover:bg-[#67E8F9]'
                          : 'border border-[#22D3EE]/50 bg-[#121218] text-[#22D3EE] hover:bg-[#22D3EE] hover:text-[#09090B]'
                      }`}
                      style={{ left: `${loopEndPct}%` }}
                    >
                      B
                    </button>
                  </div>
                </div>
              </div>

              {/* Row 2: Camera Keyframes (All Keyframe Controls + Diamond Markers) */}
              <div className="flex h-9 items-center border-b border-[#292933]/60 bg-[#0B0B10]/80">
                <div className="sticky left-0 z-40 flex h-full w-72 shrink-0 items-center justify-between gap-1.5 border-r border-[#292933] bg-[#121218] px-2.5">
                  <div className="flex items-center gap-1">
                    <Button
                      size="sm"
                      variant={keyframesEnabled ? 'cyan' : 'ghost'}
                      className="h-6 px-2 text-[11px]"
                      onClick={() => {
                        const next = !keyframesEnabled;
                        setKeyframesEnabled(next);
                        notifyToast(next ? 'Keyframes enabled' : 'Keyframes disabled', {
                          description: next
                            ? 'Timeline keyframes are active.'
                            : 'Your saved keyframes are paused and preserved.',
                          variant: 'info',
                        });
                      }}
                      aria-pressed={keyframesEnabled}
                      title={
                        keyframesEnabled
                          ? 'Disable keyframes temporarily without deleting them'
                          : 'Re-enable saved keyframes'
                      }
                    >
                      {keyframesEnabled ? 'KF On' : 'KF Off'}
                    </Button>
                    <Button
                      size="sm"
                      variant="secondary"
                      className="h-6 px-2 gap-1 text-[11px] text-[#E4E4E7]"
                      onClick={handleAddCameraKeyframe}
                      title="Anchor current camera angle at playhead"
                    >
                      <Diamond
                        className={`h-3 w-3 ${keyframesEnabled ? 'text-[#22D3EE]' : 'text-[#71717A]'}`}
                      />
                      Keyframe Camera
                    </Button>
                  </div>
                  <span
                    className="rounded border border-[#292933] bg-[#1C1C23] px-1.5 py-0.5 font-mono text-[9px] tabular-nums text-[#A1A1AA]"
                    title={`${keyframeGroups.length} saved camera keyframe${keyframeGroups.length === 1 ? '' : 's'}`}
                  >
                    {keyframeGroups.length}
                  </span>
                </div>

                <div className="relative z-10 h-full min-w-0 flex-1 px-3">
                  <div onClick={handleRulerClick} className="relative h-full w-full cursor-pointer">
                    {keyframeGroups.length === 0 ? (
                      <div className="pointer-events-none flex h-full items-center truncate text-[10px] text-[#71717A]">
                        Click &ldquo;Keyframe Camera&rdquo; on the left to anchor the camera at the
                        playhead
                      </div>
                    ) : (
                      keyframeGroups.map((group) => {
                        const isCameraOnly = group.properties.every((p) => p.startsWith('camera.'));
                        const label = isCameraOnly ? 'Camera' : group.properties.join(', ');
                        return (
                          <button
                            key={`${group.time.toFixed(2)}-${group.ids[0]}`}
                            type="button"
                            title={`${label} @ ${formatTimecode(group.time)}${keyframesEnabled ? '' : ' (disabled)'} (click to remove)`}
                            onClick={(e) => {
                              e.stopPropagation();
                              removeKeyframes(group.ids);
                            }}
                            className={`absolute top-1/2 z-20 flex -translate-x-1/2 -translate-y-1/2 items-center gap-1 rounded px-1 py-0.5 transition-colors hover:bg-[#EF4444]/15 hover:text-[#EF4444] ${
                              keyframesEnabled ? 'text-[#22D3EE]' : 'text-[#71717A] opacity-50'
                            }`}
                            style={{ left: `${(group.time / duration) * 100}%` }}
                          >
                            <Diamond className="h-3.5 w-3.5 fill-current" />
                          </button>
                        );
                      })
                    )}
                  </div>
                </div>
              </div>
            </div>

            {/* Playhead Needle */}
            <div className="pointer-events-none absolute inset-y-0 left-72 right-0 z-30 px-3">
              <div className="relative h-full w-full">
                <div
                  ref={playheadNeedleRef}
                  className="absolute inset-y-0 w-0.5 bg-[#22D3EE] shadow-[0_0_8px_#22D3EE]"
                  style={{ left: `${playheadPct}%` }}
                >
                  <div className="absolute -left-[4px] top-0 h-2.5 w-2.5 rounded-b-sm bg-[#22D3EE] shadow-[0_0_6px_#22D3EE]" />
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
