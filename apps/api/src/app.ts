import { clerkPlugin } from '@clerk/fastify';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import {
  AudioEngineConfigSchema,
  EffectPresetSchema,
  ExportSettingsSchema,
  ParsedMidiSchema,
  PianoModelSchema,
  ProjectDocumentSchema,
  UserSettingsSchema,
  VisualizerPresetSchema,
} from '@noteloo/shared';
import { AssetStorageService } from '@noteloo/storage';
import * as Sentry from '@sentry/node';
import Fastify, { type FastifyInstance } from 'fastify';
import { z } from 'zod';
import { authenticateRequest, signDevToken, type AuthUser } from './auth.js';
import { buildApiErrorResponse } from './errorResponse.js';
import { createRepository, type DataRepository } from './repository.js';

export interface AppServerOptions {
  databaseUrl?: string;
  localDbPath?: string;
  clerkSecretKey?: string;
  clerkPublishableKey?: string;
  appOrigin?: string;
  sentryDsn?: string;
}

const CreateProjectBodySchema = z.object({
  title: z.string().min(1).max(120).optional(),
  description: z.string().max(500).optional(),
  thumbnailGradient: z.string().optional(),
  duration: z.number().min(0).optional(),
  midi: ProjectDocumentSchema.shape.midi.optional(),
  scene: ProjectDocumentSchema.shape.scene.optional(),
  timelineTracks: ProjectDocumentSchema.shape.timelineTracks.optional(),
  keyframes: ProjectDocumentSchema.shape.keyframes.optional(),
  loopEnabled: z.boolean().optional(),
  loopStart: z.number().min(0).optional(),
  loopEnd: z.number().min(0).optional(),
  exportSettings: ExportSettingsSchema.optional(),
});

const BulkDeleteProjectsSchema = z.union([
  z.object({ all: z.literal(true) }),
  z.object({ ids: z.array(z.string().min(1)).min(1).max(500) }),
]);

const CreateLiveRecordingBodySchema = z.object({
  title: z.string().min(1).max(120).optional(),
  duration: z.number().min(0).optional(),
  midi: ParsedMidiSchema,
  pianoModel: PianoModelSchema.optional(),
  audioPreset: AudioEngineConfigSchema.shape.preset.optional(),
});

const UpdateLiveRecordingBodySchema = z.object({
  title: z.string().min(1).max(120).optional(),
  duration: z.number().min(0).optional(),
  midi: ParsedMidiSchema.optional(),
  pianoModel: PianoModelSchema.optional(),
  audioPreset: AudioEngineConfigSchema.shape.preset.optional(),
});

const DevAuthSchema = z.object({
  email: z.string().email(),
  displayName: z.string().min(1).max(80).optional(),
});

export async function buildApiServer(opts: AppServerOptions = {}): Promise<{
  app: FastifyInstance;
  repo: DataRepository;
}> {
  if (opts.sentryDsn && !Sentry.isInitialized()) {
    const nodeEnv = process.env['NODE_ENV'] ?? 'development';
    Sentry.init({
      dsn: opts.sentryDsn,
      environment: process.env['SENTRY_ENVIRONMENT'] || nodeEnv,
      release: process.env['SENTRY_RELEASE'] || undefined,
      tracesSampleRate: nodeEnv === 'production' ? 0.1 : 1.0,
    });
  }

  const app = Fastify({
    logger: process.env['NODE_ENV'] !== 'test',
    bodyLimit: 12 * 1024 * 1024, // 12 MB limit for MIDI project payloads
  });

  await app.register(helmet, {
    contentSecurityPolicy: false,
  });

  await app.register(cors, {
    origin: opts.appOrigin ? [opts.appOrigin, 'http://localhost:5173'] : true,
    credentials: true,
  });

  await app.register(rateLimit, {
    max: 180,
    timeWindow: '1 minute',
  });

  const clerkPluginRegistered = Boolean(opts.clerkSecretKey && opts.clerkPublishableKey);
  if (clerkPluginRegistered) {
    await app.register(clerkPlugin, {
      secretKey: opts.clerkSecretKey,
      publishableKey: opts.clerkPublishableKey,
    });
  }

  const repo = createRepository(opts.databaseUrl, opts.localDbPath);
  const storage = new AssetStorageService({
    accountId: process.env['R2_ACCOUNT_ID'],
    accessKeyId: process.env['R2_ACCESS_KEY_ID'],
    secretAccessKey: process.env['R2_SECRET_ACCESS_KEY'],
    bucketName: process.env['R2_BUCKET_NAME'],
    publicUrl: process.env['R2_PUBLIC_URL'],
  });

  // Health & capabilities
  app.get('/api/health', async () => ({
    status: 'ok',
    service: 'noteloo-api',
    persistenceMode: repo.mode,
    authMode: opts.clerkSecretKey ? 'clerk' : 'dev',
    storageProvider: storage.isCloudConfigured ? 'r2' : 'local',
    timestamp: new Date().toISOString(),
  }));

  // Dev-mode authentication endpoints (disabled when Clerk enforces auth)
  app.post('/api/auth/dev-login', async (request, reply) => {
    if (opts.clerkSecretKey) {
      return reply.code(403).send({ error: 'Dev login is disabled when Clerk is active.' });
    }
    const parsed = DevAuthSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid login payload', details: parsed.error.flatten() });
    }
    const email = parsed.data.email.toLowerCase();
    const id = `dev_${Buffer.from(email).toString('base64url').slice(0, 24)}`;
    const displayName =
      parsed.data.displayName?.trim() ||
      email
        .split('@')[0]!
        .replace(/[._-]/g, ' ')
        .replace(/\b\w/g, (c) => c.toUpperCase());

    const settings = await repo.ensureUser({ id, email, displayName });
    const token = signDevToken({ id, email, displayName });
    return { token, user: settings };
  });

  // Auth hook helper
  async function requireUser(request: Parameters<typeof authenticateRequest>[0]): Promise<AuthUser | null> {
    const user = await authenticateRequest(request, opts.clerkSecretKey, clerkPluginRegistered);
    if (user) {
      await repo.ensureUser(user);
    }
    return user;
  }

  // Projects CRUD
  app.get('/api/projects', async (request, reply) => {
    const user = await requireUser(request);
    if (!user) return reply.code(401).send({ error: 'Authentication required' });
    const list = await repo.listProjects(user.id);
    return { projects: list };
  });

  app.get('/api/projects/:id', async (request, reply) => {
    const user = await requireUser(request);
    if (!user) return reply.code(401).send({ error: 'Authentication required' });
    const { id } = request.params as { id: string };
    const project = await repo.getProject(user.id, id);
    if (!project) return reply.code(404).send({ error: 'Project not found' });
    return { project };
  });

  app.post('/api/projects', async (request, reply) => {
    const user = await requireUser(request);
    if (!user) return reply.code(401).send({ error: 'Authentication required' });
    const parsed = CreateProjectBodySchema.safeParse(request.body ?? {});
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid project payload', details: parsed.error.flatten() });
    }
    const project = await repo.createProject(user.id, parsed.data);
    return reply.code(201).send({ project });
  });

  app.patch('/api/projects/:id', async (request, reply) => {
    const user = await requireUser(request);
    if (!user) return reply.code(401).send({ error: 'Authentication required' });
    const { id } = request.params as { id: string };
    const parsed = CreateProjectBodySchema.safeParse(request.body ?? {});
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid project update', details: parsed.error.flatten() });
    }
    const updated = await repo.updateProject(user.id, id, parsed.data);
    if (!updated) return reply.code(404).send({ error: 'Project not found' });
    return { project: updated };
  });

  app.post('/api/projects/:id/duplicate', async (request, reply) => {
    const user = await requireUser(request);
    if (!user) return reply.code(401).send({ error: 'Authentication required' });
    const { id } = request.params as { id: string };
    const duplicated = await repo.duplicateProject(user.id, id);
    if (!duplicated) return reply.code(404).send({ error: 'Project not found' });
    return reply.code(201).send({ project: duplicated });
  });

  app.delete('/api/projects/:id', async (request, reply) => {
    const user = await requireUser(request);
    if (!user) return reply.code(401).send({ error: 'Authentication required' });
    const { id } = request.params as { id: string };
    const ok = await repo.deleteProject(user.id, id);
    if (!ok) return reply.code(404).send({ error: 'Project not found' });
    return { deleted: true };
  });

  app.post('/api/projects/bulk-delete', async (request, reply) => {
    const user = await requireUser(request);
    if (!user) return reply.code(401).send({ error: 'Authentication required' });
    const parsed = BulkDeleteProjectsSchema.safeParse(request.body ?? {});
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid bulk delete payload', details: parsed.error.flatten() });
    }
    const deletedCount =
      'all' in parsed.data
        ? await repo.deleteAllProjects(user.id)
        : await repo.deleteProjects(user.id, parsed.data.ids);
    return { deletedCount };
  });

  // Live Saved Recordings CRUD
  app.get('/api/live-recordings', async (request, reply) => {
    const user = await requireUser(request);
    if (!user) return reply.code(401).send({ error: 'Authentication required' });
    const recordings = await repo.listLiveRecordings(user.id);
    return { recordings };
  });

  app.get('/api/live-recordings/:id', async (request, reply) => {
    const user = await requireUser(request);
    if (!user) return reply.code(401).send({ error: 'Authentication required' });
    const { id } = request.params as { id: string };
    const recording = await repo.getLiveRecording(user.id, id);
    if (!recording) return reply.code(404).send({ error: 'Recording not found' });
    return { recording };
  });

  app.post('/api/live-recordings', async (request, reply) => {
    const user = await requireUser(request);
    if (!user) return reply.code(401).send({ error: 'Authentication required' });
    const parsed = CreateLiveRecordingBodySchema.safeParse(request.body ?? {});
    if (!parsed.success) {
      return reply
        .code(400)
        .send({ error: 'Invalid live recording payload', details: parsed.error.flatten() });
    }
    const recording = await repo.createLiveRecording(user.id, parsed.data);
    return reply.code(201).send({ recording });
  });

  app.patch('/api/live-recordings/:id', async (request, reply) => {
    const user = await requireUser(request);
    if (!user) return reply.code(401).send({ error: 'Authentication required' });
    const { id } = request.params as { id: string };
    const parsed = UpdateLiveRecordingBodySchema.safeParse(request.body ?? {});
    if (!parsed.success) {
      return reply
        .code(400)
        .send({ error: 'Invalid live recording update', details: parsed.error.flatten() });
    }
    const recording = await repo.updateLiveRecording(user.id, id, parsed.data);
    if (!recording) return reply.code(404).send({ error: 'Recording not found' });
    return { recording };
  });

  app.delete('/api/live-recordings/:id', async (request, reply) => {
    const user = await requireUser(request);
    if (!user) return reply.code(401).send({ error: 'Authentication required' });
    const { id } = request.params as { id: string };
    const ok = await repo.deleteLiveRecording(user.id, id);
    if (!ok) return reply.code(404).send({ error: 'Recording not found' });
    return { deleted: true };
  });

  // Visualizer presets & Marketplace
  app.get('/api/presets/visualizer', async (request, reply) => {
    const user = await requireUser(request);
    if (!user) return reply.code(401).send({ error: 'Authentication required' });
    const presets = await repo.listVisualizerPresets(user.id);
    return { presets };
  });

  app.post('/api/presets/visualizer', async (request, reply) => {
    const user = await requireUser(request);
    if (!user) return reply.code(401).send({ error: 'Authentication required' });
    const schema = VisualizerPresetSchema.omit({
      id: true,
      userId: true,
      createdAt: true,
      downloads: true,
    });
    const parsed = schema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid preset payload', details: parsed.error.flatten() });
    }
    const preset = await repo.createVisualizerPreset(user.id, parsed.data);
    return reply.code(201).send({ preset });
  });

  app.post('/api/presets/visualizer/:id/download', async (request, reply) => {
    const user = await requireUser(request);
    if (!user) return reply.code(401).send({ error: 'Authentication required' });
    const { id } = request.params as { id: string };
    const preset = await repo.incrementPresetDownloads(id);
    if (!preset) return reply.code(404).send({ error: 'Preset not found' });
    return { preset };
  });

  app.delete('/api/presets/visualizer/:id', async (request, reply) => {
    const user = await requireUser(request);
    if (!user) return reply.code(401).send({ error: 'Authentication required' });
    const { id } = request.params as { id: string };
    const ok = await repo.deleteVisualizerPreset(user.id, id);
    if (!ok) return reply.code(404).send({ error: 'Preset not found or not owned by user' });
    return { deleted: true };
  });

  // Effect presets
  app.get('/api/presets/effects', async (request, reply) => {
    const user = await requireUser(request);
    if (!user) return reply.code(401).send({ error: 'Authentication required' });
    const presets = await repo.listEffectPresets(user.id);
    return { presets };
  });

  app.post('/api/presets/effects', async (request, reply) => {
    const user = await requireUser(request);
    if (!user) return reply.code(401).send({ error: 'Authentication required' });
    const schema = EffectPresetSchema.omit({ id: true, userId: true, createdAt: true });
    const parsed = schema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid effect preset', details: parsed.error.flatten() });
    }
    const preset = await repo.createEffectPreset(user.id, parsed.data);
    return reply.code(201).send({ preset });
  });

  // Export jobs history tracking (client performs local WebCodecs + Mediabunny rendering)
  app.get('/api/exports', async (request, reply) => {
    const user = await requireUser(request);
    if (!user) return reply.code(401).send({ error: 'Authentication required' });
    const jobs = await repo.listExportJobs(user.id);
    return { jobs };
  });

  app.post('/api/exports', async (request, reply) => {
    const user = await requireUser(request);
    if (!user) return reply.code(401).send({ error: 'Authentication required' });
    const schema = z.object({
      projectId: z.string().min(1),
      settings: ExportSettingsSchema,
    });
    const parsed = schema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid export job payload', details: parsed.error.flatten() });
    }
    const job = await repo.createExportJob(user.id, parsed.data.projectId, parsed.data.settings);
    return reply.code(201).send({ job });
  });

  app.patch('/api/exports/:id', async (request, reply) => {
    const user = await requireUser(request);
    if (!user) return reply.code(401).send({ error: 'Authentication required' });
    const { id } = request.params as { id: string };
    const schema = z.object({
      status: z.enum(['queued', 'rendering', 'completed', 'failed']).optional(),
      progress: z.number().min(0).max(100).optional(),
      fileSizeBytes: z.number().int().min(0).nullable().optional(),
      errorMessage: z.string().nullable().optional(),
      completedAt: z.string().nullable().optional(),
    });
    const parsed = schema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid export update', details: parsed.error.flatten() });
    }
    const job = await repo.updateExportJob(user.id, id, parsed.data);
    if (!job) return reply.code(404).send({ error: 'Export job not found' });
    return { job };
  });

  // User settings
  app.get('/api/settings', async (request, reply) => {
    const user = await requireUser(request);
    if (!user) return reply.code(401).send({ error: 'Authentication required' });
    const settings = await repo.getUserSettings(user.id);
    return { settings };
  });

  app.get('/api/auth/me', async (request, reply) => {
    const user = await requireUser(request);
    if (!user) return reply.code(401).send({ error: 'Authentication required' });
    const settings = await repo.getUserSettings(user.id);
    return { user, settings };
  });

  app.patch('/api/settings', async (request, reply) => {
    const user = await requireUser(request);
    if (!user) return reply.code(401).send({ error: 'Authentication required' });
    const parsed = UserSettingsSchema.partial().safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid settings update', details: parsed.error.flatten() });
    }
    const settings = await repo.updateUserSettings(user.id, parsed.data);
    return { settings };
  });

  // Optional asset upload endpoint (base64 data URI -> R2 or local asset store)
  app.post('/api/assets/upload', async (request, reply) => {
    const user = await requireUser(request);
    if (!user) return reply.code(401).send({ error: 'Authentication required' });
    const schema = z.object({
      fileName: z.string().min(1).max(120),
      mimeType: z.string().min(1).max(80),
      base64Data: z.string().min(1),
    });
    const parsed = schema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid upload payload' });
    }
    const bytes = Uint8Array.from(Buffer.from(parsed.data.base64Data, 'base64'));
    if (bytes.byteLength > 8 * 1024 * 1024) {
      return reply.code(413).send({ error: 'Asset exceeds 8MB limit' });
    }
    const safeName = parsed.data.fileName.replace(/[^a-zA-Z0-9._-]/g, '_');
    const key = `${user.id}/${Date.now()}-${safeName}`;
    const result = await storage.uploadObject(key, bytes, parsed.data.mimeType);
    return { asset: result };
  });

  app.get('/api/assets/local/:key', async (request, reply) => {
    const { key } = request.params as { key: string };
    const decodedKey = decodeURIComponent(key);
    const obj = storage.getLocalObject(decodedKey);
    if (!obj) return reply.code(404).send({ error: 'Asset not found' });
    return reply.type(obj.contentType).send(Buffer.from(obj.data));
  });

  app.setErrorHandler((err, request, reply) => {
    const { status, body } = buildApiErrorResponse(err, {
      method: request.method,
      path: request.url,
      persistenceMode: repo.mode,
      storageProvider: storage.isCloudConfigured ? 'r2' : 'local',
      authMode: opts.clerkSecretKey ? 'clerk' : 'dev',
    });
    request.log.error({ err, status, subsystem: body.subsystem, code: body.code }, body.error);
    if ((opts.sentryDsn || Sentry.isInitialized()) && (status >= 500 || status < 300)) {
      Sentry.captureException(err);
    }
    reply.code(status).send(body);
  });

  app.addHook('onClose', async () => {
    await repo.close();
  });

  return { app, repo };
}
