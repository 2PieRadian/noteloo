import React from 'react';
import type { LiveRecording } from '@noteloo/shared';
import { Button } from '@noteloo/ui';
import {
  ArrowUpRight,
  Download,
  Edit3,
  Loader2,
  Play,
  Square,
  Trash2,
} from 'lucide-react';
import {
  formatDateTime,
  formatDuration,
  formatPitchRegister,
  getRecordingDuration,
  getRecordingSustainCount,
} from './recordingFormatters.js';
import { TakeMidiRoll } from './TakeMidiRoll.js';

export interface RecordingLedgerRowProps {
  recording: LiveRecording;
  isPlaying: boolean;
  playTimeSec: number;
  isOpening: boolean;
  onTogglePreview: (rec: LiveRecording) => void;
  onDownloadMidi: (rec: LiveRecording) => void;
  onOpenInStudio: (rec: LiveRecording) => void;
  onRequestRename: (rec: LiveRecording) => void;
  onRequestDelete: (rec: LiveRecording) => void;
}

export const RecordingLedgerRow = React.memo(function RecordingLedgerRow({
  recording,
  isPlaying,
  playTimeSec,
  isOpening,
  onTogglePreview,
  onDownloadMidi,
  onOpenInStudio,
  onRequestRename,
  onRequestDelete,
}: RecordingLedgerRowProps): React.JSX.Element {
  const duration = getRecordingDuration(recording);
  const sustainCount = getRecordingSustainCount(recording);
  const pitchRegister = formatPitchRegister(recording);
  const progressRatio = duration > 0 && isPlaying ? Math.min(1, playTimeSec / duration) : 0;
  const formattedNotes = recording.midi.totalNotes.toLocaleString();

  return (
    <article
      data-playing={isPlaying ? 'true' : undefined}
      className="noteloo-take-row noteloo-ledger-row-grid group px-4 py-3.5 sm:px-5"
    >
      {/* Leading group: Transport + Title & Meta */}
      <div className="noteloo-ledger-lead">
        {/* Col 1: Transport Play / Stop Trigger (40x40px WCAG hit target) */}
        <button
          type="button"
          onClick={() => onTogglePreview(recording)}
          aria-pressed={isPlaying}
          aria-label={isPlaying ? `Stop preview of ${recording.title}` : `Listen to ${recording.title}`}
          title={isPlaying ? 'Stop preview' : 'Listen to recording'}
          className={`noteloo-interactive noteloo-press flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--noteloo-primary)] focus-visible:ring-offset-1 focus-visible:ring-offset-[var(--noteloo-elevated)] ${
            isPlaying
              ? 'border-[rgb(var(--noteloo-primary-rgb)/0.6)] bg-[var(--noteloo-primary)] text-white'
              : 'border-[rgb(var(--noteloo-border-rgb)/0.85)] bg-[var(--noteloo-background)] text-[var(--noteloo-text-primary)] hover:border-[rgb(var(--noteloo-border-hover-rgb)/0.95)] hover:bg-[var(--noteloo-panel)]'
          }`}
        >
          {isPlaying ? (
            <Square className="h-3.5 w-3.5 fill-current" />
          ) : (
            <Play className="noteloo-play-optical h-3.5 w-3.5 fill-current" />
          )}
        </button>

        {/* Col 2: Take Title & Timestamp */}
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline justify-between gap-3">
            <h3
              title={recording.title}
              className="noteloo-ledger-title font-display text-[15px] font-medium leading-[1.35] tracking-[-0.012em] text-[var(--noteloo-text-primary)]"
            >
              {recording.title}
            </h3>

            {/* Compact-mode Duration Readout */}
            <span
              className={`noteloo-ledger-compact-only noteloo-tabular shrink-0 font-mono text-[13px] ${
                isPlaying
                  ? 'font-medium text-[var(--noteloo-primary)]'
                  : 'text-[var(--noteloo-text-secondary)]'
              }`}
            >
              {isPlaying
                ? `${formatDuration(playTimeSec)} / ${formatDuration(duration)}`
                : formatDuration(duration)}
            </span>
          </div>

          <div className="mt-1 flex flex-col gap-1 text-xs leading-[1.35] text-[var(--noteloo-text-secondary)]">
            <div className="flex flex-wrap items-center gap-x-2">
              <time dateTime={recording.createdAt}>{formatDateTime(recording.createdAt)}</time>
              {sustainCount > 0 && (
                <span className="noteloo-ledger-desktop-cell noteloo-tabular text-[var(--noteloo-text-muted)]">
                  ·&nbsp;&nbsp;Pedal {sustainCount}
                </span>
              )}
            </div>

            {/* Compact telemetry line (whitespace-separated so wrapping never orphans punctuation) */}
            <div className="noteloo-ledger-compact-only">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 font-mono text-[11.5px] text-[var(--noteloo-text-muted)]">
                <span className="noteloo-tabular text-[var(--noteloo-text-secondary)]">
                  {formattedNotes} notes
                </span>
                <span className="noteloo-tabular whitespace-nowrap text-[var(--noteloo-text-secondary)]">
                  {pitchRegister}
                </span>
                {sustainCount > 0 && (
                  <span className="noteloo-tabular">Pedal {sustainCount}</span>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Col 3: Real MIDI Piano-Roll Contour Strip */}
      <div className="noteloo-ledger-roll-cell">
        <TakeMidiRoll
          recording={recording}
          isPlaying={isPlaying}
          progressRatio={progressRatio}
        />
      </div>

      {/* Col 4 (Wide): Pitch Register */}
      <div className="noteloo-ledger-desktop-cell noteloo-tabular whitespace-nowrap text-right font-mono text-xs text-[var(--noteloo-text-secondary)]">
        {pitchRegister}
      </div>

      {/* Col 5 (Wide): Note Count */}
      <div className="noteloo-ledger-desktop-cell noteloo-tabular text-right font-mono text-[13px] text-[var(--noteloo-text-secondary)]">
        {formattedNotes}
      </div>

      {/* Col 6 (Wide): Length / Live Timecode (column width locked to prevent layout shift) */}
      <div
        className={`noteloo-ledger-desktop-cell noteloo-tabular whitespace-nowrap text-right font-mono text-[13px] ${
          isPlaying
            ? 'font-medium text-[var(--noteloo-primary)]'
            : 'text-[var(--noteloo-text-primary)]'
        }`}
      >
        {isPlaying
          ? `${formatDuration(playTimeSec)} / ${formatDuration(duration)}`
          : formatDuration(duration)}
      </div>

      {/* Col 7: Restrained Row Action Cluster */}
      <div className="noteloo-interactive noteloo-ledger-actions-cell">
        <Button
          size="sm"
          variant="secondary"
          disabled={isOpening}
          onClick={() => onOpenInStudio(recording)}
          className="noteloo-press h-9 gap-1.5 border-[rgb(var(--noteloo-border-rgb)/0.85)] bg-[var(--noteloo-panel)] px-2.5 text-xs font-medium text-[var(--noteloo-text-primary)] hover:border-[rgb(var(--noteloo-primary-rgb)/0.55)] hover:bg-[rgb(var(--noteloo-primary-rgb)/0.14)]"
        >
          {isOpening ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <ArrowUpRight className="h-3.5 w-3.5 text-[var(--noteloo-text-secondary)] transition-colors group-hover:text-[var(--noteloo-primary)]" />
          )}
          Open in Studio
        </Button>

        <div className="flex items-center gap-1">
          <Button
            size="sm"
            variant="ghost"
            onClick={() => onDownloadMidi(recording)}
            title="Download as Standard MIDI (.mid)"
            aria-label={`Download ${recording.title} as MIDI (.mid)`}
            className="noteloo-press noteloo-hit-target h-9 gap-1 px-2 font-mono text-xs text-[var(--noteloo-text-secondary)] hover:bg-[var(--noteloo-panel)] hover:text-[var(--noteloo-text-primary)]"
          >
            <Download className="h-3.5 w-3.5" />
            .mid
          </Button>

          <Button
            size="icon"
            variant="ghost"
            title="Rename recording"
            aria-label={`Rename ${recording.title}`}
            onClick={() => onRequestRename(recording)}
            className="noteloo-press noteloo-hit-target h-9 w-9 text-[var(--noteloo-text-muted)] hover:bg-[var(--noteloo-panel)] hover:text-[var(--noteloo-text-primary)]"
          >
            <Edit3 className="h-3.5 w-3.5" />
          </Button>

          <Button
            size="icon"
            variant="ghost"
            title="Delete recording"
            aria-label={`Delete ${recording.title}`}
            onClick={() => onRequestDelete(recording)}
            className="noteloo-press noteloo-hit-target h-9 w-9 text-[var(--noteloo-text-muted)] hover:bg-[rgb(var(--noteloo-error-rgb)/0.1)] hover:text-[var(--noteloo-error)]"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </Button>
        </div>
      </div>
    </article>
  );
});
