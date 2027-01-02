import {
  BUILTIN_PRESETS,
  DEFAULT_EXPORT_SETTINGS,
  DEFAULT_SCENE_CONFIG,
  EFFECT_CATALOG,
  type AudioEngineConfig,
  type EffectPreset,
  type ExportJobRecord,
  type ExportSettings,
  type LiveRecording,
  type ParsedMidi,
  type PianoModelType,
  type ProjectDocument,
  type ProjectSummary,
  type UserSettings,
  type VisualizerPreset,
} from '@noteloo/shared';
import {
  createDatabaseClient,
  effectPresets,
  exportJobs,
  liveRecordings,
  projects,
  userSettings,
  users,
  visualizerPresets,
  type DrizzleDb,
} from '@noteloo/database';
import { and, desc, eq, inArray, or, sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

interface LocalDbSnapshot {
  users: Record<string, { id: string; email: string; displayName: string; handle: string; avatarUrl: string | null }>;
  projects: ProjectDocument[];
  liveRecordings?: LiveRecording[];
  visualizerPresets: VisualizerPreset[];
  effectPresets: EffectPreset[];
  exportJobs: ExportJobRecord[];
  userSettings: Record<string, UserSettings>;
}

export interface DataRepository {
  mode: 'postgres' | 'local';
  ensureUser(user: {
    id: string;
    email: string;
    displayName: string;
    avatarUrl?: string | null;
  }): Promise<UserSettings>;
  listProjects(userId: string): Promise<ProjectSummary[]>;
  getProject(userId: string, projectId: string): Promise<ProjectDocument | null>;
  createProject(
    userId: string,
    input: Partial<Omit<ProjectDocument, 'id' | 'userId' | 'createdAt' | 'updatedAt'>>,
  ): Promise<ProjectDocument>;
  updateProject(
    userId: string,
    projectId: string,
    patch: Partial<Omit<ProjectDocument, 'id' | 'userId' | 'createdAt'>>,
  ): Promise<ProjectDocument | null>;
  duplicateProject(userId: string, projectId: string): Promise<ProjectDocument | null>;
  deleteProject(userId: string, projectId: string): Promise<boolean>;
  deleteProjects(userId: string, projectIds: string[]): Promise<number>;
  deleteAllProjects(userId: string): Promise<number>;
  listLiveRecordings(userId: string): Promise<LiveRecording[]>;
  getLiveRecording(userId: string, recordingId: string): Promise<LiveRecording | null>;
  createLiveRecording(
    userId: string,
    input: {
      title?: string;
      duration?: number;
      midi: ParsedMidi;
      pianoModel?: PianoModelType;
      audioPreset?: AudioEngineConfig['preset'];
    },
  ): Promise<LiveRecording>;
  updateLiveRecording(
    userId: string,
    recordingId: string,
    patch: Partial<Pick<LiveRecording, 'title' | 'duration' | 'midi' | 'pianoModel' | 'audioPreset'>>,
  ): Promise<LiveRecording | null>;
  deleteLiveRecording(userId: string, recordingId: string): Promise<boolean>;
  listVisualizerPresets(userId: string): Promise<VisualizerPreset[]>;
  createVisualizerPreset(
    userId: string,
    input: Omit<VisualizerPreset, 'id' | 'userId' | 'createdAt' | 'downloads'>,
  ): Promise<VisualizerPreset>;
  incrementPresetDownloads(presetId: string): Promise<VisualizerPreset | null>;
  deleteVisualizerPreset(userId: string, presetId: string): Promise<boolean>;
  listEffectPresets(userId: string): Promise<EffectPreset[]>;
  createEffectPreset(
    userId: string,
    input: Omit<EffectPreset, 'id' | 'userId' | 'createdAt'>,
  ): Promise<EffectPreset>;
  listExportJobs(userId: string): Promise<ExportJobRecord[]>;
  createExportJob(
    userId: string,
    projectId: string,
    settings: ExportSettings,
  ): Promise<ExportJobRecord>;
  updateExportJob(
    userId: string,
    jobId: string,
    patch: Partial<Pick<ExportJobRecord, 'status' | 'progress' | 'fileSizeBytes' | 'errorMessage' | 'completedAt'>>,
  ): Promise<ExportJobRecord | null>;
  getUserSettings(userId: string): Promise<UserSettings | null>;
  updateUserSettings(userId: string, patch: Partial<UserSettings>): Promise<UserSettings>;
  close(): Promise<void>;
}

function toSummary(p: ProjectDocument): ProjectSummary {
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

function defaultUserSettings(user: {
  id: string;
  email: string;
  displayName: string;
  avatarUrl?: string | null;
}): UserSettings {
  const handleBase = user.email.split('@')[0]?.replace(/[^a-zA-Z0-9_-]/g, '') || 'creator';
  return {
    userId: user.id,
    displayName: user.displayName,
    email: user.email,
    avatarUrl: user.avatarUrl ?? null,
    handle: handleBase.slice(0, 28),
    theme: 'midnight-aurora',
    defaultQuality: 'high',
    defaultAspectRatio: '16:9',
    defaultResolution: '1080p',
    defaultFrameRate: 60,
    preferredMidiInputId: null,
    midiLatencyOffsetMs: 0,
    autosaveEnabled: true,
    autosaveIntervalSec: 15,
    keyboardShortcutsEnabled: true,
  };
}

class LocalFileRepository implements DataRepository {
  readonly mode = 'local' as const;
  private snapshot: LocalDbSnapshot;
  private readonly filePath: string;

  constructor(filePath?: string) {
    this.filePath = filePath ?? resolve(process.cwd(), '.noteloo-local-db.json');
    if (existsSync(this.filePath)) {
      try {
        this.snapshot = JSON.parse(readFileSync(this.filePath, 'utf8')) as LocalDbSnapshot;
        this.snapshot.liveRecordings ??= [];
      } catch {
        this.snapshot = this.createInitialSnapshot();
      }
    } else {
      this.snapshot = this.createInitialSnapshot();
      this.persist();
    }
  }

  private createInitialSnapshot(): LocalDbSnapshot {
    return {
      users: {},
      projects: [],
      liveRecordings: [],
      visualizerPresets: BUILTIN_PRESETS.map((p) => ({ ...p })),
      effectPresets: EFFECT_CATALOG.slice(0, 4).map((fx, idx) => ({
        id: `fx-preset-${idx + 1}`,
        userId: null,
        name: `${fx.name} Studio Default`,
        effectId: fx.id,
        params: { ...fx.defaultParams },
        isPublic: true,
        createdAt: '2026-01-15T00:00:00.000Z',
      })),
      exportJobs: [],
      userSettings: {},
    };
  }

  private persist(): void {
    try {
      writeFileSync(this.filePath, JSON.stringify(this.snapshot), 'utf8');
    } catch {
      // Ignore write failures in read-only test environments
    }
  }

  async ensureUser(user: {
    id: string;
    email: string;
    displayName: string;
    avatarUrl?: string | null;
  }): Promise<UserSettings> {
    if (!this.snapshot.users[user.id]) {
      const defaults = defaultUserSettings(user);
      this.snapshot.users[user.id] = {
        id: user.id,
        email: user.email,
        displayName: user.displayName,
        handle: defaults.handle,
        avatarUrl: user.avatarUrl ?? null,
      };
      this.snapshot.userSettings[user.id] = defaults;
      this.persist();
    } else if (
      (this.snapshot.users[user.id]!.email.endsWith('@noteloo.app') &&
        !user.email.endsWith('@noteloo.app')) ||
      (user.avatarUrl !== undefined && this.snapshot.users[user.id]!.avatarUrl !== user.avatarUrl)
    ) {
      const existingUser = this.snapshot.users[user.id]!;
      const existingSettings = this.snapshot.userSettings[user.id] ?? defaultUserSettings(user);
      const nextEmail = !user.email.endsWith('@noteloo.app') ? user.email : existingUser.email;
      const nextName =
        existingUser.displayName === 'Noteloo Creator' ? user.displayName : existingUser.displayName;
      const nextAvatar = user.avatarUrl !== undefined ? user.avatarUrl : existingUser.avatarUrl;
      existingUser.email = nextEmail;
      existingUser.displayName = nextName;
      existingUser.avatarUrl = nextAvatar;
      existingSettings.email = nextEmail;
      existingSettings.displayName = nextName;
      existingSettings.avatarUrl = nextAvatar;
      this.snapshot.userSettings[user.id] = existingSettings;
      this.persist();
    }
    return this.snapshot.userSettings[user.id] ?? defaultUserSettings(user);
  }

  async listProjects(userId: string): Promise<ProjectSummary[]> {
    return this.snapshot.projects
      .filter((p) => p.userId === userId)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .map(toSummary);
  }

  async getProject(userId: string, projectId: string): Promise<ProjectDocument | null> {
    return (
      this.snapshot.projects.find((p) => p.id === projectId && p.userId === userId) ?? null
    );
  }

  async createProject(
    userId: string,
    input: Partial<Omit<ProjectDocument, 'id' | 'userId' | 'createdAt' | 'updatedAt'>>,
  ): Promise<ProjectDocument> {
    const now = new Date().toISOString();
    const doc: ProjectDocument = {
      id: randomUUID(),
      userId,
      title: input.title?.trim() || 'Untitled Studio Project',
      description: input.description ?? '',
      thumbnailGradient:
        input.thumbnailGradient ?? 'from-violet-600/30 via-cyan-500/20 to-zinc-950',
      duration: input.duration ?? input.midi?.duration ?? 30,
      midi: input.midi ?? null,
      scene: input.scene ?? structuredClone(DEFAULT_SCENE_CONFIG),
      timelineTracks: input.timelineTracks ?? [],
      keyframes: input.keyframes ?? [],
      loopEnabled: input.loopEnabled ?? false,
      loopStart: input.loopStart ?? 0,
      loopEnd: input.loopEnd ?? 16,
      exportSettings: input.exportSettings ?? { ...DEFAULT_EXPORT_SETTINGS },
      createdAt: now,
      updatedAt: now,
    };
    this.snapshot.projects.unshift(doc);
    this.persist();
    return doc;
  }

  async updateProject(
    userId: string,
    projectId: string,
    patch: Partial<Omit<ProjectDocument, 'id' | 'userId' | 'createdAt'>>,
  ): Promise<ProjectDocument | null> {
    const idx = this.snapshot.projects.findIndex((p) => p.id === projectId && p.userId === userId);
    if (idx === -1) return null;
    const current = this.snapshot.projects[idx]!;
    const updated: ProjectDocument = {
      ...current,
      ...patch,
      id: current.id,
      userId: current.userId,
      createdAt: current.createdAt,
      updatedAt: new Date().toISOString(),
    };
    this.snapshot.projects[idx] = updated;
    this.persist();
    return updated;
  }

  async duplicateProject(userId: string, projectId: string): Promise<ProjectDocument | null> {
    const original = await this.getProject(userId, projectId);
    if (!original) return null;
    const clone = structuredClone(original);
    return this.createProject(userId, {
      ...clone,
      title: `${original.title} (Copy)`,
    });
  }

  async deleteProject(userId: string, projectId: string): Promise<boolean> {
    const before = this.snapshot.projects.length;
    this.snapshot.projects = this.snapshot.projects.filter(
      (p) => !(p.id === projectId && p.userId === userId),
    );
    const deleted = this.snapshot.projects.length < before;
    if (deleted) this.persist();
    return deleted;
  }

  async deleteProjects(userId: string, projectIds: string[]): Promise<number> {
    const idSet = new Set(projectIds);
    if (idSet.size === 0) return 0;
    const before = this.snapshot.projects.length;
    this.snapshot.projects = this.snapshot.projects.filter(
      (p) => !(p.userId === userId && idSet.has(p.id)),
    );
    const deletedCount = before - this.snapshot.projects.length;
    if (deletedCount > 0) this.persist();
    return deletedCount;
  }

  async deleteAllProjects(userId: string): Promise<number> {
    const before = this.snapshot.projects.length;
    this.snapshot.projects = this.snapshot.projects.filter((p) => p.userId !== userId);
    const deletedCount = before - this.snapshot.projects.length;
    if (deletedCount > 0) this.persist();
    return deletedCount;
  }

  async listLiveRecordings(userId: string): Promise<LiveRecording[]> {
    const list = this.snapshot.liveRecordings ?? [];
    return list
      .filter((r) => r.userId === userId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async getLiveRecording(userId: string, recordingId: string): Promise<LiveRecording | null> {
    const list = this.snapshot.liveRecordings ?? [];
    return list.find((r) => r.id === recordingId && r.userId === userId) ?? null;
  }

  async createLiveRecording(
    userId: string,
    input: {
      title?: string;
      duration?: number;
      midi: ParsedMidi;
      pianoModel?: PianoModelType;
      audioPreset?: AudioEngineConfig['preset'];
    },
  ): Promise<LiveRecording> {
    const now = new Date().toISOString();
    const rec: LiveRecording = {
      id: randomUUID(),
      userId,
      title: input.title?.trim() || input.midi.name || 'Live Recording',
      duration: Math.max(1, Math.round(input.duration ?? input.midi.duration)),
      midi: input.midi,
      pianoModel: input.pianoModel ?? 'concert-grand',
      audioPreset: input.audioPreset ?? 'salamander',
      createdAt: now,
      updatedAt: now,
    };
    this.snapshot.liveRecordings ??= [];
    this.snapshot.liveRecordings.unshift(rec);
    this.persist();
    return rec;
  }

  async updateLiveRecording(
    userId: string,
    recordingId: string,
    patch: Partial<Pick<LiveRecording, 'title' | 'duration' | 'midi' | 'pianoModel' | 'audioPreset'>>,
  ): Promise<LiveRecording | null> {
    this.snapshot.liveRecordings ??= [];
    const idx = this.snapshot.liveRecordings.findIndex(
      (r) => r.id === recordingId && r.userId === userId,
    );
    if (idx === -1) return null;
    const current = this.snapshot.liveRecordings[idx]!;
    const updated: LiveRecording = {
      ...current,
      ...patch,
      title: patch.title !== undefined ? patch.title.trim() || current.title : current.title,
      id: current.id,
      userId: current.userId,
      createdAt: current.createdAt,
      updatedAt: new Date().toISOString(),
    };
    this.snapshot.liveRecordings[idx] = updated;
    this.persist();
    return updated;
  }

  async deleteLiveRecording(userId: string, recordingId: string): Promise<boolean> {
    this.snapshot.liveRecordings ??= [];
    const before = this.snapshot.liveRecordings.length;
    this.snapshot.liveRecordings = this.snapshot.liveRecordings.filter(
      (r) => !(r.id === recordingId && r.userId === userId),
    );
    const deleted = this.snapshot.liveRecordings.length < before;
    if (deleted) this.persist();
    return deleted;
  }

  async listVisualizerPresets(userId: string): Promise<VisualizerPreset[]> {
    return this.snapshot.visualizerPresets
      .filter((p) => p.isPublic || p.userId === userId)
      .sort((a, b) => b.downloads - a.downloads);
  }

  async createVisualizerPreset(
    userId: string,
    input: Omit<VisualizerPreset, 'id' | 'userId' | 'createdAt' | 'downloads'>,
  ): Promise<VisualizerPreset> {
    const preset: VisualizerPreset = {
      ...input,
      id: randomUUID(),
      userId,
      downloads: 0,
      createdAt: new Date().toISOString(),
    };
    this.snapshot.visualizerPresets.unshift(preset);
    this.persist();
    return preset;
  }

  async incrementPresetDownloads(presetId: string): Promise<VisualizerPreset | null> {
    const preset = this.snapshot.visualizerPresets.find((p) => p.id === presetId);
    if (!preset) return null;
    preset.downloads += 1;
    this.persist();
    return preset;
  }

  async deleteVisualizerPreset(userId: string, presetId: string): Promise<boolean> {
    const before = this.snapshot.visualizerPresets.length;
    this.snapshot.visualizerPresets = this.snapshot.visualizerPresets.filter(
      (p) => !(p.id === presetId && p.userId === userId),
    );
    const deleted = this.snapshot.visualizerPresets.length < before;
    if (deleted) this.persist();
    return deleted;
  }

  async listEffectPresets(userId: string): Promise<EffectPreset[]> {
    return this.snapshot.effectPresets.filter((p) => p.isPublic || p.userId === userId);
  }

  async createEffectPreset(
    userId: string,
    input: Omit<EffectPreset, 'id' | 'userId' | 'createdAt'>,
  ): Promise<EffectPreset> {
    const item: EffectPreset = {
      ...input,
      id: randomUUID(),
      userId,
      createdAt: new Date().toISOString(),
    };
    this.snapshot.effectPresets.unshift(item);
    this.persist();
    return item;
  }

  async listExportJobs(userId: string): Promise<ExportJobRecord[]> {
    return this.snapshot.exportJobs
      .filter((j) => j.userId === userId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async createExportJob(
    userId: string,
    projectId: string,
    settings: ExportSettings,
  ): Promise<ExportJobRecord> {
    const job: ExportJobRecord = {
      id: randomUUID(),
      projectId,
      userId,
      status: 'queued',
      settings,
      progress: 0,
      fileSizeBytes: null,
      errorMessage: null,
      createdAt: new Date().toISOString(),
      completedAt: null,
    };
    this.snapshot.exportJobs.unshift(job);
    this.persist();
    return job;
  }

  async updateExportJob(
    userId: string,
    jobId: string,
    patch: Partial<
      Pick<ExportJobRecord, 'status' | 'progress' | 'fileSizeBytes' | 'errorMessage' | 'completedAt'>
    >,
  ): Promise<ExportJobRecord | null> {
    const job = this.snapshot.exportJobs.find((j) => j.id === jobId && j.userId === userId);
    if (!job) return null;
    Object.assign(job, patch);
    this.persist();
    return job;
  }

  async getUserSettings(userId: string): Promise<UserSettings | null> {
    return this.snapshot.userSettings[userId] ?? null;
  }

  async updateUserSettings(userId: string, patch: Partial<UserSettings>): Promise<UserSettings> {
    const existing =
      this.snapshot.userSettings[userId] ??
      defaultUserSettings({
        id: userId,
        email: patch.email ?? `${userId}@noteloo.app`,
        displayName: patch.displayName ?? 'Noteloo Creator',
      });
    const updated: UserSettings = {
      ...existing,
      ...patch,
      userId,
    };
    this.snapshot.userSettings[userId] = updated;
    if (this.snapshot.users[userId]) {
      this.snapshot.users[userId]!.displayName = updated.displayName;
      this.snapshot.users[userId]!.handle = updated.handle;
      this.snapshot.users[userId]!.avatarUrl = updated.avatarUrl;
    }
    this.persist();
    return updated;
  }

  async close(): Promise<void> {}
}

class PostgresRepository implements DataRepository {
  readonly mode = 'postgres' as const;
  private readonly ensuredUserCache = new Map<
    string,
    {
      email: string;
      displayName: string;
      avatarUrl: string | null;
      settings: UserSettings;
      expiresAt: number;
    }
  >();
  private static readonly ENSURED_USER_TTL_MS = 5 * 60 * 1000;

  constructor(
    private readonly db: DrizzleDb,
    private readonly closeFn: () => Promise<void>,
  ) {}

  async ensureUser(user: {
    id: string;
    email: string;
    displayName: string;
    avatarUrl?: string | null;
  }): Promise<UserSettings> {
    const now = Date.now();
    const cached = this.ensuredUserCache.get(user.id);
    if (
      cached &&
      cached.expiresAt > now &&
      (cached.email === user.email || user.email.endsWith('@noteloo.app')) &&
      (user.avatarUrl === undefined || cached.avatarUrl === (user.avatarUrl ?? null))
    ) {
      return cached.settings;
    }

    const rows = await this.db
      .select({
        user: users,
        settings: userSettings,
      })
      .from(users)
      .leftJoin(userSettings, eq(userSettings.userId, users.id))
      .where(eq(users.id, user.id))
      .limit(1);

    if (rows.length === 0) {
      const defaults = defaultUserSettings(user);
      await this.db.insert(users).values({
        id: user.id,
        email: user.email,
        displayName: user.displayName,
        handle: defaults.handle,
        avatarUrl: user.avatarUrl ?? null,
      });
      await this.db.insert(userSettings).values({
        userId: user.id,
        theme: defaults.theme,
        defaultQuality: defaults.defaultQuality,
        defaultAspectRatio: defaults.defaultAspectRatio,
        defaultResolution: defaults.defaultResolution,
        defaultFrameRate: defaults.defaultFrameRate,
        preferredMidiInputId: defaults.preferredMidiInputId,
        midiLatencyOffsetMs: defaults.midiLatencyOffsetMs,
        autosaveEnabled: defaults.autosaveEnabled,
        autosaveIntervalSec: defaults.autosaveIntervalSec,
        keyboardShortcutsEnabled: defaults.keyboardShortcutsEnabled,
      });
      this.ensuredUserCache.set(user.id, {
        email: defaults.email,
        displayName: defaults.displayName,
        avatarUrl: defaults.avatarUrl,
        settings: defaults,
        expiresAt: now + PostgresRepository.ENSURED_USER_TTL_MS,
      });
      return defaults;
    }

    const existingUser = rows[0]!.user;
    const s = rows[0]!.settings;
    let email = existingUser.email;
    let displayName = existingUser.displayName;
    let avatarUrl = existingUser.avatarUrl;

    if (
      (existingUser.email.endsWith('@noteloo.app') && !user.email.endsWith('@noteloo.app')) ||
      (user.avatarUrl !== undefined && existingUser.avatarUrl !== user.avatarUrl)
    ) {
      if (!user.email.endsWith('@noteloo.app')) email = user.email;
      if (existingUser.displayName === 'Noteloo Creator') displayName = user.displayName;
      if (user.avatarUrl !== undefined) avatarUrl = user.avatarUrl;
      await this.db
        .update(users)
        .set({
          email,
          displayName,
          avatarUrl,
          updatedAt: new Date(),
        })
        .where(eq(users.id, user.id));
    }

    const resolvedSettings: UserSettings = s
      ? {
          userId: existingUser.id,
          displayName,
          email,
          avatarUrl,
          handle: existingUser.handle,
          theme: s.theme as UserSettings['theme'],
          defaultQuality: s.defaultQuality as UserSettings['defaultQuality'],
          defaultAspectRatio: s.defaultAspectRatio as UserSettings['defaultAspectRatio'],
          defaultResolution: s.defaultResolution as UserSettings['defaultResolution'],
          defaultFrameRate: s.defaultFrameRate as UserSettings['defaultFrameRate'],
          preferredMidiInputId: s.preferredMidiInputId,
          midiLatencyOffsetMs: s.midiLatencyOffsetMs,
          autosaveEnabled: s.autosaveEnabled,
          autosaveIntervalSec: s.autosaveIntervalSec,
          keyboardShortcutsEnabled: s.keyboardShortcutsEnabled,
        }
      : defaultUserSettings({ id: user.id, email, displayName, avatarUrl });

    this.ensuredUserCache.set(user.id, {
      email,
      displayName,
      avatarUrl,
      settings: resolvedSettings,
      expiresAt: now + PostgresRepository.ENSURED_USER_TTL_MS,
    });
    return resolvedSettings;
  }

  private mapProjectRow(row: typeof projects.$inferSelect): ProjectDocument {
    return {
      id: row.id,
      userId: row.userId,
      title: row.title,
      description: row.description,
      thumbnailGradient: row.thumbnailGradient,
      duration: row.duration,
      midi: row.midi ?? null,
      scene: row.scene,
      timelineTracks: row.timelineTracks ?? [],
      keyframes: row.keyframes ?? [],
      loopEnabled: row.loopEnabled,
      loopStart: row.loopStart,
      loopEnd: row.loopEnd,
      exportSettings: row.exportSettings,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  async listProjects(userId: string): Promise<ProjectSummary[]> {
    const rows = await this.db
      .select()
      .from(projects)
      .where(eq(projects.userId, userId))
      .orderBy(desc(projects.updatedAt));
    return rows.map((r) => toSummary(this.mapProjectRow(r)));
  }

  async getProject(userId: string, projectId: string): Promise<ProjectDocument | null> {
    const rows = await this.db
      .select()
      .from(projects)
      .where(and(eq(projects.id, projectId), eq(projects.userId, userId)))
      .limit(1);
    return rows[0] ? this.mapProjectRow(rows[0]) : null;
  }

  async createProject(
    userId: string,
    input: Partial<Omit<ProjectDocument, 'id' | 'userId' | 'createdAt' | 'updatedAt'>>,
  ): Promise<ProjectDocument> {
    const [row] = await this.db
      .insert(projects)
      .values({
        userId,
        title: input.title?.trim() || 'Untitled Studio Project',
        description: input.description ?? '',
        thumbnailGradient:
          input.thumbnailGradient ?? 'from-violet-600/30 via-cyan-500/20 to-zinc-950',
        duration: Math.round(input.duration ?? input.midi?.duration ?? 30),
        midi: input.midi ?? null,
        scene: input.scene ?? structuredClone(DEFAULT_SCENE_CONFIG),
        timelineTracks: input.timelineTracks ?? [],
        keyframes: input.keyframes ?? [],
        loopEnabled: input.loopEnabled ?? false,
        loopStart: Math.round(input.loopStart ?? 0),
        loopEnd: Math.round(input.loopEnd ?? 16),
        exportSettings: input.exportSettings ?? { ...DEFAULT_EXPORT_SETTINGS },
      })
      .returning();
    return this.mapProjectRow(row!);
  }

  async updateProject(
    userId: string,
    projectId: string,
    patch: Partial<Omit<ProjectDocument, 'id' | 'userId' | 'createdAt'>>,
  ): Promise<ProjectDocument | null> {
    const [row] = await this.db
      .update(projects)
      .set({
        ...(patch.title !== undefined ? { title: patch.title } : {}),
        ...(patch.description !== undefined ? { description: patch.description } : {}),
        ...(patch.thumbnailGradient !== undefined
          ? { thumbnailGradient: patch.thumbnailGradient }
          : {}),
        ...(patch.duration !== undefined ? { duration: Math.round(patch.duration) } : {}),
        ...(patch.midi !== undefined ? { midi: patch.midi } : {}),
        ...(patch.scene !== undefined ? { scene: patch.scene } : {}),
        ...(patch.timelineTracks !== undefined ? { timelineTracks: patch.timelineTracks } : {}),
        ...(patch.keyframes !== undefined ? { keyframes: patch.keyframes } : {}),
        ...(patch.loopEnabled !== undefined ? { loopEnabled: patch.loopEnabled } : {}),
        ...(patch.loopStart !== undefined ? { loopStart: Math.round(patch.loopStart) } : {}),
        ...(patch.loopEnd !== undefined ? { loopEnd: Math.round(patch.loopEnd) } : {}),
        ...(patch.exportSettings !== undefined ? { exportSettings: patch.exportSettings } : {}),
        updatedAt: new Date(),
      })
      .where(and(eq(projects.id, projectId), eq(projects.userId, userId)))
      .returning();
    return row ? this.mapProjectRow(row) : null;
  }

  async duplicateProject(userId: string, projectId: string): Promise<ProjectDocument | null> {
    const orig = await this.getProject(userId, projectId);
    if (!orig) return null;
    return this.createProject(userId, {
      ...orig,
      title: `${orig.title} (Copy)`,
    });
  }

  async deleteProject(userId: string, projectId: string): Promise<boolean> {
    const deleted = await this.db
      .delete(projects)
      .where(and(eq(projects.id, projectId), eq(projects.userId, userId)))
      .returning({ id: projects.id });
    return deleted.length > 0;
  }

  async deleteProjects(userId: string, projectIds: string[]): Promise<number> {
    const uniqueIds = Array.from(new Set(projectIds));
    if (uniqueIds.length === 0) return 0;
    const deleted = await this.db
      .delete(projects)
      .where(and(eq(projects.userId, userId), inArray(projects.id, uniqueIds)))
      .returning({ id: projects.id });
    return deleted.length;
  }

  async deleteAllProjects(userId: string): Promise<number> {
    const deleted = await this.db
      .delete(projects)
      .where(eq(projects.userId, userId))
      .returning({ id: projects.id });
    return deleted.length;
  }

  private liveRecordingsTableReady: Promise<void> | null = null;

  private ensureLiveRecordingsTable(): Promise<void> {
    if (!this.liveRecordingsTableReady) {
      this.liveRecordingsTableReady = this.db
        .execute(sql`
          CREATE TABLE IF NOT EXISTS live_recordings (
            id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
            user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            title text NOT NULL,
            duration integer NOT NULL DEFAULT 0,
            midi jsonb NOT NULL,
            piano_model text NOT NULL DEFAULT 'concert-grand',
            audio_preset text NOT NULL DEFAULT 'salamander',
            created_at timestamptz NOT NULL DEFAULT now(),
            updated_at timestamptz NOT NULL DEFAULT now()
          )
        `)
        .then(() => undefined)
        .catch((err) => {
          this.liveRecordingsTableReady = null;
          throw err;
        });
    }
    return this.liveRecordingsTableReady;
  }

  private mapLiveRecordingRow(row: typeof liveRecordings.$inferSelect): LiveRecording {
    return {
      id: row.id,
      userId: row.userId,
      title: row.title,
      duration: row.duration,
      midi: row.midi,
      pianoModel: row.pianoModel as PianoModelType,
      audioPreset: row.audioPreset as AudioEngineConfig['preset'],
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  async listLiveRecordings(userId: string): Promise<LiveRecording[]> {
    await this.ensureLiveRecordingsTable();
    const rows = await this.db
      .select()
      .from(liveRecordings)
      .where(eq(liveRecordings.userId, userId))
      .orderBy(desc(liveRecordings.createdAt));
    return rows.map((r) => this.mapLiveRecordingRow(r));
  }

  async getLiveRecording(userId: string, recordingId: string): Promise<LiveRecording | null> {
    await this.ensureLiveRecordingsTable();
    const rows = await this.db
      .select()
      .from(liveRecordings)
      .where(and(eq(liveRecordings.id, recordingId), eq(liveRecordings.userId, userId)))
      .limit(1);
    return rows[0] ? this.mapLiveRecordingRow(rows[0]) : null;
  }

  async createLiveRecording(
    userId: string,
    input: {
      title?: string;
      duration?: number;
      midi: ParsedMidi;
      pianoModel?: PianoModelType;
      audioPreset?: AudioEngineConfig['preset'];
    },
  ): Promise<LiveRecording> {
    await this.ensureLiveRecordingsTable();
    const [row] = await this.db
      .insert(liveRecordings)
      .values({
        userId,
        title: input.title?.trim() || input.midi.name || 'Live Recording',
        duration: Math.max(1, Math.round(input.duration ?? input.midi.duration)),
        midi: input.midi,
        pianoModel: input.pianoModel ?? 'concert-grand',
        audioPreset: input.audioPreset ?? 'salamander',
      })
      .returning();
    return this.mapLiveRecordingRow(row!);
  }

  async updateLiveRecording(
    userId: string,
    recordingId: string,
    patch: Partial<Pick<LiveRecording, 'title' | 'duration' | 'midi' | 'pianoModel' | 'audioPreset'>>,
  ): Promise<LiveRecording | null> {
    await this.ensureLiveRecordingsTable();
    const [row] = await this.db
      .update(liveRecordings)
      .set({
        ...(patch.title !== undefined ? { title: patch.title.trim() } : {}),
        ...(patch.duration !== undefined ? { duration: Math.max(1, Math.round(patch.duration)) } : {}),
        ...(patch.midi !== undefined ? { midi: patch.midi } : {}),
        ...(patch.pianoModel !== undefined ? { pianoModel: patch.pianoModel } : {}),
        ...(patch.audioPreset !== undefined ? { audioPreset: patch.audioPreset } : {}),
        updatedAt: new Date(),
      })
      .where(and(eq(liveRecordings.id, recordingId), eq(liveRecordings.userId, userId)))
      .returning();
    return row ? this.mapLiveRecordingRow(row) : null;
  }

  async deleteLiveRecording(userId: string, recordingId: string): Promise<boolean> {
    await this.ensureLiveRecordingsTable();
    const deleted = await this.db
      .delete(liveRecordings)
      .where(and(eq(liveRecordings.id, recordingId), eq(liveRecordings.userId, userId)))
      .returning({ id: liveRecordings.id });
    return deleted.length > 0;
  }

  async listVisualizerPresets(userId: string): Promise<VisualizerPreset[]> {
    const rows = await this.db
      .select()
      .from(visualizerPresets)
      .where(or(eq(visualizerPresets.isPublic, true), eq(visualizerPresets.userId, userId)))
      .orderBy(desc(visualizerPresets.downloads));
    const mapped = rows.map((r) => ({
      id: r.id,
      userId: r.userId,
      name: r.name,
      description: r.description,
      category: r.category as VisualizerPreset['category'],
      isPublic: r.isPublic,
      downloads: r.downloads,
      scene: r.scene,
      createdAt: r.createdAt.toISOString(),
    }));
    return mapped.length > 0 ? mapped : BUILTIN_PRESETS;
  }

  async createVisualizerPreset(
    userId: string,
    input: Omit<VisualizerPreset, 'id' | 'userId' | 'createdAt' | 'downloads'>,
  ): Promise<VisualizerPreset> {
    const [row] = await this.db
      .insert(visualizerPresets)
      .values({
        userId,
        name: input.name,
        description: input.description,
        category: input.category,
        isPublic: input.isPublic,
        scene: input.scene,
      })
      .returning();
    return {
      id: row!.id,
      userId: row!.userId,
      name: row!.name,
      description: row!.description,
      category: row!.category as VisualizerPreset['category'],
      isPublic: row!.isPublic,
      downloads: row!.downloads,
      scene: row!.scene,
      createdAt: row!.createdAt.toISOString(),
    };
  }

  async incrementPresetDownloads(presetId: string): Promise<VisualizerPreset | null> {
    const existing = await this.db
      .select()
      .from(visualizerPresets)
      .where(eq(visualizerPresets.id, presetId))
      .limit(1);
    if (!existing[0]) return null;
    const [updated] = await this.db
      .update(visualizerPresets)
      .set({ downloads: existing[0].downloads + 1 })
      .where(eq(visualizerPresets.id, presetId))
      .returning();
    if (!updated) return null;
    return {
      id: updated.id,
      userId: updated.userId,
      name: updated.name,
      description: updated.description,
      category: updated.category as VisualizerPreset['category'],
      isPublic: updated.isPublic,
      downloads: updated.downloads,
      scene: updated.scene,
      createdAt: updated.createdAt.toISOString(),
    };
  }

  async deleteVisualizerPreset(userId: string, presetId: string): Promise<boolean> {
    const deleted = await this.db
      .delete(visualizerPresets)
      .where(and(eq(visualizerPresets.id, presetId), eq(visualizerPresets.userId, userId)))
      .returning({ id: visualizerPresets.id });
    return deleted.length > 0;
  }

  async listEffectPresets(userId: string): Promise<EffectPreset[]> {
    const rows = await this.db
      .select()
      .from(effectPresets)
      .where(or(eq(effectPresets.isPublic, true), eq(effectPresets.userId, userId)));
    return rows.map((r) => ({
      id: r.id,
      userId: r.userId,
      name: r.name,
      effectId: r.effectId as EffectPreset['effectId'],
      params: r.params,
      isPublic: r.isPublic,
      createdAt: r.createdAt.toISOString(),
    }));
  }

  async createEffectPreset(
    userId: string,
    input: Omit<EffectPreset, 'id' | 'userId' | 'createdAt'>,
  ): Promise<EffectPreset> {
    const [row] = await this.db
      .insert(effectPresets)
      .values({
        userId,
        name: input.name,
        effectId: input.effectId,
        params: input.params,
        isPublic: input.isPublic,
      })
      .returning();
    return {
      id: row!.id,
      userId: row!.userId,
      name: row!.name,
      effectId: row!.effectId as EffectPreset['effectId'],
      params: row!.params,
      isPublic: row!.isPublic,
      createdAt: row!.createdAt.toISOString(),
    };
  }

  async listExportJobs(userId: string): Promise<ExportJobRecord[]> {
    const rows = await this.db
      .select()
      .from(exportJobs)
      .where(eq(exportJobs.userId, userId))
      .orderBy(desc(exportJobs.createdAt));
    return rows.map((r) => ({
      id: r.id,
      projectId: r.projectId,
      userId: r.userId,
      status: r.status as ExportJobRecord['status'],
      settings: r.settings,
      progress: r.progress,
      fileSizeBytes: r.fileSizeBytes,
      errorMessage: r.errorMessage,
      createdAt: r.createdAt.toISOString(),
      completedAt: r.completedAt?.toISOString() ?? null,
    }));
  }

  async createExportJob(
    userId: string,
    projectId: string,
    settings: ExportSettings,
  ): Promise<ExportJobRecord> {
    const [row] = await this.db
      .insert(exportJobs)
      .values({ userId, projectId, settings, status: 'queued', progress: 0 })
      .returning();
    return {
      id: row!.id,
      projectId: row!.projectId,
      userId: row!.userId,
      status: row!.status as ExportJobRecord['status'],
      settings: row!.settings,
      progress: row!.progress,
      fileSizeBytes: row!.fileSizeBytes,
      errorMessage: row!.errorMessage,
      createdAt: row!.createdAt.toISOString(),
      completedAt: row!.completedAt?.toISOString() ?? null,
    };
  }

  async updateExportJob(
    userId: string,
    jobId: string,
    patch: Partial<
      Pick<ExportJobRecord, 'status' | 'progress' | 'fileSizeBytes' | 'errorMessage' | 'completedAt'>
    >,
  ): Promise<ExportJobRecord | null> {
    const [row] = await this.db
      .update(exportJobs)
      .set({
        ...(patch.status !== undefined ? { status: patch.status } : {}),
        ...(patch.progress !== undefined ? { progress: patch.progress } : {}),
        ...(patch.fileSizeBytes !== undefined ? { fileSizeBytes: patch.fileSizeBytes } : {}),
        ...(patch.errorMessage !== undefined ? { errorMessage: patch.errorMessage } : {}),
        ...(patch.completedAt !== undefined
          ? { completedAt: patch.completedAt ? new Date(patch.completedAt) : null }
          : {}),
      })
      .where(and(eq(exportJobs.id, jobId), eq(exportJobs.userId, userId)))
      .returning();
    if (!row) return null;
    return {
      id: row.id,
      projectId: row.projectId,
      userId: row.userId,
      status: row.status as ExportJobRecord['status'],
      settings: row.settings,
      progress: row.progress,
      fileSizeBytes: row.fileSizeBytes,
      errorMessage: row.errorMessage,
      createdAt: row.createdAt.toISOString(),
      completedAt: row.completedAt?.toISOString() ?? null,
    };
  }

  async getUserSettings(userId: string): Promise<UserSettings | null> {
    const [u] = await this.db.select().from(users).where(eq(users.id, userId)).limit(1);
    const [s] = await this.db
      .select()
      .from(userSettings)
      .where(eq(userSettings.userId, userId))
      .limit(1);
    if (!u || !s) return null;
    return {
      userId: u.id,
      displayName: u.displayName,
      email: u.email,
      avatarUrl: u.avatarUrl,
      handle: u.handle,
      theme: s.theme as UserSettings['theme'],
      defaultQuality: s.defaultQuality as UserSettings['defaultQuality'],
      defaultAspectRatio: s.defaultAspectRatio as UserSettings['defaultAspectRatio'],
      defaultResolution: s.defaultResolution as UserSettings['defaultResolution'],
      defaultFrameRate: s.defaultFrameRate as UserSettings['defaultFrameRate'],
      preferredMidiInputId: s.preferredMidiInputId,
      midiLatencyOffsetMs: s.midiLatencyOffsetMs,
      autosaveEnabled: s.autosaveEnabled,
      autosaveIntervalSec: s.autosaveIntervalSec,
      keyboardShortcutsEnabled: s.keyboardShortcutsEnabled,
    };
  }

  async updateUserSettings(userId: string, patch: Partial<UserSettings>): Promise<UserSettings> {
    if (patch.displayName !== undefined || patch.handle !== undefined || patch.avatarUrl !== undefined) {
      await this.db
        .update(users)
        .set({
          ...(patch.displayName !== undefined ? { displayName: patch.displayName } : {}),
          ...(patch.handle !== undefined ? { handle: patch.handle } : {}),
          ...(patch.avatarUrl !== undefined ? { avatarUrl: patch.avatarUrl } : {}),
          updatedAt: new Date(),
        })
        .where(eq(users.id, userId));
    }
    await this.db
      .update(userSettings)
      .set({
        ...(patch.theme !== undefined ? { theme: patch.theme } : {}),
        ...(patch.defaultQuality !== undefined ? { defaultQuality: patch.defaultQuality } : {}),
        ...(patch.defaultAspectRatio !== undefined
          ? { defaultAspectRatio: patch.defaultAspectRatio }
          : {}),
        ...(patch.defaultResolution !== undefined
          ? { defaultResolution: patch.defaultResolution }
          : {}),
        ...(patch.defaultFrameRate !== undefined
          ? { defaultFrameRate: patch.defaultFrameRate }
          : {}),
        ...(patch.preferredMidiInputId !== undefined
          ? { preferredMidiInputId: patch.preferredMidiInputId }
          : {}),
        ...(patch.midiLatencyOffsetMs !== undefined
          ? { midiLatencyOffsetMs: patch.midiLatencyOffsetMs }
          : {}),
        ...(patch.autosaveEnabled !== undefined ? { autosaveEnabled: patch.autosaveEnabled } : {}),
        ...(patch.autosaveIntervalSec !== undefined
          ? { autosaveIntervalSec: patch.autosaveIntervalSec }
          : {}),
        ...(patch.keyboardShortcutsEnabled !== undefined
          ? { keyboardShortcutsEnabled: patch.keyboardShortcutsEnabled }
          : {}),
        updatedAt: new Date(),
      })
      .where(eq(userSettings.userId, userId));

    const updated = await this.getUserSettings(userId);
    if (updated) {
      this.ensuredUserCache.set(userId, {
        email: updated.email,
        displayName: updated.displayName,
        avatarUrl: updated.avatarUrl,
        settings: updated,
        expiresAt: Date.now() + PostgresRepository.ENSURED_USER_TTL_MS,
      });
    } else {
      this.ensuredUserCache.delete(userId);
    }
    return updated!;
  }

  async close(): Promise<void> {
    await this.closeFn();
  }
}

export function createRepository(databaseUrl?: string, localPath?: string): DataRepository {
  if (databaseUrl) {
    const { db, close } = createDatabaseClient(databaseUrl);
    if (db) {
      return new PostgresRepository(db, close);
    }
  }
  return new LocalFileRepository(localPath);
}
