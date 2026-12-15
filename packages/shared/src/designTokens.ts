export const MIDNIGHT_AURORA_TOKENS = {
  colors: {
    background: '#09090B',
    elevated: '#121216',
    panel: '#1C1C23',
    border: '#292933',
    primary: '#8B5CF6', // Electric Violet
    secondary: '#22D3EE', // Aurora Cyan
    textPrimary: '#E4E4E7',
    textSecondary: '#A1A1AA',
    success: '#22C55E',
    warning: '#F59E0B',
    error: '#EF4444',
  },
  fonts: {
    sans: "'Inter', system-ui, -apple-system, sans-serif",
    display: "'Space Grotesk', 'Inter', sans-serif",
    mono: "'JetBrains Mono', ui-monospace, monospace",
  },
} as const;

export interface PlatformThemeColors {
  primary: string;
  secondary: string;
  background: string;
  elevated: string;
  panel: string;
  border: string;
  textPrimary: string;
  textSecondary: string;
  success: string;
  warning: string;
  error: string;
}

export type PlatformThemeColorKey = keyof PlatformThemeColors;

export const DEFAULT_PLATFORM_THEME_COLORS: Readonly<PlatformThemeColors> = {
  primary: MIDNIGHT_AURORA_TOKENS.colors.primary,
  secondary: MIDNIGHT_AURORA_TOKENS.colors.secondary,
  background: MIDNIGHT_AURORA_TOKENS.colors.background,
  elevated: MIDNIGHT_AURORA_TOKENS.colors.elevated,
  panel: MIDNIGHT_AURORA_TOKENS.colors.panel,
  border: MIDNIGHT_AURORA_TOKENS.colors.border,
  textPrimary: MIDNIGHT_AURORA_TOKENS.colors.textPrimary,
  textSecondary: MIDNIGHT_AURORA_TOKENS.colors.textSecondary,
  success: MIDNIGHT_AURORA_TOKENS.colors.success,
  warning: MIDNIGHT_AURORA_TOKENS.colors.warning,
  error: MIDNIGHT_AURORA_TOKENS.colors.error,
};

export interface PlatformThemeColorField {
  key: PlatformThemeColorKey;
  label: string;
  group: 'brand' | 'surfaces' | 'typography' | 'status';
  description: string;
}

export const PLATFORM_THEME_COLOR_FIELDS: ReadonlyArray<PlatformThemeColorField> = [
  {
    key: 'primary',
    label: 'Primary Brand Color',
    group: 'brand',
    description: 'Primary buttons, active navigation icons, sliders, focus rings, and blog filter highlights.',
  },
  {
    key: 'secondary',
    label: 'Secondary Accent Color',
    group: 'brand',
    description: 'Cyan badges, live telemetry highlights, secondary CTAs, and progress bar gradients.',
  },
  {
    key: 'background',
    label: 'App Background',
    group: 'surfaces',
    description: 'Main workspace canvas, input wells, and deepest backdrop layer.',
  },
  {
    key: 'elevated',
    label: 'Sidebar & Card Surface',
    group: 'surfaces',
    description: 'Sidebar navigation, top bars, dialog surfaces, and primary content cards.',
  },
  {
    key: 'panel',
    label: 'Panel & Interactive Surface',
    group: 'surfaces',
    description: 'Secondary buttons, active tab pills, hover tiles, and inner control blocks.',
  },
  {
    key: 'border',
    label: 'Borders & Dividers',
    group: 'surfaces',
    description: 'Card outlines, section hairlines, input borders, and scrollbar thumbs.',
  },
  {
    key: 'textPrimary',
    label: 'Primary Text',
    group: 'typography',
    description: 'Headings, navigation labels, button labels, and primary body copy.',
  },
  {
    key: 'textSecondary',
    label: 'Secondary & Muted Text',
    group: 'typography',
    description: 'Subtitles, helper hints, metadata timestamps, and inactive icons.',
  },
  {
    key: 'success',
    label: 'Success Color',
    group: 'status',
    description: 'Completed export banners, finished stage checkmarks, and positive confirmations.',
  },
  {
    key: 'warning',
    label: 'Warning Color',
    group: 'status',
    description: 'Capability notices, caution badges, and non-blocking alerts.',
  },
  {
    key: 'error',
    label: 'Error & Destructive Color',
    group: 'status',
    description: 'Cancel buttons, delete actions, muted indicators, and error alerts.',
  },
];

export interface PlatformThemePreset {
  id: string;
  name: string;
  description: string;
  colors: PlatformThemeColors;
}

export const PLATFORM_THEME_PRESETS: ReadonlyArray<PlatformThemePreset> = [
  {
    id: 'midnight-aurora',
    name: 'Midnight Aurora',
    description: 'Noteloo default — electric violet & aurora cyan on deep zinc obsidian.',
    colors: { ...DEFAULT_PLATFORM_THEME_COLORS },
  },
  {
    id: 'midnight-oled',
    name: 'Midnight OLED',
    description: 'True pitch-black backdrop with razor-sharp contrast and violet accents.',
    colors: {
      ...DEFAULT_PLATFORM_THEME_COLORS,
      background: '#000000',
      elevated: '#09090C',
      panel: '#14141A',
      border: '#24242E',
    },
  },
  {
    id: 'crimson-studio',
    name: 'Crimson Studio',
    description: 'Stage rose-crimson primary paired with warm studio gold accents.',
    colors: {
      primary: '#F43F5E',
      secondary: '#F59E0B',
      background: '#0B080A',
      elevated: '#141013',
      panel: '#20191E',
      border: '#32262E',
      textPrimary: '#F4ECEF',
      textSecondary: '#B3A1A9',
      success: '#22C55E',
      warning: '#F59E0B',
      error: '#EF4444',
    },
  },
  {
    id: 'emerald-synth',
    name: 'Emerald Synth',
    description: 'Crisp studio emerald primary with luminous sky cyan highlights.',
    colors: {
      primary: '#10B981',
      secondary: '#38BDF8',
      background: '#070C0B',
      elevated: '#0E1614',
      panel: '#162320',
      border: '#233530',
      textPrimary: '#E6F2EE',
      textSecondary: '#98B0A8',
      success: '#22C55E',
      warning: '#F59E0B',
      error: '#F43F5E',
    },
  },
  {
    id: 'oceanic-cobalt',
    name: 'Oceanic Cobalt',
    description: 'Deep midnight navy surfaces illuminated by cobalt blue & ice cyan.',
    colors: {
      primary: '#3B82F6',
      secondary: '#22D3EE',
      background: '#070B14',
      elevated: '#0E1525',
      panel: '#162038',
      border: '#243252',
      textPrimary: '#E6EEFA',
      textSecondary: '#96A6C4',
      success: '#22C55E',
      warning: '#F59E0B',
      error: '#EF4444',
    },
  },
  {
    id: 'amber-lounge',
    name: 'Amber Lounge',
    description: 'Warm concert-hall amber & coral accents over dark espresso charcoal.',
    colors: {
      primary: '#F59E0B',
      secondary: '#FB7185',
      background: '#0C0A09',
      elevated: '#161311',
      panel: '#221D1A',
      border: '#332C27',
      textPrimary: '#F3ECE6',
      textSecondary: '#B3A59B',
      success: '#22C55E',
      warning: '#FBBF24',
      error: '#EF4444',
    },
  },
];

export function normalizePlatformHex(input: string, fallback = '#8B5CF6'): string {
  const cleaned = input.trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{3}$/.test(cleaned)) {
    return `#${cleaned
      .split('')
      .map((c) => c + c)
      .join('')
      .toUpperCase()}`;
  }
  if (/^[0-9a-fA-F]{6}$/.test(cleaned)) {
    return `#${cleaned.toUpperCase()}`;
  }
  return fallback;
}

export function hexToRgbTuple(hex: string): [number, number, number] {
  const norm = normalizePlatformHex(hex, '#000000');
  return [
    parseInt(norm.slice(1, 3), 16),
    parseInt(norm.slice(3, 5), 16),
    parseInt(norm.slice(5, 7), 16),
  ];
}

export function mixHexColors(hexA: string, hexB: string, weightB: number): string {
  const w = Math.max(0, Math.min(1, weightB));
  const [r1, g1, b1] = hexToRgbTuple(hexA);
  const [r2, g2, b2] = hexToRgbTuple(hexB);
  const toHex = (n: number) =>
    Math.round(Math.max(0, Math.min(255, n)))
      .toString(16)
      .padStart(2, '0')
      .toUpperCase();
  return `#${toHex(r1 + (r2 - r1) * w)}${toHex(g1 + (g2 - g1) * w)}${toHex(b1 + (b2 - b1) * w)}`;
}

export function hexToHslChannels(hex: string): string {
  const [r255, g255, b255] = hexToRgbTuple(hex);
  const r = r255 / 255;
  const g = g255 / 255;
  const b = b255 / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  let h = 0;
  let s = 0;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
  }
  return `${Math.round(h)} ${Math.round(s * 100)}% ${Math.round(l * 100)}%`;
}

export function sanitizePlatformThemeColors(
  partial?: Partial<Record<PlatformThemeColorKey, unknown>> | null,
): PlatformThemeColors {
  const out: PlatformThemeColors = { ...DEFAULT_PLATFORM_THEME_COLORS };
  if (!partial) return out;
  for (const field of PLATFORM_THEME_COLOR_FIELDS) {
    const raw = partial[field.key];
    if (typeof raw === 'string') {
      out[field.key] = normalizePlatformHex(raw, DEFAULT_PLATFORM_THEME_COLORS[field.key]);
    }
  }
  return out;
}

/**
 * Computes the complete map of CSS custom properties (hex, space-separated RGB channels
 * for Tailwind opacity modifiers, derived hover/soft tints, and Shadcn/Radix HSL tokens).
 */
export function derivePlatformThemeCssVars(colors: PlatformThemeColors): Record<string, string> {
  const c = sanitizePlatformThemeColors(colors);
  const primaryHover = mixHexColors(c.primary, '#000000', 0.14);
  const primarySoft = mixHexColors(c.primary, '#FFFFFF', 0.45);
  const secondaryHover = mixHexColors(c.secondary, '#000000', 0.16);
  const secondarySoft = mixHexColors(c.secondary, '#FFFFFF', 0.35);
  const panelHover = mixHexColors(c.panel, '#FFFFFF', 0.07);
  const borderHover = mixHexColors(c.border, '#FFFFFF', 0.14);
  const textMuted = mixHexColors(c.textSecondary, c.background, 0.32);
  const successSoft = mixHexColors(c.success, '#FFFFFF', 0.48);
  const warningSoft = mixHexColors(c.warning, '#FFFFFF', 0.45);
  const errorHover = mixHexColors(c.error, '#000000', 0.14);
  const errorSoft = mixHexColors(c.error, '#FFFFFF', 0.52);

  const rgb = (hex: string) => hexToRgbTuple(hex).join(' ');

  return {
    '--noteloo-primary': c.primary,
    '--noteloo-primary-rgb': rgb(c.primary),
    '--noteloo-primary-hover': primaryHover,
    '--noteloo-primary-hover-rgb': rgb(primaryHover),
    '--noteloo-primary-soft': primarySoft,
    '--noteloo-primary-soft-rgb': rgb(primarySoft),

    '--noteloo-secondary': c.secondary,
    '--noteloo-secondary-rgb': rgb(c.secondary),
    '--noteloo-secondary-hover': secondaryHover,
    '--noteloo-secondary-hover-rgb': rgb(secondaryHover),
    '--noteloo-secondary-soft': secondarySoft,
    '--noteloo-secondary-soft-rgb': rgb(secondarySoft),

    '--noteloo-background': c.background,
    '--noteloo-background-rgb': rgb(c.background),
    '--noteloo-elevated': c.elevated,
    '--noteloo-elevated-rgb': rgb(c.elevated),
    '--noteloo-panel': c.panel,
    '--noteloo-panel-rgb': rgb(c.panel),
    '--noteloo-panel-hover': panelHover,
    '--noteloo-panel-hover-rgb': rgb(panelHover),

    '--noteloo-border': c.border,
    '--noteloo-border-rgb': rgb(c.border),
    '--noteloo-border-hover': borderHover,
    '--noteloo-border-hover-rgb': rgb(borderHover),

    '--noteloo-text-primary': c.textPrimary,
    '--noteloo-text-primary-rgb': rgb(c.textPrimary),
    '--noteloo-text-secondary': c.textSecondary,
    '--noteloo-text-secondary-rgb': rgb(c.textSecondary),
    '--noteloo-text-muted': textMuted,
    '--noteloo-text-muted-rgb': rgb(textMuted),

    '--noteloo-success': c.success,
    '--noteloo-success-rgb': rgb(c.success),
    '--noteloo-success-soft': successSoft,
    '--noteloo-success-soft-rgb': rgb(successSoft),

    '--noteloo-warning': c.warning,
    '--noteloo-warning-rgb': rgb(c.warning),
    '--noteloo-warning-soft': warningSoft,
    '--noteloo-warning-soft-rgb': rgb(warningSoft),

    '--noteloo-error': c.error,
    '--noteloo-error-rgb': rgb(c.error),
    '--noteloo-error-hover': errorHover,
    '--noteloo-error-hover-rgb': rgb(errorHover),
    '--noteloo-error-soft': errorSoft,
    '--noteloo-error-soft-rgb': rgb(errorSoft),

    // Keep standard HSL custom properties in sync too
    '--background': hexToHslChannels(c.background),
    '--foreground': hexToHslChannels(c.textPrimary),
    '--card': hexToHslChannels(c.elevated),
    '--card-foreground': hexToHslChannels(c.textPrimary),
    '--popover': hexToHslChannels(c.panel),
    '--popover-foreground': hexToHslChannels(c.textPrimary),
    '--primary': hexToHslChannels(c.primary),
    '--secondary': hexToHslChannels(c.secondary),
    '--muted': hexToHslChannels(c.panel),
    '--muted-foreground': hexToHslChannels(c.textSecondary),
    '--accent': hexToHslChannels(panelHover),
    '--accent-foreground': hexToHslChannels(c.textPrimary),
    '--destructive': hexToHslChannels(c.error),
    '--border': hexToHslChannels(c.border),
    '--input': hexToHslChannels(c.border),
    '--ring': hexToHslChannels(c.primary),
  };
}

export const QUALITY_PRESETS = {
  low: {
    label: 'Low',
    dpr: 1,
    shadows: false,
    particleMultiplier: 0.3,
    bloomIntensity: 0.25,
    antialias: false,
    reflections: false,
  },
  medium: {
    label: 'Medium',
    dpr: 1.25,
    shadows: false,
    particleMultiplier: 0.6,
    bloomIntensity: 0.45,
    antialias: true,
    reflections: false,
  },
  high: {
    label: 'High',
    dpr: 1.5,
    shadows: true,
    particleMultiplier: 1.0,
    bloomIntensity: 0.7,
    antialias: true,
    reflections: true,
  },
  ultra: {
    label: 'Ultra',
    dpr: 2,
    shadows: true,
    particleMultiplier: 1.5,
    bloomIntensity: 0.9,
    antialias: true,
    reflections: true,
  },
} as const;

export type QualityLevel = keyof typeof QUALITY_PRESETS;
