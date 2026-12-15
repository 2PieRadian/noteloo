import React, { useEffect, useState } from 'react';
import {
  formatEtaSeconds,
  formatTimingMs,
  type ExportEtaScope,
  type ExportStageRecord,
  type ExportTimingSummary,
} from '@noteloo/render-engine';
import { Progress, cn } from '@noteloo/ui';
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Circle,
  Clock,
  Loader2,
  Minus,
  Timer,
} from 'lucide-react';

export interface LiveExportProgressData {
  percent: number;
  stageLabel: string;
  detail: string;
  elapsedMs: number;
  estimatedRemainingSec: number | null;
  etaScope: ExportEtaScope | null;
  stages: ExportStageRecord[];
}

function formatClockElapsed(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

const METRIC_LABELS: Record<string, string> = {
  resolution: 'Resolution',
  frameRate: 'Frame rate',
  format: 'Container',
  quality: 'Quality',
  pixelRatio: 'Pixel ratio',
  durationSec: 'Duration (s)',
  totalFrames: 'Total frames',
  avgRenderFps: 'Avg render FPS',
  realtimeFactor: 'Speed vs realtime',
  audioPreset: 'Piano preset',
  preset: 'Piano preset',
  sampleRate: 'Sample rate',
  formats: 'Formats',
  audibleNotes: 'Notes',
  audioNotes: 'Audio notes',
  samplesDownloaded: 'Samples fetched',
  samplesCached: 'Samples cached',
  samplesBytesMB: 'Sample data (MB)',
  audioMixMs: 'Audio mix (ms)',
  audioReverbMs: 'Reverb pass (ms)',
  peakDb: 'Peak (dBFS)',
  outputSizeMB: 'Output size (MB)',
  totalOutputMB: 'Total output (MB)',
  encode_flac: 'Encode FLAC',
  encode_wav: 'Encode WAV',
  encode_mp3: 'Encode MP3',
  encode_m4a: 'Encode M4A',
  encode_aac: 'Encode AAC',
  encode_ogg: 'Encode OGG',
};

function formatMetricLabel(key: string): string {
  return METRIC_LABELS[key] ?? key;
}

/**
 * Live multi-stage export progress card with 0..100% progress, ticking elapsed timer,
 * accurate ETA (shown only when reliably measured), and per-stage live durations.
 */
export function ExportProgressCard({
  progress,
  startedAtMs,
}: {
  progress: LiveExportProgressData;
  startedAtMs: number;
}): React.JSX.Element {
  const [tickNow, setTickNow] = useState(() => performance.now());

  useEffect(() => {
    const id = window.setInterval(() => {
      setTickNow(performance.now());
    }, 250);
    return () => window.clearInterval(id);
  }, []);

  const liveElapsedMs = Math.max(progress.elapsedMs, tickNow - startedAtMs);
  const showEta =
    progress.estimatedRemainingSec !== null &&
    Number.isFinite(progress.estimatedRemainingSec) &&
    progress.estimatedRemainingSec > 0.25 &&
    progress.percent < 100;

  return (
    <div className="space-y-3 rounded-xl border border-[#292933] bg-[#09090B] p-3.5">
      {/* Headline + Percentage */}
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 space-y-0.5">
          <div className="flex items-center gap-2 text-xs font-semibold text-[#E4E4E7]">
            <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-[#8B5CF6]" />
            <span className="truncate">{progress.stageLabel}</span>
          </div>
          <p className="truncate pl-5 text-[11px] text-[#A1A1AA]">{progress.detail}</p>
        </div>
        <span className="shrink-0 font-mono text-sm font-semibold tabular-nums text-[#22D3EE]">
          {progress.percent}%
        </span>
      </div>

      {/* Main Progress Bar */}
      <Progress value={progress.percent} />

      {/* Elapsed & Honest ETA Row */}
      <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[11px]">
        <span className="inline-flex items-center gap-1.5 text-[#A1A1AA]">
          <Clock className="h-3 w-3 text-[#71717A]" />
          Elapsed {formatClockElapsed(liveElapsedMs)}
        </span>

        {showEta && (
          <span
            className={cn(
              'inline-flex items-center gap-1.5',
              progress.etaScope === 'overall' ? 'text-[#22D3EE]' : 'text-[#A1A1AA]',
            )}
          >
            <Timer className="h-3 w-3" />
            {progress.etaScope === 'overall'
              ? `Est. ${formatEtaSeconds(progress.estimatedRemainingSec!)} remaining`
              : `This step: ${formatEtaSeconds(progress.estimatedRemainingSec!)} left`}
          </span>
        )}
      </div>

      {/* Step-by-Step Stage Checklist with Live Timings */}
      {progress.stages.length > 0 && (
        <div className="space-y-1 border-t border-[#292933]/80 pt-2.5">
          {progress.stages.map((stage) => {
            const isActive = stage.status === 'active';
            const isDone = stage.status === 'completed';
            const isSkipped = stage.status === 'skipped';
            const liveStageDuration =
              isActive && stage.startedAtMs !== null
                ? Math.max(stage.durationMs, tickNow - stage.startedAtMs)
                : stage.durationMs;

            return (
              <div
                key={stage.id}
                className={cn(
                  'flex items-center justify-between gap-2 rounded-md px-2 py-1 text-[11px] transition-colors',
                  isActive && 'bg-[#1C1C23]/80 text-[#E4E4E7]',
                  isDone && 'text-[#A1A1AA]',
                  stage.status === 'pending' && 'text-[#52525B]',
                  isSkipped && 'text-[#52525B]',
                )}
              >
                <div className="flex min-w-0 items-center gap-2">
                  {isDone ? (
                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[#22C55E]" />
                  ) : isActive ? (
                    <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-[#8B5CF6]" />
                  ) : isSkipped ? (
                    <Minus className="h-3.5 w-3.5 shrink-0 text-[#52525B]" />
                  ) : (
                    <Circle className="h-3 w-3 shrink-0 text-[#3F3F46]" />
                  )}
                  <span className={cn('shrink-0 font-medium', isActive && 'text-[#E4E4E7]')}>
                    {stage.label}
                  </span>
                  {stage.detail && (isActive || isDone || isSkipped) && (
                    <span className="truncate text-[10px] text-[#71717A]">
                      — {stage.detail}
                    </span>
                  )}
                </div>

                <span
                  className={cn(
                    'shrink-0 font-mono text-[10px] tabular-nums',
                    isActive
                      ? 'text-[#22D3EE]'
                      : isDone
                        ? 'text-[#A1A1AA]'
                        : 'text-[#52525B]',
                  )}
                >
                  {isSkipped
                    ? 'skipped'
                    : isDone || isActive
                      ? formatTimingMs(liveStageDuration)
                      : '—'}
                </span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

/**
 * Post-export collapsible timing breakdown card so users see total time at a glance
 * and developers can inspect exact per-stage durations, bottleneck share, and metrics.
 */
export function ExportTimingBreakdownCard({
  summary,
  defaultExpanded = false,
}: {
  summary: ExportTimingSummary;
  defaultExpanded?: boolean;
}): React.JSX.Element {
  const [expanded, setExpanded] = useState(defaultExpanded);
  const totalMs = Math.max(1, summary.totalDurationMs);
  const metricEntries = Object.entries(summary.metrics);

  return (
    <div className="rounded-lg border border-[#292933] bg-[#09090B]/90">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-[11px] text-[#A1A1AA] transition-colors hover:text-[#E4E4E7]"
      >
        <span className="inline-flex items-center gap-1.5 font-medium">
          <Clock className="h-3.5 w-3.5 text-[#8B5CF6]" />
          Completed in{' '}
          <span className="font-mono text-[#E4E4E7]">{formatTimingMs(totalMs)}</span>
          <span className="text-[#71717A]">• View timing breakdown</span>
        </span>
        {expanded ? (
          <ChevronUp className="h-3.5 w-3.5 shrink-0" />
        ) : (
          <ChevronDown className="h-3.5 w-3.5 shrink-0" />
        )}
      </button>

      {expanded && (
        <div className="space-y-3 border-t border-[#292933] px-3 py-2.5">
          {/* Per-stage durations & share bars */}
          <div className="space-y-1.5">
            {summary.stages.map((stage) => {
              const isSkipped = stage.status === 'skipped';
              const sharePct = isSkipped ? 0 : Math.min(100, (stage.durationMs / totalMs) * 100);
              return (
                <div key={stage.id} className="space-y-0.5">
                  <div className="flex items-center justify-between gap-2 text-[11px]">
                    <div className="flex min-w-0 items-center gap-1.5">
                      <span
                        className={cn(
                          'font-medium',
                          isSkipped ? 'text-[#52525B]' : 'text-[#E4E4E7]',
                        )}
                      >
                        {stage.label}
                      </span>
                      {stage.detail && (
                        <span className="truncate text-[10px] text-[#71717A]">
                          {stage.detail}
                        </span>
                      )}
                    </div>
                    <span className="shrink-0 font-mono text-[10px] tabular-nums text-[#A1A1AA]">
                      {isSkipped
                        ? 'skipped'
                        : `${formatTimingMs(stage.durationMs)} (${sharePct.toFixed(0)}%)`}
                    </span>
                  </div>
                  {!isSkipped && (
                    <div className="h-1 w-full overflow-hidden rounded-full bg-[#1C1C23]">
                      <div
                        className="h-full rounded-full bg-gradient-to-r from-[#8B5CF6] to-[#22D3EE]"
                        style={{ width: `${Math.max(1.5, sharePct)}%` }}
                      />
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {/* Compact Dev Performance Metrics */}
          {metricEntries.length > 0 && (
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-x-3 gap-y-1 border-t border-[#292933]/80 pt-2 font-mono text-[10px]">
              {metricEntries.map(([key, val]) => (
                <div key={key} className="flex items-center justify-between gap-1.5 truncate">
                  <span className="truncate text-[#71717A]">{formatMetricLabel(key)}</span>
                  <span className="shrink-0 text-[#E4E4E7]">{String(val)}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
