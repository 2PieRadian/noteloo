import React from 'react';
import { ArrowUpRight, Circle, Square, Trash2 } from 'lucide-react';
import './liveTransport.css';

export interface LiveRecordingTransportProps {
  isRecording: boolean;
  elapsedSec: number;
  recordedNoteCount: number;
  onStartRecording: () => void;
  onStopAndSave: () => void;
  onStopAndOpenInStudio: () => void;
  onDiscard: () => void;
}

function formatRecordingTimer(sec: number): string {
  const safe = Number.isFinite(sec) && sec > 0 ? sec : 0;
  const minutes = Math.floor(safe / 60);
  const seconds = Math.floor(safe % 60);
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

/**
 * Hardware-inspired studio recording transport for Live MIDI Performance.
 * Renders a restrained record trigger at rest and expands into a single recessed
 * transport rail with zero-jitter tabular telemetry and clear action hierarchy.
 */
export function LiveRecordingTransport({
  isRecording,
  elapsedSec,
  recordedNoteCount,
  onStartRecording,
  onStopAndSave,
  onStopAndOpenInStudio,
  onDiscard,
}: LiveRecordingTransportProps): React.JSX.Element {
  if (!isRecording) {
    return (
      <button
        type="button"
        onClick={onStartRecording}
        className="noteloo-interactive noteloo-record-trigger"
      >
        <Circle
          aria-hidden="true"
          className="h-2.5 w-2.5 shrink-0 fill-[var(--noteloo-error)] text-[var(--noteloo-error)]"
        />
        <span>Record Take</span>
      </button>
    );
  }

  const timeLabel = formatRecordingTimer(elapsedSec);
  const noteUnit = recordedNoteCount === 1 ? 'note' : 'notes';

  return (
    <div
      role="group"
      aria-label="Active live recording controls"
      className="noteloo-interactive noteloo-transport-shell"
    >
      {/* Live Tape Counter & Shortcut Cue */}
      <div
        className="noteloo-transport-telemetry"
        title="Press Space to discard and immediately start a fresh recording"
      >
        <span className="inline-flex items-center gap-1.5">
          <span className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--noteloo-error)]">
            Rec
          </span>
          <span
            style={{ fontVariantNumeric: 'tabular-nums lining-nums' }}
            className="min-w-[3.4ch] text-right font-mono text-xs font-medium text-[var(--noteloo-text-primary)]"
          >
            {timeLabel}
          </span>
        </span>

        <span
          style={{ fontVariantNumeric: 'tabular-nums lining-nums' }}
          className="inline-flex items-baseline gap-1 font-mono text-xs text-[var(--noteloo-text-secondary)]"
        >
          <span className="min-w-[1.5ch] text-right text-[var(--noteloo-text-primary)]">
            {recordedNoteCount}
          </span>
          <span className="font-sans text-[11.5px] text-[var(--noteloo-text-muted)]">
            {noteUnit}
          </span>
        </span>

        <span className="hidden items-center gap-1.5 sm:inline-flex">
          <kbd className="noteloo-transport-kbd">Space</kbd>
          <span className="text-[11.5px] text-[var(--noteloo-text-muted)]">Restart</span>
        </span>
      </div>

      <span aria-hidden="true" className="noteloo-transport-divider mx-0.5" />

      {/* Finish & Discard Controls */}
      <div className="flex items-center gap-1">
        <button
          type="button"
          onClick={onStopAndSave}
          title="Stop recording and save to Live Saved Recordings"
          className="noteloo-transport-btn noteloo-transport-save"
        >
          <Square
            aria-hidden="true"
            className="h-2.5 w-2.5 shrink-0 fill-current text-[var(--noteloo-text-secondary)]"
          />
          <span>Stop &amp; Save</span>
        </button>

        <button
          type="button"
          onClick={onStopAndOpenInStudio}
          title="Stop recording, save it, and open immediately in 3D Studio"
          className="noteloo-transport-btn noteloo-transport-primary"
        >
          <span>Stop &amp; Open in Studio</span>
          <ArrowUpRight aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
        </button>

        <span aria-hidden="true" className="noteloo-transport-divider mx-0.5" />

        <button
          type="button"
          onClick={onDiscard}
          aria-label="Discard current recording"
          title="Discard current recording"
          className="noteloo-transport-btn noteloo-transport-discard"
        >
          <Trash2 aria-hidden="true" className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
}
