import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import {
  DEFAULT_PLATFORM_THEME_COLORS,
  DEFAULT_SCENE_CONFIG,
  PLATFORM_THEME_PRESETS,
  applyPlatformThemeToSceneConfig,
  derivePlatformThemeCssVars,
  normalizePlatformHex,
  sanitizePlatformThemeColors,
  type PlatformThemeColorKey,
  type PlatformThemeColors,
  type StudioSceneConfig,
} from '@noteloo/shared';

export const PLATFORM_THEME_STORAGE_KEY = 'noteloo:platform-theme-colors:v1';

export function loadStoredPlatformThemeColors(): PlatformThemeColors {
  if (typeof window === 'undefined') {
    return { ...DEFAULT_PLATFORM_THEME_COLORS };
  }
  try {
    const raw = window.localStorage.getItem(PLATFORM_THEME_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_PLATFORM_THEME_COLORS };
    const parsed = JSON.parse(raw) as Partial<Record<PlatformThemeColorKey, unknown>>;
    return sanitizePlatformThemeColors(parsed);
  } catch {
    return { ...DEFAULT_PLATFORM_THEME_COLORS };
  }
}

export function applyPlatformThemeColorsToDocument(colors: PlatformThemeColors): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  const vars = derivePlatformThemeCssVars(colors);
  for (const [prop, value] of Object.entries(vars)) {
    root.style.setProperty(prop, value);
  }
}

export function initPlatformThemeFromStorage(): PlatformThemeColors {
  const colors = loadStoredPlatformThemeColors();
  applyPlatformThemeColorsToDocument(colors);
  return colors;
}

export function createThemedDefaultSceneConfig(): StudioSceneConfig {
  return applyPlatformThemeToSceneConfig(
    structuredClone(DEFAULT_SCENE_CONFIG),
    loadStoredPlatformThemeColors(),
  );
}

interface PlatformThemeContextValue {
  colors: PlatformThemeColors;
  activePresetId: string | null;
  isDefaultTheme: boolean;
  setColor: (key: PlatformThemeColorKey, hex: string) => void;
  setColors: (next: Partial<PlatformThemeColors>) => void;
  applyPreset: (presetId: string) => void;
  resetColors: () => void;
}

const PlatformThemeContext = createContext<PlatformThemeContextValue | null>(null);

function matchPresetId(colors: PlatformThemeColors): string | null {
  for (const preset of PLATFORM_THEME_PRESETS) {
    const keys = Object.keys(DEFAULT_PLATFORM_THEME_COLORS) as PlatformThemeColorKey[];
    if (
      keys.every(
        (k) =>
          normalizePlatformHex(colors[k]) === normalizePlatformHex(preset.colors[k]),
      )
    ) {
      return preset.id;
    }
  }
  return null;
}

export function PlatformThemeProvider({
  children,
}: {
  children: React.ReactNode;
}): React.JSX.Element {
  const [colors, setColorsState] = useState<PlatformThemeColors>(() =>
    loadStoredPlatformThemeColors(),
  );

  useEffect(() => {
    applyPlatformThemeColorsToDocument(colors);
    try {
      window.localStorage.setItem(PLATFORM_THEME_STORAGE_KEY, JSON.stringify(colors));
    } catch {
      // Ignore storage quota / private-mode write errors
    }
  }, [colors]);

  const setColor = useCallback((key: PlatformThemeColorKey, hex: string) => {
    const clean = normalizePlatformHex(hex, DEFAULT_PLATFORM_THEME_COLORS[key]);
    setColorsState((prev) => (prev[key] === clean ? prev : { ...prev, [key]: clean }));
  }, []);

  const setColors = useCallback((patch: Partial<PlatformThemeColors>) => {
    setColorsState((prev) => sanitizePlatformThemeColors({ ...prev, ...patch }));
  }, []);

  const applyPreset = useCallback((presetId: string) => {
    const preset = PLATFORM_THEME_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    setColorsState({ ...preset.colors });
  }, []);

  const resetColors = useCallback(() => {
    setColorsState({ ...DEFAULT_PLATFORM_THEME_COLORS });
  }, []);

  const activePresetId = useMemo(() => matchPresetId(colors), [colors]);
  const isDefaultTheme = activePresetId === 'supabase-studio';

  const value = useMemo<PlatformThemeContextValue>(
    () => ({
      colors,
      activePresetId,
      isDefaultTheme,
      setColor,
      setColors,
      applyPreset,
      resetColors,
    }),
    [colors, activePresetId, isDefaultTheme, setColor, setColors, applyPreset, resetColors],
  );

  return (
    <PlatformThemeContext.Provider value={value}>{children}</PlatformThemeContext.Provider>
  );
}

export function usePlatformTheme(): PlatformThemeContextValue {
  const ctx = useContext(PlatformThemeContext);
  if (!ctx) {
    throw new Error('usePlatformTheme must be used inside PlatformThemeProvider');
  }
  return ctx;
}
