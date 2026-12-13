import React, { useEffect, useMemo } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { type UserSettings } from '@noteloo/shared';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Input,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Switch,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '@noteloo/ui';
import { Save, Shield } from 'lucide-react';
import { createApiClient } from '../lib/apiClient.js';
import { useNotelooAuth } from '../lib/authProvider.js';
import { notifyToast } from '../lib/toast.js';

const KEYBOARD_SHORTCUTS = [
  { key: 'Space', action: 'Play / Pause timeline preview' },
  { key: 'Home / 0', action: 'Jump playhead to start' },
  { key: 'Ctrl / Cmd + Z', action: 'Undo last scene or keyframe change' },
  { key: 'Ctrl / Cmd + Shift + Z', action: 'Redo scene or keyframe change' },
  { key: 'Ctrl / Cmd + S', action: 'Save project immediately' },
  { key: 'L', action: 'Toggle A-B loop playback' },
  { key: '[ / ]', action: 'Set A-B loop Start (A) / End (B) at playhead' },
  { key: 'F', action: 'Toggle fullscreen 3D viewport' },
];

export function SettingsPage(): React.JSX.Element {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const { mode, openUserProfile, getToken } = useNotelooAuth();
  const api = useMemo(() => createApiClient(getToken), [getToken]);
  const queryClient = useQueryClient();

  const initialTab = pathname.endsWith('/preferences')
    ? 'preferences'
    : pathname.endsWith('/profile')
      ? 'profile'
      : 'profile';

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

  return (
    <div className="mx-auto max-w-4xl space-y-6 px-6 py-7">
      <div>
        <h1 className="font-display text-2xl font-semibold text-[#E4E4E7]">Studio Settings</h1>
        <p className="mt-1 text-sm text-[#A1A1AA]">
          Configure your creator profile, graphics quality defaults, MIDI latency offset, and export presets.
        </p>
      </div>

      <Tabs
        value={initialTab}
        onValueChange={(val) =>
          navigate(val === 'preferences' ? '/settings/preferences' : '/settings/profile')
        }
      >
        <TabsList>
          <TabsTrigger value="profile">Profile & Account</TabsTrigger>
          <TabsTrigger value="preferences">Studio & Export Preferences</TabsTrigger>
        </TabsList>

        <form onSubmit={handleSubmit(onSubmit)} className="mt-5 space-y-6">
          <TabsContent value="profile" className="space-y-5">
            <Card>
              <CardHeader>
                <CardTitle>Profile Information</CardTitle>
                <CardDescription>
                  Used across saved projects, preset attributions, and workspace headers.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="displayName">Display Name</Label>
                    <Input id="displayName" {...register('displayName')} />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="handle">Studio Handle</Label>
                    <Input id="handle" {...register('handle')} />
                  </div>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="email">Account Email</Label>
                  <Input id="email" {...register('email')} disabled />
                </div>
                {mode === 'clerk' && openUserProfile && (
                  <div className="flex items-center justify-between rounded-lg border border-[#292933] bg-[#09090B] p-3">
                    <div>
                      <p className="text-xs font-medium text-[#E4E4E7]">
                        Clerk Account & Security
                      </p>
                      <p className="text-[11px] text-[#A1A1AA]">
                        Manage connected OAuth providers, email addresses, password, and active sessions.
                      </p>
                    </div>
                    <Button
                      type="button"
                      variant="secondary"
                      className="gap-1.5"
                      onClick={() => openUserProfile()}
                    >
                      <Shield className="h-3.5 w-3.5" />
                      Manage Account
                    </Button>
                  </div>
                )}
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="preferences" className="space-y-5">
            <Card>
              <CardHeader>
                <CardTitle>Graphics & Editor Behavior</CardTitle>
                <CardDescription>
                  Default viewport quality and autosave cadence for new studio sessions.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label>Default Graphics Quality</Label>
                    <Select
                      value={formValues.defaultQuality ?? 'high'}
                      onValueChange={(v) =>
                        setValue('defaultQuality', v as UserSettings['defaultQuality'])
                      }
                    >
                      <SelectTrigger>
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

                  <div className="space-y-1.5">
                    <Label>Default Export Resolution</Label>
                    <Select
                      value={formValues.defaultResolution ?? '1080p'}
                      onValueChange={(v) =>
                        setValue('defaultResolution', v as UserSettings['defaultResolution'])
                      }
                    >
                      <SelectTrigger>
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

                  <div className="space-y-1.5">
                    <Label>Default Aspect Ratio</Label>
                    <Select
                      value={formValues.defaultAspectRatio ?? '16:9'}
                      onValueChange={(v) =>
                        setValue('defaultAspectRatio', v as UserSettings['defaultAspectRatio'])
                      }
                    >
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="16:9">16:9 YouTube Widescreen</SelectItem>
                        <SelectItem value="9:16">9:16 Shorts / Reels</SelectItem>
                        <SelectItem value="1:1">1:1 Square</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="midiLatencyOffsetMs">MIDI Latency Offset (ms)</Label>
                    <Input
                      id="midiLatencyOffsetMs"
                      type="number"
                      min={-100}
                      max={100}
                      {...register('midiLatencyOffsetMs', { valueAsNumber: true })}
                    />
                  </div>
                </div>

                <div className="flex items-center justify-between rounded-lg border border-[#292933] bg-[#09090B] p-3">
                  <div>
                    <p className="text-xs font-medium text-[#E4E4E7]">Project Autosave</p>
                    <p className="text-[11px] text-[#A1A1AA]">
                      Automatically persist studio edits in the background.
                    </p>
                  </div>
                  <Switch
                    checked={Boolean(formValues.autosaveEnabled)}
                    onCheckedChange={(v) => setValue('autosaveEnabled', v)}
                  />
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Keyboard Shortcuts</CardTitle>
                <CardDescription>Studio transport and editing hotkeys.</CardDescription>
              </CardHeader>
              <CardContent className="grid gap-2 sm:grid-cols-2">
                {KEYBOARD_SHORTCUTS.map((sc) => (
                  <div
                    key={sc.key}
                    className="flex items-center justify-between rounded-lg border border-[#292933] bg-[#09090B] px-3 py-2 text-xs"
                  >
                    <span className="text-[#A1A1AA]">{sc.action}</span>
                    <Badge variant="secondary" className="font-mono">
                      {sc.key}
                    </Badge>
                  </div>
                ))}
              </CardContent>
            </Card>
          </TabsContent>

          <div className="flex justify-end">
            <Button type="submit" disabled={updateMutation.isPending} className="gap-2">
              <Save className="h-4 w-4" />
              Save Changes
            </Button>
          </div>
        </form>
      </Tabs>
    </div>
  );
}
