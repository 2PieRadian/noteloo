import React from 'react';
import type { PracticeMode, PracticeStats } from '@noteloo/midi-engine';
import { Badge, Button } from '@noteloo/ui';
import { Award, CheckCircle2, RotateCcw, Shuffle, Upload, X } from 'lucide-react';

function formatElapsed(sec: number): string {
  const total = Math.max(0, Math.round(sec));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function PracticeSummaryOverlay({
  songTitle,
  mode,
  playbackRate,
  stats,
  onRestart,
  onSwitchMode,
  onUploadAnother,
  onClose,
}: {
  songTitle: string;
  mode: PracticeMode;
  playbackRate: number;
  stats: PracticeStats;
  onRestart: () => void;
  onSwitchMode: (nextMode: PracticeMode) => void;
  onUploadAnother: () => void;
  onClose: () => void;
}): React.JSX.Element {
  const alternateMode: PracticeMode = mode === 'wait' ? 'play-along' : 'wait';

  return (
    <div className="absolute inset-0 z-30 flex items-center justify-center bg-[#09090B]/75 p-4 backdrop-blur-sm">
      <div className="relative w-full max-w-md rounded-2xl border border-[#292933] bg-[#121216]/95 p-6 shadow-2xl">
        <button
          type="button"
          onClick={onClose}
          aria-label="Close summary"
          className="absolute right-3.5 top-3.5 rounded-md p-1 text-[#A1A1AA] transition-colors hover:bg-[#1C1C23] hover:text-[#E4E4E7]"
        >
          <X className="h-4 w-4" />
        </button>

        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-[#22C55E]/40 bg-[#22C55E]/15 text-[#86EFAC]">
            <Award className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h2 className="font-display text-lg font-semibold text-[#E4E4E7]">
                Practice Complete
              </h2>
              <Badge variant={mode === 'wait' ? 'cyan' : 'default'} className="text-[10px]">
                {mode === 'wait' ? 'Wait Mode' : 'Play-Along'}
              </Badge>
            </div>
            <p className="truncate text-xs text-[#A1A1AA]">{songTitle}</p>
          </div>
        </div>

        <div className="mt-5 grid grid-cols-2 gap-2.5 sm:grid-cols-3">
          <div className="rounded-xl border border-[#292933] bg-[#09090B]/80 p-3">
            <p className="text-[10px] uppercase tracking-wider text-[#A1A1AA]">Accuracy</p>
            <p className="mt-1 font-mono text-xl font-semibold text-[#86EFAC]">
              {stats.accuracyPct}%
            </p>
          </div>

          <div className="rounded-xl border border-[#292933] bg-[#09090B]/80 p-3">
            <p className="text-[10px] uppercase tracking-wider text-[#A1A1AA]">Notes Hit</p>
            <p className="mt-1 font-mono text-xl font-semibold text-[#E4E4E7]">
              {stats.correctHits}
            </p>
          </div>

          <div className="rounded-xl border border-[#292933] bg-[#09090B]/80 p-3">
            <p className="text-[10px] uppercase tracking-wider text-[#A1A1AA]">Best Streak</p>
            <p className="mt-1 font-mono text-xl font-semibold text-[#22D3EE]">
              {stats.bestStreak}
            </p>
          </div>

          <div className="rounded-xl border border-[#292933] bg-[#09090B]/80 p-3">
            <p className="text-[10px] uppercase tracking-wider text-[#A1A1AA]">
              {mode === 'play-along' ? 'Wrong / Missed' : 'Wrong Keys'}
            </p>
            <p className="mt-1 font-mono text-base font-semibold text-[#FCA5A5]">
              {mode === 'play-along'
                ? `${stats.wrongHits} / ${stats.missedNotes}`
                : stats.wrongHits}
            </p>
          </div>

          <div className="rounded-xl border border-[#292933] bg-[#09090B]/80 p-3">
            <p className="text-[10px] uppercase tracking-wider text-[#A1A1AA]">Speed &amp; Time</p>
            <p className="mt-1 font-mono text-base font-semibold text-[#E4E4E7]">
              {Number(playbackRate.toFixed(2))}x · {formatElapsed(stats.practiceElapsedSec)}
            </p>
          </div>

          <div className="rounded-xl border border-[#292933] bg-[#09090B]/80 p-3">
            <p className="text-[10px] uppercase tracking-wider text-[#A1A1AA]">Pedal Match</p>
            <p className="mt-1 font-mono text-base font-semibold text-[#C4B5FD]">
              {stats.pedalAccuracyPct !== null ? `${stats.pedalAccuracyPct}%` : '—'}
            </p>
          </div>
        </div>

        <div className="mt-5 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Button onClick={onRestart} className="gap-1.5">
              <RotateCcw className="h-3.5 w-3.5" />
              Practice Again
            </Button>
            <Button
              variant="secondary"
              onClick={() => onSwitchMode(alternateMode)}
              className="gap-1.5"
            >
              <Shuffle className="h-3.5 w-3.5" />
              {alternateMode === 'play-along' ? 'Try Play-Along' : 'Try Wait Mode'}
            </Button>
          </div>
          <Button variant="ghost" size="sm" onClick={onUploadAnother} className="gap-1.5 text-xs">
            <Upload className="h-3.5 w-3.5" />
            New MIDI
          </Button>
        </div>

        <p className="mt-3 flex items-center gap-1.5 text-[11px] text-[#71717A]">
          <CheckCircle2 className="h-3.5 w-3.5 text-[#22C55E]" />
          Adjust speed or enable A–B loop below to master tricky passages faster.
        </p>
      </div>
    </div>
  );
}
