import type { PlatformThemeColorField } from '@noteloo/shared';

export interface KeyboardShortcutEntry {
  id: string;
  action: string;
  /** Structured key tokens so each key renders as an individual tactile keycap. */
  sequences: ReadonlyArray<ReadonlyArray<string>>;
}

export const KEYBOARD_SHORTCUTS: ReadonlyArray<KeyboardShortcutEntry> = [
  { id: 'play-pause', action: 'Play / Pause timeline preview', sequences: [['Space']] },
  { id: 'jump-start', action: 'Jump playhead to start', sequences: [['Home'], ['0']] },
  { id: 'undo', action: 'Undo last scene or keyframe change', sequences: [['Ctrl / Cmd', 'Z']] },
  { id: 'redo', action: 'Redo scene or keyframe change', sequences: [['Ctrl / Cmd', 'Shift', 'Z']] },
  { id: 'save', action: 'Save project immediately', sequences: [['Ctrl / Cmd', 'S']] },
  { id: 'loop-toggle', action: 'Toggle A–B loop playback', sequences: [['L']] },
  { id: 'loop-bounds', action: 'Set A–B loop Start (A) / End (B) at playhead', sequences: [['['], [']']] },
  { id: 'fullscreen', action: 'Toggle fullscreen 3D viewport', sequences: [['F']] },
];

export interface ColorGroupMeta {
  id: PlatformThemeColorField['group'];
  title: string;
  description: string;
}

export const COLOR_GROUP_META: ReadonlyArray<ColorGroupMeta> = [
  {
    id: 'brand',
    title: 'Brand & Accent',
    description: 'Primary actions, active navigation markers, sliders, focus rings, and secondary telemetry highlights.',
  },
  {
    id: 'surfaces',
    title: 'Surfaces & Borders',
    description: 'Workspace canvas, elevated panels, interactive hover wells, and hairline dividers.',
  },
  {
    id: 'typography',
    title: 'Typography',
    description: 'Primary reading ink and secondary metadata labels across the interface.',
  },
  {
    id: 'status',
    title: 'Semantic Status',
    description: 'Completed renders, capability warnings, destructive actions, and error recovery states.',
  },
];
