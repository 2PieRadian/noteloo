import React from 'react';
import type { PlatformThemePreset } from '@noteloo/shared';
import { Check } from 'lucide-react';

export interface ThemePresetCardProps {
  preset: PlatformThemePreset;
  isActive: boolean;
  onSelect: (preset: PlatformThemePreset) => void;
}

/**
 * Compact studio theme preset tile featuring a miniature live-rendered
 * Noteloo workspace preview drawn strictly from the preset's own palette.
 */
export const ThemePresetCard = React.memo(function ThemePresetCard({
  preset,
  isActive,
  onSelect,
}: ThemePresetCardProps): React.JSX.Element {
  const { colors } = preset;

  return (
    <button
      type="button"
      data-active={isActive ? 'true' : undefined}
      aria-pressed={isActive}
      onClick={() => onSelect(preset)}
      className="noteloo-interactive noteloo-preset-tile group"
    >
      {/* Miniature live-colored Noteloo studio workspace preview */}
      <div
        aria-hidden="true"
        className="flex h-16 w-full overflow-hidden rounded-[6px]"
        style={{
          backgroundColor: colors.background,
          boxShadow: `inset 0 0 0 1px ${colors.border}`,
        }}
      >
        {/* Mini sidebar rail */}
        <div
          className="flex w-[26%] flex-col justify-between p-1.5"
          style={{
            backgroundColor: colors.elevated,
            borderRight: `1px solid ${colors.border}`,
          }}
        >
          <div className="space-y-1">
            <div
              className="h-2 w-full rounded-[2px]"
              style={{ backgroundColor: colors.primary }}
            />
            <div
              className="h-1.5 w-4/5 rounded-[1px]"
              style={{ backgroundColor: colors.panel }}
            />
            <div
              className="h-1.5 w-3/5 rounded-[1px]"
              style={{ backgroundColor: colors.textSecondary, opacity: 0.3 }}
            />
          </div>
          <div
            className="h-1.5 w-2/3 rounded-[1px]"
            style={{ backgroundColor: colors.textSecondary, opacity: 0.22 }}
          />
        </div>

        {/* Mini canvas & falling-note piano preview */}
        <div className="flex flex-1 flex-col justify-between p-2">
          <div className="flex items-center justify-between gap-1.5">
            <div
              className="h-1.5 w-12 rounded-[1px]"
              style={{ backgroundColor: colors.textPrimary, opacity: 0.85 }}
            />
            <div className="flex items-center gap-1">
              <span
                className="h-2 w-2 rounded-[2px]"
                style={{ backgroundColor: colors.primary }}
              />
              <span
                className="h-2 w-2 rounded-[2px]"
                style={{ backgroundColor: colors.secondary }}
              />
            </div>
          </div>

          {/* Mini piano-roll bars inside preview */}
          <div className="flex items-end gap-1 pt-1">
            <span
              className="h-2.5 flex-1 rounded-[1.5px]"
              style={{ backgroundColor: colors.panel }}
            />
            <span
              className="h-4 flex-1 rounded-[1.5px]"
              style={{ backgroundColor: colors.primary, opacity: 0.85 }}
            />
            <span
              className="h-3 flex-1 rounded-[1.5px]"
              style={{ backgroundColor: colors.secondary, opacity: 0.78 }}
            />
            <span
              className="h-5 flex-1 rounded-[1.5px]"
              style={{ backgroundColor: colors.primary, opacity: 0.65 }}
            />
            <span
              className="h-2 flex-1 rounded-[1.5px]"
              style={{ backgroundColor: colors.panel }}
            />
          </div>
        </div>
      </div>

      {/* Preset Title, Active Indicator & Concise Description */}
      <div className="w-full space-y-0.5">
        <div className="flex items-center justify-between gap-2">
          <span className="truncate font-display text-[13px] font-medium tracking-[-0.01em] text-[var(--noteloo-text-primary)]">
            {preset.name}
          </span>
          {isActive && (
            <span
              aria-label="Active preset"
              className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-[var(--noteloo-primary)] text-[var(--noteloo-background)]"
            >
              <Check className="h-2.5 w-2.5 stroke-[3]" />
            </span>
          )}
        </div>
        <p
          title={preset.description}
          className="line-clamp-1 text-xs leading-[1.4] text-[var(--noteloo-text-secondary)]"
        >
          {preset.description}
        </p>
      </div>
    </button>
  );
});
