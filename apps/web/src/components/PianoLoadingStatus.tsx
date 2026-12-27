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
        className="inline-flex h-7 items-center gap-1.5 rounded-full border border-amber-500/35 bg-amber-500/10 px-2.5 text-[11px] font-medium text-amber-300 transition-colors hover:bg-amber-500/20"
      >
        <AlertCircle className="h-3 w-3 shrink-0" />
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
      className="inline-flex h-7 items-center gap-1.5 rounded-full border border-[#8B5CF6]/35 bg-[#8B5CF6]/10 px-2.5 text-[11px] font-medium text-[#C4B5FD]"
    >
      <Loader2 className="h-3 w-3 shrink-0 animate-spin text-[#A78BFA]" />
      <span className="whitespace-nowrap">
        {loadState.total > 0 && loadState.completed > 0
          ? `Downloading piano… ${loadState.completed}/${loadState.total} (${pct}%)`
          : 'Downloading piano…'}
      </span>
    </div>
  );
}
