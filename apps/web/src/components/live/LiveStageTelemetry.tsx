import React, { forwardRef, useImperativeHandle, useRef } from 'react';
import { midiToNoteName } from '@noteloo/midi-engine';
import { Badge } from '@noteloo/ui';

export interface LiveStageTelemetryHandle {
  syncActiveNotes: (velocities: Float32Array) => void;
  setSustainActive: (down: boolean) => void;
}

export interface LiveStageTelemetryProps {
  connected: boolean;
  deviceCount: number;
}

/**
 * Live MIDI telemetry HUD overlaid on the canvas.
 * High-frequency note-name and sustain-pedal updates mutate DOM refs directly
 * so rapid MIDI input causes zero React re-renders during 60 FPS playback.
 */
export const LiveStageTelemetry = React.memo(
  forwardRef<LiveStageTelemetryHandle, LiveStageTelemetryProps>(function LiveStageTelemetry(
    { connected, deviceCount },
    ref,
  ) {
    const sustainWrapRef = useRef<HTMLSpanElement>(null);
    const notesWrapRef = useRef<HTMLSpanElement>(null);
    const notesTextRef = useRef<HTMLSpanElement>(null);

    useImperativeHandle(
      ref,
      () => ({
        syncActiveNotes(velocities: Float32Array) {
          const wrap = notesWrapRef.current;
          const textEl = notesTextRef.current;
          if (!wrap || !textEl) return;
          let text = '';
          for (let i = 0; i < 88; i++) {
            if (velocities[i]! > 0.01) {
              text = text ? `${text} ${midiToNoteName(i + 21)}` : midiToNoteName(i + 21);
            }
          }
          if (text.length > 0) {
            textEl.textContent = text;
            wrap.style.display = '';
          } else {
            textEl.textContent = '';
            wrap.style.display = 'none';
          }
        },
        setSustainActive(down: boolean) {
          const wrap = sustainWrapRef.current;
          if (!wrap) return;
          wrap.style.display = down ? '' : 'none';
        },
      }),
      [],
    );

    return (
      <div className="pointer-events-none absolute left-4 top-4 flex flex-wrap items-center gap-2">
        <Badge variant={connected ? 'cyan' : 'secondary'}>
          {connected ? `MIDI Ready (${deviceCount} devices)` : 'Virtual Keyboard Mode'}
        </Badge>
        <span ref={sustainWrapRef} style={{ display: 'none' }}>
          <Badge variant="default">Sustain Pedal Down</Badge>
        </span>
        <span ref={notesWrapRef} style={{ display: 'none' }}>
          <Badge variant="secondary" className="font-mono text-[#22D3EE]">
            <span ref={notesTextRef} />
          </Badge>
        </span>
      </div>
    );
  }),
);
