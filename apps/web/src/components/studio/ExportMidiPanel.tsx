import React, { useEffect, useMemo, useState } from 'react';
import { useStudioStore } from '@noteloo/editor-core';
import { exportParsedMidiToBytes, midiToNoteName, type MidiExportResult } from '@noteloo/midi-engine';
import { summarizeMidiPerformance } from '@noteloo/shared';
import { Badge, Button, Input, Label, Switch, cn } from '@noteloo/ui';
import {
  CheckCircle2,
  Download,
  Music2,
  Sliders,
  Volume2,
  VolumeX,
  XCircle,
} from 'lucide-react';
import { notifyToast } from '../../lib/toast.js';

function formatClock(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function ExportMidiPanel({ onClose }: { onClose?: () => void }): React.JSX.Element {
  const project = useStudioStore((s) => s.project);
  const toggleTrackMute = useStudioStore((s) => s.toggleTrackMute);
  const toggleTrackSolo = useStudioStore((s) => s.toggleTrackSolo);

  const midi = project?.midi ?? null;
  const playbackRate = project?.scene.audio.playbackRate ?? 1;

  const [fileName, setFileName] = useState(project?.title || 'noteloo-performance');
  const [includeMutedTracks, setIncludeMutedTracks] = useState(false);
  const [includeControlEvents, setIncludeControlEvents] = useState(true);
  const [splitByHand, setSplitByHand] = useState(false);
  const [applyPlaybackSpeed, setApplyPlaybackSpeed] = useState(false);
  const [startTime, setStartTime] = useState(0);
  const [endTime, setEndTime] = useState(midi ? Number(midi.duration.toFixed(2)) : 0);
  const [lastExport, setLastExport] = useState<{
    result: MidiExportResult;
    url: string;
  } | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    setFileName(project?.title || midi?.name || 'noteloo-performance');
    setStartTime(0);
    setEndTime(midi ? Number(midi.duration.toFixed(2)) : 0);
    setErrorMsg(null);
  }, [project?.id, project?.title, midi?.id, midi?.duration, midi?.name]);

  useEffect(() => {
    return () => {
      if (lastExport?.url) URL.revokeObjectURL(lastExport.url);
    };
  }, [lastExport]);

  const performance = useMemo(() => summarizeMidiPerformance(midi), [midi]);

  const previewStats = useMemo(() => {
    if (!midi) return null;
    const hasSolo = midi.tracks.some((t) => t.solo);
    const activeTracks = includeMutedTracks
      ? midi.tracks
      : midi.tracks.filter((t) => (hasSolo ? t.solo : !t.muted));

    const safeEnd = endTime > startTime ? endTime : midi.duration;
    let noteCount = 0;
    let controlCount = 0;
    for (const tr of activeTracks) {
      noteCount += tr.notes.filter(
        (n) => n.time + n.duration > startTime + 1e-4 && n.time < safeEnd - 1e-4,
      ).length;
      if (includeControlEvents) {
        const ccs =
          tr.controlEvents && tr.controlEvents.length > 0 ? tr.controlEvents : tr.sustainEvents ?? [];
        controlCount += ccs.filter(
          (c) => c.time >= startTime - 1e-4 && c.time <= safeEnd + 1e-4,
        ).length;
      }
    }

    const effectiveScale = applyPlaybackSpeed ? playbackRate : 1;
    const spanSec = Math.max(0.1, (safeEnd - startTime) / effectiveScale);
    return {
      activeTracks: activeTracks.length,
      noteCount,
      controlCount,
      spanSec,
    };
  }, [
    midi,
    includeMutedTracks,
    includeControlEvents,
    startTime,
    endTime,
    applyPlaybackSpeed,
    playbackRate,
  ]);

  if (!project || !midi) {
    return (
      <div className="rounded-xl border border-dashed border-[#292933] bg-[#09090B] p-8 text-center">
        <Music2 className="mx-auto mb-3 h-8 w-8 text-[#8B5CF6]" />
        <p className="text-sm font-medium text-[#E4E4E7]">No MIDI data in this project</p>
        <p className="mt-1 text-xs text-[#A1A1AA]">
          Upload or record a MIDI performance first to export a Standard MIDI (.mid) file.
        </p>
      </div>
    );
  }

  const handleExportMidi = () => {
    setErrorMsg(null);
    if (lastExport?.url) {
      URL.revokeObjectURL(lastExport.url);
      setLastExport(null);
    }

    try {
      const exported = exportParsedMidiToBytes(midi, {
        fileName,
        includeMutedTracks,
        includeControlEvents,
        splitByHand,
        startTime,
        endTime,
        tempoScale: applyPlaybackSpeed ? playbackRate : 1,
      });

      const blob = new Blob([exported.bytes.buffer as ArrayBuffer], { type: exported.mimeType });
      const url = URL.createObjectURL(blob);
      setLastExport({ result: exported, url });

      const a = document.createElement('a');
      a.href = url;
      a.download = exported.fileName;
      document.body.appendChild(a);
      a.click();
      a.remove();

      notifyToast('MIDI file exported', {
        description: `${exported.fileName} • ${exported.noteCount} notes across ${exported.trackCount} track(s)`,
        variant: 'success',
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to export MIDI file.');
    }
  };

  return (
    <div className="space-y-4">
      {/* 1. Source Performance & Track Selection */}
      <div className="space-y-3 rounded-xl border border-[#292933] bg-[#09090B] p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <Music2 className="h-4 w-4 shrink-0 text-[#8B5CF6]" />
              <h3 className="truncate font-display text-sm font-semibold text-[#E4E4E7]">
                {midi.name || project.title}
              </h3>
              <Badge variant="secondary" className="font-mono text-[10px]">
                {midi.timeSignature.join('/')} • {midi.bpm} BPM
              </Badge>
            </div>
            <p className="mt-0.5 font-mono text-[11px] text-[#A1A1AA]">
              {performance.audibleNotes} / {performance.totalNotes} notes •{' '}
              {midiToNoteName(performance.minPitch)}–{midiToNoteName(performance.maxPitch)} •{' '}
              {formatClock(performance.durationSec)} • PPQ {midi.ppq}
            </p>
          </div>
          <Badge variant="cyan" className="font-mono text-[10px]">
            Standard MIDI (.mid)
          </Badge>
        </div>

        {midi.tracks.length > 0 && (
          <div className="flex flex-wrap gap-1.5 border-t border-[#292933] pt-2.5">
            {midi.tracks.map((tr) => (
              <div
                key={tr.index}
                className="flex items-center gap-1.5 rounded-md border border-[#292933] bg-[#121216] px-2 py-1 text-[11px]"
              >
                <span className="h-2 w-2 rounded-full" style={{ backgroundColor: tr.color }} />
                <span
                  className={cn(
                    'max-w-[140px] truncate',
                    tr.muted && !includeMutedTracks && 'line-through opacity-50',
                  )}
                >
                  {tr.name}
                </span>
                <span className="font-mono text-[10px] text-[#A1A1AA]">({tr.noteCount})</span>
                <button
                  type="button"
                  onClick={() => toggleTrackMute(tr.index)}
                  className={cn(
                    'rounded p-0.5 transition-colors',
                    tr.muted
                      ? 'bg-[#EF4444]/20 text-[#FCA5A5]'
                      : 'text-[#A1A1AA] hover:text-[#E4E4E7]',
                  )}
                  title={tr.muted ? 'Unmute track' : 'Mute track'}
                >
                  {tr.muted ? <VolumeX className="h-3 w-3" /> : <Volume2 className="h-3 w-3" />}
                </button>
                <button
                  type="button"
                  onClick={() => toggleTrackSolo(tr.index)}
                  className={cn(
                    'rounded px-1 font-mono text-[10px] font-semibold transition-colors',
                    tr.solo
                      ? 'bg-[#22D3EE]/20 text-[#22D3EE]'
                      : 'text-[#A1A1AA] hover:text-[#E4E4E7]',
                  )}
                  title="Solo track"
                >
                  S
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* 2. File & Structure Options */}
      <div className="space-y-3 rounded-xl border border-[#292933] bg-[#09090B] p-4">
        <div className="flex items-center gap-2 text-xs font-medium text-[#E4E4E7]">
          <Sliders className="h-3.5 w-3.5 text-[#22D3EE]" />
          MIDI Export Settings
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="midi-export-filename">Output File Name</Label>
            <div className="flex items-center gap-1.5">
              <Input
                id="midi-export-filename"
                value={fileName}
                onChange={(e) => setFileName(e.target.value)}
                placeholder="my-performance"
                className="h-8 text-xs"
              />
              <span className="font-mono text-xs text-[#A1A1AA]">.mid</span>
            </div>
          </div>

          <div className="space-y-1.5">
            <Label>Range (Seconds)</Label>
            <div className="flex items-center gap-1.5">
              <Input
                type="number"
                min={0}
                max={midi.duration}
                step={0.5}
                value={startTime}
                onChange={(e) =>
                  setStartTime(Math.max(0, Math.min(midi.duration, Number(e.target.value) || 0)))
                }
                aria-label="MIDI start time in seconds"
                className="h-8 font-mono text-xs"
              />
              <span className="text-xs text-[#A1A1AA]">to</span>
              <Input
                type="number"
                min={0.5}
                max={midi.duration}
                step={0.5}
                value={endTime}
                onChange={(e) =>
                  setEndTime(
                    Math.min(midi.duration, Math.max(0.5, Number(e.target.value) || midi.duration)),
                  )
                }
                aria-label="MIDI end time in seconds"
                className="h-8 font-mono text-xs"
              />
            </div>
          </div>
        </div>

        <div className="grid gap-2.5 sm:grid-cols-2">
          <div className="flex items-center justify-between rounded-lg border border-[#292933] bg-[#121216] px-3 py-2">
            <div className="pr-2">
              <p className="text-xs font-medium text-[#E4E4E7]">Sustain &amp; Pedals (CC)</p>
              <p className="text-[11px] text-[#A1A1AA]">
                Preserve sustain (CC64), soft, and volume curves.
              </p>
            </div>
            <Switch
              aria-label="Include Sustain and Pedals"
              checked={includeControlEvents}
              onCheckedChange={setIncludeControlEvents}
            />
          </div>

          <div className="flex items-center justify-between rounded-lg border border-[#292933] bg-[#121216] px-3 py-2">
            <div className="pr-2">
              <p className="text-xs font-medium text-[#E4E4E7]">Include Muted Tracks</p>
              <p className="text-[11px] text-[#A1A1AA]">
                Export all tracks even if muted or un-soloed.
              </p>
            </div>
            <Switch
              aria-label="Include Muted Tracks"
              checked={includeMutedTracks}
              onCheckedChange={setIncludeMutedTracks}
            />
          </div>

          <div className="flex items-center justify-between rounded-lg border border-[#292933] bg-[#121216] px-3 py-2">
            <div className="pr-2">
              <p className="text-xs font-medium text-[#E4E4E7]">Split Left / Right Hand</p>
              <p className="text-[11px] text-[#A1A1AA]">
                Separate bass (&lt; C4) and melody into two tracks.
              </p>
            </div>
            <Switch
              aria-label="Split Left and Right Hand Tracks"
              checked={splitByHand}
              onCheckedChange={setSplitByHand}
            />
          </div>

          <div className="flex items-center justify-between rounded-lg border border-[#292933] bg-[#121216] px-3 py-2">
            <div className="pr-2">
              <p className="text-xs font-medium text-[#E4E4E7]">
                Apply Studio Speed ({playbackRate.toFixed(2)}x)
              </p>
              <p className="text-[11px] text-[#A1A1AA]">
                Bake current Studio playback tempo multiplier.
              </p>
            </div>
            <Switch
              aria-label="Apply Studio Playback Speed"
              checked={applyPlaybackSpeed}
              onCheckedChange={setApplyPlaybackSpeed}
            />
          </div>
        </div>
      </div>

      {/* 3. Summary Bar, Error, Success & Action */}
      {previewStats && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#292933] bg-[#1C1C23] px-3 py-2 font-mono text-[11px]">
          <span className="text-[#E4E4E7]">
            {previewStats.activeTracks} track(s) • {previewStats.noteCount} notes
          </span>
          <span className="text-[#A1A1AA]">
            Pedal/CC: {previewStats.controlCount} • Duration: {previewStats.spanSec.toFixed(1)}s
          </span>
        </div>
      )}

      {errorMsg && (
        <div className="flex items-center gap-2 rounded-lg border border-[#EF4444]/40 bg-[#EF4444]/10 p-3 text-xs text-[#FCA5A5]">
          <XCircle className="h-4 w-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {lastExport && (
        <div className="flex items-center justify-between rounded-lg border border-[#22C55E]/40 bg-[#22C55E]/10 p-3">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-[#4ADE80]" />
            <div>
              <p className="text-xs font-semibold text-[#E4E4E7]">{lastExport.result.fileName}</p>
              <p className="font-mono text-[11px] text-[#86EFAC]">
                {(lastExport.result.sizeBytes / 1024).toFixed(1)} KB •{' '}
                {lastExport.result.noteCount} notes • {lastExport.result.trackCount} track(s)
              </p>
            </div>
          </div>
          <Button asChild variant="cyan" size="sm" className="gap-1.5">
            <a href={lastExport.url} download={lastExport.result.fileName}>
              <Download className="h-3.5 w-3.5" />
              Download Again
            </a>
          </Button>
        </div>
      )}

      <div className="flex justify-end gap-2 pt-1">
        {onClose && (
          <Button variant="ghost" onClick={onClose}>
            Close
          </Button>
        )}
        <Button
          onClick={handleExportMidi}
          disabled={!previewStats || previewStats.noteCount === 0}
          className="gap-2"
        >
          <Download className="h-4 w-4" />
          Export MIDI (.mid)
        </Button>
      </div>
    </div>
  );
}
