import {
  boolean,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import type {
  AudioEngineConfig,
  EffectParams,
  ExportSettings,
  Keyframe,
  ParsedMidi,
  PianoModelType,
  StudioSceneConfig,
  TimelineTrack,
} from '@noteloo/shared';

export const users = pgTable('users', {
  id: text('id').primaryKey(), // Clerk user ID or local dev ID
  email: text('email').notNull().unique(),
  displayName: text('display_name').notNull(),
  handle: text('handle').notNull(),
  avatarUrl: text('avatar_url'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const projects = pgTable('projects', {
  id: uuid('id').defaultRandom().primaryKey(),
  userId: text('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  title: text('title').notNull(),
  description: text('description').default('').notNull(),
  thumbnailGradient: text('thumbnail_gradient')
    .default('from-violet-600/30 via-cyan-500/20 to-zinc-950')
    .notNull(),
  duration: integer('duration').default(0).notNull(),
  midi: jsonb('midi').$type<ParsedMidi | null>(),
  scene: jsonb('scene').$type<StudioSceneConfig>().notNull(),
  timelineTracks: jsonb('timeline_tracks').$type<TimelineTrack[]>().default([]).notNull(),
  keyframes: jsonb('keyframes').$type<Keyframe[]>().default([]).notNull(),
  loopEnabled: boolean('loop_enabled').default(false).notNull(),
  loopStart: integer('loop_start').default(0).notNull(),
  loopEnd: integer('loop_end').default(16).notNull(),
  exportSettings: jsonb('export_settings').$type<ExportSettings>().notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const projectAssets = pgTable('project_assets', {
  id: uuid('id').defaultRandom().primaryKey(),
  projectId: uuid('project_id')
    .notNull()
    .references(() => projects.id, { onDelete: 'cascade' }),
  userId: text('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  kind: text('kind').notNull(), // 'midi' | 'background-image' | 'thumbnail' | 'audio'
  fileName: text('file_name').notNull(),
  mimeType: text('mime_type').notNull(),
  sizeBytes: integer('size_bytes').notNull(),
  storageKey: text('storage_key').notNull(),
  publicUrl: text('public_url'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const visualizerPresets = pgTable('visualizer_presets', {
  id: uuid('id').defaultRandom().primaryKey(),
  userId: text('user_id').references(() => users.id, { onDelete: 'set null' }),
  name: text('name').notNull(),
  description: text('description').default('').notNull(),
  category: text('category').default('aurora').notNull(),
  isPublic: boolean('is_public').default(false).notNull(),
  downloads: integer('downloads').default(0).notNull(),
  scene: jsonb('scene').$type<StudioSceneConfig>().notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const effectPresets = pgTable('effect_presets', {
  id: uuid('id').defaultRandom().primaryKey(),
  userId: text('user_id').references(() => users.id, { onDelete: 'set null' }),
  name: text('name').notNull(),
  effectId: text('effect_id').notNull(),
  params: jsonb('params').$type<EffectParams>().notNull(),
  isPublic: boolean('is_public').default(false).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const exportJobs = pgTable('export_jobs', {
  id: uuid('id').defaultRandom().primaryKey(),
  projectId: uuid('project_id')
    .notNull()
    .references(() => projects.id, { onDelete: 'cascade' }),
  userId: text('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  status: text('status').default('queued').notNull(),
  settings: jsonb('settings').$type<ExportSettings>().notNull(),
  progress: integer('progress').default(0).notNull(),
  fileSizeBytes: integer('file_size_bytes'),
  errorMessage: text('error_message'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  completedAt: timestamp('completed_at', { withTimezone: true }),
});

export const userSettings = pgTable('user_settings', {
  userId: text('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  theme: text('theme').default('midnight-aurora').notNull(),
  defaultQuality: text('default_quality').default('high').notNull(),
  defaultAspectRatio: text('default_aspect_ratio').default('16:9').notNull(),
  defaultResolution: text('default_resolution').default('1080p').notNull(),
  defaultFrameRate: integer('default_frame_rate').default(60).notNull(),
  preferredMidiInputId: text('preferred_midi_input_id'),
  midiLatencyOffsetMs: integer('midi_latency_offset_ms').default(0).notNull(),
  autosaveEnabled: boolean('autosave_enabled').default(true).notNull(),
  autosaveIntervalSec: integer('autosave_interval_sec').default(15).notNull(),
  keyboardShortcutsEnabled: boolean('keyboard_shortcuts_enabled').default(true).notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const liveRecordings = pgTable('live_recordings', {
  id: uuid('id').defaultRandom().primaryKey(),
  userId: text('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  title: text('title').notNull(),
  duration: integer('duration').default(0).notNull(),
  midi: jsonb('midi').$type<ParsedMidi>().notNull(),
  pianoModel: text('piano_model').$type<PianoModelType>().default('concert-grand').notNull(),
  audioPreset: text('audio_preset').$type<AudioEngineConfig['preset']>().default('salamander').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});
