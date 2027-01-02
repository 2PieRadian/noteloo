import React from 'react';
import type { UseFormRegister } from 'react-hook-form';
import type { UserSettings } from '@noteloo/shared';
import { Button, Input, Label } from '@noteloo/ui';
import { Save, Shield } from 'lucide-react';
import { SettingsSection } from './SettingsSection.js';

export interface ProfileSettingsTabProps {
  register: UseFormRegister<UserSettings>;
  mode: 'clerk' | 'dev';
  openUserProfile?: () => void;
  isSaving: boolean;
}

export function ProfileSettingsTab({
  register,
  mode,
  openUserProfile,
  isSaving,
}: ProfileSettingsTabProps): React.JSX.Element {
  return (
    <div className="space-y-8">
      <SettingsSection
        borderedTop={false}
        title="Profile Information"
        description="Used across saved projects, preset attributions, and workspace headers."
      >
        <div className="noteloo-settings-surface divide-y divide-[rgb(var(--noteloo-border-rgb)/0.55)] overflow-hidden">
          <div className="space-y-4 p-5">
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label
                  htmlFor="displayName"
                  className="text-xs font-medium text-[var(--noteloo-text-secondary)]"
                >
                  Display Name
                </Label>
                <Input
                  id="displayName"
                  autoComplete="name"
                  className="h-9 border-[rgb(var(--noteloo-border-rgb)/0.85)] bg-[var(--noteloo-background)] text-[13.5px]"
                  {...register('displayName')}
                />
              </div>

              <div className="space-y-2">
                <Label
                  htmlFor="handle"
                  className="text-xs font-medium text-[var(--noteloo-text-secondary)]"
                >
                  Studio Handle
                </Label>
                <Input
                  id="handle"
                  autoComplete="username"
                  spellCheck={false}
                  className="h-9 border-[rgb(var(--noteloo-border-rgb)/0.85)] bg-[var(--noteloo-background)] font-mono text-[13px]"
                  {...register('handle')}
                />
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <Label
                  htmlFor="email"
                  className="text-xs font-medium text-[var(--noteloo-text-secondary)]"
                >
                  Account Email
                </Label>
                <span className="text-[11px] text-[var(--noteloo-text-muted)]">Read-only</span>
              </div>
              <Input
                id="email"
                type="email"
                autoComplete="email"
                spellCheck={false}
                disabled
                className="h-9 border-[rgb(var(--noteloo-border-rgb)/0.65)] bg-[var(--noteloo-background)] text-[13.5px] text-[var(--noteloo-text-secondary)] disabled:opacity-75"
                {...register('email')}
              />
            </div>
          </div>

          {mode === 'clerk' && openUserProfile && (
            <div className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="space-y-0.5">
                <p className="text-[13.5px] font-medium text-[var(--noteloo-text-primary)]">
                  Clerk Account &amp; Security
                </p>
                <p className="noteloo-settings-prose text-xs text-[var(--noteloo-text-secondary)]">
                  Manage connected OAuth providers, email addresses, password, and active sessions.
                </p>
              </div>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                className="noteloo-settings-press h-9 shrink-0 gap-1.5 border-[rgb(var(--noteloo-border-rgb)/0.85)] bg-[var(--noteloo-panel)] px-3.5 text-xs"
                onClick={() => openUserProfile()}
              >
                <Shield aria-hidden="true" className="h-3.5 w-3.5 text-[var(--noteloo-text-secondary)]" />
                Manage Account
              </Button>
            </div>
          )}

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
    </div>
  );
}
