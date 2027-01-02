import type { QueryClient } from '@tanstack/react-query';
import {
  DEFAULT_EXPORT_SETTINGS,
  type ParsedMidi,
  type ProjectDocument,
  type ProjectSummary,
  type StudioSceneConfig,
} from '@noteloo/shared';

export interface StudioHandoffEntry {
  draft: ProjectDocument;
  persistPromise: Promise<ProjectDocument>;
}

const handoffMap = new Map<string, StudioHandoffEntry>();
let handoffSeq = 1;

export function projectDocumentToSummary(p: ProjectDocument): ProjectSummary {
  return {
    id: p.id,
    userId: p.userId,
    title: p.title,
    description: p.description,
    thumbnailGradient: p.thumbnailGradient,
    duration: p.duration,
    noteCount: p.midi?.totalNotes ?? 0,
    trackCount: p.midi?.tracks.length ?? 0,
    environmentType: p.scene.environment.type,
    pianoModel: p.scene.piano.model,
    createdAt: p.createdAt,
    updatedAt: p.updatedAt,
  };
}

export function upsertProjectSummaryInCache(
  queryClient: QueryClient,
  project: ProjectDocument,
): void {
  const summary = projectDocumentToSummary(project);
  queryClient.setQueryData<ProjectDocument>(['project', project.id], project);
  queryClient.setQueriesData<ProjectSummary[]>({ queryKey: ['projects'] }, (prev) => {
    if (!prev) return prev;
    const idx = prev.findIndex((p) => p.id === summary.id);
    if (idx !== -1) {
      const next = [...prev];
      next[idx] = summary;
      return next;
    }
    return [summary, ...prev];
  });
}

/**
 * Registers a local Studio project draft together with an already-started background
 * `createProject` promise so StudioPage can open and render immediately (0 ms network wait)
 * and bind the persisted server ID seamlessly when the API responds.
 */
export function createStudioProjectHandoff(options: {
  userId: string;
  title: string;
  duration: number;
  midi: ParsedMidi;
  scene: StudioSceneConfig;
  queryClient: QueryClient;
  createProject: (payload: {
    title: string;
    duration: number;
    midi: ParsedMidi;
    scene: StudioSceneConfig;
  }) => Promise<ProjectDocument>;
}): { handoffId: string; draft: ProjectDocument; persistPromise: Promise<ProjectDocument> } {
  const { userId, title, duration, midi, scene, queryClient, createProject } = options;
  const nowIso = new Date().toISOString();
  const handoffId = `local-handoff-${Date.now()}-${handoffSeq++}`;

  const draft: ProjectDocument = {
    id: handoffId,
    userId,
    title,
    description: '',
    thumbnailGradient: 'from-violet-600/30 via-cyan-500/20 to-zinc-950',
    duration,
    midi,
    scene,
    timelineTracks: [],
    keyframes: [],
    loopEnabled: false,
    loopStart: 0,
    loopEnd: duration,
    exportSettings: { ...DEFAULT_EXPORT_SETTINGS },
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  const persistPromise = createProject({ title, duration, midi, scene }).then((created) => {
    upsertProjectSummaryInCache(queryClient, created);
    return created;
  });

  // Prevent unhandled rejection noise if the user leaves before Studio consumes the handoff
  persistPromise.catch(() => undefined);

  handoffMap.set(handoffId, { draft, persistPromise });
  return { handoffId, draft, persistPromise };
}

export function peekStudioHandoff(handoffId: string | undefined): StudioHandoffEntry | null {
  if (!handoffId) return null;
  return handoffMap.get(handoffId) ?? null;
}

export function consumeStudioHandoff(handoffId: string | undefined): StudioHandoffEntry | null {
  if (!handoffId) return null;
  const entry = handoffMap.get(handoffId) ?? null;
  if (entry) {
    handoffMap.delete(handoffId);
  }
  return entry;
}
