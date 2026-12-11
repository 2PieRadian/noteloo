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
