import React, { useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  BUILTIN_PRESETS,
  DEMO_MIDI_CATALOG,
  EFFECT_CATALOG,
  buildDemoMidiBytes,
  type EnvironmentType,
  type NoteStyleType,
  type PianoModelType,
} from '@noteloo/shared';
import { MidiParseError, parseMidiArrayBuffer } from '@noteloo/midi-engine';
import { useStudioStore } from '@noteloo/editor-core';
import {
  Badge,
  Button,
  ColorPicker,
  Label,
  ScrollArea,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Slider,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '@noteloo/ui';
import {
  Eye,
  EyeOff,
  Image as ImageIcon,
  Music,
  Plus,
  Sparkles,
  Trash2,
  Upload,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { createApiClient } from '../../lib/apiClient.js';
import { useNotelooAuth } from '../../lib/authProvider.js';
import { notifyToast } from '../../lib/toast.js';
import { rememberCropped2DImageSource } from './Background2DControls.js';
import { ImageCropModal } from './ImageCropModal.js';

export function StudioLeftPanel(): React.JSX.Element {
  const midiInputRef = useRef<HTMLInputElement>(null);
  const bgImgInputRef = useRef<HTMLInputElement>(null);
  const scrollViewportRef = useRef<HTMLDivElement>(null);
  const [crop2DSrc, setCrop2DSrc] = useState<string | null>(null);
  const { getToken } = useNotelooAuth();
  const api = useMemo(() => createApiClient(getToken), [getToken]);

  const project = useStudioStore((s) => s.project);
  const viewportSize = useStudioStore((s) => s.viewportSize);
  const setMidi = useStudioStore((s) => s.setMidi);
  const setSelection = useStudioStore((s) => s.setSelection);
  const updatePiano = useStudioStore((s) => s.updatePiano);
  const updateCamera = useStudioStore((s) => s.updateCamera);
  const updateNotes = useStudioStore((s) => s.updateNotes);
  const updateEnvironment = useStudioStore((s) => s.updateEnvironment);
  const addEffect = useStudioStore((s) => s.addEffect);
  const toggleEffect = useStudioStore((s) => s.toggleEffect);
  const removeEffect = useStudioStore((s) => s.removeEffect);
  const applyFullScene = useStudioStore((s) => s.applyFullScene);
  const toggleTrackMute = useStudioStore((s) => s.toggleTrackMute);
  const toggleTrackSolo = useStudioStore((s) => s.toggleTrackSolo);
  const toggleTrackVisible = useStudioStore((s) => s.toggleTrackVisible);
  const setTrackColor = useStudioStore((s) => s.setTrackColor);
  const setTrackHand = useStudioStore((s) => s.setTrackHand);

  const presetsQuery = useQuery({
    queryKey: ['visualizer-presets'],
    queryFn: api.listVisualizerPresets,
  });

  if (!project) return <div />;

  const handleMidiFile = async (file: File) => {
    try {
      const buf = await file.arrayBuffer();
      const parsed = parseMidiArrayBuffer(buf, file.name);
      setMidi(parsed);
      notifyToast(`Loaded ${parsed.name}`, {
        description: `${parsed.totalNotes} notes across ${parsed.tracks.length} track(s)`,
        variant: 'success',
      });
    } catch (err) {
      notifyToast('Invalid MIDI file', {
        description: err instanceof MidiParseError ? err.message : 'Unable to parse MIDI file',
        variant: 'error',
      });
    }
  };

  const handleDemoLoad = (demoId: string) => {
    const spec = DEMO_MIDI_CATALOG.find((d) => d.id === demoId) ?? DEMO_MIDI_CATALOG[0]!;
    const bytes = buildDemoMidiBytes(spec.id);
    const parsed = parseMidiArrayBuffer(bytes.buffer.slice(0) as ArrayBuffer, spec.fileName);
    setMidi(parsed);
    notifyToast(`Loaded ${spec.title}`, { variant: 'success' });
  };

  const handleBgImage = (file: File) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        if (project.scene.camera.projection === '2d') {
          setCrop2DSrc(reader.result);
        } else {
          updateEnvironment({ type: 'custom-image', customImageUrl: reader.result });
          setSelection({ kind: 'environment' });
        }
      }
    };
    reader.readAsDataURL(file);
  };

  return (
    <div className="flex h-full w-72 shrink-0 flex-col border-r border-[#292933] bg-[#121216] noteloo-interactive">
      <input
        ref={midiInputRef}
        type="file"
        accept=".mid,.midi,audio/midi,audio/x-midi"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void handleMidiFile(f);
          e.target.value = '';
        }}
      />
      <input
        ref={bgImgInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) handleBgImage(f);
          e.target.value = '';
        }}
      />

      <Tabs
        defaultValue="midi"
        onValueChange={() => {
          if (scrollViewportRef.current) {
            scrollViewportRef.current.scrollTop = 0;
          }
        }}
        className="flex h-full flex-col"
      >
        <div className="border-b border-[#292933] px-2.5 py-2">
          <TabsList className="grid w-full grid-cols-5 h-8">
            <TabsTrigger value="midi" className="text-[11px] px-1">
              MIDI
            </TabsTrigger>
            <TabsTrigger value="piano" className="text-[11px] px-1">
              Piano
            </TabsTrigger>
            <TabsTrigger value="stage" className="text-[11px] px-1">
              Stage
            </TabsTrigger>
            <TabsTrigger value="fx" className="text-[11px] px-1">
              FX
            </TabsTrigger>
            <TabsTrigger value="presets" className="text-[11px] px-1">
              Look
            </TabsTrigger>
          </TabsList>
        </div>

        <ScrollArea viewportRef={scrollViewportRef} className="flex-1 p-3">
          {/* MIDI & TRACKS */}
          <TabsContent value="midi" className="mt-0 space-y-4">
            <div className="space-y-2">
              <Button
                size="sm"
                className="w-full gap-2"
                onClick={() => midiInputRef.current?.click()}
              >
                <Upload className="h-3.5 w-3.5" />
                Upload .mid / .midi
              </Button>
              <Select onValueChange={handleDemoLoad}>
                <SelectTrigger>
                  <SelectValue placeholder="Load built-in demo MIDI..." />
                </SelectTrigger>
                <SelectContent>
                  {DEMO_MIDI_CATALOG.map((d) => (
                    <SelectItem key={d.id} value={d.id}>
                      {d.title} ({d.bpm} BPM)
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {project.midi ? (
              <div className="space-y-3">
                <div className="rounded-lg border border-[#292933] bg-[#09090B] p-2.5 font-mono text-[11px] text-[#A1A1AA] space-y-1">
                  <div className="flex justify-between text-[#E4E4E7]">
                    <span className="truncate font-sans font-medium">{project.midi.name}</span>
                    <span>{project.midi.bpm} BPM</span>
                  </div>
                  <div className="flex justify-between">
                    <span>{project.midi.totalNotes} notes</span>
                    <span>{project.midi.timeSignature.join('/')}</span>
                  </div>
                </div>

                <div className="space-y-2">
                  <Label>MIDI Tracks ({project.midi.tracks.length})</Label>
                  {project.midi.tracks.map((track) => (
                    <div
                      key={track.index}
                      className="rounded-lg border border-[#292933] bg-[#1C1C23] p-2.5 space-y-2"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <ColorPicker
                            value={track.color}
                            onChange={(hex) => setTrackColor(track.index, hex)}
                            aria-label={`Color for ${track.name}`}
                            align="start"
                            className="h-5 w-5"
                          />
                          <span className="truncate text-xs font-medium text-[#E4E4E7]">
                            {track.name}
                          </span>
                        </div>
                        <span className="font-mono text-[10px] text-[#A1A1AA]">
                          {track.noteCount}
                        </span>
                      </div>

                      <div className="flex items-center justify-between gap-1">
                        <div className="flex items-center gap-1">
                          <Button
                            size="icon-sm"
                            variant={track.muted ? 'destructive' : 'ghost'}
                            onClick={() => toggleTrackMute(track.index)}
                            title="Mute track"
                          >
                            {track.muted ? (
                              <VolumeX className="h-3 w-3" />
                            ) : (
                              <Volume2 className="h-3 w-3" />
                            )}
                          </Button>
                          <Button
                            size="sm"
                            variant={track.solo ? 'cyan' : 'ghost'}
                            className="h-7 px-2 text-[10px] font-mono"
                            onClick={() => toggleTrackSolo(track.index)}
                          >
                            S
                          </Button>
                          <Button
                            size="icon-sm"
                            variant="ghost"
                            onClick={() => toggleTrackVisible(track.index)}
                            title="Toggle note visibility"
                          >
                            {track.visible ? (
                              <Eye className="h-3 w-3" />
                            ) : (
                              <EyeOff className="h-3 w-3 text-[#A1A1AA]" />
                            )}
                          </Button>
                        </div>

                        <Select
                          value={track.hand}
                          onValueChange={(v) =>
                            setTrackHand(track.index, v as 'left' | 'right' | 'both')
                          }
                        >
                          <SelectTrigger className="h-7 w-20 text-[10px]">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="left">Left</SelectItem>
                            <SelectItem value="right">Right</SelectItem>
                            <SelectItem value="both">Split</SelectItem>
                          </SelectContent>
                        </Select>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <div className="rounded-lg border border-dashed border-[#292933] p-4 text-center text-xs text-[#A1A1AA]">
                <Music className="mx-auto mb-2 h-5 w-5 text-[#8B5CF6]" />
                Upload a `.mid` file or pick a demo piece above to visualize falling notes.
              </div>
            )}
          </TabsContent>

          {/* PIANO & FALLING NOTES */}
          <TabsContent value="piano" className="mt-0 space-y-4">
            <div className="space-y-2">
              <Label>Visualizer Perspective</Label>
              <div className="grid grid-cols-2 gap-1.5">
                <Button
                  size="sm"
                  variant={project.scene.camera.projection === 'perspective' ? 'default' : 'secondary'}
                  className="justify-start text-[11px]"
                  onClick={() => updateCamera({ projection: 'perspective' })}
                >
                  3D Perspective
                </Button>
                <Button
                  size="sm"
                  variant={project.scene.camera.projection === 'orthographic' ? 'default' : 'secondary'}
                  className="justify-start text-[11px]"
                  onClick={() => updateCamera({ projection: 'orthographic' })}
                >
                  3D Orthographic
                </Button>
                <Button
                  size="sm"
                  variant={
                    project.scene.camera.projection === '2d' &&
                    (project.scene.piano.keyCount2D ?? 88) === 88
                      ? 'default'
                      : 'secondary'
                  }
                  className="justify-start text-[11px]"
                  onClick={() => {
                    updateCamera({ projection: '2d' });
                    updatePiano({ keyCount2D: 88 });
                  }}
                >
                  2D Keys (88)
                </Button>
                <Button
                  size="sm"
                  variant={
                    project.scene.camera.projection === '2d' &&
                    project.scene.piano.keyCount2D === 61
                      ? 'default'
                      : 'secondary'
                  }
                  className="justify-start text-[11px]"
                  onClick={() => {
                    updateCamera({ projection: '2d' });
                    updatePiano({ keyCount2D: 61 });
                  }}
                >
                  2D Keys (61)
                </Button>
              </div>
            </div>

            {project.scene.camera.projection === '2d' && (
              <div className="space-y-2.5 rounded-lg border border-[#292933] bg-[#09090B] p-2.5">
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <Label>2D Key Height</Label>
                    <span className="font-mono text-[11px] text-[#A1A1AA]">
                      {(project.scene.piano.keyHeight2D ?? 1).toFixed(2)}x
                    </span>
                  </div>
                  <Slider
                    aria-label="2D Key Height"
                    value={[project.scene.piano.keyHeight2D ?? 1]}
                    min={0.4}
                    max={2.5}
                    step={0.05}
                    onValueChange={([v]) => v !== undefined && updatePiano({ keyHeight2D: v })}
                  />
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  className="h-7 w-full gap-1.5 text-[11px]"
                  onClick={() => setSelection({ kind: 'environment' })}
                >
                  <ImageIcon className="h-3.5 w-3.5 text-[#22D3EE]" />
                  Customize 2D Background
                </Button>
              </div>
            )}

            <div className="space-y-2">
              <Label>3D Piano Model</Label>
              <div className="grid grid-cols-2 gap-1.5">
                {(
                  [
                    ['concert-grand', 'Concert Grand'],
                    ['studio-upright', 'Studio Upright'],
                    ['glass-futuristic', 'Glass Synth'],
                    ['minimal-matte', 'Minimal Matte'],
                  ] as [PianoModelType, string][]
                ).map(([id, label]) => (
                  <Button
                    key={id}
                    size="sm"
                    variant={project.scene.piano.model === id ? 'default' : 'secondary'}
                    className="justify-start text-[11px]"
                    onClick={() => {
                      updatePiano({ model: id });
                      setSelection({ kind: 'piano' });
                    }}
                  >
                    {label}
                  </Button>
                ))}
              </div>
            </div>

            <div className="space-y-2">
              <Label>Falling Note Style</Label>
              <div className="grid grid-cols-2 gap-1.5">
                {(
                  [
                    ['rounded-bar', 'Rounded Bar'],
                    ['beveled-prism', 'Beveled Prism'],
                    ['neon-ribbon', 'Neon Ribbon'],
                    ['crystal-shard', 'Crystal Shard'],
                  ] as [NoteStyleType, string][]
                ).map(([id, label]) => (
                  <Button
                    key={id}
                    size="sm"
                    variant={project.scene.notes.style === id ? 'default' : 'secondary'}
                    className="justify-start text-[11px]"
                    onClick={() => {
                      updateNotes({ style: id });
                      setSelection({ kind: 'notes' });
                    }}
                  >
                    {label}
                  </Button>
                ))}
              </div>
            </div>

            <Button
              size="sm"
              variant="outline"
              className="w-full"
              onClick={() => setSelection({ kind: 'notes' })}
            >
              Inspect Falling Notes & Speed
            </Button>
            <Button
              size="sm"
              variant="outline"
              className="w-full"
              onClick={() => setSelection({ kind: 'piano' })}
            >
              Inspect Piano Materials & Glow
            </Button>
          </TabsContent>

          {/* STAGE & ENVIRONMENTS */}
          <TabsContent value="stage" className="mt-0 space-y-4">
            <div className="space-y-2">
              <Label>Environment Preset</Label>
              <div className="grid gap-1.5">
                {(
                  [
                    ['aurora', 'Aurora Stage'],
                    ['cosmic', 'Cosmic Starfield'],
                    ['minimal-dark', 'Minimal Dark Stage'],
                    ['geometric', 'Abstract Geometric'],
                    ['atmospheric', 'Atmospheric Horizon'],
                    ['custom-color', 'Custom Solid Color'],
                  ] as [EnvironmentType, string][]
                ).map(([id, label]) => (
                  <Button
                    key={id}
                    size="sm"
                    variant={project.scene.environment.type === id ? 'default' : 'secondary'}
                    className="justify-start text-xs"
                    onClick={() => {
                      updateEnvironment({ type: id });
                      setSelection({ kind: 'environment' });
                    }}
                  >
                    {label}
                  </Button>
                ))}
              </div>
            </div>

            <Button
              size="sm"
              variant="outline"
              className="w-full gap-2"
              onClick={() => bgImgInputRef.current?.click()}
            >
              <ImageIcon className="h-3.5 w-3.5" />
              Upload Custom Background Image
            </Button>

            <Button
              size="sm"
              variant="outline"
              className="w-full"
              onClick={() => setSelection({ kind: 'lighting' })}
            >
              Adjust Stage Lighting & Fog
            </Button>
          </TabsContent>

          {/* VISUAL EFFECTS */}
          <TabsContent value="fx" className="mt-0 space-y-4">
            <div className="space-y-2">
              <Label>Active Effects ({project.scene.effects.length})</Label>
              {project.scene.effects.map((fx) => (
                <div
                  key={fx.id}
                  onClick={() => setSelection({ kind: 'effect', id: fx.id })}
                  className="flex cursor-pointer items-center justify-between rounded-lg border border-[#292933] bg-[#1C1C23] px-2.5 py-2 hover:border-[#8B5CF6]/60"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <input
                      type="checkbox"
                      checked={fx.enabled}
                      onClick={(e) => e.stopPropagation()}
                      onChange={() => toggleEffect(fx.id)}
                      className="accent-[#8B5CF6]"
                    />
                    <span className="truncate text-xs font-medium text-[#E4E4E7]">{fx.name}</span>
                  </div>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      removeEffect(fx.id);
                    }}
                    className="rounded p-1 text-[#A1A1AA] hover:text-[#EF4444]"
                    aria-label={`Remove ${fx.name}`}
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </div>
              ))}
            </div>

            <div className="space-y-2">
              <Label>Add Effect</Label>
              <div className="grid gap-1.5">
                {EFFECT_CATALOG.map((meta) => (
                  <Button
                    key={meta.id}
                    size="sm"
                    variant="secondary"
                    className="justify-between text-xs"
                    onClick={() => addEffect(meta.id)}
                  >
                    <span>{meta.name}</span>
                    <Plus className="h-3.5 w-3.5 text-[#22D3EE]" />
                  </Button>
                ))}
              </div>
            </div>
          </TabsContent>

          {/* PRESETS */}
          <TabsContent value="presets" className="mt-0 space-y-3">
            <Label>Apply Visualizer Preset</Label>
            {(presetsQuery.data ?? BUILTIN_PRESETS).map((preset) => (
              <div
                key={preset.id}
                className="rounded-lg border border-[#292933] bg-[#1C1C23] p-3 space-y-2"
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-[#E4E4E7]">{preset.name}</span>
                  <Badge variant="default" className="text-[10px]">
                    {preset.category}
                  </Badge>
                </div>
                <p className="text-[11px] text-[#A1A1AA]">{preset.description}</p>
                <Button
                  size="sm"
                  variant="secondary"
                  className="w-full gap-1.5"
                  onClick={() => {
                    applyFullScene(preset.scene);
                    notifyToast(`Applied ${preset.name}`, { variant: 'success' });
                  }}
                >
                  <Sparkles className="h-3 w-3 text-[#22D3EE]" />
                  Apply Look
                </Button>
              </div>
            ))}
          </TabsContent>
        </ScrollArea>
      </Tabs>

      <ImageCropModal
        open={crop2DSrc !== null}
        imageSrc={crop2DSrc}
        viewportWidth={viewportSize.width}
        viewportHeight={viewportSize.height}
        keyHeight2D={project.scene.piano.keyHeight2D ?? 1}
        exportAspectRatio={project.exportSettings.aspectRatio}
        onCancel={() => setCrop2DSrc(null)}
        onConfirm={(croppedUrl, originalSrc) => {
          rememberCropped2DImageSource(croppedUrl, originalSrc);
          updateEnvironment({ background2DImageUrl: croppedUrl });
          setSelection({ kind: 'environment' });
          setCrop2DSrc(null);
        }}
      />
    </div>
  );
}
