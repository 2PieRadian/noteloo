import React from 'react';
import {
  DEFAULT_PLATFORM_THEME_COLORS,
  PLATFORM_THEME_COLOR_FIELDS,
  PLATFORM_THEME_PRESETS,
  type PlatformThemeColorKey,
  type PlatformThemeColors,
  type PlatformThemePreset,
} from '@noteloo/shared';
import { Badge, Button, ColorPicker, Progress } from '@noteloo/ui';
import { Check, Copy, RotateCcw } from 'lucide-react';
import { COLOR_GROUP_META } from './settingsConstants.js';
import { SettingsSection } from './SettingsSection.js';
import { ThemePresetCard } from './ThemePresetCard.js';

export interface AppearanceSettingsTabProps {
  colors: PlatformThemeColors;
  activePresetId: string | null;
  isDefaultTheme: boolean;
  copiedPalette: boolean;
  onApplyPreset: (preset: PlatformThemePreset) => void;
  onSetColor: (key: PlatformThemeColorKey, hex: string) => void;
  onCopyPalette: () => void;
  onResetAllColors: () => void;
}

export function AppearanceSettingsTab({
  colors,
  activePresetId,
  isDefaultTheme,
  copiedPalette,
  onApplyPreset,
  onSetColor,
  onCopyPalette,
  onResetAllColors,
}: AppearanceSettingsTabProps): React.JSX.Element {
  return (
    <div className="space-y-8">
      {/* Section 1: Theme Presets Gallery */}
      <SettingsSection
        borderedTop={false}
        title="Theme Presets"
        description="Switch the entire Noteloo interface instantly or use any preset as a starting point. Changes save automatically."
        action={
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              size="sm"
              variant="secondary"
              className="noteloo-settings-press h-8 gap-1.5 border-[rgb(var(--noteloo-border-rgb)/0.85)] bg-[var(--noteloo-panel)] px-2.5 text-xs"
              onClick={onCopyPalette}
            >
              {copiedPalette ? (
                <Check aria-hidden="true" className="h-3.5 w-3.5 text-[var(--noteloo-success)]" />
              ) : (
                <Copy aria-hidden="true" className="h-3.5 w-3.5 text-[var(--noteloo-text-secondary)]" />
              )}
              {copiedPalette ? 'Copied' : 'Copy JSON'}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={isDefaultTheme}
              className="noteloo-settings-press h-8 gap-1.5 border-[rgb(var(--noteloo-border-rgb)/0.85)] px-2.5 text-xs"
              onClick={onResetAllColors}
            >
              <RotateCcw aria-hidden="true" className="h-3.5 w-3.5" />
              Reset Defaults
            </Button>
          </div>
        }
      >
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {PLATFORM_THEME_PRESETS.map((preset) => (
            <ThemePresetCard
              key={preset.id}
              preset={preset}
              isActive={activePresetId === preset.id}
              onSelect={onApplyPreset}
            />
          ))}
        </div>
      </SettingsSection>

      {/* Sections 2–5: Granular Color Token Rows (zero nested cards) */}
      {COLOR_GROUP_META.map((group) => {
        const fields = PLATFORM_THEME_COLOR_FIELDS.filter((f) => f.group === group.id);
        return (
          <SettingsSection key={group.id} title={group.title} description={group.description}>
            <div className="noteloo-settings-surface divide-y divide-[rgb(var(--noteloo-border-rgb)/0.55)] overflow-hidden">
              {fields.map((field) => {
                const currentValue = colors[field.key];
                const defaultValue = DEFAULT_PLATFORM_THEME_COLORS[field.key];
                const isModified = currentValue.toUpperCase() !== defaultValue.toUpperCase();

                return (
                  <div
                    key={field.key}
                    className="flex items-center justify-between gap-4 px-4 py-3.5 transition-colors hover:bg-[rgb(var(--noteloo-panel-rgb)/0.3)]"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <p className="text-[13.5px] font-medium leading-snug text-[var(--noteloo-text-primary)]">
                        {field.label}
                      </p>
                      <p className="noteloo-settings-prose text-xs leading-[1.45] text-[var(--noteloo-text-secondary)]">
                        {field.description}
                      </p>
                    </div>

                    <div className="noteloo-interactive flex shrink-0 items-center gap-2.5">
                      <span className="noteloo-settings-tabular hidden font-mono text-xs uppercase text-[var(--noteloo-text-muted)] sm:inline">
                        {currentValue}
                      </span>

                      {isModified && (
                        <button
                          type="button"
                          onClick={() => onSetColor(field.key, defaultValue)}
                          title={`Reset ${field.label} to ${defaultValue}`}
                          aria-label={`Reset ${field.label}`}
                          className="noteloo-settings-press noteloo-settings-hit flex h-7 w-7 items-center justify-center rounded-md text-[var(--noteloo-text-muted)] hover:bg-[var(--noteloo-panel)] hover:text-[var(--noteloo-text-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--noteloo-primary)]"
                        >
                          <RotateCcw aria-hidden="true" className="h-3.5 w-3.5" />
                        </button>
                      )}

                      <ColorPicker
                        value={currentValue}
                        onChange={(hex) => onSetColor(field.key, hex)}
                        aria-label={`Change ${field.label}`}
                        className="h-7 w-10 rounded-md border-[rgb(var(--noteloo-border-hover-rgb)/0.9)]"
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </SettingsSection>
        );
      })}

      {/* Section 6: Flat Live Interface Specimen (replaces 3-level nested cards) */}
      <SettingsSection
        title="Live Interface Preview"
        description="Verify contrast, buttons, semantic badges, and progress indicators together with your active palette."
      >
        <div className="noteloo-settings-surface divide-y divide-[rgb(var(--noteloo-border-rgb)/0.55)] overflow-hidden">
          {/* Interactive controls specimen */}
          <div className="space-y-3 px-5 py-4">
            <p className="text-[11px] font-medium uppercase tracking-[0.06em] text-[var(--noteloo-text-muted)]">
              Controls
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <Button type="button" size="sm" className="noteloo-settings-press h-8 shadow-none">
                Primary Action
              </Button>
              <Button type="button" size="sm" variant="cyan" className="noteloo-settings-press h-8">
                Secondary Accent
              </Button>
              <Button type="button" size="sm" variant="secondary" className="noteloo-settings-press h-8">
                Panel Button
              </Button>
              <Button type="button" size="sm" variant="outline" className="noteloo-settings-press h-8">
                Outline
              </Button>
              <Button type="button" size="sm" variant="destructive" className="noteloo-settings-press h-8">
                Destructive
              </Button>
            </div>
          </div>

          {/* Semantic badges specimen */}
          <div className="space-y-3 px-5 py-4">
            <p className="text-[11px] font-medium uppercase tracking-[0.06em] text-[var(--noteloo-text-muted)]">
              Semantic States
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="default">Primary Badge</Badge>
              <Badge variant="cyan">Secondary Badge</Badge>
              <Badge variant="secondary">Neutral Badge</Badge>
              <Badge variant="success">Export Ready</Badge>
              <Badge variant="warning">Warning Notice</Badge>
              <Badge variant="destructive">Error Alert</Badge>
            </div>
          </div>

          {/* Render progress specimen */}
          <div className="space-y-2.5 bg-[var(--noteloo-background)] px-5 py-4">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-[var(--noteloo-text-primary)]">
                Sample Render Progress
              </span>
              <span className="noteloo-settings-tabular font-mono text-[var(--noteloo-primary)]">
                74%
              </span>
            </div>
            <Progress value={74} />
            <p className="noteloo-settings-prose text-xs text-[var(--noteloo-text-secondary)]">
              Every change applies live across Dashboard, Studio, MIDI to Audio, Live MIDI, Blogs, and modals.
            </p>
          </div>
        </div>
      </SettingsSection>
    </div>
  );
}
