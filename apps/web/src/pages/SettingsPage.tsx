import React, { useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import type { PlatformThemePreset, UserSettings } from '@noteloo/shared';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@noteloo/ui';
import { Palette, Sliders, User } from 'lucide-react';
import { AppearanceSettingsTab } from '../components/settings/AppearanceSettingsTab.js';
import { PreferencesSettingsTab } from '../components/settings/PreferencesSettingsTab.js';
import { ProfileSettingsTab } from '../components/settings/ProfileSettingsTab.js';
import '../components/settings/settings.css';
import { createApiClient } from '../lib/apiClient.js';
import { useNotelooAuth } from '../lib/authProvider.js';
import { usePlatformTheme } from '../lib/themeProvider.js';
import { notifyToast } from '../lib/toast.js';

export function SettingsPage(): React.JSX.Element {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const { mode, openUserProfile, getToken } = useNotelooAuth();
  const api = useMemo(() => createApiClient(getToken), [getToken]);
  const queryClient = useQueryClient();

  const { colors, activePresetId, isDefaultTheme, setColor, applyPreset, resetColors } =
    usePlatformTheme();
  const [copiedPalette, setCopiedPalette] = useState(false);

  const initialTab = pathname.endsWith('/preferences')
    ? 'preferences'
    : pathname.endsWith('/profile')
      ? 'profile'
      : 'appearance';

  const settingsQuery = useQuery({
    queryKey: ['user-settings'],
    queryFn: api.getSettings,
  });

  const { register, handleSubmit, reset, watch, setValue } = useForm<UserSettings>();

  useEffect(() => {
    if (settingsQuery.data) {
      reset(settingsQuery.data);
    }
  }, [settingsQuery.data, reset]);

  const updateMutation = useMutation({
    mutationFn: api.updateSettings,
    onSuccess: (updated) => {
      queryClient.setQueryData(['user-settings'], updated);
      notifyToast('Settings saved', { variant: 'success' });
    },
    onError: (err) => {
      notifyToast('Failed to save settings', {
        description: err instanceof Error ? err.message : 'Server error',
        variant: 'error',
      });
    },
  });

  const onSubmit = (values: UserSettings) => {
    updateMutation.mutate(values);
  };

  const formValues = watch();

  const handleCopyPalette = async () => {
    try {
      await navigator.clipboard.writeText(JSON.stringify(colors, null, 2));
      setCopiedPalette(true);
      notifyToast('Palette JSON copied to clipboard', { variant: 'success' });
      window.setTimeout(() => setCopiedPalette(false), 1800);
    } catch {
      notifyToast('Could not access clipboard', { variant: 'warning' });
    }
  };

  const handleResetAllColors = () => {
    resetColors();
    notifyToast('Restored Midnight Aurora default palette', { variant: 'success' });
  };

  const handleApplyPreset = (preset: PlatformThemePreset) => {
    applyPreset(preset.id);
    notifyToast(`Applied ${preset.name} palette`, { variant: 'success' });
  };

  return (
    <div className="noteloo-settings-root mx-auto max-w-5xl px-5 py-7 sm:px-8 sm:py-8">
      <header className="space-y-1.5 pb-6">
        <h1 className="noteloo-settings-heading font-display text-2xl font-semibold leading-[1.2] tracking-[-0.025em] text-[var(--noteloo-text-primary)]">
          Platform Settings
        </h1>
        <p className="noteloo-settings-prose max-w-[74ch] text-sm leading-[1.55] text-[var(--noteloo-text-secondary)]">
          Customize platform colors in real time, manage your creator profile, and tune studio defaults.
        </p>
      </header>

      <Tabs
        value={initialTab}
        onValueChange={(val) => {
          if (val === 'preferences') navigate('/settings/preferences');
          else if (val === 'profile') navigate('/settings/profile');
          else navigate('/settings/appearance');
        }}
      >
        <TabsList className="noteloo-settings-tablist flex h-auto w-full justify-start rounded-none border-0 border-b border-[rgb(var(--noteloo-border-rgb)/0.7)] bg-transparent p-0">
          <TabsTrigger
            value="appearance"
            className="noteloo-settings-tab rounded-none px-3.5 py-0 text-[13px] transition-colors data-[state=active]:bg-transparent data-[state=active]:shadow-none"
          >
            <Palette aria-hidden="true" className="h-3.5 w-3.5" />
            Appearance &amp; Colors
          </TabsTrigger>
          <TabsTrigger
            value="profile"
            className="noteloo-settings-tab rounded-none px-3.5 py-0 text-[13px] transition-colors data-[state=active]:bg-transparent data-[state=active]:shadow-none"
          >
            <User aria-hidden="true" className="h-3.5 w-3.5" />
            Profile &amp; Account
          </TabsTrigger>
          <TabsTrigger
            value="preferences"
            className="noteloo-settings-tab rounded-none px-3.5 py-0 text-[13px] transition-colors data-[state=active]:bg-transparent data-[state=active]:shadow-none"
          >
            <Sliders aria-hidden="true" className="h-3.5 w-3.5" />
            Studio &amp; Export Preferences
          </TabsTrigger>
        </TabsList>

        <TabsContent value="appearance" className="mt-7">
          <AppearanceSettingsTab
            colors={colors}
            activePresetId={activePresetId}
            isDefaultTheme={isDefaultTheme}
            copiedPalette={copiedPalette}
            onApplyPreset={handleApplyPreset}
            onSetColor={setColor}
            onCopyPalette={() => void handleCopyPalette()}
            onResetAllColors={handleResetAllColors}
          />
        </TabsContent>

        <form onSubmit={handleSubmit(onSubmit)}>
          <TabsContent value="profile" className="mt-7">
            <ProfileSettingsTab
              register={register}
              mode={mode}
              openUserProfile={openUserProfile}
              isSaving={updateMutation.isPending}
            />
          </TabsContent>

          <TabsContent value="preferences" className="mt-7">
            <PreferencesSettingsTab
              formValues={formValues}
              register={register}
              setValue={setValue}
              isSaving={updateMutation.isPending}
            />
          </TabsContent>
        </form>
      </Tabs>
    </div>
  );
}
