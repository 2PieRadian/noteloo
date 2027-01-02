import React, { useCallback, useMemo, useState } from 'react';
import type { LiveRecording } from '@noteloo/shared';
import { notifyToast } from '../../lib/toast.js';
import { RecordingDialogs } from './recordings/RecordingDialogs.js';
import {
  exportRecordingToMidiFile,
  getTotalRecordingsDuration,
} from './recordings/recordingFormatters.js';
import { RecordingLedgerRow } from './recordings/RecordingLedgerRow.js';
import {
  RecordingsEmptyState,
  RecordingsErrorState,
  RecordingsLoadingState,
} from './recordings/RecordingsStates.js';
import { RecordingsToolbar } from './recordings/RecordingsToolbar.js';
import { useRecordingPreview } from './recordings/useRecordingPreview.js';
import './recordings/recordings.css';

export interface LiveSavedRecordingsTabProps {
  recordings: LiveRecording[];
  isLoading: boolean;
  isError: boolean;
  errorMessage?: string;
  onRetry: () => void;
  onBackToStage: () => void;
  onOpenInStudio: (recording: LiveRecording) => Promise<void>;
  onRename: (recordingId: string, title: string) => Promise<void>;
  onDelete: (recordingId: string) => Promise<void>;
  active: boolean;
}

export function LiveSavedRecordingsTab({
  recordings,
  isLoading,
  isError,
  errorMessage,
  onRetry,
  onBackToStage,
  onOpenInStudio,
  onRename,
  onDelete,
  active,
}: LiveSavedRecordingsTabProps): React.JSX.Element {
  const [search, setSearch] = useState('');
  const [openingId, setOpeningId] = useState<string | null>(null);
  const [renameTarget, setRenameTarget] = useState<LiveRecording | null>(null);
  const [renameTitle, setRenameTitle] = useState('');
  const [savingRename, setSavingRename] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<LiveRecording | null>(null);
  const [deleting, setDeleting] = useState(false);

  const { playingId, playTimeSec, stopPreview, togglePreview } = useRecordingPreview(active);

  const handleTogglePreview = useCallback(
    (rec: LiveRecording) => {
      void togglePreview(rec);
    },
    [togglePreview],
  );

  const handleDownloadMidi = useCallback((rec: LiveRecording) => {
    try {
      const exported = exportRecordingToMidiFile(rec);
      notifyToast('MIDI file exported', {
        description: `${exported.fileName} (${exported.noteCount} notes)`,
        variant: 'success',
      });
    } catch (err) {
      notifyToast('Could not export MIDI', {
        description: err instanceof Error ? err.message : 'Export error',
        variant: 'error',
      });
    }
  }, []);

  const handleOpenStudioClick = useCallback(
    async (rec: LiveRecording) => {
      stopPreview();
      setOpeningId(rec.id);
      try {
        await onOpenInStudio(rec);
      } finally {
        setOpeningId(null);
      }
    },
    [onOpenInStudio, stopPreview],
  );

  const handleRequestRename = useCallback((rec: LiveRecording) => {
    setRenameTarget(rec);
    setRenameTitle(rec.title);
  }, []);

  const handleSubmitRename = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!renameTarget || !renameTitle.trim()) return;
    setSavingRename(true);
    try {
      await onRename(renameTarget.id, renameTitle.trim());
      setRenameTarget(null);
    } finally {
      setSavingRename(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    if (playingId === deleteTarget.id) {
      stopPreview();
    }
    setDeleting(true);
    try {
      await onDelete(deleteTarget.id);
      setDeleteTarget(null);
    } finally {
      setDeleting(false);
    }
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return recordings;
    return recordings.filter((r) => r.title.toLowerCase().includes(q));
  }, [recordings, search]);

  const totalDurationSec = useMemo(
    () => getTotalRecordingsDuration(recordings),
    [recordings],
  );

  return (
    <div className="noteloo-recordings-root min-h-0 flex-1 overflow-y-auto px-5 py-7 sm:px-8 sm:py-8">
      <div className="mx-auto max-w-6xl">
        <RecordingsToolbar
          totalCount={recordings.length}
          filteredCount={filtered.length}
          totalDurationSec={totalDurationSec}
          isLoading={isLoading}
          isError={isError}
          search={search}
          onSearchChange={setSearch}
          onBackToStage={onBackToStage}
        />

        {isLoading ? (
          <RecordingsLoadingState />
        ) : isError ? (
          <RecordingsErrorState errorMessage={errorMessage} onRetry={onRetry} />
        ) : filtered.length === 0 ? (
          <RecordingsEmptyState
            hasAnyRecordings={recordings.length > 0}
            searchQuery={search}
            onBackToStage={onBackToStage}
            onClearSearch={() => setSearch('')}
          />
        ) : (
          <section
            aria-label="Saved live recordings ledger"
            className="noteloo-ledger-container overflow-hidden rounded-xl border border-[rgb(var(--noteloo-border-rgb)/0.7)] bg-[var(--noteloo-elevated)]"
          >
            {/* Wide Column Header Bar (container-query locked to row tracks) */}
            <div
              aria-hidden="true"
              className="noteloo-ledger-header noteloo-interactive border-b border-[rgb(var(--noteloo-border-rgb)/0.65)] px-5 py-2.5 text-[11px] font-medium uppercase tracking-[0.06em] text-[var(--noteloo-text-muted)]"
            >
              <span />
              <span>Take</span>
              <span>Contour</span>
              <span className="text-right">Register</span>
              <span className="text-right">Notes</span>
              <span className="text-right">Length</span>
              <span />
            </div>

            <div className="divide-y divide-[rgb(var(--noteloo-border-rgb)/0.55)]">
              {filtered.map((rec) => (
                <RecordingLedgerRow
                  key={rec.id}
                  recording={rec}
                  isPlaying={playingId === rec.id}
                  playTimeSec={playingId === rec.id ? playTimeSec : 0}
                  isOpening={openingId === rec.id}
                  onTogglePreview={handleTogglePreview}
                  onDownloadMidi={handleDownloadMidi}
                  onOpenInStudio={(r) => void handleOpenStudioClick(r)}
                  onRequestRename={handleRequestRename}
                  onRequestDelete={setDeleteTarget}
                />
              ))}
            </div>
          </section>
        )}
      </div>

      <RecordingDialogs
        renameTarget={renameTarget}
        renameTitle={renameTitle}
        savingRename={savingRename}
        onRenameTitleChange={setRenameTitle}
        onCloseRename={() => setRenameTarget(null)}
        onSubmitRename={(e) => void handleSubmitRename(e)}
        deleteTarget={deleteTarget}
        deleting={deleting}
        onCloseDelete={() => setDeleteTarget(null)}
        onConfirmDelete={() => void handleConfirmDelete()}
      />
    </div>
  );
}
