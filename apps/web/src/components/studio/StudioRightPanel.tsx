import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useStudioStore } from '@noteloo/editor-core';
import {
  isAutoSustainHoldActive,
  resolveKeyBorderRadii,
  type AudioEngineConfig,
  type EffectDirection,
  type PianoKeyFinish,
  type StudioSelection,
  type SustainMode,
} from '@noteloo/shared';
import {
  Button,
  ScrollArea,
  SelectItem,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
  cn,
} from '@noteloo/ui';
import { Camera, Globe, Layers, Piano, RotateCcw, Sun } from 'lucide-react';
import { usePlatformTheme } from '../../lib/themeProvider.js';
import { Background2DControls } from './Background2DControls.js';
import {
  ColorRow,
  ColorTile,
  InspectorSection,
  SelectRow,
  SliderRow,
  SubTabBar,
  SwitchRow,
} from './InspectorControls.js';

type PianoSubTab = 'body' | 'press' | 'sound';
type NotesSubTab = 'colors' | 'borders' | 'motion';
type EnvSubTab = 'stage' | 'backdrop2d';
type EffectSubTab = 'look' | 'motion';

const TAB_ITEMS: {
  kind: Exclude<StudioSelection['kind'], 'effect'>;
  label: string;
  tooltip: string;
  icon: React.ComponentType<{ className?: string }>;
}[] = [
  {
    kind: 'piano',
    label: 'Piano',
    tooltip: 'Piano — Key colors, 2D/3D feel, pressed-key glow, and instrument sound.',
    icon: Piano,
  },
  {
    kind: 'notes',
    label: 'Notes',
    tooltip: 'Notes — Falling note colors, borders, rounded corners, width, and speed.',
    icon: Layers,
  },
  {
    kind: 'camera',
    label: 'Cam',
    tooltip: 'Camera — Switch 3D/2D view, adjust lens zoom, and toggle auto-orbit.',
    icon: Camera,
  },
  {
    kind: 'lighting',
    label: 'Light',
    tooltip: 'Lighting — Stage brightness, spotlights, shadows, and depth fog.',
    icon: Sun,
  },
  {
    kind: 'environment',
    label: 'Env',
    tooltip: 'Environment — 3D sky, stars, aurora, stage floor, and 2D backdrop image.',
    icon: Globe,
  },
];

function PanelHeader({
  title,
  description,
  badge,
}: {
  title: string;
  description: string;
  badge?: string;
}): React.JSX.Element {
  return (
    <div className="space-y-0.5">
      <div className="flex items-center justify-between gap-2">
        <h3 className="font-display text-sm font-semibold text-[#F4F4F5]">{title}</h3>
        {badge && (
          <span className="shrink-0 rounded bg-[#23232D] px-1.5 py-0.5 text-[10px] font-medium text-[#22D3EE]">
            {badge}
          </span>
        )}
      </div>
      <p className="text-[11px] leading-snug text-[#A1A1AA]">{description}</p>
    </div>
  );
}

export function StudioRightPanel(): React.JSX.Element {
  const { colors: themeColors } = usePlatformTheme();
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

  const is2D = project?.scene.camera.projection === '2d';

  const [pianoSubTab, setPianoSubTab] = useState<PianoSubTab>('body');
  const [notesSubTab, setNotesSubTab] = useState<NotesSubTab>('colors');
  const [envSubTab, setEnvSubTab] = useState<EnvSubTab>(is2D ? 'backdrop2d' : 'stage');
  const [effectSubTab, setEffectSubTab] = useState<EffectSubTab>('look');
  const [open2DKeys, setOpen2DKeys] = useState<boolean>(Boolean(is2D));
  const [open3DSurface, setOpen3DSurface] = useState<boolean>(!is2D);

  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const scrollViewportRef = useRef<HTMLDivElement>(null);

  const activeEffectId = selection.kind === 'effect' ? selection.id : null;

  useEffect(() => {
    setEnvSubTab(is2D ? 'backdrop2d' : 'stage');
    setOpen2DKeys(Boolean(is2D));
    setOpen3DSurface(!is2D);
  }, [is2D]);

  useLayoutEffect(() => {
    if (scrollViewportRef.current) {
      scrollViewportRef.current.scrollTop = 0;
    }
  }, [selection.kind, activeEffectId, pianoSubTab, notesSubTab, envSubTab, effectSubTab]);

  if (!project) return <div />;

  const { scene } = project;
  const activeEffect =
    selection.kind === 'effect'
      ? scene.effects.find((fx) => fx.id === selection.id)
      : undefined;

  const handleMainTabKeyDown = (e: React.KeyboardEvent, idx: number) => {
    let targetIdx: number | null = null;
    if (e.key === 'ArrowRight') targetIdx = (idx + 1) % TAB_ITEMS.length;
    else if (e.key === 'ArrowLeft') targetIdx = (idx - 1 + TAB_ITEMS.length) % TAB_ITEMS.length;
    else if (e.key === 'Home') targetIdx = 0;
    else if (e.key === 'End') targetIdx = TAB_ITEMS.length - 1;

    if (targetIdx !== null) {
      e.preventDefault();
      const target = TAB_ITEMS[targetIdx];
      if (target) {
        setSelection({ kind: target.kind });
        tabRefs.current[targetIdx]?.focus();
      }
    }
  };

  return (
    <TooltipProvider delayDuration={180} skipDelayDuration={300}>
      <aside
        aria-label="Scene Properties Inspector"
        className="flex h-full w-80 shrink-0 flex-col border-l border-[#292933] bg-[#121216] noteloo-interactive"
      >
        {/* Top 5-Tab Bar */}
        <div className="border-b border-[#292933] px-2.5 py-2">
          <div
            role="tablist"
            aria-label="Inspector categories"
            className="grid grid-cols-5 gap-1 rounded-lg border border-[#262631] bg-[#0B0B0F] p-1"
          >
            {TAB_ITEMS.map((t, idx) => {
              const Icon = t.icon;
              const isSelected = selection.kind === t.kind;
              return (
                <Tooltip key={t.kind}>
                  <TooltipTrigger asChild>
                    <button
                      ref={(el) => {
                        tabRefs.current[idx] = el;
                      }}
                      type="button"
                      role="tab"
                      aria-selected={isSelected}
                      tabIndex={
                        isSelected || (selection.kind === 'effect' && idx === 0) ? 0 : -1
                      }
                      onClick={() => setSelection({ kind: t.kind })}
                      onKeyDown={(e) => handleMainTabKeyDown(e, idx)}
                      className={cn(
                        'flex flex-col items-center justify-center gap-0.5 rounded-md px-1 py-1.5 text-[10px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#8B5CF6]',
                        isSelected
                          ? 'bg-[#8B5CF6] text-white shadow-sm'
                          : 'text-[#A1A1AA] hover:bg-[#1C1C24] hover:text-[#F4F4F5]',
                      )}
                    >
                      <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{t.label}</span>
                    </button>
                  </TooltipTrigger>
                  <TooltipContent
                    side="bottom"
                    className="max-w-[220px] whitespace-normal text-[11px] leading-relaxed"
                  >
                    {t.tooltip}
                  </TooltipContent>
                </Tooltip>
              );
            })}
          </div>
        </div>

        <ScrollArea viewportRef={scrollViewportRef} className="flex-1" viewportClassName="px-3 py-3">
          <div className="space-y-3">
            {/* ==================== PIANO TAB ==================== */}
            {selection.kind === 'piano' && (
              <>
                <PanelHeader
                  title="Piano & Sound"
                  description="Customize key colors, 2D/3D feel, press glow, and audio playback."
                  badge={is2D ? '2D View' : '3D View'}
                />

                <SubTabBar
                  ariaLabel="Piano settings sections"
                  value={pianoSubTab}
                  onChange={setPianoSubTab}
                  options={[
                    { value: 'body', label: 'Keys & Body' },
                    { value: 'press', label: 'Key Press' },
                    { value: 'sound', label: 'Sound' },
                  ]}
                />

                {pianoSubTab === 'body' && (
                  <div className="space-y-2.5">
                    <InspectorSection title="Key & Body Colors">
                      <div className="grid grid-cols-2 gap-2">
                        <ColorTile
                          label="White Keys"
                          tooltip="Sets the resting color of all natural white piano keys."
                          value={scene.piano.whiteKeyColor}
                          onChange={(v) => updatePiano({ whiteKeyColor: v })}
                        />
                        <ColorTile
                          label="Black Keys"
                          tooltip="Sets the resting color of all sharp/flat black piano keys."
                          value={scene.piano.blackKeyColor}
                          onChange={(v) => updatePiano({ blackKeyColor: v })}
                        />
                      </div>
                      <ColorRow
                        label="Chassis Color"
                        badge="3D"
                        tooltip="Sets the color of the outer piano frame and cabinet in 3D view."
                        value={scene.piano.bodyColor}
                        onChange={(v) => updatePiano({ bodyColor: v })}
                      />
                    </InspectorSection>

                    <InspectorSection
                      title="2D Keyboard"
                      badge="2D"
                      collapsible
                      open={open2DKeys}
                      onOpenChange={setOpen2DKeys}
                      summary={`${scene.piano.keyCount2D ?? 88} Keys · ${(scene.piano.keyHeight2D ?? 1).toFixed(2)}x`}
                    >
                      <SelectRow
                        label="2D Key Layout"
                        tooltip="Chooses how many keys stretch across the screen in 2D flat mode."
                        value={String(scene.piano.keyCount2D ?? 88)}
                        onValueChange={(v) => updatePiano({ keyCount2D: Number(v) as 88 | 61 })}
                      >
                        <SelectItem value="88">88 Keys (Full A0–C8)</SelectItem>
                        <SelectItem value="61">61 Keys (Compact C2–C7)</SelectItem>
                      </SelectRow>
                      <SliderRow
                        label="2D Key Height"
                        tooltip="Makes the 2D piano keyboard taller or shorter at the bottom of the canvas."
                        value={scene.piano.keyHeight2D ?? 1}
                        min={0.4}
                        max={2.5}
                        step={0.05}
                        suffix="x"
                        onChange={(v) => updatePiano({ keyHeight2D: v })}
                      />
                    </InspectorSection>

                    <InspectorSection
                      title="3D Surface & Feel"
                      badge="3D"
                      collapsible
                      open={open3DSurface}
                      onOpenChange={setOpen3DSurface}
                      summary={`${(scene.piano.keyFinish ?? 'matte') === 'shiny' ? 'Shiny' : 'Matte'} · Depth ${scene.piano.keyTravelDepth.toFixed(2)}`}
                    >
                      <SelectRow
                        label="Key Finish"
                        tooltip="Switches 3D keys between a soft Matte surface and a glossy, reflective Shiny finish."
                        value={scene.piano.keyFinish ?? 'matte'}
                        onValueChange={(v) => updatePiano({ keyFinish: v as PianoKeyFinish })}
                      >
                        <SelectItem value="matte">Matte (Soft)</SelectItem>
                        <SelectItem value="shiny">Shiny (Glossy)</SelectItem>
                      </SelectRow>
                      <SliderRow
                        label="Key Travel Depth"
                        tooltip="Controls how far downward each 3D key dips when a note is played."
                        value={scene.piano.keyTravelDepth}
                        min={0.05}
                        max={0.32}
                        step={0.01}
                        onChange={(v) => updatePiano({ keyTravelDepth: v })}
                      />
                      <SliderRow
                        label="Surface Roughness"
                        tooltip="Roughness of the 3D piano body: lower values look glossy and polished, higher values scatter light softly."
                        value={scene.piano.roughness}
                        min={0.05}
                        max={1}
                        step={0.05}
                        onChange={(v) => updatePiano({ roughness: v })}
                      />
                      <SliderRow
                        label="Metalness"
                        tooltip="Blends the 3D piano body between painted/wood surfaces (0) and metallic sheen (1)."
                        value={scene.piano.metalness}
                        min={0}
                        max={1}
                        step={0.05}
                        onChange={(v) => updatePiano({ metalness: v })}
                      />
                    </InspectorSection>
                  </div>
                )}

                {pianoSubTab === 'press' && (
                  <div className="space-y-2.5">
                    <InspectorSection title="Highlight Behavior">
                      <SwitchRow
                        label="Highlight Pressed Keys"
                        tooltip="Lights up or tints each key while its note is actively playing."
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
                      <SelectRow
                        label="Pressed Key Color Mode"
                        ariaLabel="Pressed Key Color & Opacity Mode"
                        tooltip="Choose whether pressed keys match Left/Right Hand colors or use separate colors for White/Black keys."
                        value={scene.piano.pressedKeyColorMode ?? 'hand'}
                        onValueChange={(v) => {
                          const mode = v as 'hand' | 'key-type';
                          if (mode === 'key-type') {
                            updatePiano({
                              pressedKeyColorMode: 'key-type',
                              whiteKeyPressedColor:
                                scene.piano.whiteKeyPressedColor ??
                                (scene.notes.colorMode === 'solid' &&
                                scene.notes.solidSplitByKeyType
                                  ? (scene.notes.solidWhiteKeyColor ?? scene.notes.solidColor)
                                  : scene.piano.accentGlowColor),
                              blackKeyPressedColor:
                                scene.piano.blackKeyPressedColor ??
                                (scene.notes.colorMode === 'solid' &&
                                scene.notes.solidSplitByKeyType
                                  ? (scene.notes.solidBlackKeyColor ?? scene.notes.solidColor)
                                  : (scene.piano.leftHandAccentGlowColor ??
                                    scene.piano.accentGlowColor)),
                            });
                          } else {
                            updatePiano({ pressedKeyColorMode: 'hand' });
                          }
                        }}
                      >
                        <SelectItem value="hand">Left / Right Hand</SelectItem>
                        <SelectItem value="key-type">White / Black Keys</SelectItem>
                      </SelectRow>
                    </InspectorSection>

                    <InspectorSection title="Pressed Colors & Opacity">
                      {(scene.piano.pressedKeyColorMode ?? 'hand') === 'key-type' ? (
                        <>
                          <div className="grid grid-cols-2 gap-2">
                            <ColorTile
                              label="White Pressed"
                              tooltip="Highlight color shown on white keys while pressed."
                              value={
                                scene.piano.whiteKeyPressedColor ?? scene.piano.accentGlowColor
                              }
                              onChange={(v) => updatePiano({ whiteKeyPressedColor: v })}
                            />
                            <ColorTile
                              label="Black Pressed"
                              tooltip="Highlight color shown on black keys while pressed."
                              value={
                                scene.piano.blackKeyPressedColor ??
                                scene.piano.leftHandAccentGlowColor ??
                                scene.piano.accentGlowColor
                              }
                              onChange={(v) => updatePiano({ blackKeyPressedColor: v })}
                            />
                          </div>
                          <SliderRow
                            label="White Key Opacity"
                            tooltip="Strength/opacity of the highlight tint on pressed white keys."
                            value={scene.piano.whiteKeyPressedOpacity ?? 1}
                            min={0}
                            max={1}
                            step={0.05}
                            onChange={(v) => updatePiano({ whiteKeyPressedOpacity: v })}
                          />
                          <SliderRow
                            label="Black Key Opacity"
                            tooltip="Strength/opacity of the highlight tint on pressed black keys."
                            value={scene.piano.blackKeyPressedOpacity ?? 1}
                            min={0}
                            max={1}
                            step={0.05}
                            onChange={(v) => updatePiano({ blackKeyPressedOpacity: v })}
                          />
                        </>
                      ) : (
                        <>
                          <div className="grid grid-cols-2 gap-2">
                            <ColorTile
                              label="Left Hand"
                              tooltip="Highlight color for pressed keys assigned to the left hand."
                              value={scene.piano.leftHandAccentGlowColor ?? '#EF4444'}
                              onChange={(v) =>
                                updatePiano({
                                  leftHandAccentGlowColor: v,
                                  customLeftHandPressedColor: true,
                                })
                              }
                            />
                            <ColorTile
                              label="Right Hand"
                              tooltip="Highlight color for pressed keys assigned to the right hand."
                              value={scene.piano.accentGlowColor}
                              onChange={(v) =>
                                updatePiano({
                                  accentGlowColor: v,
                                  customRightHandPressedColor: true,
                                })
                              }
                            />
                          </div>
                          <SliderRow
                            label="Left Hand Opacity"
                            tooltip="Strength/opacity of the pressed-key highlight for left-hand notes."
                            value={scene.piano.leftHandPressedOpacity ?? 1}
                            min={0}
                            max={1}
                            step={0.05}
                            onChange={(v) => updatePiano({ leftHandPressedOpacity: v })}
                          />
                          <SliderRow
                            label="Right Hand Opacity"
                            tooltip="Strength/opacity of the pressed-key highlight for right-hand notes."
                            value={scene.piano.rightHandPressedOpacity ?? 1}
                            min={0}
                            max={1}
                            step={0.05}
                            onChange={(v) => updatePiano({ rightHandPressedOpacity: v })}
                          />
                          {(scene.piano.customLeftHandPressedColor ||
                            scene.piano.customRightHandPressedColor) && (
                            <div className="flex justify-end">
                              <Tooltip>
                                <TooltipTrigger asChild>
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="ghost"
                                    className="h-6 gap-1 px-2 text-[11px] text-[#A1A1AA] hover:text-[#E4E4E7]"
                                    onClick={() =>
                                      updatePiano({
                                        customLeftHandPressedColor: false,
                                        customRightHandPressedColor: false,
                                      })
                                    }
                                  >
                                    <RotateCcw className="h-3 w-3" />
                                    Sync Pressed Keys with Notes
                                  </Button>
                                </TooltipTrigger>
                                <TooltipContent
                                  side="top"
                                  className="max-w-[220px] whitespace-normal text-[11px]"
                                >
                                  Clears custom pressed-key colors so they automatically follow your
                                  falling note colors.
                                </TooltipContent>
                              </Tooltip>
                            </div>
                          )}
                        </>
                      )}
                    </InspectorSection>

                    <InspectorSection title="3D Light Emission" badge="3D">
                      <SliderRow
                        label="Glow Intensity"
                        tooltip="Controls how brightly pressed keys emit light in 3D view."
                        value={scene.piano.keyGlowIntensity}
                        min={0}
                        max={3}
                        step={0.1}
                        onChange={(v) => updatePiano({ keyGlowIntensity: v })}
                      />
                    </InspectorSection>
                  </div>
                )}

                {pianoSubTab === 'sound' && (
                  <div className="space-y-2.5">
                    <InspectorSection title="Instrument & Tone">
                      <SelectRow
                        label="Audio Instrument Synth"
                        tooltip="Chooses the piano or synthesizer sound engine used during playback and audio export."
                        value={scene.audio.preset}
                        onValueChange={(v) =>
                          updateAudio({ preset: v as AudioEngineConfig['preset'] })
                        }
                      >
                        <SelectItem value="salamander">Salamander</SelectItem>
                        <SelectItem value="reference-grand">Reference Grand Piano</SelectItem>
                        <SelectItem value="rich-grand">Rich Grand Piano</SelectItem>
                        <SelectItem value="concert-grand">Concert Grand Piano</SelectItem>
                        <SelectItem value="electric-rhodes">Electric Rhodes</SelectItem>
                        <SelectItem value="aurora-synth">Aurora Synth</SelectItem>
                        <SelectItem value="soft-felt">Soft Felt Piano</SelectItem>
                      </SelectRow>
                      <SliderRow
                        label="Master Volume"
                        tooltip="Overall playback volume (1.0 is standard level; higher values boost loudness)."
                        value={scene.audio.masterVolume}
                        min={0}
                        max={2}
                        step={0.05}
                        onChange={(v) => updateAudio({ masterVolume: v })}
                      />
                      <SliderRow
                        label="Stage Reverb"
                        tooltip="Adds concert-hall echo and spacious room ambience around the piano sound."
                        value={scene.audio.reverbWet}
                        min={0}
                        max={1}
                        step={0.05}
                        onChange={(v) => updateAudio({ reverbWet: v })}
                      />
                      <SliderRow
                        label="Acoustic Release"
                        tooltip="Release time (in seconds): how long a note keeps ringing after a key is let go before fading out."
                        value={scene.audio.noteRelease ?? 0.38}
                        min={0.05}
                        max={2.5}
                        step={0.05}
                        suffix="s"
                        onChange={(v) => updateAudio({ noteRelease: v })}
                      />
                    </InspectorSection>

                    <InspectorSection title="Damper & Sustain">
                      <SelectRow
                        label="Sustain Pedal"
                        tooltip="Auto blends smart phrasing with MIDI pedal data; MIDI CC 64 Only follows your MIDI file's pedal events strictly; Always Sustained holds every note; Off disables sustain."
                        value={scene.audio.sustainMode ?? 'auto'}
                        onValueChange={(v) => updateAudio({ sustainMode: v as SustainMode })}
                      >
                        <SelectItem value="auto">Auto (Smart Pedal)</SelectItem>
                        <SelectItem value="midi">MIDI CC 64 Only</SelectItem>
                        <SelectItem value="always">Always Sustained</SelectItem>
                        <SelectItem value="off">Off</SelectItem>
                      </SelectRow>
                      {isAutoSustainHoldActive(scene.audio.sustainMode, project.midi) && (
                        <SliderRow
                          label="Sustain Hold"
                          tooltip="Extra hold duration added to notes when using Always Sustained, or Auto on MIDI files without CC 64 pedal data."
                          value={Math.round((scene.audio.sustainAmount ?? 0.65) * 100)}
                          min={0}
                          max={100}
                          step={5}
                          suffix="%"
                          onChange={(v) => updateAudio({ sustainAmount: v / 100 })}
                        />
                      )}
                    </InspectorSection>
                  </div>
                )}
              </>
            )}

            {/* ==================== NOTES TAB ==================== */}
            {selection.kind === 'notes' && (
              <>
                <PanelHeader
                  title="Falling Notes"
                  description="Style note colors, inner fill, borders, width, and fall speed."
                />

                <SubTabBar
                  ariaLabel="Falling notes sections"
                  value={notesSubTab}
                  onChange={setNotesSubTab}
                  options={[
                    { value: 'colors', label: 'Colors' },
                    { value: 'borders', label: 'Borders' },
                    { value: 'motion', label: 'Motion' },
                  ]}
                />

                {notesSubTab === 'colors' && (
                  <div className="space-y-2.5">
                    <InspectorSection title="Note Color Rule">
                      <SelectRow
                        label="Coloring Mode"
                        tooltip="Choose how notes are colored: Left/Right Hand, one Single Color, Per-Track MIDI colors, low-to-high Pitch Gradient, or Aurora Harmonic."
                        value={scene.notes.colorMode}
                        onValueChange={(v) =>
                          updateNotes({ colorMode: v as typeof scene.notes.colorMode })
                        }
                      >
                        <SelectItem value="hand">Left / Right Hand</SelectItem>
                        <SelectItem value="solid">Single Color</SelectItem>
                        <SelectItem value="track">Per-Track Colors</SelectItem>
                        <SelectItem value="pitch-gradient">Pitch Gradient</SelectItem>
                        <SelectItem value="aurora">Aurora Harmonic</SelectItem>
                      </SelectRow>

                      {scene.notes.colorMode === 'solid' && (
                        <>
                          <SwitchRow
                            label="Separate White / Black Keys"
                            tooltip="Use two separate colors for notes landing on white keys versus black keys."
                            checked={Boolean(scene.notes.solidSplitByKeyType)}
                            onCheckedChange={(v) =>
                              updateNotes(
                                v
                                  ? {
                                      solidSplitByKeyType: true,
                                      solidWhiteKeyColor:
                                        scene.notes.solidWhiteKeyColor ??
                                        scene.notes.solidColor ??
                                        themeColors.primary,
                                      solidBlackKeyColor:
                                        scene.notes.solidBlackKeyColor ??
                                        scene.notes.solidColor ??
                                        themeColors.primary,
                                    }
                                  : { solidSplitByKeyType: false },
                              )
                            }
                          />
                          {scene.notes.solidSplitByKeyType ? (
                            <div className="grid grid-cols-2 gap-2">
                              <ColorTile
                                label="White Key"
                                tooltip="Color for falling notes that land on white piano keys."
                                value={
                                  scene.notes.solidWhiteKeyColor ??
                                  scene.notes.solidColor ??
                                  themeColors.primary
                                }
                                onChange={(v) => updateNotes({ solidWhiteKeyColor: v })}
                              />
                              <ColorTile
                                label="Black Key"
                                tooltip="Color for falling notes that land on black piano keys."
                                value={
                                  scene.notes.solidBlackKeyColor ??
                                  scene.notes.solidColor ??
                                  themeColors.primary
                                }
                                onChange={(v) => updateNotes({ solidBlackKeyColor: v })}
                              />
                            </div>
                          ) : (
                            <ColorRow
                              label="Rectangle Color"
                              tooltip="Sets the main color of all falling note bars."
                              value={scene.notes.solidColor ?? themeColors.primary}
                              onChange={(v) => updateNotes({ solidColor: v })}
                            />
                          )}
                        </>
                      )}

                      {(scene.notes.colorMode === 'hand' ||
                        scene.notes.colorMode === 'pitch-gradient') && (
                        <div className="grid grid-cols-2 gap-2">
                          <ColorTile
                            label="Left Hand"
                            tooltip="Color for left-hand notes (or lower pitches in Pitch Gradient mode)."
                            value={scene.notes.leftHandColor}
                            onChange={(v) => updateNotes({ leftHandColor: v })}
                          />
                          <ColorTile
                            label="Right Hand"
                            tooltip="Color for right-hand notes (or higher pitches in Pitch Gradient mode)."
                            value={scene.notes.rightHandColor}
                            onChange={(v) => updateNotes({ rightHandColor: v })}
                          />
                        </div>
                      )}
                    </InspectorSection>

                    <InspectorSection title="Inner Fill">
                      <SelectRow
                        label="Background Fill"
                        tooltip="Choose whether the inside of each falling note matches its note color or uses a custom fill color."
                        value={scene.notes.backgroundMode ?? 'note'}
                        onValueChange={(v) =>
                          updateNotes({ backgroundMode: v as 'note' | 'custom' })
                        }
                      >
                        <SelectItem value="note">Match Note Color</SelectItem>
                        <SelectItem value="custom">Custom Color</SelectItem>
                      </SelectRow>
                      {(scene.notes.backgroundMode ?? 'note') === 'custom' && (
                        <ColorRow
                          label="Background Color"
                          tooltip="Custom fill color inside each falling note's border."
                          value={scene.notes.backgroundColor ?? '#121216'}
                          onChange={(v) => updateNotes({ backgroundColor: v })}
                        />
                      )}
                      <SliderRow
                        label="Background Opacity"
                        tooltip="Controls how solid or see-through the inside of each falling note bar is."
                        value={scene.notes.backgroundOpacity ?? 1}
                        min={0}
                        max={1}
                        step={0.05}
                        onChange={(v) => updateNotes({ backgroundOpacity: v })}
                      />
                    </InspectorSection>
                  </div>
                )}

                {notesSubTab === 'borders' && (
                  <div className="space-y-2.5">
                    {(() => {
                      const keyRadii = resolveKeyBorderRadii(scene.notes);
                      const hasRoundedBorders = keyRadii.white > 0 || keyRadii.black > 0;
                      return (
                        <InspectorSection title="Corner Rounding">
                          <SwitchRow
                            label="Rounded Borders"
                            tooltip="Turns rounded corners on or off for all falling note rectangles at once."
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
                          <SliderRow
                            label="White Key Border Radius"
                            tooltip="Corner roundness (in pixels) for falling notes aligned with white keys."
                            value={keyRadii.white}
                            min={0}
                            max={24}
                            step={0.5}
                            suffix="px"
                            onChange={(v) => updateNotes({ whiteKeyBorderRadius: v })}
                          />
                          <SliderRow
                            label="Black Key Border Radius"
                            tooltip="Corner roundness (in pixels) for falling notes aligned with black keys."
                            value={keyRadii.black}
                            min={0}
                            max={24}
                            step={0.5}
                            suffix="px"
                            onChange={(v) => updateNotes({ blackKeyBorderRadius: v })}
                          />
                        </InspectorSection>
                      );
                    })()}

                    <InspectorSection title="Outline Stroke">
                      <SliderRow
                        label="Border Width"
                        tooltip="Thickness (in pixels) of the outline drawn around each falling note bar."
                        value={scene.notes.borderWidth ?? 1.5}
                        min={0}
                        max={8}
                        step={0.5}
                        suffix="px"
                        onChange={(v) => updateNotes({ borderWidth: v })}
                      />
                      <SelectRow
                        label="Border Color Mode"
                        tooltip="Choose whether note outlines use a single custom color or match each note's own color."
                        value={scene.notes.borderColorMode ?? 'custom'}
                        onValueChange={(v) =>
                          updateNotes({ borderColorMode: v as 'note' | 'custom' })
                        }
                      >
                        <SelectItem value="custom">Custom Color</SelectItem>
                        <SelectItem value="note">Match Note Color</SelectItem>
                      </SelectRow>
                      {(scene.notes.borderColorMode ?? 'custom') === 'custom' && (
                        <ColorRow
                          label="Border Color"
                          tooltip="Sets the outline color drawn around falling note rectangles."
                          value={scene.notes.borderColor ?? '#FFFFFF'}
                          onChange={(v) => updateNotes({ borderColor: v })}
                        />
                      )}
                      <SliderRow
                        label="Border Opacity"
                        tooltip="Controls how subtle or bold the outline around each note appears."
                        value={scene.notes.borderOpacity ?? 0.35}
                        min={0}
                        max={1}
                        step={0.05}
                        onChange={(v) => updateNotes({ borderOpacity: v })}
                      />
                    </InspectorSection>
                  </div>
                )}

                {notesSubTab === 'motion' && (
                  <div className="space-y-2.5">
                    <InspectorSection title="Size, Speed & Glow">
                      <SliderRow
                        label="Rectangle Width"
                        tooltip="Makes falling note bars narrower or wider relative to each piano key."
                        value={scene.notes.noteThickness}
                        min={0.25}
                        max={1.4}
                        step={0.05}
                        suffix="x"
                        onChange={(v) => updateNotes({ noteThickness: v })}
                      />
                      <SliderRow
                        label="Fall Speed"
                        tooltip="How fast notes fall toward the piano keys. Higher values also spread consecutive notes farther apart."
                        value={scene.notes.fallSpeed}
                        min={2}
                        max={15}
                        step={0.5}
                        onChange={(v) => updateNotes({ fallSpeed: v })}
                      />
                      <SliderRow
                        label="Note Glow"
                        tooltip="Adjusts the glowing edge halo around falling note rectangles."
                        value={scene.notes.glowIntensity}
                        min={0}
                        max={3}
                        step={0.1}
                        onChange={(v) => updateNotes({ glowIntensity: v })}
                      />
                    </InspectorSection>

                    <InspectorSection title="MIDI Dynamics & Grid">
                      <SwitchRow
                        label="Velocity Opacity"
                        tooltip="When on, softer-played notes appear more transparent while louder notes stay fully bright."
                        checked={scene.notes.velocityOpacity}
                        onCheckedChange={(v) => updateNotes({ velocityOpacity: v })}
                      />
                      <SwitchRow
                        label="Velocity Width"
                        tooltip="When on, louder-played notes (higher MIDI velocity) render slightly wider than softer notes."
                        checked={scene.notes.velocityWidth}
                        onCheckedChange={(v) => updateNotes({ velocityWidth: v })}
                      />
                      <SwitchRow
                        label="Stage Grid"
                        badge="3D"
                        tooltip="Shows or hides the reference grid across the 3D stage floor."
                        checked={scene.notes.showBeatGrid}
                        onCheckedChange={(v) => updateNotes({ showBeatGrid: v })}
                      />
                    </InspectorSection>
                  </div>
                )}
              </>
            )}

            {/* ==================== CAM TAB ==================== */}
            {selection.kind === 'camera' && (
              <>
                <PanelHeader
                  title="Camera & View"
                  description="Switch between 3D and 2D views, adjust lens zoom, and control auto-orbit."
                />

                <InspectorSection title="View & Lens">
                  <SelectRow
                    label="Projection"
                    tooltip="Perspective 3D adds realistic depth, Orthographic 3D keeps lines parallel without perspective distortion, and 2D Flat Keys Only shows a classic top-down view."
                    value={scene.camera.projection}
                    onValueChange={(v) =>
                      updateCamera({ projection: v as 'perspective' | 'orthographic' | '2d' })
                    }
                  >
                    <SelectItem value="perspective">Perspective 3D</SelectItem>
                    <SelectItem value="orthographic">Orthographic 3D</SelectItem>
                    <SelectItem value="2d">2D Flat Keys Only</SelectItem>
                  </SelectRow>

                  <SliderRow
                    label="Field of View"
                    badge="Perspective"
                    disabled={scene.camera.projection !== 'perspective'}
                    tooltip="Widens or narrows the Perspective 3D lens angle. Smaller values zoom in; larger values show a wider stage."
                    value={scene.camera.fov}
                    min={24}
                    max={85}
                    step={1}
                    suffix="°"
                    onChange={(v) => updateCamera({ fov: v })}
                  />

                  <SliderRow
                    label="Ortho Zoom"
                    badge="Ortho"
                    disabled={scene.camera.projection !== 'orthographic'}
                    tooltip="Controls zoom distance when using Orthographic 3D projection."
                    value={scene.camera.orthoZoom}
                    min={14}
                    max={90}
                    step={1}
                    onChange={(v) => updateCamera({ orthoZoom: v })}
                  />
                </InspectorSection>

                <InspectorSection title="Automatic Motion" badge="3D">
                  <SwitchRow
                    label="Auto Orbit"
                    tooltip="Slowly rotates the 3D camera around the piano automatically during playback."
                    checked={scene.camera.autoOrbit}
                    onCheckedChange={(v) => updateCamera({ autoOrbit: v })}
                  />
                  <SliderRow
                    label="Orbit Speed"
                    disabled={!scene.camera.autoOrbit}
                    tooltip="Controls how fast and in which direction Auto Orbit spins (negative values reverse direction)."
                    value={scene.camera.autoOrbitSpeed}
                    min={-1.5}
                    max={1.5}
                    step={0.05}
                    onChange={(v) => updateCamera({ autoOrbitSpeed: v })}
                  />
                </InspectorSection>
              </>
            )}

            {/* ==================== LIGHT TAB ==================== */}
            {selection.kind === 'lighting' && (
              <>
                <PanelHeader
                  title="Lighting & Atmosphere"
                  description="Adjust 3D stage brightness, spotlights, shadows, and depth fog."
                  badge={is2D ? '3D Only' : undefined}
                />

                {is2D && (
                  <div className="rounded-lg border border-[#292933] bg-[#17171E] px-2.5 py-2 text-[11px] leading-snug text-[#A1A1AA]">
                    2D Flat mode uses unlit colors. Switch Projection in{' '}
                    <button
                      type="button"
                      onClick={() => setSelection({ kind: 'camera' })}
                      className="font-medium text-[#22D3EE] underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#8B5CF6]"
                    >
                      Cam
                    </button>{' '}
                    to 3D to see lighting changes.
                  </div>
                )}

                <InspectorSection title="Overall & Front Spotlight">
                  <SliderRow
                    label="Ambient Intensity"
                    tooltip="Soft overall base light that brightens every part of the 3D scene evenly."
                    value={scene.lighting.ambientIntensity}
                    min={0}
                    max={2}
                    step={0.05}
                    onChange={(v) => updateLighting({ ambientIntensity: v })}
                  />
                  <SliderRow
                    label="Key Light"
                    tooltip="Brightness of the main front spotlight shining onto the piano keys and body."
                    value={scene.lighting.keyLightIntensity}
                    min={0}
                    max={4}
                    step={0.1}
                    onChange={(v) => updateLighting({ keyLightIntensity: v })}
                  />
                  <ColorRow
                    label="Key Color"
                    tooltip="Color tint of the main front Key Light spotlight."
                    value={scene.lighting.keyLightColor}
                    onChange={(v) => updateLighting({ keyLightColor: v })}
                  />
                </InspectorSection>

                <InspectorSection title="Back Edge Highlight">
                  <SliderRow
                    label="Rim Light"
                    tooltip="Brightness of the rear spotlight that creates a glowing outline along the piano edges."
                    value={scene.lighting.rimLightIntensity}
                    min={0}
                    max={4}
                    step={0.1}
                    onChange={(v) => updateLighting({ rimLightIntensity: v })}
                  />
                  <ColorRow
                    label="Rim Color"
                    tooltip="Color tint of the back Rim Light spotlight."
                    value={scene.lighting.rimLightColor}
                    onChange={(v) => updateLighting({ rimLightColor: v })}
                  />
                </InspectorSection>

                <InspectorSection title="Shadows & Depth Fog">
                  <SwitchRow
                    label="Cast Shadows"
                    tooltip="Enables soft real-time shadows cast by the piano keys and body onto the stage."
                    checked={scene.lighting.enableShadows}
                    onCheckedChange={(v) => updateLighting({ enableShadows: v })}
                  />
                  <SwitchRow
                    label="Depth Fog"
                    tooltip="Adds atmospheric haze that gently fades distant parts of the 3D stage into the background."
                    checked={scene.lighting.fogEnabled}
                    onCheckedChange={(v) => updateLighting({ fogEnabled: v })}
                  />
                  <SliderRow
                    label="Fog Density"
                    disabled={!scene.lighting.fogEnabled}
                    tooltip="Controls how thick the Depth Fog atmospheric haze looks."
                    value={scene.lighting.fogDensity}
                    min={0}
                    max={0.08}
                    step={0.002}
                    onChange={(v) => updateLighting({ fogDensity: v })}
                  />
                </InspectorSection>
              </>
            )}

            {/* ==================== ENV TAB ==================== */}
            {selection.kind === 'environment' && (
              <>
                <PanelHeader
                  title="Stage & Environment"
                  description="Customize the 3D sky, aurora, floor, and 2D falling-notes backdrop."
                />

                <SubTabBar
                  ariaLabel="Environment view mode sections"
                  value={envSubTab}
                  onChange={setEnvSubTab}
                  options={[
                    { value: 'stage', label: '3D Stage', badge: !is2D ? 'Active' : undefined },
                    {
                      value: 'backdrop2d',
                      label: '2D Backdrop',
                      badge: is2D ? 'Active' : undefined,
                    },
                  ]}
                />

                {envSubTab === 'stage' && (
                  <div className="space-y-2.5">
                    <InspectorSection title="Sky & Aurora">
                      <ColorRow
                        label="Background Base"
                        tooltip="Sets the deep base sky color behind the 3D piano and aurora."
                        value={scene.environment.backgroundColor}
                        onChange={(v) => updateEnvironment({ backgroundColor: v })}
                      />
                      <div className="grid grid-cols-2 gap-2">
                        <ColorTile
                          label="Primary Aurora"
                          tooltip="Main glowing wave color used in the 3D aurora sky."
                          value={scene.environment.accentColor}
                          onChange={(v) => updateEnvironment({ accentColor: v })}
                        />
                        <ColorTile
                          label="Secondary Aurora"
                          tooltip="Second glowing color blended into the 3D aurora sky."
                          value={scene.environment.secondaryAccentColor}
                          onChange={(v) => updateEnvironment({ secondaryAccentColor: v })}
                        />
                      </div>
                      <SliderRow
                        label="Star Density"
                        tooltip="Controls how many stars appear in the 3D night sky (set to 0 to hide stars)."
                        value={scene.environment.starDensity}
                        min={0}
                        max={2}
                        step={0.1}
                        onChange={(v) => updateEnvironment({ starDensity: v })}
                      />
                      <SliderRow
                        label="Aurora Motion"
                        tooltip="Controls how fast the 3D aurora waves drift and shimmer across the sky."
                        value={scene.environment.auroraSpeed}
                        min={0.1}
                        max={3}
                        step={0.1}
                        onChange={(v) => updateEnvironment({ auroraSpeed: v })}
                      />
                    </InspectorSection>

                    <InspectorSection title="Stage Floor">
                      <SwitchRow
                        label="Reflective Stage"
                        tooltip="Gives the 3D stage floor a glossy, metallic sheen that catches stage light."
                        checked={scene.environment.stageFloorReflective}
                        onCheckedChange={(v) => updateEnvironment({ stageFloorReflective: v })}
                      />
                      <SliderRow
                        label="Floor Opacity"
                        tooltip="Controls how visible or transparent the 3D stage floor surface is beneath the piano."
                        value={scene.environment.floorOpacity}
                        min={0}
                        max={1}
                        step={0.05}
                        onChange={(v) => updateEnvironment({ floorOpacity: v })}
                      />
                    </InspectorSection>
                  </div>
                )}

                {envSubTab === 'backdrop2d' && (
                  <InspectorSection title="2D Falling Notes Background" badge="2D">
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
                  </InspectorSection>
                )}
              </>
            )}

            {/* ==================== EFFECT VIEW ==================== */}
            {selection.kind === 'effect' && activeEffect && (
              <>
                <PanelHeader
                  title={activeEffect.name}
                  description="Fine-tune how this visual effect looks and reacts to played notes."
                  badge="GPU FX"
                />

                <SubTabBar
                  ariaLabel="Effect parameter sections"
                  value={effectSubTab}
                  onChange={setEffectSubTab}
                  options={[
                    { value: 'look', label: 'Look & Color' },
                    { value: 'motion', label: 'Motion & Physics' },
                  ]}
                />

                {effectSubTab === 'look' && (
                  <div className="space-y-2.5">
                    <InspectorSection title="Brightness & Scale">
                      <SliderRow
                        label="Intensity"
                        tooltip="Overall strength and brightness of this visual effect."
                        value={activeEffect.params.intensity}
                        min={0}
                        max={2}
                        step={0.05}
                        onChange={(v) => updateEffectParams(activeEffect.id, { intensity: v })}
                      />
                      <SliderRow
                        label="Opacity"
                        tooltip="Controls how solid or transparent the effect appears."
                        value={activeEffect.params.opacity}
                        min={0}
                        max={1}
                        step={0.05}
                        onChange={(v) => updateEffectParams(activeEffect.id, { opacity: v })}
                      />
                      <SliderRow
                        label="Glow"
                        tooltip="Adjusts the radiant bloom around effect particles and waves."
                        value={activeEffect.params.glow}
                        min={0}
                        max={3}
                        step={0.1}
                        onChange={(v) => updateEffectParams(activeEffect.id, { glow: v })}
                      />
                      <SliderRow
                        label="Size"
                        tooltip="Scales the size of particles, ripples, or beams."
                        value={activeEffect.params.size}
                        min={0.2}
                        max={3}
                        step={0.05}
                        onChange={(v) => updateEffectParams(activeEffect.id, { size: v })}
                      />
                    </InspectorSection>

                    <InspectorSection title="Effect Colors">
                      <div className="grid grid-cols-2 gap-2">
                        <ColorTile
                          label="Primary"
                          tooltip="Main color used by this visual effect."
                          value={activeEffect.params.color}
                          onChange={(v) => updateEffectParams(activeEffect.id, { color: v })}
                        />
                        <ColorTile
                          label="Secondary"
                          tooltip="Accent blend color used by this visual effect."
                          value={activeEffect.params.secondaryColor}
                          onChange={(v) =>
                            updateEffectParams(activeEffect.id, { secondaryColor: v })
                          }
                        />
                      </div>
                    </InspectorSection>
                  </div>
                )}

                {effectSubTab === 'motion' && (
                  <InspectorSection title="Behavior & Timing">
                    <SelectRow
                      label="Direction"
                      tooltip="Sets the movement pattern of emitted particles or trails."
                      value={activeEffect.params.direction}
                      onValueChange={(v) =>
                        updateEffectParams(activeEffect.id, { direction: v as EffectDirection })
                      }
                    >
                      <SelectItem value="up">Upward</SelectItem>
                      <SelectItem value="down">Downward</SelectItem>
                      <SelectItem value="radial">Radial Burst</SelectItem>
                      <SelectItem value="swirl">Spiral Swirl</SelectItem>
                    </SelectRow>
                    <SliderRow
                      label="Speed"
                      tooltip="How quickly the effect moves or animates."
                      value={activeEffect.params.speed}
                      min={0.1}
                      max={4}
                      step={0.1}
                      suffix="x"
                      onChange={(v) => updateEffectParams(activeEffect.id, { speed: v })}
                    />
                    <SliderRow
                      label="Particle Density"
                      tooltip="How many particles or elements spawn per note."
                      value={activeEffect.params.particleDensity}
                      min={0.1}
                      max={2}
                      step={0.05}
                      onChange={(v) =>
                        updateEffectParams(activeEffect.id, { particleDensity: v })
                      }
                    />
                    <SliderRow
                      label="Duration"
                      tooltip="How long (in seconds) each burst or trail stays visible after a note hits."
                      value={activeEffect.params.duration}
                      min={0.1}
                      max={5}
                      step={0.1}
                      suffix="s"
                      onChange={(v) => updateEffectParams(activeEffect.id, { duration: v })}
                    />
                    <SliderRow
                      label="Velocity Sensitivity"
                      tooltip="How strongly harder-played notes (higher MIDI velocity) boost the effect's size and intensity."
                      value={activeEffect.params.velocitySensitivity}
                      min={0}
                      max={1}
                      step={0.05}
                      onChange={(v) =>
                        updateEffectParams(activeEffect.id, { velocitySensitivity: v })
                      }
                    />
                  </InspectorSection>
                )}
              </>
            )}
          </div>
        </ScrollArea>
      </aside>
    </TooltipProvider>
  );
}
