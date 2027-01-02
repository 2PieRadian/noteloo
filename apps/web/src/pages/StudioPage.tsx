import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { PianoAudioEngine, stopAllAudioEngines } from '@noteloo/audio-engine';
import { createBlankLocalProject, useStudioStore } from '@noteloo/editor-core';
import type { ProjectDocument } from '@noteloo/shared';
import {
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
  NotelooLogo,
} from '@noteloo/ui';
import {
  ArrowLeft,
  BookmarkPlus,
  Download,
  Loader2,
  PanelLeft,
  PanelRight,
  Redo2,
  Save,
  Undo2,
} from 'lucide-react';
import { createApiClient } from '../lib/apiClient.js';
import { useNotelooAuth } from '../lib/authProvider.js';
import { formatMidiImportError, parseLocalMidiFile } from '../lib/midiImport.js';
import {
  consumeStudioHandoff,
  peekStudioHandoff,
  upsertProjectSummaryInCache,
} from '../lib/studioHandoff.js';
import { loadStoredPlatformThemeColors } from '../lib/themeProvider.js';
import { notifyToast } from '../lib/toast.js';
import { MidiDropOverlay, useWindowMidiDrop } from '../components/MidiDropOverlay.js';
import { ExportStudioModal } from '../components/studio/ExportStudioModal.js';
import { StudioLeftPanel } from '../components/studio/StudioLeftPanel.js';
import { StudioRightPanel } from '../components/studio/StudioRightPanel.js';
import { StudioTimeline } from '../components/studio/StudioTimeline.js';
import { StudioViewport3D } from '../components/studio/StudioViewport3D.js';

export function StudioPage(): React.JSX.Element {
  const { projectId } = useParams<{ projectId?: string }>();
  const location = useLocation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { user, getToken } = useNotelooAuth();
  const api = useMemo(() => createApiClient(getToken), [getToken]);

  const handoffId = (location.state as { studioHandoffId?: string } | null)?.studioHandoffId;
  const initialRouteKey = projectId && projectId !== 'new' ? projectId : '__new__';
  const initialReady = useMemo(() => {
    const storeProj = useStudioStore.getState().project;
    if (handoffId) {
      const entry = peekStudioHandoff(handoffId);
      if (entry && storeProj?.id === entry.draft.id) return true;
    }
    if (initialRouteKey !== '__new__') {
      if (storeProj?.id === initialRouteKey) return true;
      if (queryClient.getQueryData<ProjectDocument>(['project', initialRouteKey])) return true;
    }
    return false;
  }, [handoffId, initialRouteKey, queryClient]);

  const audioEngine = useMemo(() => new PianoAudioEngine(), []);
  const seekRequestRef = useRef<((sec: number) => void) | null>(null);
  const timeUiListenerRef = useRef<((sec: number) => void) | null>(null);

  const project = useStudioStore((s) => s.project);
  const saveStatus = useStudioStore((s) => s.saveStatus);
  const past = useStudioStore((s) => s.past);
  const future = useStudioStore((s) => s.future);
  const leftPanelOpen = useStudioStore((s) => s.leftPanelOpen);
  const rightPanelOpen = useStudioStore((s) => s.rightPanelOpen);
  const loadProject = useStudioStore((s) => s.loadProject);
  const markProjectPersisted = useStudioStore((s) => s.markProjectPersisted);
  const setSaveStatus = useStudioStore((s) => s.setSaveStatus);
  const setTitle = useStudioStore((s) => s.setTitle);
  const setMidi = useStudioStore((s) => s.setMidi);
  const togglePanel = useStudioStore((s) => s.togglePanel);
  const undo = useStudioStore((s) => s.undo);
  const redo = useStudioStore((s) => s.redo);

  const [loading, setLoading] = useState(!initialReady);
  const [exportOpen, setExportOpen] = useState(false);
  const [exporting, setExporting] = useState(false);

  const handleExportingChange = useCallback(
    (active: boolean) => {
      setExporting(active);
      if (active && useStudioStore.getState().isPlaying) {
        audioEngine.pausePlayback();
        useStudioStore.getState().setPlaying(false);
      }
    },
    [audioEngine],
  );

  const handleTimeUiTick = useCallback((sec: number) => {
    timeUiListenerRef.current?.(sec);
  }, []);

  const handleTimelineSeek = useCallback((sec: number) => {
    seekRequestRef.current?.(sec);
    timeUiListenerRef.current?.(sec);
  }, []);
  const [savePresetOpen, setSavePresetOpen] = useState(false);
  const [presetName, setPresetName] = useState('');
  const [importingDroppedMidi, setImportingDroppedMidi] = useState(false);

  const handleDropMidiInStudio = async (file: File) => {
    if (importingDroppedMidi) return;
    setImportingDroppedMidi(true);
    try {
      const parsed = await parseLocalMidiFile(file);
      setMidi(parsed);
      setTitle(parsed.name);
      notifyToast(`Loaded ${parsed.name} into Studio`, {
        description: `${parsed.totalNotes} notes across ${parsed.tracks.length} track(s)`,
        variant: 'success',
      });
    } catch (err) {
      notifyToast('Invalid MIDI file', {
        description: formatMidiImportError(err),
        variant: 'error',
      });
    } finally {
      setImportingDroppedMidi(false);
    }
  };

  const { isDraggingFile } = useWindowMidiDrop({
    enabled: !loading && Boolean(project),
    onDropFile: handleDropMidiInStudio,
  });

  const isMountedRef = useRef(true);
  const stopPlaybackForLeave = useCallback(() => {
    audioEngine.pausePlayback();
    stopAllAudioEngines();
    useStudioStore.getState().setPlaying(false);
  }, [audioEngine]);

  useEffect(() => {
    isMountedRef.current = true;
    useStudioStore.getState().setPlaying(false);
    const onPopState = () => {
      if (!window.location.pathname.startsWith('/studio')) {
        stopPlaybackForLeave();
      }
    };
    window.addEventListener('popstate', onPopState);
    return () => {
      isMountedRef.current = false;
      window.removeEventListener('popstate', onPopState);
      stopPlaybackForLeave();
      audioEngine.dispose();
    };
  }, [audioEngine, stopPlaybackForLeave]);

  const loadedRouteKeyRef = useRef<string | null>(null);
  const savingInFlightRef = useRef(false);
  const pendingHandoffPersistRef = useRef<Promise<ProjectDocument> | null>(null);
  const apiRef = useRef(api);
  apiRef.current = api;
  const userIdRef = useRef(user?.id);
  userIdRef.current = user?.id;

  // Load project for explicit :projectId, consume instant Live->Studio handoff,
  // or start a clean blank Studio session for /studio/new.
  useEffect(() => {
    const routeKey = projectId && projectId !== 'new' ? projectId : '__new__';
    const handoff = routeKey === '__new__' ? peekStudioHandoff(handoffId) : null;
    const effectiveKey = handoff ? handoff.draft.id : routeKey;

    if (loadedRouteKeyRef.current === effectiveKey) {
      setLoading(false);
      return;
    }

    stopPlaybackForLeave();
    let cancelled = false;

    if (handoff) {
      const currentStoreProj = useStudioStore.getState().project;
      if (currentStoreProj?.id !== handoff.draft.id) {
        loadProject(handoff.draft);
      }
      loadedRouteKeyRef.current = handoff.draft.id;
      setLoading(false);
      setSaveStatus('saving');
      savingInFlightRef.current = true;
      pendingHandoffPersistRef.current = handoff.persistPromise;

      void handoff.persistPromise
        .then((created) => {
          consumeStudioHandoff(handoffId);
          if (pendingHandoffPersistRef.current === handoff.persistPromise) {
            pendingHandoffPersistRef.current = null;
          }
          savingInFlightRef.current = false;

          const latest = useStudioStore.getState();
          if (latest.project?.id !== handoff.draft.id) return;
          const editedWhileSaving = latest.saveStatus === 'unsaved';
          markProjectPersisted(created);
          if (editedWhileSaving) {
            setSaveStatus('unsaved');
          }
          loadedRouteKeyRef.current = created.id;
          if (isMountedRef.current && !cancelled) {
            navigate(`/studio/${created.id}`, { replace: true });
          }
        })
        .catch(() => {
          consumeStudioHandoff(handoffId);
          if (pendingHandoffPersistRef.current === handoff.persistPromise) {
            pendingHandoffPersistRef.current = null;
          }
          savingInFlightRef.current = false;
          if (useStudioStore.getState().project?.id === handoff.draft.id) {
            setSaveStatus('error');
          }
        });

      return () => {
        cancelled = true;
      };
    }

    async function init() {
      if (routeKey === '__new__') {
        const blank = createBlankLocalProject(
          userIdRef.current ?? 'local-user',
          loadStoredPlatformThemeColors(),
        );
        loadedRouteKeyRef.current = routeKey;
        loadProject(blank);
        setLoading(false);
        return;
      }

      // Fast path: hydrate directly from store or React Query cache with zero network round trip
      const storeMatch = useStudioStore.getState().project;
      const cachedProject =
        storeMatch?.id === routeKey
          ? storeMatch
          : queryClient.getQueryData<ProjectDocument>(['project', routeKey]);
      if (cachedProject) {
        if (storeMatch?.id !== cachedProject.id) {
          loadProject(cachedProject);
        }
        loadedRouteKeyRef.current = routeKey;
        setLoading(false);
        return;
      }

      setLoading(true);
      try {
        const fetched = await apiRef.current.getProject(routeKey);
        if (!cancelled) {
          queryClient.setQueryData<ProjectDocument>(['project', fetched.id], fetched);
          loadedRouteKeyRef.current = routeKey;
          loadProject(fetched);
        }
      } catch (err) {
        if (!cancelled) {
          loadedRouteKeyRef.current = routeKey;
          const fallback = createBlankLocalProject(
            userIdRef.current ?? 'local-user',
            loadStoredPlatformThemeColors(),
          );
          loadProject(fallback);
          const reason = err instanceof Error ? err.message : 'Check API connection to sync.';
          notifyToast('Opened local studio session', {
            description: `Could not sync with API: ${reason}`,
            variant: 'warning',
          });
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void init();
    return () => {
      cancelled = true;
    };
  }, [
    projectId,
    handoffId,
    loadProject,
    markProjectPersisted,
    navigate,
    queryClient,
    setSaveStatus,
    stopPlaybackForLeave,
  ]);

  // Explicit & Autosave handler
  const saveNow = useCallback(async () => {
    if (pendingHandoffPersistRef.current) {
      await pendingHandoffPersistRef.current.catch(() => undefined);
    }
    const current = useStudioStore.getState().project;
    if (!current || savingInFlightRef.current) return;
    savingInFlightRef.current = true;
    setSaveStatus('saving');
    try {
      if (current.id.startsWith('local-')) {
        const created = await api.createProject({
          title: current.title,
          description: current.description,
          duration: current.duration,
          midi: current.midi,
          scene: current.scene,
          timelineTracks: current.timelineTracks,
          keyframes: current.keyframes,
          loopEnabled: current.loopEnabled,
          loopStart: current.loopStart,
          loopEnd: current.loopEnd,
          exportSettings: current.exportSettings,
        });
        loadedRouteKeyRef.current = created.id;
        markProjectPersisted(created);
        upsertProjectSummaryInCache(queryClient, created);
        if (isMountedRef.current) {
          navigate(`/studio/${created.id}`, { replace: true });
        }
      } else {
        const updated = await api.updateProject(current.id, {
          title: current.title,
          description: current.description,
          duration: current.duration,
          midi: current.midi,
          scene: current.scene,
          timelineTracks: current.timelineTracks,
          keyframes: current.keyframes,
          loopEnabled: current.loopEnabled,
          loopStart: current.loopStart,
          loopEnd: current.loopEnd,
          exportSettings: current.exportSettings,
        });
        setSaveStatus('saved', updated.updatedAt);
        upsertProjectSummaryInCache(queryClient, updated);
      }
    } catch {
      setSaveStatus('error');
    } finally {
      savingInFlightRef.current = false;
    }
  }, [api, markProjectPersisted, navigate, queryClient, setSaveStatus]);

  // Autosave timer when dirty
  useEffect(() => {
    if (saveStatus !== 'unsaved') return;
    const timer = setTimeout(() => {
      void saveNow();
    }, 3500);
    return () => clearTimeout(timer);
  }, [saveStatus, saveNow]);

  // Keyboard shortcuts (Ctrl+S, Ctrl+Z, Ctrl+Shift+Z, Space)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        void saveNow();
      } else if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        redo();
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        undo();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [saveNow, undo, redo]);

  // Apply audio config changes in real time
  useEffect(() => {
    if (project) {
      audioEngine.applyConfig(project.scene.audio);
    }
  }, [project?.scene.audio, audioEngine, project]);

  const handleSavePreset = async () => {
    if (!project || !presetName.trim()) return;
    await api.createVisualizerPreset({
      name: presetName.trim(),
      description: `Saved from ${project.title}`,
      category: 'community',
      isPublic: false,
      scene: structuredClone(project.scene),
    });
    setSavePresetOpen(false);
    setPresetName('');
    notifyToast('Visualizer preset saved', { variant: 'success' });
  };

  if (loading || !project) {
    return (
      <div className="flex h-screen w-screen items-center justify-center bg-[#09090B]">
        <div className="flex flex-col items-center gap-3">
          <Loader2 className="h-7 w-7 animate-spin text-[#8B5CF6]" />
          <p className="text-xs text-[#A1A1AA]">Initializing Noteloo 3D Studio...</p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-[#09090B] text-[#E4E4E7]">
      {/* Studio Top Toolbar */}
      <header className="flex h-12 shrink-0 items-center justify-between gap-3 border-b border-[#292933] bg-[#121216] px-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <Button variant="ghost" size="icon-sm" asChild title="Back to Dashboard">
            <Link to="/dashboard" onClick={stopPlaybackForLeave}>
              <ArrowLeft className="h-4 w-4" />
            </Link>
          </Button>
          <NotelooLogo size="sm" showWordmark={false} />
          <Input
            value={project.title}
            onChange={(e) => setTitle(e.target.value)}
            aria-label="Project title"
            className="h-7 w-48 sm:w-64 border-transparent bg-transparent px-2 font-display text-sm font-semibold hover:border-[#292933] focus:border-[#8B5CF6] focus:bg-[#09090B]"
          />
          <Badge
            variant={
              saveStatus === 'saved' ? 'secondary' : saveStatus === 'error' ? 'destructive' : 'cyan'
            }
            className="hidden sm:inline-flex text-[10px]"
          >
            {saveStatus === 'saving'
              ? 'Saving...'
              : saveStatus === 'saved'
                ? 'Saved'
                : saveStatus === 'error'
                  ? 'Offline'
                  : 'Unsaved'}
          </Badge>
        </div>

        <div className="flex items-center gap-1.5">
          <Button
            size="icon-sm"
            variant="ghost"
            disabled={past.length === 0}
            onClick={undo}
            title="Undo (Ctrl+Z)"
          >
            <Undo2 className="h-3.5 w-3.5" />
          </Button>
          <Button
            size="icon-sm"
            variant="ghost"
            disabled={future.length === 0}
            onClick={redo}
            title="Redo (Ctrl+Shift+Z)"
          >
            <Redo2 className="h-3.5 w-3.5" />
          </Button>

          <Button
            size="icon-sm"
            variant={leftPanelOpen ? 'secondary' : 'ghost'}
            onClick={() => togglePanel('left')}
            title="Toggle left assets panel"
          >
            <PanelLeft className="h-3.5 w-3.5" />
          </Button>
          <Button
            size="icon-sm"
            variant={rightPanelOpen ? 'secondary' : 'ghost'}
            onClick={() => togglePanel('right')}
            title="Toggle right inspector"
          >
            <PanelRight className="h-3.5 w-3.5" />
          </Button>

          <Button
            size="sm"
            variant="ghost"
            onClick={() => setSavePresetOpen(true)}
            className="hidden md:inline-flex gap-1.5 text-xs"
          >
            <BookmarkPlus className="h-3.5 w-3.5" />
            Save Preset
          </Button>

          <Button
            size="sm"
            variant="secondary"
            onClick={() => void saveNow()}
            className="gap-1.5 text-xs"
          >
            <Save className="h-3.5 w-3.5" />
            Save
          </Button>

          <Button
            size="sm"
            onClick={() => setExportOpen(true)}
            className="gap-1.5 text-xs"
            title="Export Video, Studio Audio, or MIDI"
          >
            <Download className="h-3.5 w-3.5" />
            Export
          </Button>
        </div>
      </header>

      {/* Main 3-Column Studio Workspace */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {leftPanelOpen && <StudioLeftPanel />}

        <div className="min-w-0 flex-1 overflow-hidden">
          <StudioViewport3D
            audioEngine={audioEngine}
            seekRequestRef={seekRequestRef}
            onTimeUiTick={handleTimeUiTick}
            paused={exporting}
          />
        </div>

        {rightPanelOpen && <StudioRightPanel />}
      </div>

      {/* Expandable Bottom Timeline */}
      <StudioTimeline
        audioEngine={audioEngine}
        timeUiListenerRef={timeUiListenerRef}
        onSeek={handleTimelineSeek}
      />

      {/* Unified Export Studio Dialog (Video, Audio, MIDI) */}
      <ExportStudioModal
        open={exportOpen}
        onOpenChange={setExportOpen}
        onExportingChange={handleExportingChange}
      />

      <MidiDropOverlay
        visible={isDraggingFile}
        opening={importingDroppedMidi}
        title="Drop MIDI file to load into Studio"
        subtitle="Loads the dropped .mid / .midi file directly into your current Studio session."
      />

      {/* Save Scene Preset Dialog */}
      <Dialog open={savePresetOpen} onOpenChange={setSavePresetOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Save Visualizer Preset</DialogTitle>
            <DialogDescription>
              Save your current piano, lighting, environment, and effects configuration.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-1.5">
              <Label>Preset Name</Label>
              <Input
                value={presetName}
                onChange={(e) => setPresetName(e.target.value)}
                placeholder="My Aurora Stage"
                autoFocus
              />
            </div>
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setSavePresetOpen(false)}>
                Cancel
              </Button>
              <Button disabled={!presetName.trim()} onClick={() => void handleSavePreset()}>
                Save Preset
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
