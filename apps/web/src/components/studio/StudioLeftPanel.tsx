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
    <div className="flex h-full w-72 shrink-0 flex-col border-r border-[rgb(var(--noteloo-border-rgb)/0.75)] bg-[var(--noteloo-elevated)] noteloo-interactive">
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
        <TabsList className="noteloo-studio-panel-tabs grid h-9 w-full grid-cols-5 rounded-none border-0 border-b border-[rgb(var(--noteloo-border-rgb)/0.7)] bg-transparent p-0">
          {(
            [
              ['midi', 'MIDI'],
              ['piano', 'Piano'],
              ['stage', 'Stage'],
              ['fx', 'FX'],
              ['presets', 'Look'],
            ] as const
          ).map(([val, label]) => (
            <TabsTrigger
              key={val}
              value={val}
              className="noteloo-studio-panel-tab h-9 rounded-none px-1 py-0 text-[11.5px] font-medium transition-colors data-[state=active]:bg-transparent data-[state=active]:shadow-none"
            >
              {label}
            </TabsTrigger>
          ))}
        </TabsList>

        <ScrollArea viewportRef={scrollViewportRef} className="flex-1" viewportClassName="p-3">
          {/* MIDI & TRACKS */}
          <TabsContent value="midi" className="mt-0 space-y-4">
            <div className="space-y-2">
              <Button
                size="sm"
                variant="secondary"
                className="noteloo-studio-press h-8 w-full gap-2 border-[rgb(var(--noteloo-border-hover-rgb)/0.85)] bg-[var(--noteloo-panel)] text-xs font-medium text-[var(--noteloo-text-primary)] hover:border-[rgb(var(--noteloo-primary-rgb)/0.55)] hover:bg-[var(--noteloo-panel-hover)]"
                onClick={() => midiInputRef.current?.click()}
              >
                <Upload aria-hidden="true" className="h-3.5 w-3.5 text-[var(--noteloo-text-secondary)]" />
                Upload .mid / .midi
              </Button>
              <Select onValueChange={handleDemoLoad}>
                <SelectTrigger className="h-8 border-[rgb(var(--noteloo-border-rgb)/0.85)] bg-[var(--noteloo-background)] text-xs">
                  <SelectValue placeholder="Load built-in demo MIDI…" />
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
              <div className="space-y-3.5">
                <div className="noteloo-studio-tabular space-y-1.5 rounded-lg border border-[rgb(var(--noteloo-border-rgb)/0.7)] bg-[var(--noteloo-background)] px-3 py-2.5 text-xs">
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="truncate font-medium text-[var(--noteloo-text-primary)]">
                      {project.midi.name}
                    </span>
                    <span className="shrink-0 font-mono text-[11px] text-[var(--noteloo-text-secondary)]">
                      {Number(project.midi.bpm.toFixed(1))} BPM
                    </span>
                  </div>
                  <div className="flex items-center justify-between font-mono text-[11px] text-[var(--noteloo-text-muted)]">
                    <span>{project.midi.totalNotes.toLocaleString()} notes</span>
                    <span>{project.midi.timeSignature.join('/')}</span>
                  </div>
                </div>

                <div className="space-y-2">
                  <Label className="text-[11px] font-medium uppercase tracking-[0.06em] text-[var(--noteloo-text-muted)]">
                    MIDI Tracks ({project.midi.tracks.length})
                  </Label>
                  <div className="divide-y divide-[rgb(var(--noteloo-border-rgb)/0.55)] overflow-hidden rounded-lg border border-[rgb(var(--noteloo-border-rgb)/0.7)] bg-[var(--noteloo-background)]">
                    {project.midi.tracks.map((track) => (
                      <div key={track.index} className="space-y-2 p-2.5">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex min-w-0 items-center gap-2">
                            <ColorPicker
                              value={track.color}
                              onChange={(hex) => setTrackColor(track.index, hex)}
                              aria-label={`Color for ${track.name}`}
                              align="start"
                              className="h-4 w-4 rounded"
                            />
                            <span className="truncate text-xs font-medium text-[var(--noteloo-text-primary)]">
                              {track.name}
                            </span>
                          </div>
                          <span className="noteloo-studio-tabular font-mono text-[11px] text-[var(--noteloo-text-muted)]">
                            {track.noteCount}
                          </span>
                        </div>

                        <div className="flex items-center justify-between gap-1">
                          <div className="flex items-center gap-1">
                            <Button
                              size="icon-sm"
                              variant={track.muted ? 'destructive' : 'ghost'}
                              onClick={() => toggleTrackMute(track.index)}
                              aria-label={track.muted ? `Unmute ${track.name}` : `Mute ${track.name}`}
                              aria-pressed={track.muted}
                              title="Mute track"
                              className="noteloo-studio-press h-7 w-7"
                            >
                              {track.muted ? (
                                <VolumeX aria-hidden="true" className="h-3 w-3" />
                              ) : (
                                <Volume2 aria-hidden="true" className="h-3 w-3" />
                              )}
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              className={`noteloo-studio-press h-7 px-2 font-mono text-[11px] ${
                                track.solo ? 'noteloo-studio-toggle-on' : ''
                              }`}
                              aria-label={`Solo ${track.name}`}
                              aria-pressed={track.solo}
                              onClick={() => toggleTrackSolo(track.index)}
                            >
                              S
                            </Button>
                            <Button
                              size="icon-sm"
                              variant="ghost"
                              onClick={() => toggleTrackVisible(track.index)}
                              aria-label={
                                track.visible ? `Hide ${track.name} notes` : `Show ${track.name} notes`
                              }
                              aria-pressed={track.visible}
                              title="Toggle note visibility"
                              className="noteloo-studio-press h-7 w-7"
                            >
                              {track.visible ? (
                                <Eye aria-hidden="true" className="h-3 w-3" />
                              ) : (
                                <EyeOff aria-hidden="true" className="h-3 w-3 text-[var(--noteloo-text-muted)]" />
                              )}
                            </Button>
                          </div>

                          <Select
                            value={track.hand}
                            onValueChange={(v) =>
                              setTrackHand(track.index, v as 'left' | 'right' | 'both')
                            }
                          >
                            <SelectTrigger
                              aria-label={`Hand assignment for ${track.name}`}
                              className="h-7 w-20 border-[rgb(var(--noteloo-border-rgb)/0.8)] bg-[var(--noteloo-elevated)] text-[11px]"
                            >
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
              </div>
            ) : (
              <div className="rounded-lg border border-dashed border-[rgb(var(--noteloo-border-rgb)/0.85)] bg-[var(--noteloo-background)]/55 px-4 py-6 text-center">
                <Music
                  aria-hidden="true"
                  className="mx-auto mb-2.5 h-5 w-5 text-[var(--noteloo-text-muted)]"
                />
                <p className="text-xs leading-[1.55] text-[var(--noteloo-text-secondary)]">
                  Upload a .mid file or pick a demo piece above to visualize falling notes.
                </p>
              </div>
            )}
          </TabsContent>

          {/* PIANO & FALLING NOTES */}
          <TabsContent value="piano" className="mt-0 space-y-4">
            <div className="space-y-2">
              <Label className="text-[11px] font-medium uppercase tracking-[0.06em] text-[var(--noteloo-text-muted)]">
                Visualizer Perspective
              </Label>
              <div className="grid grid-cols-2 gap-1.5">
                <Button
                  size="sm"
                  variant="secondary"
                  className={`noteloo-studio-press h-8 justify-start px-2.5 text-[11.5px] ${
                    project.scene.camera.projection === 'perspective'
                      ? 'noteloo-studio-toggle-on'
                      : 'border-[rgb(var(--noteloo-border-rgb)/0.75)] bg-[var(--noteloo-background)] text-[var(--noteloo-text-secondary)] hover:text-[var(--noteloo-text-primary)]'
                  }`}
                  onClick={() => updateCamera({ projection: 'perspective' })}
                >
                  3D Perspective
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  className={`noteloo-studio-press h-8 justify-start px-2.5 text-[11.5px] ${
                    project.scene.camera.projection === 'orthographic'
                      ? 'noteloo-studio-toggle-on'
                      : 'border-[rgb(var(--noteloo-border-rgb)/0.75)] bg-[var(--noteloo-background)] text-[var(--noteloo-text-secondary)] hover:text-[var(--noteloo-text-primary)]'
                  }`}
                  onClick={() => updateCamera({ projection: 'orthographic' })}
                >
                  3D Orthographic
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  className={`noteloo-studio-press h-8 justify-start px-2.5 text-[11.5px] ${
                    project.scene.camera.projection === '2d' &&
                    (project.scene.piano.keyCount2D ?? 88) === 88
                      ? 'noteloo-studio-toggle-on'
                      : 'border-[rgb(var(--noteloo-border-rgb)/0.75)] bg-[var(--noteloo-background)] text-[var(--noteloo-text-secondary)] hover:text-[var(--noteloo-text-primary)]'
                  }`}
                  onClick={() => {
                    updateCamera({ projection: '2d' });
                    updatePiano({ keyCount2D: 88 });
                  }}
                >
                  2D Keys (88)
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  className={`noteloo-studio-press h-8 justify-start px-2.5 text-[11.5px] ${
                    project.scene.camera.projection === '2d' &&
                    project.scene.piano.keyCount2D === 61
                      ? 'noteloo-studio-toggle-on'
                      : 'border-[rgb(var(--noteloo-border-rgb)/0.75)] bg-[var(--noteloo-background)] text-[var(--noteloo-text-secondary)] hover:text-[var(--noteloo-text-primary)]'
                  }`}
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
              <div className="space-y-2.5 rounded-lg border border-[rgb(var(--noteloo-border-rgb)/0.7)] bg-[var(--noteloo-background)] p-2.5">
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <Label className="text-xs text-[var(--noteloo-text-secondary)]">2D Key Height</Label>
                    <span className="noteloo-studio-tabular font-mono text-[11px] text-[var(--noteloo-text-primary)]">
                      {(project.scene.piano.keyHeight2D ?? 1).toFixed(2)}×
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
                  className="noteloo-studio-press h-7 w-full gap-1.5 text-[11px]"
                  onClick={() => setSelection({ kind: 'environment' })}
                >
                  <ImageIcon aria-hidden="true" className="h-3.5 w-3.5 text-[var(--noteloo-text-secondary)]" />
                  Customize 2D Background
                </Button>
              </div>
            )}

            <div className="space-y-2 border-t border-[rgb(var(--noteloo-border-rgb)/0.6)] pt-3.5">
              <Label className="text-[11px] font-medium uppercase tracking-[0.06em] text-[var(--noteloo-text-muted)]">
                3D Piano Model
              </Label>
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
                    variant="secondary"
                    className={`noteloo-studio-press h-8 justify-start px-2.5 text-[11.5px] ${
                      project.scene.piano.model === id
                        ? 'noteloo-studio-toggle-on'
                        : 'border-[rgb(var(--noteloo-border-rgb)/0.75)] bg-[var(--noteloo-background)] text-[var(--noteloo-text-secondary)] hover:text-[var(--noteloo-text-primary)]'
                    }`}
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

            <div className="space-y-2 border-t border-[rgb(var(--noteloo-border-rgb)/0.6)] pt-3.5">
              <Label className="text-[11px] font-medium uppercase tracking-[0.06em] text-[var(--noteloo-text-muted)]">
                Falling Note Style
              </Label>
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
                    variant="secondary"
                    className={`noteloo-studio-press h-8 justify-start px-2.5 text-[11.5px] ${
                      project.scene.notes.style === id
                        ? 'noteloo-studio-toggle-on'
                        : 'border-[rgb(var(--noteloo-border-rgb)/0.75)] bg-[var(--noteloo-background)] text-[var(--noteloo-text-secondary)] hover:text-[var(--noteloo-text-primary)]'
                    }`}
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

            <div className="space-y-1.5 border-t border-[rgb(var(--noteloo-border-rgb)/0.6)] pt-3.5">
              <Button
                size="sm"
                variant="outline"
                className="noteloo-studio-press h-8 w-full justify-start border-[rgb(var(--noteloo-border-rgb)/0.8)] text-xs text-[var(--noteloo-text-secondary)] hover:text-[var(--noteloo-text-primary)]"
                onClick={() => setSelection({ kind: 'notes' })}
              >
                Inspect Falling Notes &amp; Speed
              </Button>
              <Button
                size="sm"
                variant="outline"
                className="noteloo-studio-press h-8 w-full justify-start border-[rgb(var(--noteloo-border-rgb)/0.8)] text-xs text-[var(--noteloo-text-secondary)] hover:text-[var(--noteloo-text-primary)]"
                onClick={() => setSelection({ kind: 'piano' })}
              >
                Inspect Piano Materials &amp; Glow
              </Button>
            </div>
          </TabsContent>

          {/* STAGE & ENVIRONMENTS */}
          <TabsContent value="stage" className="mt-0 space-y-4">
            <div className="space-y-2">
              <Label className="text-[11px] font-medium uppercase tracking-[0.06em] text-[var(--noteloo-text-muted)]">
                Environment Preset
              </Label>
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
                    variant="secondary"
                    className={`noteloo-studio-press h-8 justify-start px-3 text-xs ${
                      project.scene.environment.type === id
                        ? 'noteloo-studio-toggle-on'
                        : 'border-[rgb(var(--noteloo-border-rgb)/0.75)] bg-[var(--noteloo-background)] text-[var(--noteloo-text-secondary)] hover:text-[var(--noteloo-text-primary)]'
                    }`}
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

            <div className="space-y-1.5 border-t border-[rgb(var(--noteloo-border-rgb)/0.6)] pt-3.5">
              <Button
                size="sm"
                variant="outline"
                className="noteloo-studio-press h-8 w-full justify-start gap-2 border-[rgb(var(--noteloo-border-rgb)/0.8)] text-xs"
                onClick={() => bgImgInputRef.current?.click()}
              >
                <ImageIcon aria-hidden="true" className="h-3.5 w-3.5 text-[var(--noteloo-text-secondary)]" />
                Upload Custom Background Image
              </Button>

              <Button
                size="sm"
                variant="outline"
                className="noteloo-studio-press h-8 w-full justify-start border-[rgb(var(--noteloo-border-rgb)/0.8)] text-xs text-[var(--noteloo-text-secondary)] hover:text-[var(--noteloo-text-primary)]"
                onClick={() => setSelection({ kind: 'lighting' })}
              >
                Adjust Stage Lighting &amp; Fog
              </Button>
            </div>
          </TabsContent>

          {/* VISUAL EFFECTS */}
          <TabsContent value="fx" className="mt-0 space-y-4">
            <div className="space-y-2">
              <Label className="text-[11px] font-medium uppercase tracking-[0.06em] text-[var(--noteloo-text-muted)]">
                Active Effects ({project.scene.effects.length})
              </Label>
              {project.scene.effects.length > 0 && (
                <div className="divide-y divide-[rgb(var(--noteloo-border-rgb)/0.55)] overflow-hidden rounded-lg border border-[rgb(var(--noteloo-border-rgb)/0.7)] bg-[var(--noteloo-background)]">
                  {project.scene.effects.map((fx) => (
                    <div
                      key={fx.id}
                      onClick={() => setSelection({ kind: 'effect', id: fx.id })}
                      className="flex cursor-pointer items-center justify-between px-2.5 py-2 transition-colors hover:bg-[rgb(var(--noteloo-panel-rgb)/0.45)]"
                    >
                      <div className="flex min-w-0 items-center gap-2">
                        <input
                          type="checkbox"
                          aria-label={`Toggle ${fx.name}`}
                          checked={fx.enabled}
                          onClick={(e) => e.stopPropagation()}
                          onChange={() => toggleEffect(fx.id)}
                          className="accent-[var(--noteloo-primary)]"
                        />
                        <span className="truncate text-xs font-medium text-[var(--noteloo-text-primary)]">
                          {fx.name}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          removeEffect(fx.id);
                        }}
                        className="rounded p-1 text-[var(--noteloo-text-muted)] transition-colors hover:bg-[rgb(var(--noteloo-error-rgb)/0.12)] hover:text-[var(--noteloo-error)]"
                        aria-label={`Remove ${fx.name}`}
                      >
                        <Trash2 aria-hidden="true" className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="space-y-2 border-t border-[rgb(var(--noteloo-border-rgb)/0.6)] pt-3.5">
              <Label className="text-[11px] font-medium uppercase tracking-[0.06em] text-[var(--noteloo-text-muted)]">
                Add Effect
              </Label>
              <div className="grid gap-1.5">
                {EFFECT_CATALOG.map((meta) => (
                  <Button
                    key={meta.id}
                    size="sm"
                    variant="secondary"
                    className="noteloo-studio-press h-8 justify-between border-[rgb(var(--noteloo-border-rgb)/0.75)] bg-[var(--noteloo-background)] px-3 text-xs text-[var(--noteloo-text-secondary)] hover:bg-[var(--noteloo-panel)] hover:text-[var(--noteloo-text-primary)]"
                    onClick={() => addEffect(meta.id)}
                  >
                    <span>{meta.name}</span>
                    <Plus aria-hidden="true" className="h-3.5 w-3.5 text-[var(--noteloo-text-muted)]" />
                  </Button>
                ))}
              </div>
            </div>
          </TabsContent>

          {/* PRESETS */}
          <TabsContent value="presets" className="mt-0 space-y-2.5">
            <Label className="text-[11px] font-medium uppercase tracking-[0.06em] text-[var(--noteloo-text-muted)]">
              Visualizer Presets
            </Label>
            <div className="divide-y divide-[rgb(var(--noteloo-border-rgb)/0.55)] overflow-hidden rounded-lg border border-[rgb(var(--noteloo-border-rgb)/0.7)] bg-[var(--noteloo-background)]">
              {(presetsQuery.data ?? BUILTIN_PRESETS).map((preset) => (
                <div key={preset.id} className="space-y-2 p-3">
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="truncate text-xs font-medium text-[var(--noteloo-text-primary)]">
                      {preset.name}
                    </span>
                    <span className="shrink-0 text-[10px] uppercase tracking-[0.06em] text-[var(--noteloo-text-muted)]">
                      {preset.category}
                    </span>
                  </div>
                  <p className="text-[11.5px] leading-snug text-[var(--noteloo-text-secondary)]">
                    {preset.description}
                  </p>
                  <Button
                    size="sm"
                    variant="secondary"
                    className="noteloo-studio-press h-7 w-full border-[rgb(var(--noteloo-border-rgb)/0.8)] bg-[var(--noteloo-elevated)] text-[11.5px] hover:bg-[var(--noteloo-panel)]"
                    onClick={() => {
                      applyFullScene(preset.scene);
                      notifyToast(`Applied ${preset.name}`, { variant: 'success' });
                    }}
                  >
                    Apply Look
                  </Button>
                </div>
              ))}
            </div>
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
