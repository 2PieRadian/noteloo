import React, { useId, useMemo } from 'react';
import type { LiveRecording } from '@noteloo/shared';
import { extractMidiRollData } from './recordingFormatters.js';

export interface TakeMidiRollProps {
  recording: LiveRecording;
  isPlaying: boolean;
  progressRatio: number;
  className?: string;
}

const VIEW_W = 240;
const VIEW_H = 30;
const ROLL_TOP = 3;
const ROLL_HEIGHT = 21;
const PEDAL_Y = 27.5;

/**
 * Miniature real-data piano-roll silhouette rendered directly from a recording's MIDI events.
 * Highlights elapsed notes and sweeps a hairline playhead in sync with audio preview.
 */
export const TakeMidiRoll = React.memo(function TakeMidiRoll({
  recording,
  isPlaying,
  progressRatio,
  className,
}: TakeMidiRollProps): React.JSX.Element {
  const clipId = useId();
  const roll = useMemo(() => extractMidiRollData(recording), [recording]);
  const clampedProgress = isPlaying ? Math.max(0, Math.min(1, progressRatio)) : 0;
  const playheadX = clampedProgress * VIEW_W;

  return (
    <div
      aria-hidden="true"
      className={`noteloo-interactive relative flex h-8 w-full items-center overflow-hidden rounded-md bg-[var(--noteloo-background)] px-2 ring-1 ring-inset ${
        isPlaying
          ? 'ring-[rgb(var(--noteloo-primary-rgb)/0.38)]'
          : 'ring-[rgb(var(--noteloo-border-rgb)/0.6)]'
      } ${className ?? ''}`}
    >
      <svg
        viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}
        preserveAspectRatio="none"
        className="h-full w-full overflow-visible"
      >
        {isPlaying && (
          <defs>
            <clipPath id={clipId}>
              <rect x={0} y={0} width={playheadX} height={VIEW_H} />
            </clipPath>
          </defs>
        )}

        {/* Quiet octave reference guide line */}
        <line
          x1={0}
          y1={ROLL_TOP + ROLL_HEIGHT / 2}
          x2={VIEW_W}
          y2={ROLL_TOP + ROLL_HEIGHT / 2}
          stroke="var(--noteloo-border)"
          strokeOpacity={0.35}
          strokeWidth={0.75}
        />

        {/* Real MIDI note bars — resting neutral layer */}
        <g>
          {roll.bars.map((bar, idx) => {
            const x = bar.x * VIEW_W;
            const width = Math.max(1.8, bar.width * VIEW_W);
            const y = ROLL_TOP + bar.y * (ROLL_HEIGHT - 2.4);
            return (
              <rect
                key={idx}
                x={x}
                y={y}
                width={width}
                height={2.2}
                rx={1}
                fill="var(--noteloo-text-secondary)"
                fillOpacity={bar.opacity * 0.72}
              />
            );
          })}
        </g>

        {/* Sustain pedal activity ticks along the bottom baseline */}
        {roll.sustainSpans.length > 0 && (
          <g>
            {roll.sustainSpans.map((span, idx) => (
              <rect
                key={idx}
                x={span.x * VIEW_W}
                y={PEDAL_Y}
                width={Math.max(2, span.width * VIEW_W)}
                height={1.5}
                rx={0.75}
                fill="var(--noteloo-text-muted)"
                fillOpacity={0.62}
              />
            ))}
          </g>
        )}

        {/* Active auditioning illumination + live playhead */}
        {isPlaying && (
          <>
            <g clipPath={`url(#${clipId})`}>
              {roll.bars.map((bar, idx) => {
                const x = bar.x * VIEW_W;
                const width = Math.max(1.8, bar.width * VIEW_W);
                const y = ROLL_TOP + bar.y * (ROLL_HEIGHT - 2.4);
                return (
                  <rect
                    key={idx}
                    x={x}
                    y={y}
                    width={width}
                    height={2.2}
                    rx={1}
                    fill="var(--noteloo-primary)"
                    fillOpacity={Math.min(1, bar.opacity + 0.22)}
                  />
                );
              })}
              {roll.sustainSpans.map((span, idx) => (
                <rect
                  key={idx}
                  x={span.x * VIEW_W}
                  y={PEDAL_Y}
                  width={Math.max(2, span.width * VIEW_W)}
                  height={1.5}
                  rx={0.75}
                  fill="var(--noteloo-primary)"
                  fillOpacity={0.9}
                />
              ))}
            </g>

            {/* Bottom progress hairline */}
            <rect
              x={0}
              y={VIEW_H - 1.4}
              width={playheadX}
              height={1.4}
              fill="var(--noteloo-primary)"
              fillOpacity={0.9}
            />

            {/* Vertical playhead needle */}
            <line
              x1={playheadX}
              y1={0}
              x2={playheadX}
              y2={VIEW_H}
              stroke="var(--noteloo-primary)"
              strokeWidth={1.75}
            />
          </>
        )}
      </svg>
    </div>
  );
});
