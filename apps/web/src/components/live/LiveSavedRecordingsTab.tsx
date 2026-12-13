import React, { useEffect, useMemo, useRef, useState } from 'react';
import { PianoAudioEngine } from '@noteloo/audio-engine';
import { buildMidiIndex, exportParsedMidiToBytes, midiToNoteName } from '@noteloo/midi-engine';
import { DEFAULT_SCENE_CONFIG, type LiveRecording } from '@noteloo/shared';
import {
  Badge,
  Button,
  Card,
  CardContent,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
  Progress,
} from '@noteloo/ui';
import {
  Calendar,
  Clock,
  Disc3,
  Download,
  Edit3,
  ExternalLink,
  Loader2,
  Music2,
  Play,
  Radio,
  Search,
  Square,
  Trash2,
} from 'lucide-react';
import { notifyToast } from '../../lib/toast.js';

function formatDuration(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

function formatDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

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

  // Audio preview engine for auditioning saved takes
  const previewEngine = useMemo(() => new PianoAudioEngine(), []);
  const [playingId, setPlayingId] = useState<string | null>(null);
  const [playTimeSec, setPlayTimeSec] = useState(0);
  const playingIdRef = useRef<string | null>(null);
  playingIdRef.current = playingId;
  const activeRecordingRef = useRef<LiveRecording | null>(null);

  useEffect(() => {
    return () => {
      previewEngine.dispose();
    };
  }, [previewEngine]);

  // Stop preview if user switches away from the Saved Recordings tab
  useEffect(() => {
    if (!active && playingIdRef.current) {
      previewEngine.pausePlayback();
      setPlayingId(null);
      setPlayTimeSec(0);
    }
  }, [active, previewEngine]);

  useEffect(() => {
    previewEngine.setPlaybackTickHandler((songTime) => {
      const rec = activeRecordingRef.current;
      if (!playingIdRef.current || !rec) return;
      const dur = rec.midi.duration || rec.duration;
      if (dur > 0 && songTime >= dur) {
        previewEngine.pausePlayback();
        setPlayingId(null);
        setPlayTimeSec(0);
      } else {
        setPlayTimeSec(songTime);
      }
    });
    return () => {
      previewEngine.setPlaybackTickHandler(null);
    };
  }, [previewEngine]);

  const stopPreview = () => {
    previewEngine.pausePlayback();
    setPlayingId(null);
    setPlayTimeSec(0);
    activeRecordingRef.current = null;
  };

  const handleTogglePreview = async (rec: LiveRecording) => {
    if (playingId === rec.id) {
      stopPreview();
      return;
    }

    stopPreview();
    const audioCfg = {
      ...DEFAULT_SCENE_CONFIG.audio,
      preset: rec.audioPreset ?? DEFAULT_SCENE_CONFIG.audio.preset,
      sustainMode: 'auto' as const,
      playbackRate: 1,
    };
    const notes = buildMidiIndex(rec.midi, {
      sustainMode: audioCfg.sustainMode,
      sustainAmount: audioCfg.sustainAmount,
    }).audioNotes;

    activeRecordingRef.current = rec;
    previewEngine.applyConfig(audioCfg);
    previewEngine.setActiveNotes(notes);
    await previewEngine.ensureStarted(audioCfg);
    previewEngine.startPlayback(notes, 0, 1);
    setPlayingId(rec.id);
    setPlayTimeSec(0);
  };

  const handleDownloadMidi = (rec: LiveRecording) => {
    try {
      const exported = exportParsedMidiToBytes(rec.midi, {
        fileName: rec.title,
        includeMutedTracks: true,
        includeControlEvents: true,
      });
      const blob = new Blob([exported.bytes.buffer as ArrayBuffer], { type: exported.mimeType });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = exported.fileName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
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
  };

  const handleOpenStudioClick = async (rec: LiveRecording) => {
    stopPreview();
    setOpeningId(rec.id);
    try {
      await onOpenInStudio(rec);
    } finally {
      setOpeningId(null);
    }
  };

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

  return (
    <div className="min-h-0 flex-1 overflow-y-auto bg-[#09090B] px-6 py-6">
      <div className="mx-auto max-w-6xl space-y-6">
        {/* Top Section Header */}
        <div className="flex flex-col justify-between gap-4 rounded-2xl border border-[#292933] bg-[#121216] p-5 sm:flex-row sm:items-center">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Disc3 className="h-4 w-4 text-[#22D3EE]" />
              <h2 className="font-display text-lg font-semibold text-[#E4E4E7]">
                Live Saved Recordings
              </h2>
              <Badge variant="cyan" className="font-mono text-[10px]">
                {recordings.length} {recordings.length === 1 ? 'take' : 'takes'}
              </Badge>
            </div>
            <p className="text-xs text-[#A1A1AA]">
              Every live take you save appears here. Preview audio, export as .mid, or open any
              recording in 3D Studio.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative w-56">
              <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-[#A1A1AA]" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search saved recordings..."
                className="h-8 pl-8 text-xs"
              />
            </div>
            <Button size="sm" variant="cyan" onClick={onBackToStage} className="gap-1.5">
              <Radio className="h-3.5 w-3.5" />
              Record New Take
            </Button>
          </div>
        </div>

        {/* Loading / Error / Empty / List States */}
        {isLoading ? (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {[1, 2, 3].map((n) => (
              <div
                key={n}
                className="h-44 animate-pulse rounded-xl border border-[#292933] bg-[#121216]"
              />
            ))}
          </div>
        ) : isError ? (
          <Card className="border-[#EF4444]/40 bg-[#121216]">
            <CardContent className="flex flex-col items-center justify-center gap-3 py-10 text-center">
              <p className="text-sm font-medium text-[#FCA5A5]">
                Could not load saved live recordings
              </p>
              <p className="text-xs text-[#A1A1AA]">
                {errorMessage || 'Check your API connection and try again.'}
              </p>
              <Button size="sm" variant="secondary" onClick={onRetry}>
                Retry
              </Button>
            </CardContent>
          </Card>
        ) : filtered.length === 0 ? (
          <Card className="border-dashed border-[#292933] bg-[#121216]/70">
            <CardContent className="flex flex-col items-center justify-center gap-3 py-14 text-center">
              <Music2 className="h-9 w-9 text-[#8B5CF6]" />
              <div className="space-y-1">
                <p className="font-display text-sm font-semibold text-[#E4E4E7]">
                  {recordings.length === 0
                    ? 'No live recordings saved yet'
                    : 'No recordings match your search'}
                </p>
                <p className="max-w-md text-xs text-[#A1A1AA]">
                  {recordings.length === 0
                    ? 'Head to the Live Stage, press Record Take, play on your MIDI or virtual keyboard, and click Stop & Save.'
                    : 'Try a different search term or clear the filter.'}
                </p>
              </div>
              {recordings.length === 0 ? (
                <Button size="sm" variant="cyan" onClick={onBackToStage} className="mt-1 gap-1.5">
                  <Radio className="h-3.5 w-3.5" />
                  Go to Live Stage
                </Button>
              ) : (
                <Button size="sm" variant="secondary" onClick={() => setSearch('')}>
                  Clear Search
                </Button>
              )}
            </CardContent>
          </Card>
        ) : (
          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
            {filtered.map((rec) => {
              const isPlayingThis = playingId === rec.id;
              const isOpeningThis = openingId === rec.id;
              const sustainCount = rec.midi.tracks.reduce(
                (acc, t) => acc + (t.sustainEvents?.length ?? 0),
                0,
              );
              const dur = rec.midi.duration || rec.duration;
              const playProgress = dur > 0 && isPlayingThis ? Math.min(100, (playTimeSec / dur) * 100) : 0;

              return (
                <Card
                  key={rec.id}
                  className="flex flex-col justify-between border-[#292933] bg-[#121216] transition-colors hover:border-[#8B5CF6]/50"
                >
                  <CardContent className="space-y-3 p-4">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <h3 className="truncate font-display text-sm font-semibold text-[#E4E4E7]">
                          {rec.title}
                        </h3>
                        <p className="mt-0.5 flex items-center gap-1.5 text-[11px] text-[#A1A1AA]">
                          <Calendar className="h-3 w-3 shrink-0" />
                          <span>{formatDateTime(rec.createdAt)}</span>
                        </p>
                      </div>

                      <div className="flex items-center gap-1">
                        <Button
                          size="icon-sm"
                          variant="ghost"
                          title="Rename recording"
                          onClick={() => {
                            setRenameTarget(rec);
                            setRenameTitle(rec.title);
                          }}
                        >
                          <Edit3 className="h-3.5 w-3.5" />
                        </Button>
                        <Button
                          size="icon-sm"
                          variant="ghost"
                          title="Delete recording"
                          className="text-[#A1A1AA] hover:text-[#EF4444]"
                          onClick={() => setDeleteTarget(rec)}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    </div>

                    <div className="flex flex-wrap gap-1.5">
                      <Badge variant="secondary" className="gap-1 font-mono text-[10px]">
                        <Clock className="h-2.5 w-2.5" />
                        {formatDuration(dur)}
                      </Badge>
                      <Badge variant="default" className="font-mono text-[10px]">
                        {rec.midi.totalNotes} notes
                      </Badge>
                      <Badge variant="secondary" className="font-mono text-[10px]">
                        {midiToNoteName(rec.midi.minPitch)}–{midiToNoteName(rec.midi.maxPitch)}
                      </Badge>
                      {sustainCount > 0 && (
                        <Badge variant="cyan" className="font-mono text-[10px]">
                          Pedal {sustainCount}
                        </Badge>
                      )}
                    </div>

                    {isPlayingThis && (
                      <div className="space-y-1 rounded-lg border border-[#22D3EE]/30 bg-[#09090B] px-2.5 py-2">
                        <div className="flex items-center justify-between font-mono text-[10px] text-[#22D3EE]">
                          <span>Playing preview</span>
                          <span>
                            {formatDuration(playTimeSec)} / {formatDuration(dur)}
                          </span>
                        </div>
                        <Progress value={playProgress} />
                      </div>
                    )}

                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <Button
                        size="sm"
                        variant={isPlayingThis ? 'cyan' : 'secondary'}
                        onClick={() => void handleTogglePreview(rec)}
                        className="gap-1.5 text-xs"
                        title={isPlayingThis ? 'Stop preview' : 'Listen to recording'}
                      >
                        {isPlayingThis ? (
                          <>
                            <Square className="h-3 w-3" />
                            Stop
                          </>
                        ) : (
                          <>
                            <Play className="h-3 w-3" />
                            Listen
                          </>
                        )}
                      </Button>

                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => handleDownloadMidi(rec)}
                        className="gap-1.5 text-xs"
                        title="Download as Standard MIDI (.mid)"
                      >
                        <Download className="h-3.5 w-3.5" />
                        .mid
                      </Button>

                      <Button
                        size="sm"
                        disabled={isOpeningThis}
                        onClick={() => void handleOpenStudioClick(rec)}
                        className="ml-auto gap-1.5 text-xs"
                      >
                        {isOpeningThis ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <ExternalLink className="h-3.5 w-3.5" />
                        )}
                        Open in Studio
                      </Button>
                    </div>
                  </CardContent>
                </Card>
              );
            })}
          </div>
        )}
      </div>

      {/* Rename Recording Dialog */}
      <Dialog open={Boolean(renameTarget)} onOpenChange={(open) => !open && setRenameTarget(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Rename Live Recording</DialogTitle>
            <DialogDescription>
              Give this live performance take a memorable name.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={(e) => void handleSubmitRename(e)} className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="live-recording-rename">Recording Title</Label>
              <Input
                id="live-recording-rename"
                value={renameTitle}
                onChange={(e) => setRenameTitle(e.target.value)}
                autoFocus
                maxLength={120}
              />
            </div>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="ghost" onClick={() => setRenameTarget(null)}>
                Cancel
              </Button>
              <Button type="submit" disabled={!renameTitle.trim() || savingRename}>
                {savingRename ? 'Saving...' : 'Save Name'}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      {/* Delete Recording Confirmation */}
      <Dialog open={Boolean(deleteTarget)} onOpenChange={(open) => !open && setDeleteTarget(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Delete Live Recording</DialogTitle>
            <DialogDescription>
              Are you sure you want to delete &ldquo;{deleteTarget?.title}&rdquo;? This cannot be
              undone.
            </DialogDescription>
          </DialogHeader>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setDeleteTarget(null)} disabled={deleting}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              onClick={() => void handleConfirmDelete()}
              disabled={deleting}
            >
              {deleting ? 'Deleting...' : 'Delete Recording'}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
