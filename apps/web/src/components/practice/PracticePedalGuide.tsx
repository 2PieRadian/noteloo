import React, { useImperativeHandle, useRef } from 'react';
import {
  evaluatePedalCueAtTime,
  type MidiPedalTimeline,
  type PedalCueState,
} from '@noteloo/midi-engine';
import { compute2DKeyMetrics } from '@noteloo/visual-engine';
import { Badge, cn } from '@noteloo/ui';
import { Check, AlertCircle } from 'lucide-react';

export interface FallingPedalLaneHandle {
  drawFrame: (params: {
    timeline: MidiPedalTimeline;
    songTime: number;
    fallSpeed: number;
    keyHeight2D: number;
    userSustainDown: boolean;
  }) => void;
}

/**
 * Custom crisp pedal icon whose lever tilts visibly when depressed.
 */
export function SustainPedalIcon({
  down,
  className,
}: {
  down: boolean;
  className?: string;
}): React.JSX.Element {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      {/* Pedal base housing */}
      <path d="M4 19h16" />
      <path d="M6 19v-3h4v3" />
      {/* Pivoting pedal arm */}
      <path
        d={down ? 'M10 17.5 L19.5 18.5' : 'M10 17 L19.5 11.5'}
        strokeWidth="2.4"
      />
      <circle cx="19.5" cy={down ? 18.5 : 11.5} r="1.5" fill="currentColor" stroke="none" />
    </svg>
  );
}

/**
 * 60 FPS HiDPI canvas strip overlaid on the left side of the 2D falling-notes area.
 * Scrolls sustain pedal segments at the exact same world-units/sec velocity as the WebGL notes,
 * meeting the 2D piano hit-line at the exact millisecond each pedal press/release occurs.
 */
export const FallingPedalLane = React.forwardRef<
  FallingPedalLaneHandle,
  { visible: boolean; keyHeight2D: number }
>(function FallingPedalLane({ visible, keyHeight2D }, ref) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useImperativeHandle(
    ref,
    () => ({
      drawFrame({ timeline, songTime, fallSpeed, keyHeight2D: kh, userSustainDown }) {
        const canvas = canvasRef.current;
        if (!canvas) return;
        const rect = canvas.getBoundingClientRect();
        const cssW = Math.max(1, Math.round(rect.width));
        const cssH = Math.max(1, Math.round(rect.height));
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const targetW = Math.round(cssW * dpr);
        const targetH = Math.round(cssH * dpr);
        if (canvas.width !== targetW || canvas.height !== targetH) {
          canvas.width = targetW;
          canvas.height = targetH;
        }

        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        ctx.save();
        ctx.scale(dpr, dpr);
        ctx.clearRect(0, 0, cssW, cssH);

        if (!timeline.hasSustainData) {
          ctx.restore();
          return;
        }

        // Translucent dark rail on the left edge of the falling-notes area
        ctx.fillStyle = 'rgba(9, 9, 11, 0.72)';
        ctx.fillRect(0, 0, cssW, cssH);
        ctx.strokeStyle = 'rgba(41, 41, 51, 0.85)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(cssW - 0.5, 0);
        ctx.lineTo(cssW - 0.5, cssH);
        ctx.stroke();

        // Top rail caption
        ctx.fillStyle = 'rgba(161, 161, 170, 0.85)';
        ctx.font = '600 9px "JetBrains Mono", ui-monospace, monospace';
        ctx.textAlign = 'center';
        ctx.fillText('PEDAL', cssW * 0.5, 14);

        // Exact world-space to pixel-space transform matching NotelooSceneRenderer 2D camera
        const { heightWorld } = compute2DKeyMetrics(kh);
        const fallingWorldH = Math.max(0.5, 10 - heightWorld);
        const fallSpeed2D = fallSpeed * 0.72;
        const lookaheadSec = fallingWorldH / Math.max(0.5, fallSpeed2D) + 0.5;
        const cue = evaluatePedalCueAtTime(timeline, songTime, lookaheadSec);

        const barX = 10;
        const barW = cssW - 20;

        for (const seg of cue.visibleSegments) {
          const startWorld = (seg.start - songTime) * fallSpeed2D;
          const endWorld = (seg.end - songTime) * fallSpeed2D;
          const yBottomRaw = cssH - (startWorld / fallingWorldH) * cssH;
          const yTopRaw = cssH - (endWorld / fallingWorldH) * cssH;

          const yBottom = Math.min(cssH, Math.max(20, yBottomRaw));
          const yTop = Math.min(cssH, Math.max(20, yTopRaw));
          const barH = yBottom - yTop;
          if (barH <= 1) continue;

          const isActiveNow = seg.start <= songTime && songTime < seg.end;
          const isMatched = isActiveNow && userSustainDown;

          // Bar fill
          const fill = isMatched
            ? 'rgba(34, 197, 94, 0.45)'
            : seg.isHalfPedal
              ? 'rgba(139, 92, 246, 0.32)'
              : isActiveNow
                ? 'rgba(34, 211, 238, 0.45)'
                : 'rgba(34, 211, 238, 0.24)';
          const stroke = isMatched
            ? '#22C55E'
            : seg.isHalfPedal
              ? '#A78BFA'
              : '#22D3EE';

          ctx.fillStyle = fill;
          ctx.strokeStyle = stroke;
          ctx.lineWidth = isActiveNow ? 1.75 : 1.1;

          const radius = Math.min(6, barW * 0.3, barH * 0.4);
          ctx.beginPath();
          ctx.roundRect(barX, yTop, barW, barH, radius);
          ctx.fill();
          ctx.stroke();

          // Onset marker ("Ped." or "Re") near bottom edge of segment if visible
          if (yBottomRaw <= cssH - 2 && yBottomRaw >= 28) {
            ctx.fillStyle = isMatched ? '#86EFAC' : '#E4E4E7';
            ctx.font = '700 9px "JetBrains Mono", ui-monospace, monospace';
            ctx.textAlign = 'center';
            const label = seg.isQuickChangeFromPrev ? 'RE' : seg.isHalfPedal ? '1/2' : 'Ped';
            ctx.fillText(label, cssW * 0.5, Math.min(cssH - 5, yBottomRaw - 4));
          }

          // Release cap ("*") near top edge of segment if visible
          if (yTopRaw >= 24 && yTopRaw <= cssH - 12) {
            ctx.fillStyle = '#FCD34D';
            ctx.font = '700 12px "JetBrains Mono", ui-monospace, monospace';
            ctx.textAlign = 'center';
            ctx.fillText('*', cssW * 0.5, yTopRaw + 11);
          }
        }

        // Bottom hit-line indicator inside pedal lane
        const strikeColor = cue.sustainExpected
          ? userSustainDown
            ? '#22C55E'
            : '#F59E0B'
          : 'rgba(139, 92, 246, 0.5)';
        ctx.fillStyle = strikeColor;
        ctx.fillRect(0, cssH - 3, cssW, 3);

        ctx.restore();
      },
    }),
    [],
  );

  if (!visible) return null;

  const { heightWorld } = compute2DKeyMetrics(keyHeight2D);
  const keyHeightPct = (heightWorld / 10) * 100;

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="pointer-events-none absolute left-0 top-0 z-10 w-[56px]"
      style={{ height: `calc(100% - ${keyHeightPct.toFixed(3)}%)` }}
    />
  );
});

/**
 * Live HUD badge telling the pianist exactly when to press, hold, half-pedal,
 * re-pedal, or lift the sustain pedal based on the uploaded MIDI, and comparing
 * against the user's actual connected sustain pedal state.
 */
export function PedalCueHud({
  cue,
  userSustainDown,
  waitingForPedal,
}: {
  cue: PedalCueState;
  userSustainDown: boolean;
  waitingForPedal: boolean;
}): React.JSX.Element {
  if (!cue.hasPedalData) {
    return (
      <div className="flex items-center gap-2 rounded-lg border border-[#292933] bg-[#121216]/85 px-2.5 py-1.5 backdrop-blur-md">
        <SustainPedalIcon down={userSustainDown} className="h-4 w-4 text-[#71717A]" />
        <div className="leading-tight">
          <p className="text-[11px] font-medium text-[#A1A1AA]">No MIDI Pedal Data</p>
          <p className="text-[10px] text-[#71717A]">
            Your pedal: {userSustainDown ? 'Down' : 'Up'}
          </p>
        </div>
      </div>
    );
  }

  const isDownPrompt = cue.sustainExpected;
  const matches = cue.sustainExpected === userSustainDown;
  const isUrgent =
    waitingForPedal ||
    cue.phase === 'press-now' ||
    cue.phase === 'release-now' ||
    cue.phase === 'repedal';

  const borderClass = waitingForPedal
    ? 'border-[#F59E0B] bg-[#F59E0B]/15'
    : cue.phase === 'repedal'
      ? 'border-[#8B5CF6]/80 bg-[#8B5CF6]/15'
      : cue.phase === 'press-now' || cue.phase === 'hold'
        ? matches
          ? 'border-[#22C55E]/70 bg-[#22C55E]/12'
          : 'border-[#22D3EE]/80 bg-[#22D3EE]/12'
        : cue.phase === 'release-now' || cue.phase === 'prepare-release'
          ? 'border-[#F59E0B]/70 bg-[#F59E0B]/12'
          : cue.phase === 'prepare-press'
            ? 'border-[#22D3EE]/50 bg-[#121216]/90'
            : 'border-[#292933] bg-[#121216]/85';

  const labelColorClass = waitingForPedal
    ? 'text-[#FCD34D]'
    : cue.phase === 'repedal'
      ? 'text-[#C4B5FD]'
      : cue.phase === 'press-now' || cue.phase === 'hold'
        ? matches
          ? 'text-[#86EFAC]'
          : 'text-[#67E8F9]'
        : cue.phase === 'release-now' || cue.phase === 'prepare-release'
          ? 'text-[#FCD34D]'
          : cue.phase === 'prepare-press'
            ? 'text-[#22D3EE]'
            : 'text-[#E4E4E7]';

  const countdownText =
    cue.timeUntilNextChangeSec !== null && cue.timeUntilNextChangeSec <= 4
      ? isDownPrompt
        ? `Lift in ${cue.timeUntilNextChangeSec.toFixed(1)}s`
        : `Pedal in ${cue.timeUntilNextChangeSec.toFixed(1)}s`
      : null;

  return (
    <div
      className={cn(
        'flex items-center gap-2.5 rounded-lg border px-3 py-1.5 backdrop-blur-md transition-colors',
        borderClass,
      )}
    >
      <div
        className={cn(
          'flex h-7 w-7 shrink-0 items-center justify-center rounded-md border',
          isDownPrompt
            ? matches
              ? 'border-[#22C55E]/50 bg-[#22C55E]/20 text-[#86EFAC]'
              : 'border-[#22D3EE]/50 bg-[#22D3EE]/20 text-[#67E8F9]'
            : 'border-[#292933] bg-[#09090B]/70 text-[#A1A1AA]',
        )}
      >
        <SustainPedalIcon down={isDownPrompt} className="h-4 w-4" />
      </div>

      <div className="min-w-[116px] space-y-0.5">
        <div className="flex items-center justify-between gap-2">
          <span
            className={cn(
              'font-display text-xs font-semibold uppercase tracking-wide',
              labelColorClass,
            )}
          >
            {waitingForPedal ? 'Press Sustain!' : cue.instruction}
          </span>
          {countdownText && (
            <span className="font-mono text-[10px] text-[#A1A1AA]">{countdownText}</span>
          )}
        </div>

        {/* Hold progress bar while sustain is expected */}
        {isDownPrompt ? (
          <div className="h-1 w-full overflow-hidden rounded-full bg-[#09090B]/80">
            <div
              className={cn(
                'h-full rounded-full transition-[width] duration-75',
                matches ? 'bg-[#22C55E]' : 'bg-[#22D3EE]',
              )}
              style={{ width: `${Math.round((1 - cue.holdProgress) * 100)}%` }}
            />
          </div>
        ) : null}

        <div className="flex items-center gap-1.5 text-[10px]">
          {matches ? (
            <span className="inline-flex items-center gap-1 text-[#86EFAC]">
              <Check className="h-3 w-3" />
              Pedal {userSustainDown ? 'Down' : 'Up'}
            </span>
          ) : (
            <span
              className={cn(
                'inline-flex items-center gap-1',
                isUrgent ? 'text-[#FCD34D] font-medium' : 'text-[#A1A1AA]',
              )}
            >
              <AlertCircle className="h-3 w-3" />
              {isDownPrompt ? 'Step on sustain' : 'Lift sustain'}
            </span>
          )}

          {cue.softPedalExpected && (
            <Badge variant="secondary" className="px-1 py-0 text-[9px] text-[#C4B5FD]">
              Una Corda
            </Badge>
          )}
          {cue.sostenutoExpected && (
            <Badge variant="secondary" className="px-1 py-0 text-[9px] text-[#67E8F9]">
              Sostenuto
            </Badge>
          )}
        </div>
      </div>
    </div>
  );
}
