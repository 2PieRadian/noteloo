import React, { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  DEFAULT_SCENE_CONFIG,
  DEMO_MIDI_CATALOG,
  EFFECT_CATALOG,
  buildDemoMidiBytes,
  type EffectDefinitionMeta,
} from '@noteloo/shared';
import { createEffectInstance } from '@noteloo/effects-engine';
import { parseMidiArrayBuffer } from '@noteloo/midi-engine';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  ColorPicker,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
  Slider,
} from '@noteloo/ui';
import { Play, Plus, Sparkles } from 'lucide-react';
import { createApiClient } from '../lib/apiClient.js';
import { useNotelooAuth } from '../lib/authProvider.js';
import { notifyToast } from '../lib/toast.js';

export function EffectsLibraryPage(): React.JSX.Element {
  const { getToken } = useNotelooAuth();
  const api = useMemo(() => createApiClient(getToken), [getToken]);
  const queryClient = useQueryClient();
  const navigate = useNavigate();

  const [category, setCategory] = useState<string>('all');
  const [editingEffect, setEditingEffect] = useState<EffectDefinitionMeta | null>(null);
  const [presetName, setPresetName] = useState('');
  const [intensity, setIntensity] = useState(1.1);
  const [speed, setSpeed] = useState(1.2);
  const [color, setColor] = useState('#8B5CF6');

  const effectPresetsQuery = useQuery({
    queryKey: ['effect-presets'],
    queryFn: api.listEffectPresets,
  });

  const saveEffectPresetMutation = useMutation({
    mutationFn: api.createEffectPreset,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['effect-presets'] });
      setEditingEffect(null);
      notifyToast('Effect preset saved', { variant: 'success' });
    },
  });

  const launchWithEffect = async (effectMeta: EffectDefinitionMeta) => {
    const spec = DEMO_MIDI_CATALOG[0]!;
    const bytes = buildDemoMidiBytes(spec.id);
    const midi = parseMidiArrayBuffer(bytes.buffer.slice(0) as ArrayBuffer, spec.fileName);
    const scene = structuredClone(DEFAULT_SCENE_CONFIG);
    scene.effects = [createEffectInstance(effectMeta.id)];
    const project = await api.createProject({
      title: `${effectMeta.name} Showcase`,
      duration: Math.ceil(midi.duration + 2),
      midi,
      scene,
    });
    navigate(`/studio/${project.id}`);
  };

  const filtered = EFFECT_CATALOG.filter(
    (fx) => category === 'all' || fx.category === category,
  );

  return (
    <div className="mx-auto max-w-7xl space-y-8 px-6 py-7">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <h1 className="font-display text-2xl font-semibold text-[#E4E4E7]">
            Visual Effects Engine
          </h1>
          <p className="mt-1 text-sm text-[#A1A1AA]">
            Ten GPU-accelerated reactive effects driven by MIDI velocity, pitch, and sustain.
          </p>
        </div>

        <div className="flex flex-wrap gap-1.5">
          {['all', 'particles', 'shaders', 'ribbons', 'atmosphere'].map((cat) => (
            <Button
              key={cat}
              size="sm"
              variant={category === cat ? 'default' : 'secondary'}
              onClick={() => setCategory(cat)}
              className="capitalize"
            >
              {cat}
            </Button>
          ))}
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {filtered.map((fx) => (
          <Card key={fx.id} className="border-[#292933] bg-[#121216]">
            <CardHeader>
              <div className="flex items-center justify-between">
                <Badge variant="cyan" className="capitalize">
                  {fx.category}
                </Badge>
                <span
                  className="h-3 w-3 rounded-full border border-[#292933]"
                  style={{ backgroundColor: fx.defaultParams.color }}
                />
              </div>
              <CardTitle className="mt-2">{fx.name}</CardTitle>
              <CardDescription>{fx.tagline}</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid grid-cols-2 gap-2 rounded-lg border border-[#292933] bg-[#09090B] p-2.5 font-mono text-[11px] text-[#A1A1AA]">
                <div>Intensity: {fx.defaultParams.intensity}</div>
                <div>Speed: {fx.defaultParams.speed}x</div>
                <div>Glow: {fx.defaultParams.glow}</div>
                <div>Dir: {fx.defaultParams.direction}</div>
              </div>
              <div className="flex gap-2">
                <Button
                  size="sm"
                  className="flex-1 gap-1.5"
                  onClick={() => void launchWithEffect(fx)}
                >
                  <Play className="h-3.5 w-3.5" />
                  Try in Studio
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setEditingEffect(fx);
                    setPresetName(`${fx.name} Custom`);
                    setIntensity(fx.defaultParams.intensity);
                    setSpeed(fx.defaultParams.speed);
                    setColor(fx.defaultParams.color);
                  }}
                >
                  <Plus className="h-3.5 w-3.5" />
                  Save Preset
                </Button>
              </div>
            </CardContent>
          </Card>
        ))}
      </div>

      <section className="space-y-3">
        <h2 className="font-display text-lg font-semibold text-[#E4E4E7]">
          Saved Effect Presets
        </h2>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {(effectPresetsQuery.data ?? []).map((p) => (
            <div
              key={p.id}
              className="rounded-xl border border-[#292933] bg-[#121216] p-4 space-y-1.5"
            >
              <div className="flex items-center justify-between">
                <Sparkles className="h-3.5 w-3.5 text-[#8B5CF6]" />
                <Badge variant="secondary">{p.effectId}</Badge>
              </div>
              <p className="text-xs font-semibold text-[#E4E4E7]">{p.name}</p>
              <p className="font-mono text-[11px] text-[#A1A1AA]">
                Intensity {p.params.intensity} • Speed {p.params.speed}x
              </p>
            </div>
          ))}
        </div>
      </section>

      <Dialog open={Boolean(editingEffect)} onOpenChange={(o) => !o && setEditingEffect(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Save Custom Effect Preset</DialogTitle>
            <DialogDescription>
              Store customized parameters for {editingEffect?.name}.
            </DialogDescription>
          </DialogHeader>
          {editingEffect && (
            <div className="space-y-4">
              <div className="space-y-1.5">
                <Label>Preset Name</Label>
                <Input value={presetName} onChange={(e) => setPresetName(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <div className="flex justify-between text-xs">
                  <Label>Intensity</Label>
                  <span className="font-mono text-[#A1A1AA]">{intensity.toFixed(2)}</span>
                </div>
                <Slider
                  value={[intensity]}
                  min={0.2}
                  max={2}
                  step={0.05}
                  onValueChange={([v]) => v !== undefined && setIntensity(v)}
                />
              </div>
              <div className="space-y-1.5">
                <div className="flex justify-between text-xs">
                  <Label>Speed</Label>
                  <span className="font-mono text-[#A1A1AA]">{speed.toFixed(2)}x</span>
                </div>
                <Slider
                  value={[speed]}
                  min={0.2}
                  max={4}
                  step={0.1}
                  onValueChange={([v]) => v !== undefined && setSpeed(v)}
                />
              </div>
              <div className="flex items-center justify-between">
                <Label>Primary Color</Label>
                <div className="flex items-center gap-2">
                  <span className="font-mono text-xs text-[#A1A1AA]">{color.toUpperCase()}</span>
                  <ColorPicker
                    value={color}
                    onChange={setColor}
                    aria-label="Primary Color"
                    className="h-8 w-14"
                  />
                </div>
              </div>
              <div className="flex justify-end gap-2">
                <Button variant="ghost" onClick={() => setEditingEffect(null)}>
                  Cancel
                </Button>
                <Button
                  disabled={!presetName.trim() || saveEffectPresetMutation.isPending}
                  onClick={() =>
                    saveEffectPresetMutation.mutate({
                      name: presetName.trim(),
                      effectId: editingEffect.id,
                      isPublic: false,
                      params: {
                        ...editingEffect.defaultParams,
                        intensity,
                        speed,
                        color,
                      },
                    })
                  }
                >
                  Save Effect Preset
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
