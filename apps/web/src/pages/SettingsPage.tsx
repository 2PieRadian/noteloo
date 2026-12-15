import React, { useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import {
  DEFAULT_PLATFORM_THEME_COLORS,
  PLATFORM_THEME_COLOR_FIELDS,
  PLATFORM_THEME_PRESETS,
  type PlatformThemeColorField,
  type UserSettings,
} from '@noteloo/shared';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  ColorPicker,
  Input,
  Label,
  Progress,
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
  cn,
} from '@noteloo/ui';
import { Check, Copy, Palette, RotateCcw, Save, Shield, Sliders, User } from 'lucide-react';
import { createApiClient } from '../lib/apiClient.js';
import { useNotelooAuth } from '../lib/authProvider.js';
import { usePlatformTheme } from '../lib/themeProvider.js';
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

const COLOR_GROUP_META: ReadonlyArray<{
  id: PlatformThemeColorField['group'];
  title: string;
  description: string;
}> = [
  {
    id: 'brand',
    title: 'Brand & Accent Colors',
    description: 'Primary and secondary highlights applied to buttons, icons, tabs, sliders, progress bars, and blog pills.',
  },
  {
    id: 'surfaces',
    title: 'Surfaces & Borders',
    description: 'Background canvas, sidebar/card layers, interactive hover panels, and hairline dividers.',
  },
  {
    id: 'typography',
    title: 'Typography Colors',
    description: 'Primary reading contrast and secondary muted metadata labels across the platform.',
  },
  {
    id: 'status',
    title: 'Status & Semantic Colors',
    description: 'Feedback colors for completed renders, capability warnings, destructive buttons, and errors.',
  },
];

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

  return (
    <div className="mx-auto max-w-5xl space-y-6 px-6 py-7">
      <div>
        <h1 className="font-display text-2xl font-semibold text-[#E4E4E7]">Platform Settings</h1>
        <p className="mt-1 text-sm text-[#A1A1AA]">
          Customize every platform color in real time, manage your creator profile, and tune studio &amp; export defaults.
        </p>
      </div>

      <Tabs
        value={initialTab}
        onValueChange={(val) => {
          if (val === 'preferences') navigate('/settings/preferences');
          else if (val === 'profile') navigate('/settings/profile');
          else navigate('/settings/appearance');
        }}
      >
        <TabsList className="flex-wrap h-auto gap-1 p-1">
          <TabsTrigger value="appearance" className="gap-1.5">
            <Palette className="h-3.5 w-3.5" />
            Appearance &amp; Colors
          </TabsTrigger>
          <TabsTrigger value="profile" className="gap-1.5">
            <User className="h-3.5 w-3.5" />
            Profile &amp; Account
          </TabsTrigger>
          <TabsTrigger value="preferences" className="gap-1.5">
            <Sliders className="h-3.5 w-3.5" />
            Studio &amp; Export Preferences
          </TabsTrigger>
        </TabsList>

        {/* Tab 1: Full Platform Theme & Color Customization */}
        <TabsContent value="appearance" className="mt-5 space-y-5">
          {/* Curated One-Click Presets */}
          <Card>
            <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <CardTitle>Theme Presets</CardTitle>
                <CardDescription>
                  Switch the entire Noteloo interface instantly or use any preset as a starting point. Changes save automatically.
                </CardDescription>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  className="gap-1.5 text-xs"
                  onClick={() => void handleCopyPalette()}
                >
                  {copiedPalette ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                  {copiedPalette ? 'Copied' : 'Copy JSON'}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={isDefaultTheme}
                  className="gap-1.5 text-xs"
                  onClick={handleResetAllColors}
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Reset Defaults
                </Button>
              </div>
            </CardHeader>
            <CardContent>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {PLATFORM_THEME_PRESETS.map((preset) => {
                  const isActive = activePresetId === preset.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => {
                        applyPreset(preset.id);
                        notifyToast(`Applied ${preset.name} palette`, { variant: 'success' });
                      }}
                      className={cn(
                        'flex flex-col justify-between gap-2.5 rounded-xl border p-3.5 text-left transition-all',
                        isActive
                          ? 'border-[#8B5CF6] bg-[#8B5CF6]/10 shadow-[0_0_0_1px_rgba(139,92,246,0.35)]'
                          : 'border-[#292933] bg-[#09090B] hover:border-[#3F3F4E]',
                      )}
                    >
                      <div className="space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-display text-xs font-semibold text-[#E4E4E7]">
                            {preset.name}
                          </span>
                          {isActive && (
                            <Badge variant="default" className="text-[9px] px-1.5 py-0">
                              Active
                            </Badge>
                          )}
                        </div>
                        <p className="text-[11px] leading-relaxed text-[#A1A1AA]">
                          {preset.description}
                        </p>
                      </div>

                      <div className="flex items-center gap-1.5 pt-1">
                        {[
                          preset.colors.primary,
                          preset.colors.secondary,
                          preset.colors.background,
                          preset.colors.elevated,
                          preset.colors.panel,
                          preset.colors.border,
                        ].map((hex, i) => (
                          <span
                            key={`${preset.id}-${i}`}
                            className="h-4 flex-1 rounded-sm border border-white/15"
                            style={{ backgroundColor: hex }}
                            title={hex}
                          />
                        ))}
                      </div>
                    </button>
                  );
                })}
              </div>
            </CardContent>
          </Card>

          {/* Granular Color Controls for Every Platform Token */}
          {COLOR_GROUP_META.map((group) => {
            const fields = PLATFORM_THEME_COLOR_FIELDS.filter((f) => f.group === group.id);
            return (
              <Card key={group.id}>
                <CardHeader className="pb-3">
                  <CardTitle className="text-base">{group.title}</CardTitle>
                  <CardDescription>{group.description}</CardDescription>
                </CardHeader>
                <CardContent className="grid gap-3 sm:grid-cols-2">
                  {fields.map((field) => {
                    const currentValue = colors[field.key];
                    const defaultValue = DEFAULT_PLATFORM_THEME_COLORS[field.key];
                    const isModified =
                      currentValue.toUpperCase() !== defaultValue.toUpperCase();

                    return (
                      <div
                        key={field.key}
                        className="flex items-center justify-between gap-3 rounded-lg border border-[#292933] bg-[#09090B] p-3"
                      >
                        <div className="min-w-0 space-y-0.5">
                          <div className="flex items-center gap-2">
                            <span className="text-xs font-medium text-[#E4E4E7]">
                              {field.label}
                            </span>
                            <span className="font-mono text-[10px] uppercase text-[#A1A1AA]">
                              {currentValue}
                            </span>
                          </div>
                          <p className="text-[11px] leading-snug text-[#A1A1AA]">
                            {field.description}
                          </p>
                        </div>

                        <div className="flex shrink-0 items-center gap-1.5">
                          {isModified && (
                            <button
                              type="button"
                              onClick={() => setColor(field.key, defaultValue)}
                              title={`Reset ${field.label} to ${defaultValue}`}
                              aria-label={`Reset ${field.label}`}
                              className="rounded-md p-1 text-[#A1A1AA] transition-colors hover:bg-[#1C1C23] hover:text-[#E4E4E7]"
                            >
                              <RotateCcw className="h-3.5 w-3.5" />
                            </button>
                          )}
                          <ColorPicker
                            value={currentValue}
                            onChange={(hex) => setColor(field.key, hex)}
                            aria-label={`Change ${field.label}`}
                            className="h-7 w-11 rounded-md"
                          />
                        </div>
                      </div>
                    );
                  })}
                </CardContent>
              </Card>
            );
          })}

          {/* Live Platform Component Preview */}
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-base">Live Interface Preview</CardTitle>
              <CardDescription>
                Preview how buttons, badges, progress indicators, and surfaces work together with your current palette.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="rounded-xl border border-[#292933] bg-[#09090B] p-4 space-y-3.5">
                <div className="flex flex-wrap items-center gap-2">
                  <Button type="button" size="sm">
                    Primary Action
                  </Button>
                  <Button type="button" size="sm" variant="cyan">
                    Secondary Accent
                  </Button>
                  <Button type="button" size="sm" variant="secondary">
                    Panel Button
                  </Button>
                  <Button type="button" size="sm" variant="outline">
                    Outline
                  </Button>
                  <Button type="button" size="sm" variant="destructive">
                    Destructive
                  </Button>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant="default">Primary Badge</Badge>
                  <Badge variant="cyan">Secondary Badge</Badge>
                  <Badge variant="secondary">Neutral Badge</Badge>
                  <Badge variant="success">Export Ready</Badge>
                  <Badge variant="warning">Warning Notice</Badge>
                  <Badge variant="destructive">Error Alert</Badge>
                </div>

                <div className="space-y-1.5 rounded-lg border border-[#292933] bg-[#121216] p-3">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-[#E4E4E7]">Sample Render Progress</span>
                    <span className="font-mono text-[#22D3EE]">74%</span>
                  </div>
                  <Progress value={74} />
                  <p className="text-[11px] text-[#A1A1AA]">
                    Every change applies live across Dashboard, Studio, MIDI to Audio, Live MIDI, Blogs, and modals.
                  </p>
                </div>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        {/* Tab 2 & 3: Account Profile & Studio/Export Preferences (persisted via API) */}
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
                        Clerk Account &amp; Security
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
            <div className="flex justify-end">
              <Button type="submit" disabled={updateMutation.isPending} className="gap-2">
                <Save className="h-4 w-4" />
                Save Changes
              </Button>
            </div>
          </TabsContent>

          <TabsContent value="preferences" className="space-y-5">
            <Card>
              <CardHeader>
                <CardTitle>Graphics &amp; Editor Behavior</CardTitle>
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

            <div className="flex justify-end">
              <Button type="submit" disabled={updateMutation.isPending} className="gap-2">
                <Save className="h-4 w-4" />
                Save Changes
              </Button>
            </div>
          </TabsContent>
        </form>
      </Tabs>
    </div>
  );
}
