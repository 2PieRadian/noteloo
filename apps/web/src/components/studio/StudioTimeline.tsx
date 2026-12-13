import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { computeMidiEnergyPeaks, PianoAudioEngine } from '@noteloo/audio-engine';
import { useStudioStore } from '@noteloo/editor-core';
import { buildMidiIndex, getMidiBpmAtTime, getMidiTimeSignatureAtTime } from '@noteloo/midi-engine';
import {
  Badge,
  Button,
  Input,
  Popover,
  PopoverContent,
  PopoverTrigger,
  ScrollArea,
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

  const energyPeaks = useMemo(
    () => computeMidiEnergyPeaks(project?.midi ?? null, 120),
    [project?.midi],
  );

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

  const seekBarRef = useRef<HTMLDivElement>(null);
  const seekTrackRef = useRef<HTMLDivElement>(null);
  const seekFillRef = useRef<HTMLDivElement>(null);
  const seekThumbRef = useRef<HTMLDivElement>(null);
  const timecodeElRef = useRef<HTMLSpanElement>(null);
  const playheadNeedleRef = useRef<HTMLDivElement>(null);
  const rulerTrackRef = useRef<HTMLDivElement>(null);
  const currentTimeRef = useRef(0);
  const midiRef = useRef(project?.midi ?? null);
  midiRef.current = project?.midi ?? null;

  const [hoverPreview, setHoverPreview] = useState<{ sec: number; pct: number } | null>(null);
  const [tempoOpen, setTempoOpen] = useState(false);
  const [loopPopoverOpen, setLoopPopoverOpen] = useState(false);

  const loopMax = Math.max(0.5, project?.duration ?? duration);
  const loopMinSpan = Math.min(0.25, loopMax);
  const loopStart = Math.max(
    0,
    Math.min(loopMax - loopMinSpan, project?.loopStart ?? 0),
  );
  const loopEnd = Math.max(
    loopStart + loopMinSpan,
    Math.min(loopMax, (project?.loopEnd ?? 0) > (project?.loopStart ?? 0) ? (project?.loopEnd ?? loopMax) : loopMax),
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
      loopEnd <= a + loopMinSpan
        ? Math.min(loopMax, Math.max(a + loopMinSpan, a + 4))
        : loopEnd;
    setLoop(true, a, b);
    notifyToast('Loop A set', {
      description: `${formatTimecode(a)} → ${formatTimecode(b)}`,
      variant: 'success',
    });
  }, [getAnchorSec, loopEnd, loopMax, loopMinSpan, setLoop]);

  const handleSetLoopB = useCallback(() => {
    const b = Math.max(loopMinSpan, getAnchorSec());
    const a =
      loopStart >= b - loopMinSpan
        ? Math.max(0, Math.min(b - loopMinSpan, b - 4))
        : loopStart;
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
      await audioEngine.ensureStarted(project.scene.audio);
      const paused = audioEngine.pausePlayback();
      setPlayheadSec(paused);
      setPlaying(false);
    } else {
      const idx = buildMidiIndex(project.midi, {
        sustainMode: project.scene.audio.sustainMode,
        sustainAmount: project.scene.audio.sustainAmount,
      });
      audioEngine.setActiveNotes(idx.audioNotes);
      await audioEngine.ensureStarted(project.scene.audio);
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
    <div className="flex flex-col border-t border-[#292933] bg-[#121216] noteloo-interactive">
      {/* Timeline Transport Header */}
      <div className="flex flex-col gap-3 border-b border-[#292933] px-3 py-1.5">
        <div className="grid w-full grid-cols-[1fr_auto_1fr] items-center gap-2">
          <div className="flex shrink-0 items-center gap-1.5 justify-self-start">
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
            <Button size="icon-sm" variant="ghost" onClick={handleStop} aria-label="Stop">
              <Square className="h-3 w-3" />
            </Button>
            <span ref={timecodeElRef} className="ml-2 font-mono text-xs text-[#E4E4E7]">
              {formatTimecode(initialClamped)}
            </span>
            <span className="font-mono text-xs text-[#A1A1AA]">/ {formatTimecode(duration)}</span>
          </div>

          <Button
            size="sm"
            variant="default"
            className="h-7 justify-self-center rounded-full px-3.5 gap-1.5 text-xs"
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

          <div className="justify-self-end" aria-hidden="true" />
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

        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <div className="flex items-center rounded-md border border-[#292933] bg-[#0B0B0F] p-0.5">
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
            <Popover open={loopPopoverOpen} onOpenChange={setLoopPopoverOpen}>
              <PopoverTrigger asChild>
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-6 px-1.5 font-mono text-[10px] text-[#A1A1AA] hover:text-[#E4E4E7]"
                  title="Edit A-B loop start and end times"
                >
                  {formatTimecode(loopStart)}–{formatTimecode(loopEnd)}
                </Button>
              </PopoverTrigger>
              <PopoverContent align="start" className="w-72 space-y-3 p-3 noteloo-interactive">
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
                          setLoop(project.loopEnabled, loopStart, Math.min(loopMax, loopEnd + 0.5))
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

          <Popover open={tempoOpen} onOpenChange={setTempoOpen}>
            <PopoverTrigger asChild>
              <Button
                size="sm"
                variant={Math.abs(playbackRate - 1) > 0.005 ? 'cyan' : 'secondary'}
                className="h-7 px-2 gap-1 text-[11px] font-mono"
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
                  className="h-7 flex-1 text-center font-mono text-xs"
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

          <span
            className="inline-flex h-7 items-center rounded-md border border-[#292933] bg-[#0B0B0F] px-2 font-mono text-[11px] text-[#E4E4E7]"
            title={
              project.midi
                ? `MIDI Time Signature at playhead: ${timeSignatureLabel}`
                : 'Default Time Signature: 4/4'
            }
          >
            {timeSignatureLabel}
          </span>

          <Select
            value={String(playbackRate)}
            onValueChange={(v) => applyPlaybackRate(Number(v))}
          >
            <SelectTrigger className="h-7 w-[72px] text-[11px] font-mono">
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

          <Button
            size="sm"
            variant={metronomeEnabled ? 'cyan' : 'ghost'}
            className="h-7 px-2 gap-1 text-[11px]"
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

          <div className="flex items-center rounded-md border border-[#292933] bg-[#0B0B0F] p-0.5">
            <Button
              size="sm"
              variant={keyframesEnabled ? 'cyan' : 'ghost'}
              className="h-6 px-2 gap-1 text-[11px]"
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
              variant="ghost"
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

          <div className="flex items-center gap-1 border-l border-[#292933] pl-2">
            <Button
              size="icon-sm"
              variant="ghost"
              onClick={() => setTimelineZoom(timelineZoom - 0.25)}
              aria-label="Zoom out timeline"
            >
              <ZoomOut className="h-3.5 w-3.5" />
            </Button>
            <span className="font-mono text-[10px] text-[#A1A1AA]">
              {Math.round(timelineZoom * 100)}%
            </span>
            <Button
              size="icon-sm"
              variant="ghost"
              onClick={() => setTimelineZoom(timelineZoom + 0.25)}
              aria-label="Zoom in timeline"
            >
              <ZoomIn className="h-3.5 w-3.5" />
            </Button>
          </div>
        </div>
      </div>

      {/* Expandable Multi-Track Timeline */}
      {bottomPanelOpen && (
        <ScrollArea className="h-48">
          <div
            className="relative min-w-full"
            style={{ width: `${Math.max(100, timelineZoom * 100)}%` }}
          >
            {/* Time Ruler + Scrubber */}
            <div className="flex h-7 items-center border-b border-[#292933] bg-[#09090B]">
              <div className="w-36 shrink-0 border-r border-[#292933] px-3 text-[10px] font-medium text-[#71717A]">
                Timeline
              </div>
              <div
                ref={rulerTrackRef}
                onClick={handleRulerClick}
                className="relative h-full flex-1 cursor-pointer"
              >
                {/* A-B Loop Region & Draggable Handles */}
                {(project.loopEnabled || isCustomLoopRange) && (
                  <>
                    <div
                      className="pointer-events-none absolute inset-y-0 border-x border-[#22D3EE]/70"
                      style={{
                        left: `${loopStartPct}%`,
                        width: `${Math.max(0.5, loopEndPct - loopStartPct)}%`,
                        backgroundColor: project.loopEnabled
                          ? 'rgba(34, 211, 238, 0.16)'
                          : 'rgba(34, 211, 238, 0.06)',
                      }}
                    />
                    <button
                      type="button"
                      onPointerDown={(e) => startDragLoopMarker('A', e)}
                      onClick={(e) => e.stopPropagation()}
                      title={`Drag Loop A (${formatTimecode(loopStart)})`}
                      className="absolute top-0 z-10 flex h-3.5 -translate-x-1/2 cursor-ew-resize items-center rounded-b bg-[#22D3EE] px-1 font-mono text-[9px] font-bold text-[#09090B] shadow hover:bg-[#67E8F9]"
                      style={{ left: `${loopStartPct}%` }}
                    >
                      A
                    </button>
                    <button
                      type="button"
                      onPointerDown={(e) => startDragLoopMarker('B', e)}
                      onClick={(e) => e.stopPropagation()}
                      title={`Drag Loop B (${formatTimecode(loopEnd)})`}
                      className="absolute top-0 z-10 flex h-3.5 -translate-x-1/2 cursor-ew-resize items-center rounded-b bg-[#22D3EE] px-1 font-mono text-[9px] font-bold text-[#09090B] shadow hover:bg-[#67E8F9]"
                      style={{ left: `${loopEndPct}%` }}
                    >
                      B
                    </button>
                  </>
                )}
                {[0, 0.25, 0.5, 0.75, 1].map((mark) => (
                  <span
                    key={mark}
                    className={`pointer-events-none absolute top-1.5 font-mono text-[10px] text-[#A1A1AA] ${
                      mark === 0
                        ? 'translate-x-1'
                        : mark === 1
                          ? '-translate-x-full pr-1'
                          : '-translate-x-1/2'
                    }`}
                    style={{ left: `${mark * 100}%` }}
                  >
                    {formatTimecode(duration * mark)}
                  </span>
                ))}
                {/* Keyframe Diamonds */}
                {keyframeGroups.map((group) => {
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
                      className={`absolute bottom-0.5 -translate-x-1/2 hover:text-[#EF4444] ${
                        keyframesEnabled ? 'text-[#22D3EE]' : 'text-[#71717A] opacity-50'
                      }`}
                      style={{ left: `${(group.time / duration) * 100}%` }}
                    >
                      <Diamond className="h-3 w-3 fill-current" />
                    </button>
                  );
                })}
              </div>
            </div>

            {/* MIDI Energy Waveform Strip */}
            <div className="flex h-8 items-center border-b border-[#292933] bg-[#0F0F14]">
              <div className="w-36 shrink-0 border-r border-[#292933] px-3 text-[11px] font-medium text-[#A1A1AA]">
                Audio Energy
              </div>
              <div
                onClick={handleRulerClick}
                className="relative flex h-full flex-1 cursor-pointer items-end gap-px px-1 py-1"
              >
                {energyPeaks.map((amp, i) => (
                  <div
                    key={i}
                    className="flex-1 rounded-t-sm bg-[#8B5CF6]/65"
                    style={{ height: `${Math.round(amp * 100)}%` }}
                  />
                ))}
              </div>
            </div>

            {/* Timeline Lanes */}
            {project.timelineTracks.map((track) => (
              <div
                key={track.id}
                className="flex h-9 items-center border-b border-[#292933]/70 bg-[#121216]"
              >
                <div className="flex w-36 shrink-0 items-center justify-between border-r border-[#292933] px-3">
                  <span className="truncate text-[11px] font-medium text-[#E4E4E7]">
                    {track.name}
                  </span>
                  <Badge variant="secondary" className="px-1 py-0 text-[9px] uppercase">
                    {track.kind}
                  </Badge>
                </div>
                <div className="relative h-full flex-1 bg-[#09090B]/40">
                  {track.clips.map((clip) => {
                    const leftPct = Math.min(100, (clip.startTime / duration) * 100);
                    const widthPct = Math.max(
                      2,
                      Math.min(100 - leftPct, ((clip.endTime - clip.startTime) / duration) * 100),
                    );
                    return (
                      <div
                        key={clip.id}
                        className="absolute bottom-1.5 top-1.5 flex items-center overflow-hidden rounded-md border px-2 text-[10px] font-medium text-[#E4E4E7]"
                        style={{
                          left: `${leftPct}%`,
                          width: `${widthPct}%`,
                          borderColor: clip.color,
                          backgroundColor: `${clip.color}28`,
                        }}
                      >
                        <span className="truncate">{clip.label}</span>
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}

            {/* Playhead Needle */}
            <div
              className="pointer-events-none absolute bottom-0 top-0 left-36 right-0"
            >
              <div
                ref={playheadNeedleRef}
                className="absolute bottom-0 top-0 w-0.5 bg-[#22D3EE] shadow-[0_0_8px_#22D3EE]"
                style={{ left: `${playheadPct}%` }}
              />
            </div>
          </div>
        </ScrollArea>
      )}
    </div>
  );
}
