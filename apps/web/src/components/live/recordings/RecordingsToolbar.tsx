import React from 'react';
import { Button, Input } from '@noteloo/ui';
import { Radio, Search, X } from 'lucide-react';
import { formatDuration } from './recordingFormatters.js';

export interface RecordingsToolbarProps {
  totalCount: number;
  filteredCount: number;
  totalDurationSec: number;
  isLoading: boolean;
  isError: boolean;
  search: string;
  onSearchChange: (value: string) => void;
  onBackToStage: () => void;
}

export function RecordingsToolbar({
  totalCount,
  filteredCount,
  totalDurationSec,
  isLoading,
  isError,
  search,
  onSearchChange,
  onBackToStage,
}: RecordingsToolbarProps): React.JSX.Element {
  const hasSearch = search.trim().length > 0;
  const takeLabel = totalCount === 1 ? 'take' : 'takes';
  const isEmptyState = !isLoading && !isError && totalCount === 0;

  return (
    <header className="flex flex-col gap-5 pb-6 md:flex-row md:items-end md:justify-between">
      <div className="min-w-0 space-y-1.5">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h2 className="noteloo-recordings-heading font-display text-2xl font-semibold leading-[1.2] tracking-[-0.025em] text-[var(--noteloo-text-primary)]">
            Live Saved Recordings
          </h2>

          {!isLoading && !isError && (
            <span className="noteloo-tabular text-[13px] text-[var(--noteloo-text-muted)]">
              {hasSearch ? (
                <>
                  {filteredCount} of {totalCount} {takeLabel}
                </>
              ) : totalCount > 0 ? (
                <>
                  {totalCount} {takeLabel}
                  <span aria-hidden="true" className="mx-1.5">
                    ·
                  </span>
                  <span className="font-mono text-xs">{formatDuration(totalDurationSec)}</span> total
                </>
              ) : (
                <>0 takes</>
              )}
            </span>
          )}
        </div>

        <p className="noteloo-recordings-prose max-w-[66ch] text-sm leading-[1.55] text-[var(--noteloo-text-secondary)]">
          Audition saved takes, export .mid files, or open any recording in 3D Studio.
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-2.5 sm:flex-nowrap">
        <div className="relative w-full sm:w-64">
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--noteloo-text-muted)]"
          />
          <Input
            value={search}
            onChange={(e) => onSearchChange(e.target.value)}
            aria-label="Search saved recordings"
            placeholder="Search saved recordings…"
            className="h-9 border-[rgb(var(--noteloo-border-rgb)/0.85)] bg-[var(--noteloo-elevated)] pl-9 pr-8 text-[13px] text-[var(--noteloo-text-primary)] placeholder:text-[var(--noteloo-text-muted)] focus-visible:border-[rgb(var(--noteloo-primary-rgb)/0.65)] focus-visible:ring-1 focus-visible:ring-[var(--noteloo-primary)]"
          />
          {hasSearch && (
            <button
              type="button"
              onClick={() => onSearchChange('')}
              aria-label="Clear search input"
              className="noteloo-press absolute right-2 top-1/2 flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded text-[var(--noteloo-text-muted)] hover:bg-[var(--noteloo-panel)] hover:text-[var(--noteloo-text-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--noteloo-primary)]"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        <Button
          size="sm"
          variant={isEmptyState ? 'outline' : 'default'}
          onClick={onBackToStage}
          className="noteloo-press h-9 shrink-0 gap-2 px-3.5 text-[13px] font-medium shadow-none"
        >
          <Radio className="h-3.5 w-3.5" />
          Record New Take
        </Button>
      </div>
    </header>
  );
}
