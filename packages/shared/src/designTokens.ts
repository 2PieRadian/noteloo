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
    id: 'linear-indigo',
    name: 'Linear Indigo',
    description: 'Linear-inspired obsidian surfaces paired with crisp indigo-violet accents.',
    colors: {
      primary: '#5E6AD2',
      secondary: '#818CF8',
      background: '#08090A',
      elevated: '#101216',
      panel: '#181B22',
      border: '#242833',
      textPrimary: '#F0F6FC',
      textSecondary: '#8B949E',
      success: '#22C55E',
      warning: '#F59E0B',
      error: '#EF4444',
    },
  },
  {
    id: 'vercel-geist',
    name: 'Vercel Geist',
    description: 'Vercel Geist pure black monochrome canvas with crisp electric blue focus.',
    colors: {
      primary: '#0070F3',
      secondary: '#38BDF8',
      background: '#000000',
      elevated: '#0A0A0A',
      panel: '#161616',
      border: '#2E2E2E',
      textPrimary: '#EDEDED',
      textSecondary: '#888888',
      success: '#22C55E',
      warning: '#F5A623',
      error: '#EE0000',
    },
  },
  {
    id: 'stripe-blurple',
    name: 'Stripe Blurple',
    description: 'Stripe Night Mode deep midnight slate with iconic Blurple and mint highlights.',
    colors: {
      primary: '#635BFF',
      secondary: '#0ACF83',
      background: '#0A0E1A',
      elevated: '#111827',
      panel: '#1A2336',
      border: '#26334D',
      textPrimary: '#F8FAFC',
      textSecondary: '#9CA3AF',
      success: '#0ACF83',
      warning: '#F59E0B',
      error: '#EF4444',
    },
  },
  {
    id: 'raycast-ember',
    name: 'Raycast Ember',
    description: 'Raycast matte graphite dark mode lit with vibrant coral-red and violet.',
    colors: {
      primary: '#FF5C33',
      secondary: '#A855F7',
      background: '#101012',
      elevated: '#18181B',
      panel: '#242429',
      border: '#36363D',
      textPrimary: '#FEFEFE',
      textSecondary: '#94949B',
      success: '#22C55E',
      warning: '#F59E0B',
      error: '#FF453A',
    },
  },
  {
    id: 'figma-canvas',
    name: 'Figma Canvas',
    description: 'Figma neutral charcoal studio paired with Figma blue and component purple.',
    colors: {
      primary: '#0C8CE9',
      secondary: '#A259FF',
      background: '#161618',
      elevated: '#1E1E21',
      panel: '#2A2A2E',
      border: '#3B3B42',
      textPrimary: '#F5F5F5',
      textSecondary: '#B3B3B8',
      success: '#14AE5C',
      warning: '#FFCD29',
      error: '#F24822',
    },
  },
  {
    id: 'supabase-studio',
    name: 'Supabase Studio',
    description: 'Supabase deep matte charcoal surfaces accented with crisp emerald green.',
    colors: {
      primary: '#24B47E',
      secondary: '#3ECF8E',
      background: '#0F0F10',
      elevated: '#171719',
      panel: '#212124',
      border: '#2E2E33',
      textPrimary: '#EDEDED',
      textSecondary: '#8F8F96',
      success: '#3ECF8E',
      warning: '#F59E0B',
      error: '#F87171',
    },
  },
  {
    id: 'spotify-nocturne',
    name: 'Spotify Nocturne',
    description: 'Spotify high-contrast stage black paired with signature neon audio green.',
    colors: {
      primary: '#1DB954',
      secondary: '#2DD4BF',
      background: '#0E0E0E',
      elevated: '#161616',
      panel: '#222222',
      border: '#303030',
      textPrimary: '#FFFFFF',
      textSecondary: '#B3B3B3',
      success: '#1ED760',
      warning: '#F59E0B',
      error: '#E91429',
    },
  },
  {
    id: 'discord-blurple',
    name: 'Discord Blurple',
    description: 'Discord smooth ash-slate neutrals paired with Blurple and Nitro magenta.',
    colors: {
      primary: '#5865F2',
      secondary: '#EB459E',
      background: '#1E1F22',
      elevated: '#2B2D31',
      panel: '#35373C',
      border: '#43464E',
      textPrimary: '#F2F3F5',
      textSecondary: '#B5BAC1',
      success: '#23A55A',
      warning: '#F0B232',
      error: '#F23F43',
    },
  },
  {
    id: 'framer-electric',
    name: 'Framer Electric',
    description: 'Framer Bauhaus pitch black illuminated by electric sky-blue highlights.',
    colors: {
      primary: '#0099FF',
      secondary: '#22D3EE',
      background: '#050507',
      elevated: '#0D0E12',
      panel: '#171920',
      border: '#252833',
      textPrimary: '#FFFFFF',
      textSecondary: '#99A1B3',
      success: '#22C55E',
      warning: '#F59E0B',
      error: '#EF4444',
    },
  },
  {
    id: 'github-carbon',
    name: 'GitHub Carbon',
    description: 'GitHub Dark Default midnight navy-slate with crisp action blue and green.',
    colors: {
      primary: '#2F81F7',
      secondary: '#58A6FF',
      background: '#0D1117',
      elevated: '#161B22',
      panel: '#21262D',
      border: '#30363D',
      textPrimary: '#E6EDF3',
      textSecondary: '#8B949E',
      success: '#3FB950',
      warning: '#D29922',
      error: '#F85149',
    },
  },
  {
    id: 'notion-graphite',
    name: 'Notion Graphite',
    description: 'Notion minimalist warm-charcoal workspace with clean cobalt blue accents.',
    colors: {
      primary: '#2383E2',
      secondary: '#EB5757',
      background: '#141414',
      elevated: '#1D1D1D',
      panel: '#272727',
      border: '#353535',
      textPrimary: '#EBEBEB',
      textSecondary: '#9B9B9B',
      success: '#4DAB9A',
      warning: '#FFA344',
      error: '#FF7369',
    },
  },
  {
    id: 'tailwind-slate',
    name: 'Tailwind Slate',
    description: 'Modern SaaS deep slate layers paired with indigo and luminous sky cyan.',
    colors: {
      primary: '#6366F1',
      secondary: '#38BDF8',
      background: '#020617',
      elevated: '#0F172A',
      panel: '#1E293B',
      border: '#334155',
      textPrimary: '#F1F5F9',
      textSecondary: '#94A3B8',
      success: '#10B981',
      warning: '#F59E0B',
      error: '#EF4444',
    },
  },
  {
    id: 'catppuccin-mocha',
    name: 'Catppuccin Mocha',
    description: 'Cozy deep midnight navy layers with soothing Mocha mauve and sapphire accents.',
    colors: {
      primary: '#9D6FE8',
      secondary: '#89B4FA',
      background: '#11111B',
      elevated: '#181825',
      panel: '#232334',
      border: '#313244',
      textPrimary: '#CDD6F4',
      textSecondary: '#A6ADC8',
      success: '#A6E3A1',
      warning: '#FAB387',
      error: '#F38BA8',
    },
  },
  {
    id: 'tokyo-night',
    name: 'Tokyo Night',
    description: 'Neon-infused midnight skyline indigo paired with glowing ice cyan.',
    colors: {
      primary: '#5D7DF2',
      secondary: '#7DCFFF',
      background: '#13141C',
      elevated: '#1A1B26',
      panel: '#24283B',
      border: '#323854',
      textPrimary: '#C0CAF5',
      textSecondary: '#828BB8',
      success: '#9ECE6A',
      warning: '#E0AF68',
      error: '#F7768E',
    },
  },
  {
    id: 'rose-pine',
    name: 'Rosé Pine',
    description: 'Muted velvet plum surfaces balanced with editorial rose-berry and soft foam cyan.',
    colors: {
      primary: '#C45B84',
      secondary: '#9CCFD8',
      background: '#13111C',
      elevated: '#191724',
      panel: '#232033',
      border: '#34304A',
      textPrimary: '#E0DEF4',
      textSecondary: '#908CAA',
      success: '#31748F',
      warning: '#F6C177',
      error: '#EB6F92',
    },
  },
  {
    id: 'dracula-midnight',
    name: 'Dracula Midnight',
    description: 'Iconic high-contrast dark charcoal with vivid orchid violet and neon pink.',
    colors: {
      primary: '#8E5AF7',
      secondary: '#FF79C6',
      background: '#191A22',
      elevated: '#21222C',
      panel: '#2D303E',
      border: '#3D4155',
      textPrimary: '#F8F8F2',
      textSecondary: '#98A2C6',
      success: '#50FA7B',
      warning: '#FFB86C',
      error: '#FF5555',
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
