import React, { useMemo } from 'react';
import { get2DPianoKeyLayoutFractions } from '@noteloo/midi-engine';
import type { PianoKeyCount } from '@noteloo/shared';
import { compute2DKeyMetrics } from '@noteloo/visual-engine';
import { cn } from '@noteloo/ui';

export interface TargetKeyCallout {
  midi: number;
  name: string;
  hand: 'left' | 'right';
  matched: boolean;
}

export function PracticeKeyboardOverlay({
  keyCount,
  keyHeight2D,
  showKeyLabels,
  targetKeys,
  wrongPitches,
}: {
  keyCount: PianoKeyCount;
  keyHeight2D: number;
  showKeyLabels: boolean;
  targetKeys: TargetKeyCallout[];
  wrongPitches: number[];
}): React.JSX.Element {
  const layoutFractions = useMemo(() => get2DPianoKeyLayoutFractions(keyCount), [keyCount]);
  const fractionByMidi = useMemo(() => {
    const map = new Map<number, (typeof layoutFractions)[number]>();
    for (const item of layoutFractions) map.set(item.midi, item);
    return map;
  }, [layoutFractions]);

  const { heightWorld } = compute2DKeyMetrics(keyHeight2D);
  const keyHeightPct = (heightWorld / 10) * 100;

  return (
    <div className="pointer-events-none absolute inset-0 z-10 overflow-hidden noteloo-interactive">
      {/* Floating Wait-Mode target key pills directly above the hit line */}
      {targetKeys.map((tk) => {
        const frac = fractionByMidi.get(tk.midi);
        if (!frac) return null;
        return (
          <div
            key={`target-${tk.midi}`}
            className={cn(
              'absolute -translate-x-1/2 rounded-md border px-1.5 py-0.5 font-mono text-[10px] font-bold shadow-lg backdrop-blur-sm transition-transform',
              tk.matched
                ? 'border-[#22C55E] bg-[#22C55E]/90 text-[#052E16]'
                : tk.hand === 'left'
                  ? 'border-[#22D3EE] bg-[#083344]/95 text-[#67E8F9]'
                  : 'border-[#8B5CF6] bg-[#2E1065]/95 text-[#DDD6FE]',
            )}
            style={{
              left: `${(frac.centerFrac * 100).toFixed(4)}%`,
              bottom: `calc(${keyHeightPct.toFixed(3)}% + 8px)`,
            }}
          >
            {tk.name}
          </div>
        );
      })}

      {/* Instant wrong-key callout pills */}
      {wrongPitches.map((midi) => {
        const frac = fractionByMidi.get(midi);
        if (!frac) return null;
        return (
          <div
            key={`wrong-${midi}`}
            className="absolute -translate-x-1/2 rounded-md border border-[#EF4444] bg-[#450A0A]/95 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#FCA5A5] shadow-lg"
            style={{
              left: `${(frac.centerFrac * 100).toFixed(4)}%`,
              bottom: `calc(${keyHeightPct.toFixed(3)}% + 30px)`,
            }}
          >
            {frac.name}
          </div>
        );
      })}

      {/* Octave C-key labels anchored cleanly along the bottom of the 2D white keys */}
      {showKeyLabels &&
        layoutFractions.map((k) => {
          if (k.isBlack || k.midi % 12 !== 0) return null;
          const isMiddleC = k.midi === 60;
          return (
            <span
              key={`lbl-${k.midi}`}
              className={cn(
                'absolute bottom-1 -translate-x-1/2 font-mono text-[9px] font-semibold leading-none tracking-tight',
                isMiddleC
                  ? 'rounded bg-[#8B5CF6]/90 px-1 py-0.5 text-white shadow-sm'
                  : 'text-[#52525B]',
              )}
              style={{
                left: `${(k.centerFrac * 100).toFixed(4)}%`,
              }}
            >
              {k.name}
            </span>
          );
        })}
    </div>
  );
}
