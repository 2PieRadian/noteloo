import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Pipette } from 'lucide-react';
import { cn } from '../lib/utils.js';
import { Popover, PopoverContent, PopoverTrigger } from './popover.js';

interface HsvColor {
  h: number;
  s: number;
  v: number;
}

const QUICK_SWATCHES = [
  '#FFFFFF',
  '#09090B',
  '#8B5CF6',
  '#22D3EE',
  '#EC4899',
  '#EF4444',
  '#F59E0B',
  '#10B981',
] as const;

function normalizeHex(input: string): string | null {
  const cleaned = input.trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{3}$/.test(cleaned)) {
    const expanded = cleaned
      .split('')
      .map((c) => c + c)
      .join('');
    return `#${expanded.toUpperCase()}`;
  }
  if (/^[0-9a-fA-F]{6}$/.test(cleaned)) {
    return `#${cleaned.toUpperCase()}`;
  }
  return null;
}

function hexToHsv(hex: string): HsvColor {
  const norm = normalizeHex(hex) ?? '#FFFFFF';
  const r = parseInt(norm.slice(1, 3), 16) / 255;
  const g = parseInt(norm.slice(3, 5), 16) / 255;
  const b = parseInt(norm.slice(5, 7), 16) / 255;

  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;

  let h = 0;
  if (d !== 0) {
    if (max === r) {
      h = 60 * (((g - b) / d) % 6);
    } else if (max === g) {
      h = 60 * ((b - r) / d + 2);
    } else {
      h = 60 * ((r - g) / d + 4);
    }
    if (h < 0) h += 360;
  }

  const s = max === 0 ? 0 : d / max;
  return { h, s, v: max };
}

function hsvToHex({ h, s, v }: HsvColor): string {
  const hue = ((h % 360) + 360) % 360;
  const c = v * s;
  const x = c * (1 - Math.abs(((hue / 60) % 2) - 1));
  const m = v - c;

  let r1 = 0;
  let g1 = 0;
  let b1 = 0;
  if (hue < 60) {
    r1 = c;
    g1 = x;
  } else if (hue < 120) {
    r1 = x;
    g1 = c;
  } else if (hue < 180) {
    g1 = c;
    b1 = x;
  } else if (hue < 240) {
    g1 = x;
    b1 = c;
  } else if (hue < 300) {
    r1 = x;
    b1 = c;
  } else {
    r1 = c;
    b1 = x;
  }

  const toHex = (n: number) =>
    Math.round(Math.min(255, Math.max(0, (n + m) * 255)))
      .toString(16)
      .padStart(2, '0')
      .toUpperCase();

  return `#${toHex(r1)}${toHex(g1)}${toHex(b1)}`;
}

export interface ColorPickerProps {
  value: string;
  onChange: (hex: string) => void;
  className?: string;
  align?: 'start' | 'center' | 'end';
  'aria-label'?: string;
}

export function ColorPicker({
  value,
  onChange,
  className,
  align = 'end',
  'aria-label': ariaLabel,
}: ColorPickerProps): React.JSX.Element {
  const normalizedProp = normalizeHex(value) ?? '#FFFFFF';
  const [open, setOpen] = useState(false);
  const [hsv, setHsv] = useState<HsvColor>(() => hexToHsv(normalizedProp));
  const [hexDraft, setHexDraft] = useState(normalizedProp);

  const hsvRef = useRef<HsvColor>(hsv);
  hsvRef.current = hsv;

  const draggingModeRef = useRef<'sv' | 'hue' | null>(null);
  const svAreaRef = useRef<HTMLDivElement>(null);
  const hueAreaRef = useRef<HTMLDivElement>(null);
  const throttleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastEmitTimeRef = useRef(0);
  const pendingHexRef = useRef<string | null>(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  // Keep internal HSV synced with external prop when not actively dragging
  useEffect(() => {
    if (draggingModeRef.current) return;
    const currentHex = hsvToHex(hsvRef.current);
    if (currentHex !== normalizedProp) {
      const next = hexToHsv(normalizedProp);
      hsvRef.current = next;
      setHsv(next);
    }
    setHexDraft(normalizedProp);
  }, [normalizedProp]);

  useEffect(() => {
    return () => {
      if (throttleTimerRef.current) {
        clearTimeout(throttleTimerRef.current);
      }
    };
  }, []);

  const emitThrottled = useCallback((nextHex: string, immediate = false) => {
    pendingHexRef.current = nextHex;
    if (immediate) {
      if (throttleTimerRef.current) {
        clearTimeout(throttleTimerRef.current);
        throttleTimerRef.current = null;
      }
      lastEmitTimeRef.current = performance.now();
      pendingHexRef.current = null;
      onChangeRef.current(nextHex);
      return;
    }

    const now = performance.now();
    const elapsed = now - lastEmitTimeRef.current;
    const interval = 55;
    if (elapsed >= interval) {
      if (throttleTimerRef.current) {
        clearTimeout(throttleTimerRef.current);
        throttleTimerRef.current = null;
      }
      lastEmitTimeRef.current = now;
      pendingHexRef.current = null;
      onChangeRef.current(nextHex);
    } else if (!throttleTimerRef.current) {
      throttleTimerRef.current = setTimeout(() => {
        throttleTimerRef.current = null;
        lastEmitTimeRef.current = performance.now();
        if (pendingHexRef.current) {
          const hex = pendingHexRef.current;
          pendingHexRef.current = null;
          onChangeRef.current(hex);
        }
      }, interval - elapsed);
    }
  }, []);

  const updateSvFromPointer = useCallback(
    (clientX: number, clientY: number, immediate = false) => {
      const el = svAreaRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const s = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
      const v = Math.min(1, Math.max(0, 1 - (clientY - rect.top) / rect.height));
      const next = { ...hsvRef.current, s, v };
      hsvRef.current = next;
      const hex = hsvToHex(next);
      setHsv(next);
      setHexDraft(hex);
      emitThrottled(hex, immediate);
    },
    [emitThrottled],
  );

  const updateHueFromPointer = useCallback(
    (clientX: number, immediate = false) => {
      const el = hueAreaRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0) return;
      const h = Math.min(360, Math.max(0, ((clientX - rect.left) / rect.width) * 360));
      const next = { ...hsvRef.current, h };
      hsvRef.current = next;
      const hex = hsvToHex(next);
      setHsv(next);
      setHexDraft(hex);
      emitThrottled(hex, immediate);
    },
    [emitThrottled],
  );

  const finishDrag = useCallback(() => {
    if (!draggingModeRef.current) return;
    draggingModeRef.current = null;
    if (pendingHexRef.current) {
      emitThrottled(pendingHexRef.current, true);
    }
  }, [emitThrottled]);

  const handleEyeDropper = async () => {
    const win = window as unknown as {
      EyeDropper?: new () => { open: () => Promise<{ sRGBHex: string }> };
    };
    if (!win.EyeDropper) return;
    try {
      const picker = new win.EyeDropper();
      const result = await picker.open();
      const picked = normalizeHex(result.sRGBHex);
      if (picked) {
        setHsv(hexToHsv(picked));
        setHexDraft(picked);
        emitThrottled(picked, true);
      }
    } catch {
      // User cancelled eyedropper
    }
  };

  const previewHex = hsvToHex(hsv);
  const supportsEyeDropper = typeof window !== 'undefined' && 'EyeDropper' in window;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={ariaLabel ?? `Pick color ${normalizedProp}`}
          className={cn(
            'h-6 w-9 shrink-0 cursor-pointer rounded border border-[#292933] shadow-sm transition-transform hover:scale-105 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#8B5CF6]',
            className,
          )}
          style={{ backgroundColor: open ? previewHex : normalizedProp }}
        />
      </PopoverTrigger>
      <PopoverContent align={align} className="w-60 space-y-3 p-3 noteloo-interactive">
        {/* 2D Saturation / Value Canvas */}
        <div
          ref={svAreaRef}
          onPointerDown={(e) => {
            e.preventDefault();
            e.currentTarget.setPointerCapture(e.pointerId);
            draggingModeRef.current = 'sv';
            updateSvFromPointer(e.clientX, e.clientY);
          }}
          onPointerMove={(e) => {
            if (draggingModeRef.current === 'sv') {
              updateSvFromPointer(e.clientX, e.clientY);
            }
          }}
          onPointerUp={finishDrag}
          onPointerCancel={finishDrag}
          className="relative h-36 w-full cursor-crosshair touch-none select-none overflow-hidden rounded-lg border border-[#292933]"
          style={{ backgroundColor: `hsl(${hsv.h}, 100%, 50%)` }}
        >
          <div
            className="pointer-events-none absolute inset-0"
            style={{ background: 'linear-gradient(to right, #ffffff, transparent)' }}
          />
          <div
            className="pointer-events-none absolute inset-0"
            style={{ background: 'linear-gradient(to top, #000000, transparent)' }}
          />
          <div
            className="pointer-events-none absolute h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white shadow-[0_0_0_1.5px_rgba(0,0,0,0.85)]"
            style={{
              left: `${hsv.s * 100}%`,
              top: `${(1 - hsv.v) * 100}%`,
              backgroundColor: previewHex,
            }}
          />
        </div>

        {/* Hue Bar */}
        <div
          ref={hueAreaRef}
          onPointerDown={(e) => {
            e.preventDefault();
            e.currentTarget.setPointerCapture(e.pointerId);
            draggingModeRef.current = 'hue';
            updateHueFromPointer(e.clientX);
          }}
          onPointerMove={(e) => {
            if (draggingModeRef.current === 'hue') {
              updateHueFromPointer(e.clientX);
            }
          }}
          onPointerUp={finishDrag}
          onPointerCancel={finishDrag}
          className="relative h-3 w-full cursor-pointer touch-none select-none rounded-full border border-[#292933]"
          style={{
            background:
              'linear-gradient(to right, #ff0000 0%, #ffff00 17%, #00ff00 33%, #00ffff 50%, #0000ff 67%, #ff00ff 83%, #ff0000 100%)',
          }}
        >
          <div
            className="pointer-events-none absolute top-1/2 h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white shadow-[0_0_0_1px_rgba(0,0,0,0.8)]"
            style={{
              left: `${(hsv.h / 360) * 100}%`,
              backgroundColor: `hsl(${hsv.h}, 100%, 50%)`,
            }}
          />
        </div>

        {/* Hex Input + Preview + Eyedropper */}
        <div className="flex items-center gap-1.5">
          <div
            className="h-7 w-7 shrink-0 rounded-md border border-[#292933]"
            style={{ backgroundColor: previewHex }}
          />
          <input
            type="text"
            value={hexDraft}
            aria-label="Hex color value"
            onChange={(e) => {
              const raw = e.target.value;
              setHexDraft(raw);
              const valid = normalizeHex(raw);
              if (valid) {
                setHsv(hexToHsv(valid));
                emitThrottled(valid, true);
              }
            }}
            onBlur={() => setHexDraft(previewHex)}
            className="h-7 min-w-0 flex-1 rounded-md border border-[#292933] bg-[#09090B] px-2 font-mono text-xs uppercase text-[#E4E4E7] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#8B5CF6]"
          />
          {supportsEyeDropper && (
            <button
              type="button"
              onClick={() => void handleEyeDropper()}
              title="Pick color from screen"
              aria-label="Pick color from screen"
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-[#292933] bg-[#121216] text-[#A1A1AA] hover:border-[#8B5CF6] hover:text-[#E4E4E7]"
            >
              <Pipette className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        {/* Quick Swatches */}
        <div className="grid grid-cols-8 gap-1.5">
          {QUICK_SWATCHES.map((swatch) => {
            const active = previewHex === swatch;
            return (
              <button
                key={swatch}
                type="button"
                aria-label={`Select color ${swatch}`}
                onClick={() => {
                  setHsv(hexToHsv(swatch));
                  setHexDraft(swatch);
                  emitThrottled(swatch, true);
                }}
                className={cn(
                  'h-5 w-full cursor-pointer rounded border transition-transform hover:scale-110',
                  active ? 'border-white ring-1 ring-[#8B5CF6]' : 'border-[#292933]',
                )}
                style={{ backgroundColor: swatch }}
              />
            );
          })}
        </div>
      </PopoverContent>
    </Popover>
  );
}
