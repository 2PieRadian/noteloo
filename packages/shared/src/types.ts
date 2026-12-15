import { z } from 'zod';
import type { PlatformThemeColors, QualityLevel } from './designTokens.js';

// ==========================================
// MIDI DOMAIN
// ==========================================

export const HandAssignmentSchema = z.enum(['left', 'right', 'both']);
export type HandAssignment = z.infer<typeof HandAssignmentSchema>;

export const MidiNoteSchema = z.object({
  id: z.string(),
  midi: z.number().int().min(21).max(108),
  name: z.string(),
  time: z.number().min(0),
  duration: z.number().positive(),
  velocity: z.number().min(0).max(1),
  ticks: z.number().int().min(0),
  durationTicks: z.number().int().min(1),
  trackIndex: z.number().int().min(0),
  channel: z.number().int().min(0).max(15),
  hand: HandAssignmentSchema.optional(),
});
export type MidiNote = z.infer<typeof MidiNoteSchema>;

export const MidiControlEventSchema = z.object({
  time: z.number().min(0),
  number: z.number().int().min(0).max(127),
  value: z.number().min(0).max(1),
  name: z.string(),
});
export type MidiControlEvent = z.infer<typeof MidiControlEventSchema>;

export const MidiTrackConfigSchema = z.object({
  index: z.number().int().min(0),
  name: z.string(),
  instrument: z.string(),
  channel: z.number().int().min(0).max(15),
  noteCount: z.number().int().min(0),
  color: z.string(),
  muted: z.boolean(),
  solo: z.boolean(),
  visible: z.boolean(),
  hand: HandAssignmentSchema,
  notes: z.array(MidiNoteSchema),
  sustainEvents: z.array(MidiControlEventSchema).default([]),
  controlEvents: z.array(MidiControlEventSchema).optional(),
});
export type MidiTrackConfig = z.infer<typeof MidiTrackConfigSchema>;

export const TempoEventSchema = z.object({
  time: z.number().min(0),
  ticks: z.number().int().min(0),
  bpm: z.number().positive(),
});
export type TempoEvent = z.infer<typeof TempoEventSchema>;

export const TimeSignatureEventSchema = z.object({
  time: z.number().min(0),
  ticks: z.number().int().min(0),
  numerator: z.number().int().positive(),
  denominator: z.number().int().positive(),
});
export type TimeSignatureEvent = z.infer<typeof TimeSignatureEventSchema>;

export const ParsedMidiSchema = z.object({
  id: z.string(),
  fileName: z.string(),
  name: z.string(),
  duration: z.number().min(0),
  ppq: z.number().int().positive(),
  bpm: z.number().positive(),
  timeSignature: z.tuple([z.number().int().positive(), z.number().int().positive()]),
  timeSignatures: z.array(TimeSignatureEventSchema).optional(),
  tempos: z.array(TempoEventSchema),
  tracks: z.array(MidiTrackConfigSchema),
  totalNotes: z.number().int().min(0),
  minPitch: z.number().int().min(0).max(127),
  maxPitch: z.number().int().min(0).max(127),
});
export type ParsedMidi = z.infer<typeof ParsedMidiSchema>;

// ==========================================
// 3D PIANO, CAMERA, LIGHTING & ENVIRONMENTS
// ==========================================

export const PianoModelSchema = z.enum([
  'concert-grand',
  'studio-upright',
  'glass-futuristic',
  'minimal-matte',
]);
export type PianoModelType = z.infer<typeof PianoModelSchema>;

export const PianoKeyCountSchema = z.union([z.literal(88), z.literal(61)]);
export type PianoKeyCount = z.infer<typeof PianoKeyCountSchema>;

export const PianoKeyFinishSchema = z.enum(['matte', 'shiny']);
export type PianoKeyFinish = z.infer<typeof PianoKeyFinishSchema>;

export const PianoConfigSchema = z.object({
  model: PianoModelSchema,
  keyCount2D: PianoKeyCountSchema.default(88),
  keyHeight2D: z.number().min(0.4).max(2.5).default(1),
  keyFinish: PianoKeyFinishSchema.default('matte'),
  bodyColor: z.string(),
  whiteKeyColor: z.string(),
  blackKeyColor: z.string(),
  accentGlowColor: z.string(),
  leftHandAccentGlowColor: z.string().default('#EF4444'),
  pressedKeyColorMode: z.enum(['hand', 'key-type']).default('hand'),
  whiteKeyPressedColor: z.string().default('#EF4444'),
  blackKeyPressedColor: z.string().default('#EF4444'),
  leftHandPressedOpacity: z.number().min(0).max(1).default(1),
  rightHandPressedOpacity: z.number().min(0).max(1).default(1),
  whiteKeyPressedOpacity: z.number().min(0).max(1).default(1),
  blackKeyPressedOpacity: z.number().min(0).max(1).default(1),
  customLeftHandPressedColor: z.boolean().default(false),
  customRightHandPressedColor: z.boolean().default(false),
  keyPressGlow: z.boolean().default(false),
  keyPressGlow2D: z.boolean().default(true),
  keyGlowIntensity: z.number().min(0).max(3),
  keyTravelDepth: z.number().min(0.05).max(0.35),
  roughness: z.number().min(0).max(1),
  metalness: z.number().min(0).max(1),
  showKeyLabels: z.boolean(),
  reflectivity: z.number().min(0).max(1),
});
export type PianoConfig = z.infer<typeof PianoConfigSchema>;

export const NoteStyleSchema = z.enum([
  'rounded-bar',
  'beveled-prism',
  'neon-ribbon',
  'crystal-shard',
]);
export type NoteStyleType = z.infer<typeof NoteStyleSchema>;

export const FallingNotesConfigSchema = z.object({
  style: NoteStyleSchema,
  fallSpeed: z.number().min(1).max(16),
  noteThickness: z.number().min(0.25).max(1.5),
  noteLengthScale: z.number().min(0.5).max(1.5),
  glowIntensity: z.number().min(0).max(3),
  trailLength: z.number().min(0).max(2).default(0),
  velocityOpacity: z.boolean(),
  velocityWidth: z.boolean(),
  leftHandColor: z.string(),
  rightHandColor: z.string(),
  solidColor: z.string().default('#EF4444'),
  solidSplitByKeyType: z.boolean().default(false),
  solidWhiteKeyColor: z.string().optional(),
  solidBlackKeyColor: z.string().optional(),
  colorMode: z.enum(['track', 'hand', 'pitch-gradient', 'aurora', 'solid']),
  backgroundMode: z.enum(['note', 'custom']).default('note'),
  backgroundColor: z.string().default('#121216'),
  backgroundOpacity: z.number().min(0).max(1).default(1),
  borderWidth: z.number().min(0).max(8).default(1.5),
  borderRadius: z.number().min(0).max(24).default(0),
  whiteKeyBorderRadius: z.number().min(0).max(24).optional(),
  blackKeyBorderRadius: z.number().min(0).max(24).optional(),
  borderColorMode: z.enum(['note', 'custom']).default('custom'),
  borderColor: z.string().default('#FFFFFF'),
  borderOpacity: z.number().min(0).max(1).default(0.35),
  showBeatGrid: z.boolean(),
});
export type FallingNotesConfig = z.infer<typeof FallingNotesConfigSchema>;

/** Resolves effective white and black key border radii with legacy `borderRadius` fallback. */
export function resolveKeyBorderRadii(
  notes: Pick<FallingNotesConfig, 'borderRadius' | 'whiteKeyBorderRadius' | 'blackKeyBorderRadius'>,
): { white: number; black: number } {
  const legacy = notes.borderRadius ?? 0;
  return {
    white: notes.whiteKeyBorderRadius ?? legacy,
    black: notes.blackKeyBorderRadius ?? legacy,
  };
}

/** Resolves the note fill color in `'solid'` mode, supporting optional white/black key coloring. */
export function resolveSolidNoteColor(
  notes: Pick<
    FallingNotesConfig,
    'solidColor' | 'solidSplitByKeyType' | 'solidWhiteKeyColor' | 'solidBlackKeyColor'
  >,
  isBlack: boolean,
): string {
  const base = notes.solidColor ?? '#EF4444';
  if (!notes.solidSplitByKeyType) {
    return base;
  }
  return isBlack ? (notes.solidBlackKeyColor ?? base) : (notes.solidWhiteKeyColor ?? base);
}

/** Computes the automatic left/right pressed-key glow colors derived from the active Notes configuration. */
export function resolveSyncedPressedKeyColors(
  notes: Pick<
    FallingNotesConfig,
    | 'colorMode'
    | 'solidColor'
    | 'solidSplitByKeyType'
    | 'solidWhiteKeyColor'
    | 'solidBlackKeyColor'
    | 'leftHandColor'
    | 'rightHandColor'
  >,
  environment?: Pick<EnvironmentConfig, 'accentColor' | 'secondaryAccentColor'>,
  midi?: Pick<ParsedMidi, 'tracks'> | null,
): { left: string; right: string } {
  if (notes.colorMode === 'solid') {
    const col = resolveSolidNoteColor(notes, false);
    return { left: col, right: col };
  }
  if (notes.colorMode === 'hand' || notes.colorMode === 'pitch-gradient') {
    return {
      left: notes.leftHandColor,
      right: notes.rightHandColor,
    };
  }
  if (notes.colorMode === 'aurora' && environment) {
    return {
      left: environment.secondaryAccentColor,
      right: environment.accentColor,
    };
  }
  if (notes.colorMode === 'track' && midi && midi.tracks.length > 0) {
    const visibleTracks = midi.tracks.filter((t) => t.visible);
    const pool = visibleTracks.length > 0 ? visibleTracks : midi.tracks;
    const leftTrack = pool.find((t) => t.hand === 'left') ?? pool[0];
    const rightTrack = pool.find((t) => t.hand === 'right') ?? pool[1] ?? pool[0];
    return {
      left: leftTrack?.color ?? notes.leftHandColor,
      right: rightTrack?.color ?? notes.rightHandColor,
    };
  }
  return {
    left: notes.leftHandColor,
    right: notes.rightHandColor,
  };
}

/** Returns a scene copy with un-customized Piano pressed-key colors synced from Notes. */
export function syncScenePressedKeyColors(
  scene: StudioSceneConfig,
  midi?: Pick<ParsedMidi, 'tracks'> | null,
): StudioSceneConfig {
  const synced = resolveSyncedPressedKeyColors(scene.notes, scene.environment, midi);
  const customLeft = Boolean(scene.piano.customLeftHandPressedColor);
  const customRight = Boolean(scene.piano.customRightHandPressedColor);
  const nextLeft = customLeft ? scene.piano.leftHandAccentGlowColor : synced.left;
  const nextRight = customRight ? scene.piano.accentGlowColor : synced.right;
  if (
    nextLeft === scene.piano.leftHandAccentGlowColor &&
    nextRight === scene.piano.accentGlowColor
  ) {
    return scene;
  }
  return {
    ...scene,
    piano: {
      ...scene.piano,
      leftHandAccentGlowColor: nextLeft,
      accentGlowColor: nextRight,
    },
  };
}

/** Applies active platform theme colors to default falling note colors and un-customized key highlights. */
export function applyPlatformThemeToSceneConfig(
  scene: StudioSceneConfig,
  theme: Pick<PlatformThemeColors, 'primary' | 'secondary'>,
): StudioSceneConfig {
  const withNotes: StudioSceneConfig = {
    ...scene,
    piano: {
      ...scene.piano,
      whiteKeyPressedColor: theme.primary,
      blackKeyPressedColor: theme.primary,
    },
    notes: {
      ...scene.notes,
      solidColor: theme.primary,
      rightHandColor: theme.primary,
      leftHandColor: theme.secondary,
      ...(scene.notes.solidSplitByKeyType
        ? {
            solidWhiteKeyColor: theme.primary,
            solidBlackKeyColor: theme.secondary,
          }
        : {}),
    },
  };
  return syncScenePressedKeyColors(withNotes);
}

export const CameraProjectionSchema = z.enum(['perspective', 'orthographic', '2d']);
export type CameraProjection = z.infer<typeof CameraProjectionSchema>;

export const CameraPresetIdSchema = z.enum([
  'hero-angled',
  'top-down',
  'cinematic-low',
  'player-pov',
  'side-sweep',
]);
export type CameraPresetId = z.infer<typeof CameraPresetIdSchema>;

export const CameraConfigSchema = z.object({
  projection: CameraProjectionSchema,
  preset: CameraPresetIdSchema,
  position: z.tuple([z.number(), z.number(), z.number()]),
  target: z.tuple([z.number(), z.number(), z.number()]),
  fov: z.number().min(20).max(95),
  orthoZoom: z.number().min(10).max(120),
  autoOrbit: z.boolean(),
  autoOrbitSpeed: z.number().min(-2).max(2),
});
export type CameraConfig = z.infer<typeof CameraConfigSchema>;

export const EnvironmentTypeSchema = z.enum([
  'minimal-dark',
  'cosmic',
  'aurora',
  'geometric',
  'atmospheric',
  'custom-color',
  'custom-image',
]);
export type EnvironmentType = z.infer<typeof EnvironmentTypeSchema>;

export const LightingConfigSchema = z.object({
  ambientIntensity: z.number().min(0).max(2),
  keyLightIntensity: z.number().min(0).max(4),
  keyLightColor: z.string(),
  rimLightIntensity: z.number().min(0).max(4),
  rimLightColor: z.string(),
  enableShadows: z.boolean(),
  fogEnabled: z.boolean(),
  fogDensity: z.number().min(0).max(0.15),
  fogColor: z.string(),
});
export type LightingConfig = z.infer<typeof LightingConfigSchema>;

export const BackgroundImageFitSchema = z.enum(['cover', 'contain', 'stretch']);
export type BackgroundImageFit = z.infer<typeof BackgroundImageFitSchema>;

export const EnvironmentConfigSchema = z.object({
  type: EnvironmentTypeSchema,
  backgroundColor: z.string(),
  accentColor: z.string(),
  secondaryAccentColor: z.string(),
  customImageUrl: z.string().nullable(),
  stageFloorReflective: z.boolean(),
  floorOpacity: z.number().min(0).max(1),
  starDensity: z.number().min(0).max(2),
  auroraSpeed: z.number().min(0.1).max(3),
  background2DColor: z.string().default('#000000'),
  background2DOpacity: z.number().min(0).max(1).default(1),
  background2DImageUrl: z.string().nullable().default(null),
  background2DImageOpacity: z.number().min(0).max(1).default(1),
  background2DImageFit: BackgroundImageFitSchema.default('cover'),
});
export type EnvironmentConfig = z.infer<typeof EnvironmentConfigSchema>;

// ==========================================
// VISUAL EFFECTS ENGINE
// ==========================================

export const EffectIdSchema = z.enum([
  'neon-trails',
  'aurora-particles',
  'galaxy-particles',
  'fire',
  'lightning',
  'crystal-glass',
  'water-ripples',
  'energy-waves',
  'dust-sparkles',
  'musical-light-pulses',
]);
export type EffectId = z.infer<typeof EffectIdSchema>;

export const EffectDirectionSchema = z.enum(['up', 'down', 'radial', 'swirl']);
export type EffectDirection = z.infer<typeof EffectDirectionSchema>;

export const EffectParamsSchema = z.object({
  intensity: z.number().min(0).max(2),
  speed: z.number().min(0.1).max(4),
  color: z.string(),
  secondaryColor: z.string(),
  particleDensity: z.number().min(0.1).max(2),
  size: z.number().min(0.2).max(3),
  opacity: z.number().min(0).max(1),
  glow: z.number().min(0).max(3),
  duration: z.number().min(0.1).max(5),
  direction: EffectDirectionSchema,
  velocitySensitivity: z.number().min(0).max(1),
});
export type EffectParams = z.infer<typeof EffectParamsSchema>;

export const EffectInstanceSchema = z.object({
  id: z.string(),
  effectId: EffectIdSchema,
  name: z.string(),
  enabled: z.boolean(),
  blendMode: z.enum(['additive', 'normal']),
  params: EffectParamsSchema,
});
export type EffectInstance = z.infer<typeof EffectInstanceSchema>;

// ==========================================
// TIMELINE, KEYFRAMES & AUDIO
// ==========================================

export const EasingTypeSchema = z.enum(['linear', 'ease-in', 'ease-out', 'ease-in-out']);
export type EasingType = z.infer<typeof EasingTypeSchema>;

export const KeyframeSchema = z.object({
  id: z.string(),
  time: z.number().min(0),
  property: z.string(),
  value: z.union([z.number(), z.string(), z.tuple([z.number(), z.number(), z.number()])]),
  easing: EasingTypeSchema,
});
export type Keyframe = z.infer<typeof KeyframeSchema>;

export const TimelineClipSchema = z.object({
  id: z.string(),
  trackId: z.string(),
  label: z.string(),
  startTime: z.number().min(0),
  endTime: z.number().positive(),
  color: z.string(),
  payload: z.record(z.unknown()).default({}),
});
export type TimelineClip = z.infer<typeof TimelineClipSchema>;

export const TimelineTrackKindSchema = z.enum(['midi', 'effect', 'background', 'camera']);
export type TimelineTrackKind = z.infer<typeof TimelineTrackKindSchema>;

export const TimelineTrackSchema = z.object({
  id: z.string(),
  kind: TimelineTrackKindSchema,
  name: z.string(),
  muted: z.boolean(),
  locked: z.boolean(),
  color: z.string(),
  clips: z.array(TimelineClipSchema),
});
export type TimelineTrack = z.infer<typeof TimelineTrackSchema>;

export const SustainModeSchema = z.enum(['auto', 'midi', 'always', 'off']);
export type SustainMode = z.infer<typeof SustainModeSchema>;

export const AudioEngineConfigSchema = z.object({
  preset: z.enum([
    'salamander',
    'concert-grand',
    'rich-grand',
    'reference-grand',
    'electric-rhodes',
    'aurora-synth',
    'soft-felt',
  ]),
  masterVolume: z.number().min(0).max(2),
  reverbWet: z.number().min(0).max(1),
  eqLow: z.number().min(-12).max(12),
  eqHigh: z.number().min(-12).max(12),
  playbackRate: z.number().min(0.25).max(2),
  noteRelease: z.number().min(0.05).max(3.0).default(0.38),
  sustainMode: SustainModeSchema.default('auto'),
  sustainAmount: z.number().min(0).max(1).default(0.65),
});
export type AudioEngineConfig = z.infer<typeof AudioEngineConfigSchema>;

// ==========================================
// EXPORT & PROJECT DOCUMENTS
// ==========================================

export const ExportAspectRatioSchema = z.enum(['16:9', '9:16', '1:1']);
export type ExportAspectRatio = z.infer<typeof ExportAspectRatioSchema>;

export const ExportResolutionSchema = z.enum(['720p', '1080p', '1440p', '4k']);
export type ExportResolution = z.infer<typeof ExportResolutionSchema>;

export const ExportFrameRateSchema = z.union([z.literal(30), z.literal(60), z.literal(120)]);
export type ExportFrameRate = z.infer<typeof ExportFrameRateSchema>;

export const ExportSettingsSchema = z.object({
  aspectRatio: ExportAspectRatioSchema,
  resolution: ExportResolutionSchema,
  frameRate: ExportFrameRateSchema,
  includeAudio: z.boolean(),
  audioBitrateKbps: z.number().int().min(96).max(320),
  videoBitrateMbps: z.number().min(4).max(60),
  startTime: z.number().min(0),
  endTime: z.number().min(0),
  format: z.enum(['mp4', 'webm']),
});
export type ExportSettings = z.infer<typeof ExportSettingsSchema>;

export const AudioExportFormatSchema = z.enum(['flac', 'wav', 'mp3', 'm4a', 'aac', 'ogg']);
export type AudioExportFormat = z.infer<typeof AudioExportFormatSchema>;

export const AudioBitDepthSchema = z.union([z.literal(16), z.literal(24), z.literal(32)]);
export type AudioBitDepth = z.infer<typeof AudioBitDepthSchema>;

export const AudioSampleRateSchema = z.union([
  z.literal(44100),
  z.literal(48000),
  z.literal(96000),
]);
export type AudioSampleRate = z.infer<typeof AudioSampleRateSchema>;

export const AudioExportSettingsSchema = z.object({
  formats: z.array(AudioExportFormatSchema).min(1),
  sampleRate: AudioSampleRateSchema.default(48000),
  bitDepth: AudioBitDepthSchema.default(24),
  bitrateKbps: z.number().int().min(96).max(320).default(320),
  faithfulMidiMode: z.boolean().default(true),
  includeDecayTail: z.boolean().default(true),
  normalizePeak: z.boolean().default(false),
  preventClipping: z.boolean().default(true),
  startTime: z.number().min(0).default(0),
  endTime: z.number().min(0).default(0),
});
export type AudioExportSettings = z.infer<typeof AudioExportSettingsSchema>;

export interface MidiPerformanceSummary {
  totalNotes: number;
  audibleNotes: number;
  trackCount: number;
  durationSec: number;
  bpm: number;
  tempoChanges: number;
  timeSignature: [number, number];
  minPitch: number;
  maxPitch: number;
  minVelocity: number;
  maxVelocity: number;
  avgVelocity: number;
  sustainEventsCount: number;
  hasHalfPedal: boolean;
  sostenutoEventsCount: number;
  softPedalEventsCount: number;
  volumeEventsCount: number;
  expressionEventsCount: number;
  panEventsCount: number;
}

export const StudioSceneConfigSchema = z.object({
  piano: PianoConfigSchema,
  notes: FallingNotesConfigSchema,
  camera: CameraConfigSchema,
  lighting: LightingConfigSchema,
  environment: EnvironmentConfigSchema,
  effects: z.array(EffectInstanceSchema),
  audio: AudioEngineConfigSchema,
  keyframesEnabled: z.boolean().optional(),
});
export type StudioSceneConfig = z.infer<typeof StudioSceneConfigSchema>;

export const ProjectDocumentSchema = z.object({
  id: z.string(),
  userId: z.string(),
  title: z.string().min(1).max(120),
  description: z.string().max(500).default(''),
  thumbnailGradient: z.string().default('from-violet-600/30 via-cyan-500/20 to-zinc-950'),
  duration: z.number().min(0),
  midi: ParsedMidiSchema.nullable(),
  scene: StudioSceneConfigSchema,
  timelineTracks: z.array(TimelineTrackSchema),
  keyframes: z.array(KeyframeSchema),
  loopEnabled: z.boolean().default(false),
  loopStart: z.number().min(0).default(0),
  loopEnd: z.number().min(0).default(16),
  exportSettings: ExportSettingsSchema,
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type ProjectDocument = z.infer<typeof ProjectDocumentSchema>;

export interface ProjectSummary {
  id: string;
  userId: string;
  title: string;
  description: string;
  thumbnailGradient: string;
  duration: number;
  noteCount: number;
  trackCount: number;
  environmentType: EnvironmentType;
  pianoModel: PianoModelType;
  createdAt: string;
  updatedAt: string;
}

export const VisualizerPresetSchema = z.object({
  id: z.string(),
  userId: z.string().nullable(),
  name: z.string().min(1).max(80),
  description: z.string().max(240),
  category: z.enum(['cinematic', 'aurora', 'minimal', 'neon', 'classical', 'community']),
  isPublic: z.boolean(),
  downloads: z.number().int().min(0).default(0),
  scene: StudioSceneConfigSchema,
  createdAt: z.string(),
});
export type VisualizerPreset = z.infer<typeof VisualizerPresetSchema>;

export const EffectPresetSchema = z.object({
  id: z.string(),
  userId: z.string().nullable(),
  name: z.string().min(1).max(80),
  effectId: EffectIdSchema,
  params: EffectParamsSchema,
  isPublic: z.boolean(),
  createdAt: z.string(),
});
export type EffectPreset = z.infer<typeof EffectPresetSchema>;

export const TemplateSchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string(),
  aspectRatio: ExportAspectRatioSchema,
  tags: z.array(z.string()),
  demoMidiId: z.string(),
  scene: StudioSceneConfigSchema,
});
export type StudioTemplate = z.infer<typeof TemplateSchema>;

export const UserSettingsSchema = z.object({
  userId: z.string(),
  displayName: z.string().min(1).max(80),
  email: z.string().email(),
  avatarUrl: z.string().nullable(),
  handle: z.string().min(2).max(40),
  theme: z.enum(['midnight-aurora', 'midnight-oled']),
  defaultQuality: z.enum(['low', 'medium', 'high', 'ultra']),
  defaultAspectRatio: ExportAspectRatioSchema,
  defaultResolution: ExportResolutionSchema,
  defaultFrameRate: ExportFrameRateSchema,
  preferredMidiInputId: z.string().nullable(),
  midiLatencyOffsetMs: z.number().min(-100).max(100),
  autosaveEnabled: z.boolean(),
  autosaveIntervalSec: z.number().int().min(5).max(120),
  keyboardShortcutsEnabled: z.boolean(),
});
export type UserSettings = z.infer<typeof UserSettingsSchema>;

export interface ExportJobRecord {
  id: string;
  projectId: string;
  userId: string;
  status: 'queued' | 'rendering' | 'completed' | 'failed';
  settings: ExportSettings;
  progress: number;
  fileSizeBytes: number | null;
  errorMessage: string | null;
  createdAt: string;
  completedAt: string | null;
}

export interface StudioSelection {
  kind: 'piano' | 'notes' | 'camera' | 'lighting' | 'environment' | 'effect' | 'track';
  id?: string;
}

export const LiveRecordingSchema = z.object({
  id: z.string(),
  userId: z.string(),
  title: z.string().min(1).max(120),
  duration: z.number().min(0),
  midi: ParsedMidiSchema,
  pianoModel: PianoModelSchema.default('concert-grand'),
  audioPreset: AudioEngineConfigSchema.shape.preset.default('salamander'),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type LiveRecording = z.infer<typeof LiveRecordingSchema>;

export interface MidiExportOptions {
  fileName?: string;
  includeMutedTracks?: boolean;
  includeControlEvents?: boolean;
  splitByHand?: boolean;
  startTime?: number;
  endTime?: number;
  tempoScale?: number;
}

export type EditorPanelQuality = QualityLevel;
