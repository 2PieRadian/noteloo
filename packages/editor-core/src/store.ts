import { createEffectInstance } from '@noteloo/effects-engine';
import {
  DEFAULT_EXPORT_SETTINGS,
  DEFAULT_SCENE_CONFIG,
  applyPlatformThemeToSceneConfig,
  repairMidiTextEncoding,
  syncScenePressedKeyColors,
  type AudioEngineConfig,
  type CameraConfig,
  type EffectId,
  type EffectParams,
  type EnvironmentConfig,
  type ExportSettings,
  type FallingNotesConfig,
  type HandAssignment,
  type Keyframe,
  type LightingConfig,
  type ParsedMidi,
  type PianoConfig,
  type PlatformThemeColors,
  type ProjectDocument,
  type QualityLevel,
  type StudioSceneConfig,
  type StudioSelection,
  type TimelineClip,
} from '@noteloo/shared';
import { create } from 'zustand';
import { buildTimelineTracksForProject } from './timeline.js';

interface HistorySnapshot {
  scene: StudioSceneConfig;
  keyframes: Keyframe[];
  title: string;
}

export type SaveStatus = 'saved' | 'unsaved' | 'saving' | 'error';

export interface LiveCameraPose {
  position: [number, number, number];
  target: [number, number, number];
  fov: number;
}

export interface StudioStoreState {
  project: ProjectDocument | null;
  saveStatus: SaveStatus;
  lastSavedAt: string | null;
  liveCameraPose: LiveCameraPose | null;

  // Transport (note: high-frequency frame time lives in mutableClock; playheadSec is synced cleanly for UI)
  isPlaying: boolean;
  metronomeEnabled: boolean;
  playheadSec: number;
  quality: QualityLevel;
  selection: StudioSelection;

  // Layout panels
  leftPanelOpen: boolean;
  rightPanelOpen: boolean;
  bottomPanelOpen: boolean;
  timelineZoom: number;
  viewportSize: { width: number; height: number };

  // Undo / Redo
  past: HistorySnapshot[];
  future: HistorySnapshot[];

  // Actions
  loadProject: (project: ProjectDocument) => void;
  markProjectPersisted: (persisted: Pick<ProjectDocument, 'id' | 'userId' | 'createdAt' | 'updatedAt'>) => void;
  setSaveStatus: (status: SaveStatus, savedAt?: string) => void;
  setTitle: (title: string) => void;
  setMidi: (midi: ParsedMidi) => void;
  setPlaying: (playing: boolean) => void;
  setMetronomeEnabled: (enabled: boolean) => void;
  toggleMetronome: () => void;
  setPlayheadSec: (sec: number) => void;
  setLiveCameraPose: (pose: LiveCameraPose | null) => void;
  setQuality: (q: QualityLevel) => void;
  setSelection: (sel: StudioSelection) => void;
  togglePanel: (panel: 'left' | 'right' | 'bottom') => void;
  setTimelineZoom: (zoom: number) => void;
  setViewportSize: (width: number, height: number) => void;

  // Scene mutations (all push undo snapshot)
  applyFullScene: (scene: StudioSceneConfig) => void;
  updatePiano: (patch: Partial<PianoConfig>) => void;
  updateNotes: (patch: Partial<FallingNotesConfig>) => void;
  updateCamera: (patch: Partial<CameraConfig>) => void;
  updateLighting: (patch: Partial<LightingConfig>) => void;
  updateEnvironment: (patch: Partial<EnvironmentConfig>) => void;
  updateAudio: (patch: Partial<AudioEngineConfig>) => void;

  // Effects
  addEffect: (effectId: EffectId) => void;
  toggleEffect: (instanceId: string) => void;
  removeEffect: (instanceId: string) => void;
  updateEffectParams: (instanceId: string, patch: Partial<EffectParams>) => void;

  // MIDI tracks
  toggleTrackMute: (trackIndex: number) => void;
  toggleTrackSolo: (trackIndex: number) => void;
  toggleTrackVisible: (trackIndex: number) => void;
  setTrackColor: (trackIndex: number, color: string) => void;
  setTrackHand: (trackIndex: number, hand: HandAssignment) => void;

  // Loop & Keyframes & Export
  setLoop: (enabled: boolean, start?: number, end?: number) => void;
  setKeyframesEnabled: (enabled: boolean) => void;
  addKeyframe: (kf: Omit<Keyframe, 'id'>) => void;
  addKeyframes: (kfs: Omit<Keyframe, 'id'>[]) => void;
  removeKeyframe: (id: string) => void;
  removeKeyframes: (ids: string[]) => void;
  updateClipRange: (trackId: string, clipId: string, startTime: number, endTime: number) => void;
  updateExportSettings: (patch: Partial<ExportSettings>) => void;

  undo: () => void;
  redo: () => void;
}

const MAX_HISTORY = 40;
const MIN_LOOP_SPAN_SEC = 0.25;

function normalizeLoopBounds(
  duration: number,
  rawStart: number,
  rawEnd: number,
): { loopStart: number; loopEnd: number } {
  const maxDur = Math.max(MIN_LOOP_SPAN_SEC, Number.isFinite(duration) ? duration : 30);
  const start = Math.max(
    0,
    Math.min(maxDur - MIN_LOOP_SPAN_SEC, Number.isFinite(rawStart) ? rawStart : 0),
  );
  const end = Math.max(
    start + MIN_LOOP_SPAN_SEC,
    Math.min(maxDur, Number.isFinite(rawEnd) ? rawEnd : maxDur),
  );
  return {
    loopStart: Number(start.toFixed(2)),
    loopEnd: Number(end.toFixed(2)),
  };
}

const LEGACY_DEFAULT_EFFECT_IDS = new Set([
  'fx-neon-trails',
  'fx-aurora-particles',
  'fx-musical-light-pulses',
]);

function pushHistory(state: StudioStoreState): { past: HistorySnapshot[]; future: HistorySnapshot[] } {
  if (!state.project) return { past: state.past, future: [] };
  const snap: HistorySnapshot = {
    scene: structuredClone(state.project.scene),
    keyframes: structuredClone(state.project.keyframes),
    title: state.project.title,
  };
  const nextPast = [...state.past, snap].slice(-MAX_HISTORY);
  return { past: nextPast, future: [] };
}

export const useStudioStore = create<StudioStoreState>((set, get) => ({
  project: null,
  saveStatus: 'saved',
  lastSavedAt: null,
  liveCameraPose: null,
  isPlaying: false,
  metronomeEnabled: false,
  playheadSec: 0,
  quality: 'high',
  selection: { kind: 'piano' },
  leftPanelOpen: true,
  rightPanelOpen: true,
  bottomPanelOpen: true,
  timelineZoom: 1,
  viewportSize: { width: 1280, height: 720 },
  past: [],
  future: [],

  loadProject: (project) => {
    const cleanedEffects = project.scene.effects.filter(
      (fx) => !LEGACY_DEFAULT_EFFECT_IDS.has(fx.id),
    );
    const normalizedScene: StudioSceneConfig = {
      ...project.scene,
      piano: {
        ...DEFAULT_SCENE_CONFIG.piano,
        ...project.scene.piano,
      },
      notes: {
        ...DEFAULT_SCENE_CONFIG.notes,
        ...project.scene.notes,
        trailLength: 0,
      },
      environment: {
        ...DEFAULT_SCENE_CONFIG.environment,
        ...project.scene.environment,
      },
      audio: {
        ...DEFAULT_SCENE_CONFIG.audio,
        ...project.scene.audio,
      },
      effects: cleanedEffects,
      keyframesEnabled: project.scene.keyframesEnabled ?? true,
    };
    const normalizedMidi: ParsedMidi | null = project.midi
      ? {
          ...project.midi,
          name: repairMidiTextEncoding(project.midi.name),
          tracks: project.midi.tracks.map((tr) => ({
            ...tr,
            name: repairMidiTextEncoding(tr.name),
            instrument: repairMidiTextEncoding(tr.instrument),
          })),
        }
      : null;
    const syncedScene = syncScenePressedKeyColors(normalizedScene, normalizedMidi);
    const rawTracks =
      project.timelineTracks.length > 0
        ? project.timelineTracks
        : buildTimelineTracksForProject(normalizedMidi, syncedScene, project.duration);
    const timelineTracks = rawTracks.map((tr) => {
      const cleanedTrack = {
        ...tr,
        name: repairMidiTextEncoding(tr.name),
        clips: tr.clips.map((c) => ({
          ...c,
          label: repairMidiTextEncoding(c.label),
        })),
      };
      return cleanedTrack.kind === 'effect'
        ? {
            ...cleanedTrack,
            clips: cleanedTrack.clips.filter(
              (c) =>
                !LEGACY_DEFAULT_EFFECT_IDS.has(
                  String((c.payload as { effectInstanceId?: string } | undefined)?.effectInstanceId ?? ''),
                ),
            ),
          }
        : cleanedTrack;
    });
    const normalizedLoop = normalizeLoopBounds(
      project.duration,
      project.loopStart ?? 0,
      project.loopEnd > (project.loopStart ?? 0) ? project.loopEnd : project.duration,
    );
    set({
      project: {
        ...project,
        midi: normalizedMidi,
        scene: syncedScene,
        timelineTracks,
        loopStart: normalizedLoop.loopStart,
        loopEnd: normalizedLoop.loopEnd,
      },
      saveStatus: 'saved',
      lastSavedAt: project.updatedAt,
      liveCameraPose: null,
      isPlaying: false,
      playheadSec: 0,
      past: [],
      future: [],
    });
  },

  setSaveStatus: (saveStatus, savedAt) =>
    set((s) => ({
      saveStatus,
      lastSavedAt: savedAt ?? s.lastSavedAt,
    })),

  markProjectPersisted: (persisted) =>
    set((s) => {
      if (!s.project) return s;
      return {
        saveStatus: 'saved',
        lastSavedAt: persisted.updatedAt,
        project: {
          ...s.project,
          id: persisted.id,
          userId: persisted.userId,
          createdAt: persisted.createdAt,
          updatedAt: persisted.updatedAt,
        },
      };
    }),

  setTitle: (title) =>
    set((s) => {
      if (!s.project) return s;
      const hist = pushHistory(s);
      return {
        ...hist,
        saveStatus: 'unsaved',
        project: { ...s.project, title },
      };
    }),

  setMidi: (midi) =>
    set((s) => {
      if (!s.project) return s;
      const duration = Math.max(5, Math.ceil(midi.duration + 2));
      const syncedScene = syncScenePressedKeyColors(s.project.scene, midi);
      const timelineTracks = buildTimelineTracksForProject(midi, syncedScene, duration);
      return {
        saveStatus: 'unsaved',
        playheadSec: 0,
        isPlaying: false,
        project: {
          ...s.project,
          midi,
          scene: syncedScene,
          duration,
          timelineTracks,
          loopStart: 0,
          loopEnd: duration,
          exportSettings: {
            ...s.project.exportSettings,
            startTime: 0,
            endTime: duration,
          },
        },
      };
    }),

  setPlaying: (isPlaying) => set({ isPlaying }),
  setMetronomeEnabled: (metronomeEnabled) => set({ metronomeEnabled }),
  toggleMetronome: () => set((s) => ({ metronomeEnabled: !s.metronomeEnabled })),
  setPlayheadSec: (playheadSec) => set({ playheadSec: Math.max(0, playheadSec) }),
  setLiveCameraPose: (liveCameraPose) => set({ liveCameraPose }),
  setQuality: (quality) => set({ quality }),
  setSelection: (selection) => set({ selection }),

  togglePanel: (panel) =>
    set((s) => ({
      leftPanelOpen: panel === 'left' ? !s.leftPanelOpen : s.leftPanelOpen,
      rightPanelOpen: panel === 'right' ? !s.rightPanelOpen : s.rightPanelOpen,
      bottomPanelOpen: panel === 'bottom' ? !s.bottomPanelOpen : s.bottomPanelOpen,
    })),

  setTimelineZoom: (timelineZoom) =>
    set({ timelineZoom: Math.min(4, Math.max(0.4, timelineZoom)) }),

  setViewportSize: (width, height) =>
    set((s) => {
      const nextW = Math.max(1, Math.round(width));
      const nextH = Math.max(1, Math.round(height));
      if (s.viewportSize.width === nextW && s.viewportSize.height === nextH) {
        return s;
      }
      return { viewportSize: { width: nextW, height: nextH } };
    }),

  applyFullScene: (scene) =>
    set((s) => {
      if (!s.project) return s;
      const hist = pushHistory(s);
      const cloned = structuredClone(scene);
      cloned.environment = {
        ...DEFAULT_SCENE_CONFIG.environment,
        ...cloned.environment,
      };
      cloned.keyframesEnabled = s.project.scene.keyframesEnabled ?? true;
      const nextScene = syncScenePressedKeyColors(cloned, s.project.midi);
      const timelineTracks = buildTimelineTracksForProject(
        s.project.midi,
        nextScene,
        s.project.duration,
      );
      return {
        ...hist,
        saveStatus: 'unsaved',
        project: { ...s.project, scene: nextScene, timelineTracks },
      };
    }),

  updatePiano: (patch) =>
    set((s) => {
      if (!s.project) return s;
      const hist = pushHistory(s);
      const nextPiano: PianoConfig = {
        ...s.project.scene.piano,
        ...patch,
        customLeftHandPressedColor:
          patch.customLeftHandPressedColor ??
          ('leftHandAccentGlowColor' in patch
            ? true
            : Boolean(s.project.scene.piano.customLeftHandPressedColor)),
        customRightHandPressedColor:
          patch.customRightHandPressedColor ??
          ('accentGlowColor' in patch
            ? true
            : Boolean(s.project.scene.piano.customRightHandPressedColor)),
      };
      const nextScene = syncScenePressedKeyColors(
        {
          ...s.project.scene,
          piano: nextPiano,
        },
        s.project.midi,
      );
      return {
        ...hist,
        saveStatus: 'unsaved',
        project: {
          ...s.project,
          scene: nextScene,
        },
      };
    }),

  updateNotes: (patch) =>
    set((s) => {
      if (!s.project) return s;
      const hist = pushHistory(s);
      const nextScene = syncScenePressedKeyColors(
        {
          ...s.project.scene,
          notes: { ...s.project.scene.notes, ...patch },
        },
        s.project.midi,
      );
      return {
        ...hist,
        saveStatus: 'unsaved',
        project: {
          ...s.project,
          scene: nextScene,
        },
      };
    }),

  updateCamera: (patch) =>
    set((s) => {
      if (!s.project) return s;
      const hist = pushHistory(s);
      return {
        ...hist,
        saveStatus: 'unsaved',
        project: {
          ...s.project,
          scene: {
            ...s.project.scene,
            camera: { ...s.project.scene.camera, ...patch },
          },
        },
      };
    }),

  updateLighting: (patch) =>
    set((s) => {
      if (!s.project) return s;
      const hist = pushHistory(s);
      return {
        ...hist,
        saveStatus: 'unsaved',
        project: {
          ...s.project,
          scene: {
            ...s.project.scene,
            lighting: { ...s.project.scene.lighting, ...patch },
          },
        },
      };
    }),

  updateEnvironment: (patch) =>
    set((s) => {
      if (!s.project) return s;
      const hist = pushHistory(s);
      const nextScene = syncScenePressedKeyColors(
        {
          ...s.project.scene,
          environment: { ...s.project.scene.environment, ...patch },
        },
        s.project.midi,
      );
      return {
        ...hist,
        saveStatus: 'unsaved',
        project: {
          ...s.project,
          scene: nextScene,
        },
      };
    }),

  updateAudio: (patch) =>
    set((s) => {
      if (!s.project) return s;
      return {
        saveStatus: 'unsaved',
        project: {
          ...s.project,
          scene: {
            ...s.project.scene,
            audio: { ...s.project.scene.audio, ...patch },
          },
        },
      };
    }),

  addEffect: (effectId) =>
    set((s) => {
      if (!s.project) return s;
      const hist = pushHistory(s);
      const nextFx = createEffectInstance(effectId);
      const nextEffects = [...s.project.scene.effects, nextFx];
      const nextScene = { ...s.project.scene, effects: nextEffects };
      return {
        ...hist,
        saveStatus: 'unsaved',
        selection: { kind: 'effect', id: nextFx.id },
        project: {
          ...s.project,
          scene: nextScene,
          timelineTracks: buildTimelineTracksForProject(
            s.project.midi,
            nextScene,
            s.project.duration,
          ),
        },
      };
    }),

  toggleEffect: (instanceId) =>
    set((s) => {
      if (!s.project) return s;
      const hist = pushHistory(s);
      return {
        ...hist,
        saveStatus: 'unsaved',
        project: {
          ...s.project,
          scene: {
            ...s.project.scene,
            effects: s.project.scene.effects.map((fx) =>
              fx.id === instanceId ? { ...fx, enabled: !fx.enabled } : fx,
            ),
          },
        },
      };
    }),

  removeEffect: (instanceId) =>
    set((s) => {
      if (!s.project) return s;
      const hist = pushHistory(s);
      const nextEffects = s.project.scene.effects.filter((fx) => fx.id !== instanceId);
      const nextScene = { ...s.project.scene, effects: nextEffects };
      return {
        ...hist,
        saveStatus: 'unsaved',
        selection: { kind: 'piano' },
        project: {
          ...s.project,
          scene: nextScene,
          timelineTracks: buildTimelineTracksForProject(
            s.project.midi,
            nextScene,
            s.project.duration,
          ),
        },
      };
    }),

  updateEffectParams: (instanceId, patch) =>
    set((s) => {
      if (!s.project) return s;
      const hist = pushHistory(s);
      return {
        ...hist,
        saveStatus: 'unsaved',
        project: {
          ...s.project,
          scene: {
            ...s.project.scene,
            effects: s.project.scene.effects.map((fx) =>
              fx.id === instanceId ? { ...fx, params: { ...fx.params, ...patch } } : fx,
            ),
          },
        },
      };
    }),

  toggleTrackMute: (trackIndex) =>
    set((s) => {
      if (!s.project?.midi) return s;
      return {
        saveStatus: 'unsaved',
        project: {
          ...s.project,
          midi: {
            ...s.project.midi,
            tracks: s.project.midi.tracks.map((t) =>
              t.index === trackIndex ? { ...t, muted: !t.muted } : t,
            ),
          },
        },
      };
    }),

  toggleTrackSolo: (trackIndex) =>
    set((s) => {
      if (!s.project?.midi) return s;
      return {
        saveStatus: 'unsaved',
        project: {
          ...s.project,
          midi: {
            ...s.project.midi,
            tracks: s.project.midi.tracks.map((t) =>
              t.index === trackIndex ? { ...t, solo: !t.solo } : t,
            ),
          },
        },
      };
    }),

  toggleTrackVisible: (trackIndex) =>
    set((s) => {
      if (!s.project?.midi) return s;
      const nextMidi = {
        ...s.project.midi,
        tracks: s.project.midi.tracks.map((t) =>
          t.index === trackIndex ? { ...t, visible: !t.visible } : t,
        ),
      };
      return {
        saveStatus: 'unsaved',
        project: {
          ...s.project,
          midi: nextMidi,
          scene: syncScenePressedKeyColors(s.project.scene, nextMidi),
        },
      };
    }),

  setTrackColor: (trackIndex, color) =>
    set((s) => {
      if (!s.project?.midi) return s;
      const nextMidi = {
        ...s.project.midi,
        tracks: s.project.midi.tracks.map((t) =>
          t.index === trackIndex ? { ...t, color } : t,
        ),
      };
      return {
        saveStatus: 'unsaved',
        project: {
          ...s.project,
          midi: nextMidi,
          scene: syncScenePressedKeyColors(s.project.scene, nextMidi),
        },
      };
    }),

  setTrackHand: (trackIndex, hand) =>
    set((s) => {
      if (!s.project?.midi) return s;
      const nextMidi = {
        ...s.project.midi,
        tracks: s.project.midi.tracks.map((t) =>
          t.index === trackIndex
            ? {
                ...t,
                hand,
                notes: t.notes.map((n) => ({
                  ...n,
                  hand: hand === 'both' ? (n.midi < 60 ? 'left' : 'right') : hand,
                })),
              }
            : t,
        ),
      };
      return {
        saveStatus: 'unsaved',
        project: {
          ...s.project,
          midi: nextMidi,
          scene: syncScenePressedKeyColors(s.project.scene, nextMidi),
        },
      };
    }),

  setLoop: (enabled, start, end) =>
    set((s) => {
      if (!s.project) return s;
      const nextBounds = normalizeLoopBounds(
        s.project.duration,
        start ?? s.project.loopStart,
        end ?? s.project.loopEnd,
      );
      return {
        saveStatus: 'unsaved',
        project: {
          ...s.project,
          loopEnabled: enabled,
          loopStart: nextBounds.loopStart,
          loopEnd: nextBounds.loopEnd,
        },
      };
    }),

  setKeyframesEnabled: (enabled) =>
    set((s) => {
      if (!s.project) return s;
      const hist = pushHistory(s);
      return {
        ...hist,
        saveStatus: 'unsaved',
        project: {
          ...s.project,
          scene: {
            ...s.project.scene,
            keyframesEnabled: enabled,
          },
        },
      };
    }),

  addKeyframe: (kf) =>
    set((s) => {
      if (!s.project) return s;
      const hist = pushHistory(s);
      const nextKf: Keyframe = {
        ...kf,
        id: `kf-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      };
      const filtered = s.project.keyframes.filter(
        (existing) =>
          !(existing.property === nextKf.property && Math.abs(existing.time - nextKf.time) < 0.02),
      );
      return {
        ...hist,
        saveStatus: 'unsaved',
        project: {
          ...s.project,
          scene: {
            ...s.project.scene,
            keyframesEnabled: true,
          },
          keyframes: [...filtered, nextKf].sort((a, b) => a.time - b.time),
        },
      };
    }),

  addKeyframes: (kfs) =>
    set((s) => {
      if (!s.project || kfs.length === 0) return s;
      const hist = pushHistory(s);
      const created: Keyframe[] = kfs.map((kf, idx) => ({
        ...kf,
        id: `kf-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
      }));
      const filtered = s.project.keyframes.filter(
        (existing) =>
          !created.some(
            (nextKf) =>
              existing.property === nextKf.property && Math.abs(existing.time - nextKf.time) < 0.02,
          ),
      );
      return {
        ...hist,
        saveStatus: 'unsaved',
        project: {
          ...s.project,
          scene: {
            ...s.project.scene,
            keyframesEnabled: true,
          },
          keyframes: [...filtered, ...created].sort((a, b) => a.time - b.time),
        },
      };
    }),

  removeKeyframe: (id) =>
    set((s) => {
      if (!s.project) return s;
      const hist = pushHistory(s);
      return {
        ...hist,
        saveStatus: 'unsaved',
        project: {
          ...s.project,
          keyframes: s.project.keyframes.filter((k) => k.id !== id),
        },
      };
    }),

  removeKeyframes: (ids) =>
    set((s) => {
      if (!s.project || ids.length === 0) return s;
      const idSet = new Set(ids);
      const hist = pushHistory(s);
      return {
        ...hist,
        saveStatus: 'unsaved',
        project: {
          ...s.project,
          keyframes: s.project.keyframes.filter((k) => !idSet.has(k.id)),
        },
      };
    }),

  updateClipRange: (trackId, clipId, startTime, endTime) =>
    set((s) => {
      if (!s.project) return s;
      return {
        saveStatus: 'unsaved',
        project: {
          ...s.project,
          timelineTracks: s.project.timelineTracks.map((tr) =>
            tr.id !== trackId
              ? tr
              : {
                  ...tr,
                  clips: tr.clips.map((c: TimelineClip) =>
                    c.id === clipId
                      ? { ...c, startTime: Math.max(0, startTime), endTime: Math.max(startTime + 0.5, endTime) }
                      : c,
                  ),
                },
          ),
        },
      };
    }),

  updateExportSettings: (patch) =>
    set((s) => {
      if (!s.project) return s;
      return {
        saveStatus: 'unsaved',
        project: {
          ...s.project,
          exportSettings: { ...s.project.exportSettings, ...patch },
        },
      };
    }),

  undo: () => {
    const s = get();
    if (!s.project || s.past.length === 0) return;
    const prev = s.past[s.past.length - 1]!;
    const currentSnap: HistorySnapshot = {
      scene: structuredClone(s.project.scene),
      keyframes: structuredClone(s.project.keyframes),
      title: s.project.title,
    };
    set({
      past: s.past.slice(0, -1),
      future: [currentSnap, ...s.future],
      saveStatus: 'unsaved',
      project: {
        ...s.project,
        title: prev.title,
        scene: prev.scene,
        keyframes: prev.keyframes,
      },
    });
  },

  redo: () => {
    const s = get();
    if (!s.project || s.future.length === 0) return;
    const next = s.future[0]!;
    const currentSnap: HistorySnapshot = {
      scene: structuredClone(s.project.scene),
      keyframes: structuredClone(s.project.keyframes),
      title: s.project.title,
    };
    set({
      past: [...s.past, currentSnap],
      future: s.future.slice(1),
      saveStatus: 'unsaved',
      project: {
        ...s.project,
        title: next.title,
        scene: next.scene,
        keyframes: next.keyframes,
      },
    });
  },
}));

export function createBlankLocalProject(
  userId = 'local-user',
  themeColors?: Pick<PlatformThemeColors, 'primary' | 'secondary'>,
): ProjectDocument {
  const now = new Date().toISOString();
  const baseScene = structuredClone(DEFAULT_SCENE_CONFIG);
  const scene = themeColors
    ? applyPlatformThemeToSceneConfig(baseScene, themeColors)
    : baseScene;
  return {
    id: `local-${Date.now()}`,
    userId,
    title: 'Untitled Studio Project',
    description: '',
    thumbnailGradient: 'from-violet-600/30 via-cyan-500/20 to-zinc-950',
    duration: 30,
    midi: null,
    scene,
    timelineTracks: buildTimelineTracksForProject(null, scene, 30),
    keyframes: [],
    loopEnabled: false,
    loopStart: 0,
    loopEnd: 16,
    exportSettings: { ...DEFAULT_EXPORT_SETTINGS },
    createdAt: now,
    updatedAt: now,
  };
}
