import React from 'react';
import { useStudioStore } from '@noteloo/editor-core';
import {
  resolveKeyBorderRadii,
  type AudioEngineConfig,
  type EffectDirection,
  type PianoKeyFinish,
  type StudioSelection,
  type SustainMode,
} from '@noteloo/shared';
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
  Switch,
} from '@noteloo/ui';
import { Background2DControls } from './Background2DControls.js';

function SliderRow({
  label,
  value,
  min,
  max,
  step,
  suffix = '',
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  suffix?: string;
  onChange: (v: number) => void;
}): React.JSX.Element {
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between">
        <Label>{label}</Label>
        <span className="font-mono text-[11px] text-[#A1A1AA]">
          {value.toFixed(step < 0.1 ? 2 : 1)}
          {suffix}
        </span>
      </div>
      <Slider
        value={[value]}
        min={min}
        max={max}
        step={step}
        onValueChange={([v]) => v !== undefined && onChange(v)}
      />
    </div>
  );
}

function ColorRow({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (hex: string) => void;
}): React.JSX.Element {
  return (
    <div className="flex items-center justify-between">
      <Label>{label}</Label>
      <div className="flex items-center gap-2">
        <span className="font-mono text-[10px] text-[#A1A1AA]">{value.toUpperCase()}</span>
        <ColorPicker value={value} onChange={onChange} aria-label={label} align="end" />
      </div>
    </div>
  );
}

export function StudioRightPanel(): React.JSX.Element {
  const project = useStudioStore((s) => s.project);
  const selection = useStudioStore((s) => s.selection);
  const viewportSize = useStudioStore((s) => s.viewportSize);
  const setSelection = useStudioStore((s) => s.setSelection);
  const updatePiano = useStudioStore((s) => s.updatePiano);
  const updateNotes = useStudioStore((s) => s.updateNotes);
  const updateCamera = useStudioStore((s) => s.updateCamera);
  const updateLighting = useStudioStore((s) => s.updateLighting);
  const updateEnvironment = useStudioStore((s) => s.updateEnvironment);
  const updateAudio = useStudioStore((s) => s.updateAudio);
  const updateEffectParams = useStudioStore((s) => s.updateEffectParams);

  if (!project) return <div />;

  const { scene } = project;
  const activeEffect =
    selection.kind === 'effect'
      ? scene.effects.find((fx) => fx.id === selection.id)
      : undefined;

  const tabs: { kind: StudioSelection['kind']; label: string }[] = [
    { kind: 'piano', label: 'Piano' },
    { kind: 'notes', label: 'Notes' },
    { kind: 'camera', label: 'Cam' },
    { kind: 'lighting', label: 'Light' },
    { kind: 'environment', label: 'Env' },
  ];

  return (
    <div className="flex h-full w-72 shrink-0 flex-col border-l border-[#292933] bg-[#121216] noteloo-interactive">
      <div className="border-b border-[#292933] px-3 py-2.5">
        <div className="flex flex-wrap gap-1">
          {tabs.map((t) => (
            <Button
              key={t.kind}
              size="sm"
              variant={selection.kind === t.kind ? 'default' : 'ghost'}
              className="h-7 px-2 text-[11px]"
              onClick={() => setSelection({ kind: t.kind })}
            >
              {t.label}
            </Button>
          ))}
        </div>
      </div>

      <ScrollArea className="flex-1 p-4">
        <div className="space-y-5">
          {selection.kind === 'piano' && (
            <>
              <div>
                <h3 className="font-display text-sm font-semibold text-[#E4E4E7]">
                  Piano Properties
                </h3>
                <p className="text-[11px] text-[#A1A1AA]">
                  88-key materials, key travel, and press illumination.
                </p>
              </div>
              <div className="space-y-1.5">
                <Label>2D Key Layout (2D Mode)</Label>
                <Select
                  value={String(scene.piano.keyCount2D ?? 88)}
                  onValueChange={(v) => updatePiano({ keyCount2D: Number(v) as 88 | 61 })}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="88">88 Keys (A0–C8)</SelectItem>
                    <SelectItem value="61">61 Keys (C2–C7)</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <SliderRow
                label="2D Key Height (2D Mode)"
                value={scene.piano.keyHeight2D ?? 1}
                min={0.4}
                max={2.5}
                step={0.05}
                suffix="x"
                onChange={(v) => updatePiano({ keyHeight2D: v })}
              />
              <div className="space-y-1.5">
                <Label>Key Finish</Label>
                <Select
                  value={scene.piano.keyFinish ?? 'matte'}
                  onValueChange={(v) => updatePiano({ keyFinish: v as PianoKeyFinish })}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="matte">Matte</SelectItem>
                    <SelectItem value="shiny">Shiny</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <ColorRow
                label="Chassis Color"
                value={scene.piano.bodyColor}
                onChange={(v) => updatePiano({ bodyColor: v })}
              />
              <ColorRow
                label="White Keys"
                value={scene.piano.whiteKeyColor}
                onChange={(v) => updatePiano({ whiteKeyColor: v })}
              />
              <ColorRow
                label="Black Keys"
                value={scene.piano.blackKeyColor}
                onChange={(v) => updatePiano({ blackKeyColor: v })}
              />
              <div className="flex items-center justify-between">
                <Label>Highlight Pressed Keys</Label>
                <Switch
                  aria-label="Highlight Pressed Keys"
                  checked={
                    scene.camera.projection === '2d'
                      ? (scene.piano.keyPressGlow2D ?? true)
                      : scene.piano.keyPressGlow
                  }
                  onCheckedChange={(v) =>
                    updatePiano(
                      scene.camera.projection === '2d'
                        ? { keyPressGlow2D: v }
                        : { keyPressGlow: v },
                    )
                  }
                />
              </div>
              <div className="space-y-1.5">
                <Label>Pressed Key Color &amp; Opacity</Label>
                <Select
                  value={scene.piano.pressedKeyColorMode ?? 'hand'}
                  onValueChange={(v) => {
                    const mode = v as 'hand' | 'key-type';
                    if (mode === 'key-type') {
                      updatePiano({
                        pressedKeyColorMode: 'key-type',
                        whiteKeyPressedColor:
                          scene.piano.whiteKeyPressedColor ??
                          (scene.notes.colorMode === 'solid' && scene.notes.solidSplitByKeyType
                            ? (scene.notes.solidWhiteKeyColor ?? scene.notes.solidColor)
                            : scene.piano.accentGlowColor),
                        blackKeyPressedColor:
                          scene.piano.blackKeyPressedColor ??
                          (scene.notes.colorMode === 'solid' && scene.notes.solidSplitByKeyType
                            ? (scene.notes.solidBlackKeyColor ?? scene.notes.solidColor)
                            : (scene.piano.leftHandAccentGlowColor ?? scene.piano.accentGlowColor)),
                      });
                    } else {
                      updatePiano({ pressedKeyColorMode: 'hand' });
                    }
                  }}
                >
                  <SelectTrigger aria-label="Pressed Key Color & Opacity Mode">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="hand">Left / Right Hand</SelectItem>
                    <SelectItem value="key-type">White / Black Keys</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              {(scene.piano.pressedKeyColorMode ?? 'hand') === 'key-type' ? (
                <>
                  <ColorRow
                    label="White Pressed Keys"
                    value={scene.piano.whiteKeyPressedColor ?? scene.piano.accentGlowColor}
                    onChange={(v) => updatePiano({ whiteKeyPressedColor: v })}
                  />
                  <SliderRow
                    label="White Key Opacity"
                    value={scene.piano.whiteKeyPressedOpacity ?? 1}
                    min={0}
                    max={1}
                    step={0.05}
                    onChange={(v) => updatePiano({ whiteKeyPressedOpacity: v })}
                  />
                  <ColorRow
                    label="Black Pressed Keys"
                    value={
                      scene.piano.blackKeyPressedColor ??
                      scene.piano.leftHandAccentGlowColor ??
                      scene.piano.accentGlowColor
                    }
                    onChange={(v) => updatePiano({ blackKeyPressedColor: v })}
                  />
                  <SliderRow
                    label="Black Key Opacity"
                    value={scene.piano.blackKeyPressedOpacity ?? 1}
                    min={0}
                    max={1}
                    step={0.05}
                    onChange={(v) => updatePiano({ blackKeyPressedOpacity: v })}
                  />
                </>
              ) : (
                <>
                  <ColorRow
                    label="Left Hand Pressed Keys"
                    value={scene.piano.leftHandAccentGlowColor ?? '#EF4444'}
                    onChange={(v) =>
                      updatePiano({
                        leftHandAccentGlowColor: v,
                        customLeftHandPressedColor: true,
                      })
                    }
                  />
                  <SliderRow
                    label="Left Hand Opacity"
                    value={scene.piano.leftHandPressedOpacity ?? 1}
                    min={0}
                    max={1}
                    step={0.05}
                    onChange={(v) => updatePiano({ leftHandPressedOpacity: v })}
                  />
                  <ColorRow
                    label="Right Hand Pressed Keys"
                    value={scene.piano.accentGlowColor}
                    onChange={(v) =>
                      updatePiano({
                        accentGlowColor: v,
                        customRightHandPressedColor: true,
                      })
                    }
                  />
                  <SliderRow
                    label="Right Hand Opacity"
                    value={scene.piano.rightHandPressedOpacity ?? 1}
                    min={0}
                    max={1}
                    step={0.05}
                    onChange={(v) => updatePiano({ rightHandPressedOpacity: v })}
                  />
                  {(scene.piano.customLeftHandPressedColor ||
                    scene.piano.customRightHandPressedColor) && (
                    <div className="flex justify-end">
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="h-6 px-2 text-[11px] text-[#A1A1AA] hover:text-[#E4E4E7]"
                        onClick={() =>
                          updatePiano({
                            customLeftHandPressedColor: false,
                            customRightHandPressedColor: false,
                          })
                        }
                      >
                        Sync Pressed Keys with Notes
                      </Button>
                    </div>
                  )}
                </>
              )}
              <SliderRow
                label="Glow Intensity"
                value={scene.piano.keyGlowIntensity}
                min={0}
                max={3}
                step={0.1}
                onChange={(v) => updatePiano({ keyGlowIntensity: v })}
              />
              <SliderRow
                label="Key Travel Depth"
                value={scene.piano.keyTravelDepth}
                min={0.05}
                max={0.32}
                step={0.01}
                onChange={(v) => updatePiano({ keyTravelDepth: v })}
              />
              <SliderRow
                label="Surface Roughness"
                value={scene.piano.roughness}
                min={0.05}
                max={1}
                step={0.05}
                onChange={(v) => updatePiano({ roughness: v })}
              />
              <SliderRow
                label="Metalness"
                value={scene.piano.metalness}
                min={0}
                max={1}
                step={0.05}
                onChange={(v) => updatePiano({ metalness: v })}
              />
              <div className="pt-2 border-t border-[#292933] space-y-3">
                <Label>Audio Instrument Synth</Label>
                <Select
                  value={scene.audio.preset}
                  onValueChange={(v) =>
                    updateAudio({ preset: v as AudioEngineConfig['preset'] })
                  }
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="salamander">Salamander</SelectItem>
                    <SelectItem value="reference-grand">Reference Grand Piano</SelectItem>
                    <SelectItem value="rich-grand">Rich Grand Piano</SelectItem>
                    <SelectItem value="concert-grand">Concert Grand Piano</SelectItem>
                    <SelectItem value="electric-rhodes">Electric Rhodes</SelectItem>
                    <SelectItem value="aurora-synth">Aurora Synth</SelectItem>
                    <SelectItem value="soft-felt">Soft Felt Piano</SelectItem>
                  </SelectContent>
                </Select>
                <SliderRow
                  label="Master Volume"
                  value={scene.audio.masterVolume}
                  min={0}
                  max={2}
                  step={0.05}
                  onChange={(v) => updateAudio({ masterVolume: v })}
                />
                <SliderRow
                  label="Stage Reverb"
                  value={scene.audio.reverbWet}
                  min={0}
                  max={1}
                  step={0.05}
                  onChange={(v) => updateAudio({ reverbWet: v })}
                />
                <SliderRow
                  label="Acoustic Release"
                  value={scene.audio.noteRelease ?? 0.38}
                  min={0.05}
                  max={2.5}
                  step={0.05}
                  suffix="s"
                  onChange={(v) => updateAudio({ noteRelease: v })}
                />
                <div className="space-y-1.5">
                  <Label>Sustain Pedal</Label>
                  <Select
                    value={scene.audio.sustainMode ?? 'auto'}
                    onValueChange={(v) => updateAudio({ sustainMode: v as SustainMode })}
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="auto">Auto (Smart Pedal)</SelectItem>
                      <SelectItem value="midi">MIDI CC 64 Only</SelectItem>
                      <SelectItem value="always">Always Sustained</SelectItem>
                      <SelectItem value="off">Off</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                {(scene.audio.sustainMode ?? 'auto') !== 'off' && (
                  <SliderRow
                    label="Sustain Hold"
                    value={Math.round((scene.audio.sustainAmount ?? 0.65) * 100)}
                    min={0}
                    max={100}
                    step={5}
                    suffix="%"
                    onChange={(v) => updateAudio({ sustainAmount: v / 100 })}
                  />
                )}
              </div>
            </>
          )}

          {selection.kind === 'notes' && (
            <>
              <div>
                <h3 className="font-display text-sm font-semibold text-[#E4E4E7]">
                  Falling Note Rectangles
                </h3>
                <p className="text-[11px] text-[#A1A1AA]">
                  Customize rectangle colors, background, borders, width, and fall speed.
                </p>
              </div>

              <div className="space-y-3">
                <div className="space-y-1.5">
                  <Label>Coloring Mode</Label>
                  <Select
                    value={scene.notes.colorMode}
                    onValueChange={(v) =>
                      updateNotes({ colorMode: v as typeof scene.notes.colorMode })
                    }
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="hand">Left / Right Hand</SelectItem>
                      <SelectItem value="solid">Single Color</SelectItem>
                      <SelectItem value="track">Per-Track Colors</SelectItem>
                      <SelectItem value="pitch-gradient">Pitch Gradient</SelectItem>
                      <SelectItem value="aurora">Aurora Harmonic</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                {scene.notes.colorMode === 'solid' && (
                  <>
                    <div className="flex items-center justify-between">
                      <Label>Separate White / Black Keys</Label>
                      <Switch
                        aria-label="Separate White / Black Keys"
                        checked={Boolean(scene.notes.solidSplitByKeyType)}
                        onCheckedChange={(v) =>
                          updateNotes(
                            v
                              ? {
                                  solidSplitByKeyType: true,
                                  solidWhiteKeyColor:
                                    scene.notes.solidWhiteKeyColor ??
                                    scene.notes.solidColor ??
                                    '#EF4444',
                                  solidBlackKeyColor:
                                    scene.notes.solidBlackKeyColor ??
                                    scene.notes.solidColor ??
                                    '#EF4444',
                                }
                              : { solidSplitByKeyType: false },
                          )
                        }
                      />
                    </div>
                    {scene.notes.solidSplitByKeyType ? (
                      <>
                        <ColorRow
                          label="White Key Color"
                          value={
                            scene.notes.solidWhiteKeyColor ??
                            scene.notes.solidColor ??
                            '#EF4444'
                          }
                          onChange={(v) => updateNotes({ solidWhiteKeyColor: v })}
                        />
                        <ColorRow
                          label="Black Key Color"
                          value={
                            scene.notes.solidBlackKeyColor ??
                            scene.notes.solidColor ??
                            '#EF4444'
                          }
                          onChange={(v) => updateNotes({ solidBlackKeyColor: v })}
                        />
                      </>
                    ) : (
                      <ColorRow
                        label="Rectangle Color"
                        value={scene.notes.solidColor ?? '#EF4444'}
                        onChange={(v) => updateNotes({ solidColor: v })}
                      />
                    )}
                  </>
                )}

                {(scene.notes.colorMode === 'hand' ||
                  scene.notes.colorMode === 'pitch-gradient') && (
                  <>
                    <ColorRow
                      label="Left Hand Color"
                      value={scene.notes.leftHandColor}
                      onChange={(v) => updateNotes({ leftHandColor: v })}
                    />
                    <ColorRow
                      label="Right Hand Color"
                      value={scene.notes.rightHandColor}
                      onChange={(v) => updateNotes({ rightHandColor: v })}
                    />
                  </>
                )}
              </div>

              <div className="space-y-3 border-t border-[#292933] pt-3">
                <Label className="text-[11px] uppercase tracking-wider text-[#A1A1AA]">
                  Background
                </Label>
                <div className="space-y-1.5">
                  <Label>Background Fill</Label>
                  <Select
                    value={scene.notes.backgroundMode ?? 'note'}
                    onValueChange={(v) =>
                      updateNotes({ backgroundMode: v as 'note' | 'custom' })
                    }
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="note">Match Note Color</SelectItem>
                      <SelectItem value="custom">Custom Color</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                {(scene.notes.backgroundMode ?? 'note') === 'custom' && (
                  <ColorRow
                    label="Background Color"
                    value={scene.notes.backgroundColor ?? '#121216'}
                    onChange={(v) => updateNotes({ backgroundColor: v })}
                  />
                )}
                <SliderRow
                  label="Background Opacity"
                  value={scene.notes.backgroundOpacity ?? 1}
                  min={0}
                  max={1}
                  step={0.05}
                  onChange={(v) => updateNotes({ backgroundOpacity: v })}
                />
              </div>

              <div className="space-y-3 border-t border-[#292933] pt-3">
                <Label className="text-[11px] uppercase tracking-wider text-[#A1A1AA]">
                  Borders
                </Label>
                {(() => {
                  const keyRadii = resolveKeyBorderRadii(scene.notes);
                  const hasRoundedBorders = keyRadii.white > 0 || keyRadii.black > 0;
                  return (
                    <>
                      <div className="flex items-center justify-between">
                        <Label>Rounded Borders</Label>
                        <Switch
                          checked={hasRoundedBorders}
                          onCheckedChange={(v) =>
                            updateNotes(
                              v
                                ? {
                                    whiteKeyBorderRadius:
                                      keyRadii.white > 0 ? keyRadii.white : 6,
                                    blackKeyBorderRadius:
                                      keyRadii.black > 0 ? keyRadii.black : 6,
                                  }
                                : {
                                    borderRadius: 0,
                                    whiteKeyBorderRadius: 0,
                                    blackKeyBorderRadius: 0,
                                  },
                            )
                          }
                        />
                      </div>
                      <SliderRow
                        label="White Key Border Radius"
                        value={keyRadii.white}
                        min={0}
                        max={24}
                        step={0.5}
                        suffix="px"
                        onChange={(v) => updateNotes({ whiteKeyBorderRadius: v })}
                      />
                      <SliderRow
                        label="Black Key Border Radius"
                        value={keyRadii.black}
                        min={0}
                        max={24}
                        step={0.5}
                        suffix="px"
                        onChange={(v) => updateNotes({ blackKeyBorderRadius: v })}
                      />
                    </>
                  );
                })()}
                <SliderRow
                  label="Border Width"
                  value={scene.notes.borderWidth ?? 1.5}
                  min={0}
                  max={8}
                  step={0.5}
                  suffix="px"
                  onChange={(v) => updateNotes({ borderWidth: v })}
                />
                <div className="space-y-1.5">
                  <Label>Border Color Mode</Label>
                  <Select
                    value={scene.notes.borderColorMode ?? 'custom'}
                    onValueChange={(v) =>
                      updateNotes({ borderColorMode: v as 'note' | 'custom' })
                    }
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="custom">Custom Color</SelectItem>
                      <SelectItem value="note">Match Note Color</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                {(scene.notes.borderColorMode ?? 'custom') === 'custom' && (
                  <ColorRow
                    label="Border Color"
                    value={scene.notes.borderColor ?? '#FFFFFF'}
                    onChange={(v) => updateNotes({ borderColor: v })}
                  />
                )}
                <SliderRow
                  label="Border Opacity"
                  value={scene.notes.borderOpacity ?? 0.35}
                  min={0}
                  max={1}
                  step={0.05}
                  onChange={(v) => updateNotes({ borderOpacity: v })}
                />
              </div>

              <div className="space-y-3 border-t border-[#292933] pt-3">
                <Label className="text-[11px] uppercase tracking-wider text-[#A1A1AA]">
                  Width & Motion
                </Label>
                <SliderRow
                  label="Rectangle Width"
                  value={scene.notes.noteThickness}
                  min={0.25}
                  max={1.4}
                  step={0.05}
                  suffix="x"
                  onChange={(v) => updateNotes({ noteThickness: v })}
                />
                <SliderRow
                  label="Fall Speed"
                  value={scene.notes.fallSpeed}
                  min={2}
                  max={15}
                  step={0.5}
                  onChange={(v) => updateNotes({ fallSpeed: v })}
                />
                <SliderRow
                  label="Note Glow"
                  value={scene.notes.glowIntensity}
                  min={0}
                  max={3}
                  step={0.1}
                  onChange={(v) => updateNotes({ glowIntensity: v })}
                />
                <div className="flex items-center justify-between">
                  <Label>Velocity Opacity</Label>
                  <Switch
                    checked={scene.notes.velocityOpacity}
                    onCheckedChange={(v) => updateNotes({ velocityOpacity: v })}
                  />
                </div>
                <div className="flex items-center justify-between">
                  <Label>Velocity Width</Label>
                  <Switch
                    checked={scene.notes.velocityWidth}
                    onCheckedChange={(v) => updateNotes({ velocityWidth: v })}
                  />
                </div>
                <div className="flex items-center justify-between">
                  <Label>Stage Grid</Label>
                  <Switch
                    checked={scene.notes.showBeatGrid}
                    onCheckedChange={(v) => updateNotes({ showBeatGrid: v })}
                  />
                </div>
              </div>
            </>
          )}

          {selection.kind === 'camera' && (
            <>
              <div>
                <h3 className="font-display text-sm font-semibold text-[#E4E4E7]">
                  Camera Properties
                </h3>
                <p className="text-[11px] text-[#A1A1AA]">
                  Perspective / orthographic lens and orbital motion.
                </p>
              </div>
              <div className="space-y-1.5">
                <Label>Projection</Label>
                <Select
                  value={scene.camera.projection}
                  onValueChange={(v) =>
                    updateCamera({ projection: v as 'perspective' | 'orthographic' | '2d' })
                  }
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="perspective">Perspective 3D</SelectItem>
                    <SelectItem value="orthographic">Orthographic 3D</SelectItem>
                    <SelectItem value="2d">2D Flat Keys Only</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <SliderRow
                label="Field of View"
                value={scene.camera.fov}
                min={24}
                max={85}
                step={1}
                suffix="°"
                onChange={(v) => updateCamera({ fov: v })}
              />
              <SliderRow
                label="Ortho Zoom"
                value={scene.camera.orthoZoom}
                min={14}
                max={90}
                step={1}
                onChange={(v) => updateCamera({ orthoZoom: v })}
              />
              <div className="flex items-center justify-between">
                <Label>Auto Orbit</Label>
                <Switch
                  checked={scene.camera.autoOrbit}
                  onCheckedChange={(v) => updateCamera({ autoOrbit: v })}
                />
              </div>
              <SliderRow
                label="Orbit Speed"
                value={scene.camera.autoOrbitSpeed}
                min={-1.5}
                max={1.5}
                step={0.05}
                onChange={(v) => updateCamera({ autoOrbitSpeed: v })}
              />
            </>
          )}

          {selection.kind === 'lighting' && (
            <>
              <div>
                <h3 className="font-display text-sm font-semibold text-[#E4E4E7]">
                  Lighting & Atmosphere
                </h3>
                <p className="text-[11px] text-[#A1A1AA]">
                  Key/rim spotlights, soft shadows, and exponential depth fog.
                </p>
              </div>
              <SliderRow
                label="Ambient Intensity"
                value={scene.lighting.ambientIntensity}
                min={0}
                max={2}
                step={0.05}
                onChange={(v) => updateLighting({ ambientIntensity: v })}
              />
              <SliderRow
                label="Key Light"
                value={scene.lighting.keyLightIntensity}
                min={0}
                max={4}
                step={0.1}
                onChange={(v) => updateLighting({ keyLightIntensity: v })}
              />
              <ColorRow
                label="Key Color"
                value={scene.lighting.keyLightColor}
                onChange={(v) => updateLighting({ keyLightColor: v })}
              />
              <SliderRow
                label="Rim Light"
                value={scene.lighting.rimLightIntensity}
                min={0}
                max={4}
                step={0.1}
                onChange={(v) => updateLighting({ rimLightIntensity: v })}
              />
              <ColorRow
                label="Rim Color"
                value={scene.lighting.rimLightColor}
                onChange={(v) => updateLighting({ rimLightColor: v })}
              />
              <div className="flex items-center justify-between">
                <Label>Cast Shadows</Label>
                <Switch
                  checked={scene.lighting.enableShadows}
                  onCheckedChange={(v) => updateLighting({ enableShadows: v })}
                />
              </div>
              <div className="flex items-center justify-between">
                <Label>Depth Fog</Label>
                <Switch
                  checked={scene.lighting.fogEnabled}
                  onCheckedChange={(v) => updateLighting({ fogEnabled: v })}
                />
              </div>
              <SliderRow
                label="Fog Density"
                value={scene.lighting.fogDensity}
                min={0}
                max={0.08}
                step={0.002}
                onChange={(v) => updateLighting({ fogDensity: v })}
              />
            </>
          )}

          {selection.kind === 'environment' && (
            <>
              <div>
                <h3 className="font-display text-sm font-semibold text-[#E4E4E7]">
                  Environment Properties
                </h3>
                <p className="text-[11px] text-[#A1A1AA]">
                  Stage colors, 2D falling-notes background, starfield, and floor.
                </p>
              </div>
              {scene.camera.projection === '2d' && (
                <div className="space-y-3 rounded-lg border border-[#292933] bg-[#09090B]/70 p-3">
                  <Label className="text-[11px] uppercase tracking-wider text-[#22D3EE]">
                    2D Falling Notes Background
                  </Label>
                  <Background2DControls
                    backgroundColor={scene.environment.background2DColor ?? '#000000'}
                    backgroundOpacity={scene.environment.background2DOpacity ?? 1}
                    imageUrl={scene.environment.background2DImageUrl ?? null}
                    imageOpacity={scene.environment.background2DImageOpacity ?? 1}
                    imageFit={scene.environment.background2DImageFit ?? 'cover'}
                    viewportWidth={viewportSize.width}
                    viewportHeight={viewportSize.height}
                    keyHeight2D={scene.piano.keyHeight2D ?? 1}
                    exportAspectRatio={project.exportSettings.aspectRatio}
                    onChange={updateEnvironment}
                  />
                </div>
              )}
              <ColorRow
                label="Background Base"
                value={scene.environment.backgroundColor}
                onChange={(v) => updateEnvironment({ backgroundColor: v })}
              />
              <ColorRow
                label="Primary Aurora"
                value={scene.environment.accentColor}
                onChange={(v) => updateEnvironment({ accentColor: v })}
              />
              <ColorRow
                label="Secondary Aurora"
                value={scene.environment.secondaryAccentColor}
                onChange={(v) => updateEnvironment({ secondaryAccentColor: v })}
              />
              <SliderRow
                label="Star Density"
                value={scene.environment.starDensity}
                min={0}
                max={2}
                step={0.1}
                onChange={(v) => updateEnvironment({ starDensity: v })}
              />
              <SliderRow
                label="Aurora Motion"
                value={scene.environment.auroraSpeed}
                min={0.1}
                max={3}
                step={0.1}
                onChange={(v) => updateEnvironment({ auroraSpeed: v })}
              />
              <div className="flex items-center justify-between">
                <Label>Reflective Stage</Label>
                <Switch
                  checked={scene.environment.stageFloorReflective}
                  onCheckedChange={(v) => updateEnvironment({ stageFloorReflective: v })}
                />
              </div>
              <SliderRow
                label="Floor Opacity"
                value={scene.environment.floorOpacity}
                min={0}
                max={1}
                step={0.05}
                onChange={(v) => updateEnvironment({ floorOpacity: v })}
              />
              {scene.camera.projection !== '2d' && (
                <div className="space-y-3 border-t border-[#292933] pt-3">
                  <Label className="text-[11px] uppercase tracking-wider text-[#A1A1AA]">
                    2D Falling Notes Background
                  </Label>
                  <Background2DControls
                    backgroundColor={scene.environment.background2DColor ?? '#000000'}
                    backgroundOpacity={scene.environment.background2DOpacity ?? 1}
                    imageUrl={scene.environment.background2DImageUrl ?? null}
                    imageOpacity={scene.environment.background2DImageOpacity ?? 1}
                    imageFit={scene.environment.background2DImageFit ?? 'cover'}
                    viewportWidth={viewportSize.width}
                    viewportHeight={viewportSize.height}
                    keyHeight2D={scene.piano.keyHeight2D ?? 1}
                    exportAspectRatio={project.exportSettings.aspectRatio}
                    onChange={updateEnvironment}
                  />
                </div>
              )}
            </>
          )}

          {selection.kind === 'effect' && activeEffect && (
            <>
              <div>
                <h3 className="font-display text-sm font-semibold text-[#E4E4E7]">
                  {activeEffect.name}
                </h3>
                <p className="text-[11px] text-[#A1A1AA]">
                  Real-time GPU effect parameter tuning.
                </p>
              </div>
              <SliderRow
                label="Intensity"
                value={activeEffect.params.intensity}
                min={0}
                max={2}
                step={0.05}
                onChange={(v) => updateEffectParams(activeEffect.id, { intensity: v })}
              />
              <SliderRow
                label="Speed"
                value={activeEffect.params.speed}
                min={0.1}
                max={4}
                step={0.1}
                suffix="x"
                onChange={(v) => updateEffectParams(activeEffect.id, { speed: v })}
              />
              <ColorRow
                label="Primary Color"
                value={activeEffect.params.color}
                onChange={(v) => updateEffectParams(activeEffect.id, { color: v })}
              />
              <ColorRow
                label="Secondary Color"
                value={activeEffect.params.secondaryColor}
                onChange={(v) => updateEffectParams(activeEffect.id, { secondaryColor: v })}
              />
              <SliderRow
                label="Particle Density"
                value={activeEffect.params.particleDensity}
                min={0.1}
                max={2}
                step={0.05}
                onChange={(v) => updateEffectParams(activeEffect.id, { particleDensity: v })}
              />
              <SliderRow
                label="Size"
                value={activeEffect.params.size}
                min={0.2}
                max={3}
                step={0.05}
                onChange={(v) => updateEffectParams(activeEffect.id, { size: v })}
              />
              <SliderRow
                label="Opacity"
                value={activeEffect.params.opacity}
                min={0}
                max={1}
                step={0.05}
                onChange={(v) => updateEffectParams(activeEffect.id, { opacity: v })}
              />
              <SliderRow
                label="Glow"
                value={activeEffect.params.glow}
                min={0}
                max={3}
                step={0.1}
                onChange={(v) => updateEffectParams(activeEffect.id, { glow: v })}
              />
              <SliderRow
                label="Duration"
                value={activeEffect.params.duration}
                min={0.1}
                max={5}
                step={0.1}
                suffix="s"
                onChange={(v) => updateEffectParams(activeEffect.id, { duration: v })}
              />
              <div className="space-y-1.5">
                <Label>Direction</Label>
                <Select
                  value={activeEffect.params.direction}
                  onValueChange={(v) =>
                    updateEffectParams(activeEffect.id, { direction: v as EffectDirection })
                  }
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="up">Upward</SelectItem>
                    <SelectItem value="down">Downward</SelectItem>
                    <SelectItem value="radial">Radial Burst</SelectItem>
                    <SelectItem value="swirl">Spiral Swirl</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <SliderRow
                label="Velocity Sensitivity"
                value={activeEffect.params.velocitySensitivity}
                min={0}
                max={1}
                step={0.05}
                onChange={(v) => updateEffectParams(activeEffect.id, { velocitySensitivity: v })}
              />
            </>
          )}
        </div>
      </ScrollArea>
    </div>
  );
}
