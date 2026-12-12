import React, { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  DEFAULT_SCENE_CONFIG,
  DEMO_MIDI_CATALOG,
  buildDemoMidiBytes,
  type VisualizerPreset,
} from '@noteloo/shared';
import { parseMidiArrayBuffer } from '@noteloo/midi-engine';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@noteloo/ui';
import { Download, Plus, Search, Trash2 } from 'lucide-react';
import { createApiClient } from '../lib/apiClient.js';
import { useNotelooAuth } from '../lib/authProvider.js';
import { notifyToast } from '../lib/toast.js';

export function MarketplacePage(): React.JSX.Element {
  const { user, getToken } = useNotelooAuth();
  const api = useMemo(() => createApiClient(getToken), [getToken]);
  const queryClient = useQueryClient();
  const navigate = useNavigate();

  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('all');
  const [publishOpen, setPublishOpen] = useState(false);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [presetCategory, setPresetCategory] =
    useState<VisualizerPreset['category']>('community');
  const [accentColor, setAccentColor] = useState('#8B5CF6');

  const presetsQuery = useQuery({
    queryKey: ['visualizer-presets'],
    queryFn: api.listVisualizerPresets,
  });

  const publishMutation = useMutation({
    mutationFn: api.createVisualizerPreset,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['visualizer-presets'] });
      setPublishOpen(false);
      setName('');
      setDescription('');
      notifyToast('Preset published to Marketplace', { variant: 'success' });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: api.deleteVisualizerPreset,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['visualizer-presets'] });
      notifyToast('Preset removed', { variant: 'success' });
    },
  });

  const handleCloneToStudio = async (preset: VisualizerPreset) => {
    await api.downloadVisualizerPreset(preset.id).catch(() => null);
    queryClient.invalidateQueries({ queryKey: ['visualizer-presets'] });
    const spec = DEMO_MIDI_CATALOG[0]!;
    const bytes = buildDemoMidiBytes(spec.id);
    const midi = parseMidiArrayBuffer(bytes.buffer.slice(0) as ArrayBuffer, spec.fileName);
    const project = await api.createProject({
      title: `${preset.name} — Remix`,
      duration: Math.ceil(midi.duration + 2),
      midi,
      scene: structuredClone(preset.scene),
    });
    navigate(`/studio/${project.id}`);
  };

  const filtered = (presetsQuery.data ?? []).filter((p) => {
    const matchText =
      !search.trim() ||
      p.name.toLowerCase().includes(search.toLowerCase()) ||
      p.description.toLowerCase().includes(search.toLowerCase());
    const matchCat = category === 'all' || p.category === category;
    return matchText && matchCat;
  });

  return (
    <div className="mx-auto max-w-7xl space-y-7 px-6 py-7">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <div>
          <h1 className="font-display text-2xl font-semibold text-[#E4E4E7]">
            Visualizer Preset Marketplace
          </h1>
          <p className="mt-1 text-sm text-[#A1A1AA]">
            Explore curated & creator-published 3D stage presets, or publish your own setup.
          </p>
        </div>
        <Button onClick={() => setPublishOpen(true)} className="gap-2">
          <Plus className="h-4 w-4" />
          Publish Preset
        </Button>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <div className="relative w-64">
          <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-[#A1A1AA]" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search presets..."
            className="h-8 pl-8 text-xs"
          />
        </div>
        <Select value={category} onValueChange={setCategory}>
          <SelectTrigger className="w-40">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All Categories</SelectItem>
            <SelectItem value="aurora">Aurora</SelectItem>
            <SelectItem value="cinematic">Cinematic</SelectItem>
            <SelectItem value="neon">Neon</SelectItem>
            <SelectItem value="minimal">Minimal</SelectItem>
            <SelectItem value="community">Community</SelectItem>
          </SelectContent>
        </Select>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {filtered.map((preset) => (
          <Card key={preset.id} className="border-[#292933] bg-[#121216]">
            <CardHeader>
              <div className="flex items-center justify-between">
                <Badge variant="default" className="capitalize">
                  {preset.category}
                </Badge>
                <span className="font-mono text-[11px] text-[#A1A1AA]">
                  {preset.downloads} uses
                </span>
              </div>
              <CardTitle className="mt-2">{preset.name}</CardTitle>
              <CardDescription>{preset.description}</CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="flex items-center gap-2 text-[11px] text-[#A1A1AA]">
                <span
                  className="h-3 w-3 rounded-full border border-[#292933]"
                  style={{ backgroundColor: preset.scene.environment.accentColor }}
                />
                <span className="capitalize">
                  {preset.scene.piano.model.replace('-', ' ')} • {preset.scene.environment.type}
                </span>
              </div>
              <div className="flex gap-2">
                <Button
                  size="sm"
                  className="flex-1 gap-1.5"
                  onClick={() => void handleCloneToStudio(preset)}
                >
                  <Download className="h-3.5 w-3.5" />
                  Open in Studio
                </Button>
                {preset.userId === user?.id && (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => deleteMutation.mutate(preset.id)}
                    aria-label="Delete preset"
                  >
                    <Trash2 className="h-3.5 w-3.5 text-[#EF4444]" />
                  </Button>
                )}
              </div>
            </CardContent>
          </Card>
        ))}
      </div>

      <Dialog open={publishOpen} onOpenChange={setPublishOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Publish Visualizer Preset</DialogTitle>
            <DialogDescription>
              Share a stage, lighting, and piano look to the Noteloo Marketplace.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-1.5">
              <Label>Preset Name</Label>
              <Input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Cyan Horizon Stage"
              />
            </div>
            <div className="space-y-1.5">
              <Label>Description</Label>
              <Input
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Crisp cyan highlights with glass piano keys"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label>Category</Label>
                <Select
                  value={presetCategory}
                  onValueChange={(v) => setPresetCategory(v as VisualizerPreset['category'])}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="community">Community</SelectItem>
                    <SelectItem value="aurora">Aurora</SelectItem>
                    <SelectItem value="cinematic">Cinematic</SelectItem>
                    <SelectItem value="neon">Neon</SelectItem>
                    <SelectItem value="minimal">Minimal</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label>Accent Color</Label>
                <input
                  type="color"
                  value={accentColor}
                  onChange={(e) => setAccentColor(e.target.value)}
                  className="h-8 w-full cursor-pointer rounded border border-[#292933] bg-[#09090B]"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setPublishOpen(false)}>
                Cancel
              </Button>
              <Button
                disabled={!name.trim() || publishMutation.isPending}
                onClick={() => {
                  const scene = structuredClone(DEFAULT_SCENE_CONFIG);
                  scene.environment.accentColor = accentColor;
                  scene.piano.accentGlowColor = accentColor;
                  scene.piano.customRightHandPressedColor = true;
                  publishMutation.mutate({
                    name: name.trim(),
                    description: description.trim() || 'Custom Noteloo visualizer preset',
                    category: presetCategory,
                    isPublic: true,
                    scene,
                  });
                }}
              >
                Publish Preset
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
