import React, { useSyncExternalStore } from 'react';
import {
  getSalamanderLoadState,
  prepareSalamanderSamples,
  subscribeSalamanderLoadState,
} from '@noteloo/audio-engine';
import type { AudioEngineConfig } from '@noteloo/shared';
import { AlertCircle, Loader2 } from 'lucide-react';

export function PianoLoadingStatus({
  preset,
}: {
  preset: AudioEngineConfig['preset'];
}): React.JSX.Element | null {
  const loadState = useSyncExternalStore(
    subscribeSalamanderLoadState,
    getSalamanderLoadState,
    getSalamanderLoadState,
  );

  if (preset !== 'salamander' || loadState.status === 'ready') {
    return null;
  }

  if (loadState.status === 'error') {
    return (
      <button
        type="button"
        onClick={() => void prepareSalamanderSamples()}
        title={loadState.error ?? 'Failed to download Salamander samples. Click to retry.'}
        className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[rgb(var(--noteloo-warning-rgb)/0.35)] bg-[var(--noteloo-background)] px-2.5 text-[11.5px] font-medium text-[var(--noteloo-text-secondary)] transition-colors hover:border-[rgb(var(--noteloo-warning-rgb)/0.55)] hover:text-[var(--noteloo-text-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--noteloo-primary)]"
      >
        <AlertCircle aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-[var(--noteloo-warning)]" />
        <span>Piano sound offline · Retry</span>
      </button>
    );
  }

  const pct =
    loadState.total > 0
      ? Math.min(99, Math.round((loadState.completed / loadState.total) * 100))
      : 0;

  return (
    <div
      role="status"
      aria-live="polite"
      title="Downloading 48 kHz studio Salamander Grand Piano samples in the background. Instant preview piano plays while downloading."
      className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[rgb(var(--noteloo-border-rgb)/0.8)] bg-[var(--noteloo-background)] px-2.5 text-[11.5px] font-medium text-[var(--noteloo-text-secondary)]"
    >
      <Loader2 aria-hidden="true" className="h-3 w-3 shrink-0 animate-spin text-[var(--noteloo-primary)]" />
      <span className="whitespace-nowrap" style={{ fontVariantNumeric: 'tabular-nums lining-nums' }}>
        {loadState.total > 0 && loadState.completed > 0
          ? `Downloading piano… ${loadState.completed}/${loadState.total} (${pct}%)`
          : 'Downloading piano…'}
      </span>
    </div>
  );
}
