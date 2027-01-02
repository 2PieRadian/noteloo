import React from 'react';
import type { UseFormRegister, UseFormSetValue } from 'react-hook-form';
import type { UserSettings } from '@noteloo/shared';
import {
  Button,
  Input,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Switch,
} from '@noteloo/ui';
import { Save } from 'lucide-react';
import { KEYBOARD_SHORTCUTS } from './settingsConstants.js';
import { SettingsSection } from './SettingsSection.js';

export interface PreferencesSettingsTabProps {
  formValues: UserSettings;
  register: UseFormRegister<UserSettings>;
  setValue: UseFormSetValue<UserSettings>;
  isSaving: boolean;
}

export function PreferencesSettingsTab({
  formValues,
  register,
  setValue,
  isSaving,
}: PreferencesSettingsTabProps): React.JSX.Element {
  return (
    <div className="space-y-8">
      {/* Section 1: Graphics, Export & Session Defaults */}
      <SettingsSection
        borderedTop={false}
        title="Graphics & Editor Behavior"
        description="Default viewport quality, export framing, MIDI offset, and autosave cadence for new studio sessions."
      >
        <div className="noteloo-settings-surface divide-y divide-[rgb(var(--noteloo-border-rgb)/0.55)] overflow-hidden">
          <div className="grid gap-4 p-5 sm:grid-cols-2">
            <div className="space-y-2">
              <Label
                htmlFor="defaultQuality"
                className="text-xs font-medium text-[var(--noteloo-text-secondary)]"
              >
                Default Graphics Quality
              </Label>
              <Select
                value={formValues.defaultQuality ?? 'high'}
                onValueChange={(v) =>
                  setValue('defaultQuality', v as UserSettings['defaultQuality'])
                }
              >
                <SelectTrigger
                  id="defaultQuality"
                  className="h-9 border-[rgb(var(--noteloo-border-rgb)/0.85)] bg-[var(--noteloo-background)] text-[13px]"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="low">Low (Battery Saver)</SelectItem>
                  <SelectItem value="medium">Medium</SelectItem>
                  <SelectItem value="high">High (60 FPS Target)</SelectItem>
                  <SelectItem value="ultra">Ultra (High DPI + Reflections)</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-2">
              <Label
                htmlFor="defaultResolution"
                className="text-xs font-medium text-[var(--noteloo-text-secondary)]"
              >
                Default Export Resolution
              </Label>
              <Select
                value={formValues.defaultResolution ?? '1080p'}
                onValueChange={(v) =>
                  setValue('defaultResolution', v as UserSettings['defaultResolution'])
                }
              >
                <SelectTrigger
                  id="defaultResolution"
                  className="h-9 border-[rgb(var(--noteloo-border-rgb)/0.85)] bg-[var(--noteloo-background)] text-[13px]"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="720p">720p HD</SelectItem>
                  <SelectItem value="1080p">1080p Full HD (Recommended)</SelectItem>
                  <SelectItem value="1440p">1440p QHD</SelectItem>
                  <SelectItem value="4k">4K UHD (Hardware Dependent)</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-2">
              <Label
                htmlFor="defaultAspectRatio"
                className="text-xs font-medium text-[var(--noteloo-text-secondary)]"
              >
                Default Aspect Ratio
              </Label>
              <Select
                value={formValues.defaultAspectRatio ?? '16:9'}
                onValueChange={(v) =>
                  setValue('defaultAspectRatio', v as UserSettings['defaultAspectRatio'])
                }
              >
                <SelectTrigger
                  id="defaultAspectRatio"
                  className="h-9 border-[rgb(var(--noteloo-border-rgb)/0.85)] bg-[var(--noteloo-background)] text-[13px]"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="16:9">16:9 YouTube Widescreen</SelectItem>
                  <SelectItem value="9:16">9:16 Shorts / Reels</SelectItem>
                  <SelectItem value="1:1">1:1 Square</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-2">
              <Label
                htmlFor="midiLatencyOffsetMs"
                className="text-xs font-medium text-[var(--noteloo-text-secondary)]"
              >
                MIDI Latency Offset (ms)
              </Label>
              <div className="relative">
                <Input
                  id="midiLatencyOffsetMs"
                  type="number"
                  inputMode="numeric"
                  min={-100}
                  max={100}
                  className="noteloo-settings-tabular h-9 border-[rgb(var(--noteloo-border-rgb)/0.85)] bg-[var(--noteloo-background)] pr-10 font-mono text-[13px]"
                  {...register('midiLatencyOffsetMs', { valueAsNumber: true })}
                />
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 font-mono text-xs text-[var(--noteloo-text-muted)]"
                >
                  ms
                </span>
              </div>
            </div>
          </div>

          <div className="flex items-center justify-between gap-4 px-5 py-4">
            <div className="space-y-0.5">
              <Label
                htmlFor="autosaveEnabled"
                className="cursor-pointer text-[13.5px] font-medium text-[var(--noteloo-text-primary)]"
              >
                Project Autosave
              </Label>
              <p className="noteloo-settings-prose text-xs text-[var(--noteloo-text-secondary)]">
                Automatically persist studio edits in the background.
              </p>
            </div>
            <Switch
              id="autosaveEnabled"
              aria-label="Project Autosave"
              checked={Boolean(formValues.autosaveEnabled)}
              onCheckedChange={(v) => setValue('autosaveEnabled', v)}
            />
          </div>

          <div className="flex items-center justify-end bg-[var(--noteloo-background)]/50 px-5 py-3.5">
            <Button
              type="submit"
              size="sm"
              disabled={isSaving}
              className="noteloo-settings-press h-9 gap-2 px-4 text-[13px] font-medium shadow-none"
            >
              <Save aria-hidden="true" className="h-3.5 w-3.5" />
              {isSaving ? 'Saving…' : 'Save Changes'}
            </Button>
          </div>
        </div>
      </SettingsSection>

      {/* Section 2: Machined Keyboard Shortcuts Ledger (zero badge pills / nested cards) */}
      <SettingsSection
        title="Keyboard Shortcuts"
        description="Studio transport and editing hotkeys available across the 3D viewport and timeline."
      >
        <div className="noteloo-settings-surface noteloo-interactive divide-y divide-[rgb(var(--noteloo-border-rgb)/0.55)] overflow-hidden">
          {KEYBOARD_SHORTCUTS.map((sc) => (
            <div
              key={sc.id}
              className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-5 py-3 text-[13px]"
            >
              <span className="text-[var(--noteloo-text-secondary)]">{sc.action}</span>
              <span className="inline-flex items-center gap-1.5">
                {sc.sequences.map((combo, seqIdx) => (
                  <React.Fragment key={seqIdx}>
                    {seqIdx > 0 && (
                      <span
                        aria-hidden="true"
                        className="px-0.5 text-[11px] text-[var(--noteloo-text-muted)]"
                      >
                        /
                      </span>
                    )}
                    <span className="inline-flex items-center gap-1">
                      {combo.map((key, keyIdx) => (
                        <React.Fragment key={`${seqIdx}-${keyIdx}`}>
                          {keyIdx > 0 && (
                            <span
                              aria-hidden="true"
                              className="text-[11px] text-[var(--noteloo-text-muted)]"
                            >
                              +
                            </span>
                          )}
                          <kbd className="noteloo-settings-kbd">{key}</kbd>
                        </React.Fragment>
                      ))}
                    </span>
                  </React.Fragment>
                ))}
              </span>
            </div>
          ))}
        </div>
      </SettingsSection>
    </div>
  );
}
