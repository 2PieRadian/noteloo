import type { QueryClient } from '@tanstack/react-query';
import type { AudioEngineConfig, LiveRecording, ParsedMidi, PianoModelType } from '@noteloo/shared';

export const LIVE_RECORDINGS_QUERY_KEY = ['live-recordings'] as const;

interface LiveRecordingCreateInput {
  title: string;
  duration: number;
  midi: ParsedMidi;
  pianoModel: PianoModelType;
  audioPreset: AudioEngineConfig['preset'];
}

interface PendingCreateEntry {
  promise: Promise<LiveRecording>;
  pendingRenameTitle?: string;
  pendingDelete?: boolean;
}

const pendingCreates = new Map<string, PendingCreateEntry>();
let optimisticSeq = 1;

export function isOptimisticRecordingId(id: string): boolean {
  return id.startsWith('optimistic-rec-');
}

export function upsertLiveRecordingInCache(
  queryClient: QueryClient,
  recording: LiveRecording,
  replaceId?: string,
): void {
  queryClient.setQueryData<LiveRecording[]>(LIVE_RECORDINGS_QUERY_KEY, (prev) => {
    const list = prev ?? [];
    if (replaceId) {
      const idx = list.findIndex((r) => r.id === replaceId);
      if (idx !== -1) {
        const next = [...list];
        next[idx] = recording;
        return next;
      }
    }
    const existingIdx = list.findIndex((r) => r.id === recording.id);
    if (existingIdx !== -1) {
      const next = [...list];
      next[existingIdx] = recording;
      return next;
    }
    return [recording, ...list];
  });
}

export function removeLiveRecordingFromCache(queryClient: QueryClient, id: string): void {
  queryClient.setQueryData<LiveRecording[]>(LIVE_RECORDINGS_QUERY_KEY, (prev) =>
    prev ? prev.filter((r) => r.id !== id) : prev,
  );
}

/**
 * Inserts a newly recorded take into the React Query cache immediately (0 ms UI latency)
 * and persists it to the API in the background, reconciling the temporary optimistic ID
 * with the server record without triggering a full list refetch.
 */
export function saveLiveRecordingOptimistic(options: {
  queryClient: QueryClient;
  userId: string;
  input: LiveRecordingCreateInput;
  createRecording: (input: LiveRecordingCreateInput) => Promise<LiveRecording>;
  updateRecording?: (id: string, patch: { title: string }) => Promise<LiveRecording>;
  deleteRecording?: (id: string) => Promise<{ deleted: boolean }>;
  onError?: (err: unknown) => void;
}): { optimisticRecording: LiveRecording; persistedPromise: Promise<LiveRecording> } {
  const {
    queryClient,
    userId,
    input,
    createRecording,
    updateRecording,
    deleteRecording,
    onError,
  } = options;

  const nowIso = new Date().toISOString();
  const optimisticId = `optimistic-rec-${Date.now()}-${optimisticSeq++}`;
  const optimisticRecording: LiveRecording = {
    id: optimisticId,
    userId,
    title: input.title,
    duration: input.duration,
    midi: input.midi,
    pianoModel: input.pianoModel,
    audioPreset: input.audioPreset,
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  upsertLiveRecordingInCache(queryClient, optimisticRecording);

  const entry: PendingCreateEntry = {
    promise: null as unknown as Promise<LiveRecording>,
  };

  const persistedPromise = createRecording(input)
    .then(async (saved) => {
      if (entry.pendingDelete) {
        removeLiveRecordingFromCache(queryClient, optimisticId);
        removeLiveRecordingFromCache(queryClient, saved.id);
        if (deleteRecording) {
          await deleteRecording(saved.id).catch(() => undefined);
        }
        return saved;
      }

      let finalRec = saved;
      if (entry.pendingRenameTitle && entry.pendingRenameTitle !== saved.title && updateRecording) {
        try {
          finalRec = await updateRecording(saved.id, { title: entry.pendingRenameTitle });
        } catch {
          // Keep saved record if deferred rename fails
        }
      }

      upsertLiveRecordingInCache(queryClient, finalRec, optimisticId);
      return finalRec;
    })
    .catch((err) => {
      removeLiveRecordingFromCache(queryClient, optimisticId);
      onError?.(err);
      throw err;
    })
    .finally(() => {
      pendingCreates.delete(optimisticId);
    });

  entry.promise = persistedPromise;
  pendingCreates.set(optimisticId, entry);

  return { optimisticRecording, persistedPromise };
}

/**
 * Renames a recording immediately in the cache and syncs with the API (safely deferring
 * until the initial create completes if the recording is still saving in the background).
 */
export async function renameLiveRecordingOptimistic(options: {
  queryClient: QueryClient;
  id: string;
  title: string;
  updateRecording: (id: string, patch: { title: string }) => Promise<LiveRecording>;
}): Promise<void> {
  const { queryClient, id, title, updateRecording } = options;
  const trimmed = title.trim();
  if (!trimmed) return;

  const previousList = queryClient.getQueryData<LiveRecording[]>(LIVE_RECORDINGS_QUERY_KEY);
  queryClient.setQueryData<LiveRecording[]>(LIVE_RECORDINGS_QUERY_KEY, (prev) =>
    prev
      ? prev.map((r) =>
          r.id === id ? { ...r, title: trimmed, updatedAt: new Date().toISOString() } : r,
        )
      : prev,
  );

  const pending = pendingCreates.get(id);
  if (pending) {
    pending.pendingRenameTitle = trimmed;
    await pending.promise;
    return;
  }

  try {
    const updated = await updateRecording(id, { title: trimmed });
    upsertLiveRecordingInCache(queryClient, updated, id);
  } catch (err) {
    if (previousList) {
      queryClient.setQueryData(LIVE_RECORDINGS_QUERY_KEY, previousList);
    }
    throw err;
  }
}

/**
 * Deletes a recording immediately from the cache and syncs deletion with the API
 * without refetching every remaining recording's MIDI payload.
 */
export async function deleteLiveRecordingOptimistic(options: {
  queryClient: QueryClient;
  id: string;
  deleteRecording: (id: string) => Promise<{ deleted: boolean }>;
}): Promise<void> {
  const { queryClient, id, deleteRecording } = options;
  const previousList = queryClient.getQueryData<LiveRecording[]>(LIVE_RECORDINGS_QUERY_KEY);
  removeLiveRecordingFromCache(queryClient, id);

  const pending = pendingCreates.get(id);
  if (pending) {
    pending.pendingDelete = true;
    await pending.promise;
    return;
  }

  try {
    await deleteRecording(id);
  } catch (err) {
    if (previousList) {
      queryClient.setQueryData(LIVE_RECORDINGS_QUERY_KEY, previousList);
    }
    throw err;
  }
}
