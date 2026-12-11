import React, { useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  BUILTIN_TEMPLATES,
  DEMO_MIDI_CATALOG,
  buildDemoMidiBytes,
  type StudioTemplate,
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
} from '@noteloo/ui';
import { Layers, Play } from 'lucide-react';
import { createApiClient } from '../lib/apiClient.js';
import { useNotelooAuth } from '../lib/authProvider.js';
import { notifyToast } from '../lib/toast.js';

export function TemplatesPage(): React.JSX.Element {
  const { getToken } = useNotelooAuth();
  const api = useMemo(() => createApiClient(getToken), [getToken]);
  const navigate = useNavigate();

  const handleUseTemplate = async (tpl: StudioTemplate) => {
    try {
      const spec =
        DEMO_MIDI_CATALOG.find((d) => d.id === tpl.demoMidiId) ?? DEMO_MIDI_CATALOG[0]!;
      const bytes = buildDemoMidiBytes(spec.id);
      const midi = parseMidiArrayBuffer(bytes.buffer.slice(0) as ArrayBuffer, spec.fileName);
      const project = await api.createProject({
        title: tpl.name,
        description: tpl.description,
        duration: Math.ceil(midi.duration + 2),
        midi,
        scene: structuredClone(tpl.scene),
        exportSettings: {
          aspectRatio: tpl.aspectRatio,
          resolution: '1080p',
          frameRate: 60,
          includeAudio: true,
          audioBitrateKbps: 192,
          videoBitrateMbps: 16,
          startTime: 0,
          endTime: Math.ceil(midi.duration + 2),
          format: 'mp4',
        },
      });
      navigate(`/studio/${project.id}`);
    } catch (err) {
      notifyToast('Could not create project from template', {
        description: err instanceof Error ? err.message : 'Server error',
        variant: 'error',
      });
    }
  };

  return (
    <div className="mx-auto max-w-7xl space-y-7 px-6 py-7">
      <div>
        <h1 className="font-display text-2xl font-semibold text-[#E4E4E7]">Studio Templates</h1>
        <p className="mt-1 text-sm text-[#A1A1AA]">
          Ready-to-render 3D piano stages preconfigured for YouTube, Shorts/Reels, and Square formats.
        </p>
      </div>

      <div className="grid gap-5 md:grid-cols-3">
        {BUILTIN_TEMPLATES.map((tpl) => (
          <Card key={tpl.id} className="flex flex-col justify-between border-[#292933] bg-[#121216]">
            <div>
              <div className="h-36 rounded-t-xl border-b border-[#292933] bg-gradient-to-br from-[#8B5CF6]/25 via-[#1C1C23] to-[#22D3EE]/20 p-4 flex flex-col justify-between">
                <div className="flex items-center justify-between">
                  <Badge variant="cyan">{tpl.aspectRatio}</Badge>
                  <Layers className="h-4 w-4 text-[#A1A1AA]" />
                </div>
                <div className="font-mono text-[11px] text-[#E4E4E7]">
                  {tpl.scene.piano.model} • {tpl.scene.environment.type}
                </div>
              </div>

              <CardHeader>
                <CardTitle>{tpl.name}</CardTitle>
                <CardDescription>{tpl.description}</CardDescription>
              </CardHeader>
            </div>

            <CardContent className="space-y-4">
              <div className="flex flex-wrap gap-1.5">
                {tpl.tags.map((tag) => (
                  <Badge key={tag} variant="secondary">
                    {tag}
                  </Badge>
                ))}
              </div>
              <Button className="w-full gap-2" onClick={() => void handleUseTemplate(tpl)}>
                <Play className="h-3.5 w-3.5" />
                Use Template in Studio
              </Button>
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
}
