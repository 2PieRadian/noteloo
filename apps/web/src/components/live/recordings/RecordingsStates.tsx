import React from 'react';
import { Button } from '@noteloo/ui';
import { AlertTriangle, Radio, RotateCcw } from 'lucide-react';

/**
 * Ledger-matched loading skeleton (same vertical cadence and columns as populated rows).
 */
export function RecordingsLoadingState(): React.JSX.Element {
  return (
    <div
      role="status"
      aria-label="Loading saved live recordings"
      className="noteloo-ledger-container overflow-hidden rounded-xl border border-[rgb(var(--noteloo-border-rgb)/0.7)] bg-[var(--noteloo-elevated)]"
    >
      <div className="noteloo-ledger-header border-b border-[rgb(var(--noteloo-border-rgb)/0.65)] px-5 py-2.5">
        <span />
        <span className="h-3 w-12 rounded noteloo-shimmer-bar" />
        <span className="h-3 w-16 rounded noteloo-shimmer-bar" />
        <span className="ml-auto h-3 w-14 rounded noteloo-shimmer-bar" />
        <span className="ml-auto h-3 w-10 rounded noteloo-shimmer-bar" />
        <span className="ml-auto h-3 w-12 rounded noteloo-shimmer-bar" />
        <span />
      </div>

      <div className="divide-y divide-[rgb(var(--noteloo-border-rgb)/0.55)]">
        {[0, 1, 2, 3].map((idx) => (
          <div key={idx} className="noteloo-ledger-skeleton-row px-4 py-4 sm:px-5">
            <div className="h-10 w-10 shrink-0 rounded-lg noteloo-shimmer-bar" />
            <div className="min-w-0 flex-1 space-y-2">
              <div className="h-4 w-44 max-w-[70%] rounded noteloo-shimmer-bar" />
              <div className="h-3 w-28 rounded noteloo-shimmer-bar" />
            </div>
            <div className="noteloo-ledger-desktop-cell h-8 w-full rounded-md noteloo-shimmer-bar" />
            <div className="noteloo-ledger-desktop-cell ml-auto h-3.5 w-12 rounded noteloo-shimmer-bar" />
            <div className="noteloo-ledger-desktop-cell ml-auto h-3.5 w-9 rounded noteloo-shimmer-bar" />
            <div className="noteloo-ledger-desktop-cell ml-auto h-3.5 w-11 rounded noteloo-shimmer-bar" />
            <div className="noteloo-ledger-desktop-cell ml-auto h-9 w-52 rounded-md noteloo-shimmer-bar" />
          </div>
        ))}
      </div>
    </div>
  );
}

export function RecordingsErrorState({
  errorMessage,
  onRetry,
}: {
  errorMessage?: string;
  onRetry: () => void;
}): React.JSX.Element {
  return (
    <div
      role="alert"
      className="flex flex-col items-start justify-between gap-4 rounded-xl border border-[rgb(var(--noteloo-error-rgb)/0.32)] bg-[var(--noteloo-elevated)] px-6 py-6 sm:flex-row sm:items-center"
    >
      <div className="flex items-start gap-3.5">
        <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[rgb(var(--noteloo-error-rgb)/0.12)] text-[var(--noteloo-error)]">
          <AlertTriangle className="h-4 w-4" />
        </div>
        <div className="space-y-1">
          <h3 className="noteloo-recordings-heading font-display text-[15px] font-semibold tracking-[-0.01em] text-[var(--noteloo-text-primary)]">
            Could not load saved live recordings
          </h3>
          <p className="noteloo-recordings-prose max-w-[54ch] text-[13px] leading-[1.5] text-[var(--noteloo-text-secondary)]">
            {errorMessage || 'Check your API connection and try again.'}
          </p>
        </div>
      </div>

      <Button
        size="sm"
        variant="secondary"
        onClick={onRetry}
        className="noteloo-press h-9 shrink-0 gap-2 px-3.5 text-[13px]"
      >
        <RotateCcw className="h-3.5 w-3.5" />
        Retry
      </Button>
    </div>
  );
}

/**
 * Authored minimal keyboard motif SVG for the empty studio take ledger.
 */
function PianoLedgerGlyph(): React.JSX.Element {
  return (
    <svg
      aria-hidden="true"
      width="44"
      height="32"
      viewBox="0 0 44 32"
      fill="none"
      className="text-[var(--noteloo-text-muted)]"
    >
      <rect
        x="1"
        y="1"
        width="42"
        height="30"
        rx="4"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeOpacity="0.65"
      />
      <line x1="11.5" y1="1" x2="11.5" y2="31" stroke="currentColor" strokeWidth="1.2" strokeOpacity="0.4" />
      <line x1="22" y1="1" x2="22" y2="31" stroke="currentColor" strokeWidth="1.2" strokeOpacity="0.4" />
      <line x1="32.5" y1="1" x2="32.5" y2="31" stroke="currentColor" strokeWidth="1.2" strokeOpacity="0.4" />
      <rect x="8.5" y="1" width="6" height="17" rx="1.2" fill="currentColor" fillOpacity="0.7" />
      <rect x="19" y="1" width="6" height="17" rx="1.2" fill="currentColor" fillOpacity="0.7" />
      <rect x="29.5" y="1" width="6" height="17" rx="1.2" fill="currentColor" fillOpacity="0.7" />
    </svg>
  );
}

export function RecordingsEmptyState({
  hasAnyRecordings,
  searchQuery,
  onBackToStage,
  onClearSearch,
}: {
  hasAnyRecordings: boolean;
  searchQuery: string;
  onBackToStage: () => void;
  onClearSearch: () => void;
}): React.JSX.Element {
  if (hasAnyRecordings) {
    return (
      <div className="flex flex-col items-center justify-center gap-3 rounded-xl border border-[rgb(var(--noteloo-border-rgb)/0.7)] bg-[var(--noteloo-elevated)] px-6 py-14 text-center">
        <h3 className="noteloo-recordings-heading font-display text-base font-medium tracking-[-0.015em] text-[var(--noteloo-text-primary)]">
          No recordings match &ldquo;{searchQuery.trim()}&rdquo;
        </h3>
        <p className="noteloo-recordings-prose max-w-[44ch] text-[13px] leading-[1.55] text-[var(--noteloo-text-secondary)]">
          Try a different title keyword or clear your filter to see all saved takes.
        </p>
        <Button
          size="sm"
          variant="secondary"
          onClick={onClearSearch}
          className="noteloo-press mt-1 h-9 px-4 text-[13px]"
        >
          Clear Search
        </Button>
      </div>
    );
  }

  return (
    <div className="flex flex-col items-center justify-center gap-4 rounded-xl border border-[rgb(var(--noteloo-border-rgb)/0.7)] bg-[var(--noteloo-elevated)] px-6 py-16 text-center">
      <PianoLedgerGlyph />
      <div className="space-y-1.5">
        <h3 className="noteloo-recordings-heading font-display text-base font-semibold tracking-[-0.015em] text-[var(--noteloo-text-primary)]">
          No live recordings saved yet
        </h3>
        <p className="noteloo-recordings-prose max-w-[46ch] text-[13px] leading-[1.55] text-[var(--noteloo-text-secondary)]">
          Open the Live Stage, press Record Take, play on your MIDI or virtual keyboard, and click
          Stop &amp; Save.
        </p>
      </div>
      <Button
        size="sm"
        variant="default"
        onClick={onBackToStage}
        className="noteloo-press mt-1 h-9 gap-2 px-4 text-[13px] font-medium shadow-none"
      >
        <Radio className="h-3.5 w-3.5" />
        Go to Live Stage
      </Button>
    </div>
  );
}
