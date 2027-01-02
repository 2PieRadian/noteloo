import React, { forwardRef, useImperativeHandle, useRef } from 'react';
import { midiToNoteName } from '@noteloo/midi-engine';
import type { AudioEngineConfig } from '@noteloo/shared';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Slider,
  Switch,
} from '@noteloo/ui';
import { Piano } from 'lucide-react';

const ON_SCREEN_KEYS = Array.from({ length: 17 }, (_, i) => {
  const midi = 60 + i; // C4..E5
  const name = midiToNoteName(midi);
  return { midi, name, isSharp: name.includes('#') };
});

export interface LiveVirtualKeyboardStripHandle {
  setKeyActive: (midi: number, active: boolean) => void;
  clearActiveKeys: () => void;
}

export interface LiveVirtualKeyboardStripProps {
  audioPreset: AudioEngineConfig['preset'];
  onAudioPresetChange: (preset: AudioEngineConfig['preset']) => void;
  noteRelease: number;
  onNoteReleaseChange: (value: number) => void;
  sustainLocked: boolean;
  onSustainLockedChange: (locked: boolean) => void;
  onNoteOn: (midi: number, velocity: number) => void;
  onNoteOff: (midi: number) => void;
}

/**
 * Interactive virtual piano fallback strip + audio controls for Live MIDI.
 * Key press highlight state is toggled directly via `data-active` DOM attributes
 * so continuous playing triggers zero React reconciliation.
 */
export const LiveVirtualKeyboardStrip = React.memo(
  forwardRef<LiveVirtualKeyboardStripHandle, LiveVirtualKeyboardStripProps>(
    function LiveVirtualKeyboardStrip(
      {
        audioPreset,
        onAudioPresetChange,
        noteRelease,
        onNoteReleaseChange,
        sustainLocked,
        onSustainLockedChange,
        onNoteOn,
        onNoteOff,
      },
      ref,
    ) {
      const keyButtonsRef = useRef<Map<number, HTMLButtonElement>>(new Map());
      const pointerHeldRef = useRef<Set<number>>(new Set());

      useImperativeHandle(
        ref,
        () => ({
          setKeyActive(midi: number, active: boolean) {
            const btn = keyButtonsRef.current.get(midi);
            if (!btn) return;
            if (active) {
              btn.setAttribute('data-active', 'true');
            } else {
              btn.removeAttribute('data-active');
            }
          },
          clearActiveKeys() {
            pointerHeldRef.current.clear();
            for (const btn of keyButtonsRef.current.values()) {
              btn.removeAttribute('data-active');
            }
          },
        }),
        [],
      );

      return (
        <div className="border-t border-[#292933] bg-[#121216] px-4 py-3 noteloo-interactive">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-3 text-[11px] text-[#A1A1AA]">
            <span className="inline-flex items-center gap-1.5">
              <Piano className="h-3.5 w-3.5 text-[#8B5CF6]" />
              Interactive Piano Strip — Play with mouse, touch, or QWERTY keys (A–L, Space = Sustain)
            </span>
            <div className="flex flex-wrap items-center gap-3">
              <Select
                value={audioPreset}
                onValueChange={(v) => onAudioPresetChange(v as AudioEngineConfig['preset'])}
              >
                <SelectTrigger aria-label="Piano Sound Preset" className="h-7 w-44 text-[11px]">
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
              <div className="flex items-center gap-2 rounded-lg border border-[#292933] bg-[#09090B] px-2.5 py-1">
                <span className="whitespace-nowrap text-[11px] text-[#A1A1AA]">Release</span>
                <Slider
                  aria-label="Acoustic Release"
                  className="w-20"
                  value={[noteRelease]}
                  min={0.05}
                  max={2.5}
                  step={0.05}
                  onValueChange={([v]) => v !== undefined && onNoteReleaseChange(v)}
                />
                <span className="w-9 font-mono text-[10px] text-[#E4E4E7]">
                  {noteRelease.toFixed(2)}s
                </span>
              </div>
              <div className="flex items-center gap-2 rounded-lg border border-[#292933] bg-[#09090B] px-2.5 py-1">
                <span className="whitespace-nowrap text-[11px] text-[#A1A1AA]">Hold Sustain</span>
                <Switch
                  aria-label="Hold Sustain Pedal"
                  checked={sustainLocked}
                  onCheckedChange={onSustainLockedChange}
                />
              </div>
              <span className="font-mono">Middle C = A (C4)</span>
            </div>
          </div>
          <div className="flex h-16 gap-1 overflow-x-auto">
            {ON_SCREEN_KEYS.map(({ midi, name, isSharp }) => (
              <button
                key={midi}
                ref={(node) => {
                  if (node) {
                    keyButtonsRef.current.set(midi, node);
                  } else {
                    keyButtonsRef.current.delete(midi);
                  }
                }}
                type="button"
                onMouseDown={() => {
                  pointerHeldRef.current.add(midi);
                  onNoteOn(midi, 0.85);
                }}
                onMouseUp={() => {
                  if (pointerHeldRef.current.delete(midi)) {
                    onNoteOff(midi);
                  }
                }}
                onMouseLeave={() => {
                  if (pointerHeldRef.current.delete(midi)) {
                    onNoteOff(midi);
                  }
                }}
                onTouchStart={(e) => {
                  e.preventDefault();
                  pointerHeldRef.current.add(midi);
                  onNoteOn(midi, 0.85);
                }}
                onTouchEnd={(e) => {
                  e.preventDefault();
                  if (pointerHeldRef.current.delete(midi)) {
                    onNoteOff(midi);
                  }
                }}
                onTouchCancel={() => {
                  if (pointerHeldRef.current.delete(midi)) {
                    onNoteOff(midi);
                  }
                }}
                className={`flex flex-1 min-w-[36px] flex-col items-center justify-end rounded-md border pb-1.5 font-mono text-[10px] transition-colors data-[active=true]:border-[#22D3EE] data-[active=true]:bg-[#8B5CF6] data-[active=true]:text-white ${
                  isSharp
                    ? 'border-[#292933] bg-[#09090B] text-[#A1A1AA] hover:bg-[#1C1C23]'
                    : 'border-[#292933] bg-[#1C1C23] text-[#E4E4E7] hover:bg-[#292933]'
                }`}
              >
                {name}
              </button>
            ))}
          </div>
        </div>
      );
    },
  ),
);
