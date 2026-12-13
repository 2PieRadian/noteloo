import type {
  AudioEngineConfig,
  EffectPreset,
  ExportJobRecord,
  ExportSettings,
  LiveRecording,
  ParsedMidi,
  PianoModelType,
  ProjectDocument,
  ProjectSummary,
  UserSettings,
  VisualizerPreset,
} from '@noteloo/shared';

export class ApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export type GetTokenFn = (options?: { skipCache?: boolean }) => Promise<string | null>;

async function resolveAuthToken(
  getToken: GetTokenFn,
  options?: { skipCache?: boolean },
): Promise<string | null> {
  try {
    return await getToken(options);
  } catch {
    return null;
  }
}

async function fetchWithToken(
  path: string,
  token: string | null,
  init?: RequestInit,
): Promise<Response> {
  const headers = new Headers(init?.headers);
  if (!headers.has('Content-Type') && init?.body) {
    headers.set('Content-Type', 'application/json');
  }
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }
  return fetch(path, { ...init, headers });
}

async function apiRequest<T>(
  path: string,
  getToken: GetTokenFn,
  init?: RequestInit,
): Promise<T> {
  let token = await resolveAuthToken(getToken);
  if (!token) {
    await new Promise((r) => setTimeout(r, 150));
    token = await resolveAuthToken(getToken, { skipCache: true });
  }

  let res = await fetchWithToken(path, token, init);
  if (res.status === 401) {
    const refreshedToken = await resolveAuthToken(getToken, { skipCache: true });
    if (refreshedToken && refreshedToken !== token) {
      res = await fetchWithToken(path, refreshedToken, init);
    }
  }

  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as {
      error?: string;
      detail?: string;
      hint?: string;
    };
    const parts = [err.error || `Request failed (${res.status})`];
    if (err.detail && !parts[0]?.includes(err.detail)) {
      parts.push(err.detail);
    }
    if (err.hint && !parts.join(' ').includes(err.hint)) {
      parts.push(err.hint);
    }
    throw new ApiError(parts.join(' — '), res.status);
  }
  return (await res.json()) as T;
}

export function createApiClient(getToken: GetTokenFn) {
  return {
    listProjects: async () =>
      (await apiRequest<{ projects: ProjectSummary[] }>('/api/projects', getToken)).projects,

    getProject: async (id: string) =>
      (await apiRequest<{ project: ProjectDocument }>(`/api/projects/${id}`, getToken)).project,

    createProject: async (
      payload: Partial<Omit<ProjectDocument, 'id' | 'userId' | 'createdAt' | 'updatedAt'>>,
    ) =>
      (
        await apiRequest<{ project: ProjectDocument }>('/api/projects', getToken, {
          method: 'POST',
          body: JSON.stringify(payload),
        })
      ).project,

    updateProject: async (
      id: string,
      patch: Partial<Omit<ProjectDocument, 'id' | 'userId' | 'createdAt'>>,
    ) =>
      (
        await apiRequest<{ project: ProjectDocument }>(`/api/projects/${id}`, getToken, {
          method: 'PATCH',
          body: JSON.stringify(patch),
        })
      ).project,

    duplicateProject: async (id: string) =>
      (
        await apiRequest<{ project: ProjectDocument }>(
          `/api/projects/${id}/duplicate`,
          getToken,
          { method: 'POST' },
        )
      ).project,

    deleteProject: async (id: string) =>
      apiRequest<{ deleted: boolean }>(`/api/projects/${id}`, getToken, {
        method: 'DELETE',
      }),

    deleteProjects: async (payload: { ids: string[] } | { all: true }) =>
      apiRequest<{ deletedCount: number }>('/api/projects/bulk-delete', getToken, {
        method: 'POST',
        body: JSON.stringify(payload),
      }),

    listLiveRecordings: async () =>
      (await apiRequest<{ recordings: LiveRecording[] }>('/api/live-recordings', getToken))
        .recordings,

    getLiveRecording: async (id: string) =>
      (await apiRequest<{ recording: LiveRecording }>(`/api/live-recordings/${id}`, getToken))
        .recording,

    createLiveRecording: async (payload: {
      title?: string;
      duration?: number;
      midi: ParsedMidi;
      pianoModel?: PianoModelType;
      audioPreset?: AudioEngineConfig['preset'];
    }) =>
      (
        await apiRequest<{ recording: LiveRecording }>('/api/live-recordings', getToken, {
          method: 'POST',
          body: JSON.stringify(payload),
        })
      ).recording,

    updateLiveRecording: async (
      id: string,
      patch: Partial<
        Pick<LiveRecording, 'title' | 'duration' | 'midi' | 'pianoModel' | 'audioPreset'>
      >,
    ) =>
      (
        await apiRequest<{ recording: LiveRecording }>(`/api/live-recordings/${id}`, getToken, {
          method: 'PATCH',
          body: JSON.stringify(patch),
        })
      ).recording,

    deleteLiveRecording: async (id: string) =>
      apiRequest<{ deleted: boolean }>(`/api/live-recordings/${id}`, getToken, {
        method: 'DELETE',
      }),

    listVisualizerPresets: async () =>
      (await apiRequest<{ presets: VisualizerPreset[] }>('/api/presets/visualizer', getToken))
        .presets,

    createVisualizerPreset: async (
      payload: Omit<VisualizerPreset, 'id' | 'userId' | 'createdAt' | 'downloads'>,
    ) =>
      (
        await apiRequest<{ preset: VisualizerPreset }>('/api/presets/visualizer', getToken, {
          method: 'POST',
          body: JSON.stringify(payload),
        })
      ).preset,

    downloadVisualizerPreset: async (id: string) =>
      (
        await apiRequest<{ preset: VisualizerPreset }>(
          `/api/presets/visualizer/${id}/download`,
          getToken,
          { method: 'POST' },
        )
      ).preset,

    deleteVisualizerPreset: async (id: string) =>
      apiRequest<{ deleted: boolean }>(`/api/presets/visualizer/${id}`, getToken, {
        method: 'DELETE',
      }),

    listEffectPresets: async () =>
      (await apiRequest<{ presets: EffectPreset[] }>('/api/presets/effects', getToken)).presets,

    createEffectPreset: async (
      payload: Omit<EffectPreset, 'id' | 'userId' | 'createdAt'>,
    ) =>
      (
        await apiRequest<{ preset: EffectPreset }>('/api/presets/effects', getToken, {
          method: 'POST',
          body: JSON.stringify(payload),
        })
      ).preset,

    listExportJobs: async () =>
      (await apiRequest<{ jobs: ExportJobRecord[] }>('/api/exports', getToken)).jobs,

    createExportJob: async (projectId: string, settings: ExportSettings) =>
      (
        await apiRequest<{ job: ExportJobRecord }>('/api/exports', getToken, {
          method: 'POST',
          body: JSON.stringify({ projectId, settings }),
        })
      ).job,

    updateExportJob: async (
      jobId: string,
      patch: Partial<
        Pick<
          ExportJobRecord,
          'status' | 'progress' | 'fileSizeBytes' | 'errorMessage' | 'completedAt'
        >
      >,
    ) =>
      (
        await apiRequest<{ job: ExportJobRecord }>(`/api/exports/${jobId}`, getToken, {
          method: 'PATCH',
          body: JSON.stringify(patch),
        })
      ).job,

    getSettings: async () =>
      (await apiRequest<{ settings: UserSettings }>('/api/settings', getToken)).settings,

    updateSettings: async (patch: Partial<UserSettings>) =>
      (
        await apiRequest<{ settings: UserSettings }>('/api/settings', getToken, {
          method: 'PATCH',
          body: JSON.stringify(patch),
        })
      ).settings,
  };
}
