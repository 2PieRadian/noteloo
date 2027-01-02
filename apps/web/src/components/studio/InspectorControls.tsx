import React, { useRef, useState } from 'react';
import {
  ColorPicker,
  Label,
  Select,
  SelectContent,
  SelectTrigger,
  SelectValue,
  Slider,
  Switch,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  cn,
} from '@noteloo/ui';
import { ChevronDown, Info } from 'lucide-react';

export function formatStepValue(value: number, step: number): string {
  const decimals = step >= 1 ? 0 : step < 0.01 ? 3 : step < 0.1 ? 2 : 1;
  return value.toFixed(decimals);
}

export interface InfoLabelProps {
  label: string;
  tooltip: string;
  badge?: string;
  htmlFor?: string;
  portalContainer?: HTMLElement | null;
  className?: string;
}

/**
 * Accessible control label with a hoverable and keyboard-focusable tooltip.
 */
export function InfoLabel({
  label,
  tooltip,
  badge,
  htmlFor,
  portalContainer,
  className,
}: InfoLabelProps): React.JSX.Element {
  return (
    <div className={cn('flex min-w-0 items-center gap-1.5', className)}>
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            aria-label={`${label}: ${tooltip}`}
            className="group inline-flex min-w-0 items-center gap-1 rounded text-left focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[var(--noteloo-primary)]"
          >
            <Label
              htmlFor={htmlFor}
              className="cursor-help truncate text-xs font-medium text-[var(--noteloo-text-primary)]/90 transition-colors group-hover:text-[var(--noteloo-text-primary)]"
            >
              {label}
            </Label>
            <Info
              aria-hidden="true"
              className="h-3 w-3 shrink-0 text-[var(--noteloo-text-muted)]/75 transition-colors group-hover:text-[var(--noteloo-text-primary)] group-focus-visible:text-[var(--noteloo-text-primary)]"
            />
          </button>
        </TooltipTrigger>
        <TooltipContent
          side="top"
          align="start"
          container={portalContainer ?? undefined}
          className="max-w-[235px] whitespace-normal text-[11px] leading-relaxed text-[var(--noteloo-text-primary)]"
        >
          {tooltip}
        </TooltipContent>
      </Tooltip>
      {badge && (
        <span className="shrink-0 font-mono text-[10px] font-medium uppercase tracking-[0.04em] text-[var(--noteloo-text-muted)]">
          {badge}
        </span>
      )}
    </div>
  );
}

export interface SliderRowProps {
  label: string;
  tooltip: string;
  value: number;
  min: number;
  max: number;
  step: number;
  suffix?: string;
  badge?: string;
  disabled?: boolean;
  onChange: (v: number) => void;
}

export function SliderRow({
  label,
  tooltip,
  value,
  min,
  max,
  step,
  suffix = '',
  badge,
  disabled = false,
  onChange,
}: SliderRowProps): React.JSX.Element {
  return (
    <div className={cn('space-y-1', disabled && 'opacity-50')}>
      <div className="flex items-center justify-between gap-2">
        <InfoLabel label={label} tooltip={tooltip} badge={badge} />
        <span className="noteloo-studio-tabular shrink-0 font-mono text-[11.5px] text-[var(--noteloo-text-secondary)]">
          {formatStepValue(value, step)}
          {suffix}
        </span>
      </div>
      <Slider
        aria-label={label}
        disabled={disabled}
        value={[value]}
        min={min}
        max={max}
        step={step}
        onValueChange={([v]) => v !== undefined && onChange(v)}
      />
    </div>
  );
}

export interface ColorRowProps {
  label: string;
  tooltip: string;
  value: string;
  badge?: string;
  portalContainer?: HTMLElement | null;
  onChange: (hex: string) => void;
}

export function ColorRow({
  label,
  tooltip,
  value,
  badge,
  portalContainer,
  onChange,
}: ColorRowProps): React.JSX.Element {
  return (
    <div className="flex items-center justify-between gap-2">
      <InfoLabel label={label} tooltip={tooltip} badge={badge} portalContainer={portalContainer} />
      <div className="flex shrink-0 items-center gap-2">
        <span className="noteloo-studio-tabular font-mono text-[11px] text-[var(--noteloo-text-muted)]">
          {value.toUpperCase()}
        </span>
        <ColorPicker value={value} onChange={onChange} aria-label={label} align="end" />
      </div>
    </div>
  );
}

export interface ColorTileProps {
  label: string;
  tooltip: string;
  value: string;
  onChange: (hex: string) => void;
}

/**
 * Compact 2-column color card to keep related color pairs scannable without scrolling.
 */
export function ColorTile({
  label,
  tooltip,
  value,
  onChange,
}: ColorTileProps): React.JSX.Element {
  return (
    <div className="flex items-center justify-between gap-1.5 rounded-md border border-[rgb(var(--noteloo-border-rgb)/0.75)] bg-[var(--noteloo-background)] px-2.5 py-2">
      <div className="min-w-0 space-y-0.5">
        <InfoLabel label={label} tooltip={tooltip} />
        <div className="noteloo-studio-tabular font-mono text-[10.5px] text-[var(--noteloo-text-muted)]">
          {value.toUpperCase()}
        </div>
      </div>
      <ColorPicker
        value={value}
        onChange={onChange}
        aria-label={label}
        align="end"
        className="h-6 w-6 shrink-0"
      />
    </div>
  );
}

export interface SwitchRowProps {
  label: string;
  tooltip: string;
  checked: boolean;
  badge?: string;
  onCheckedChange: (checked: boolean) => void;
}

export function SwitchRow({
  label,
  tooltip,
  checked,
  badge,
  onCheckedChange,
}: SwitchRowProps): React.JSX.Element {
  return (
    <div className="flex items-center justify-between gap-2 py-0.5">
      <InfoLabel label={label} tooltip={tooltip} badge={badge} />
      <Switch aria-label={label} checked={checked} onCheckedChange={onCheckedChange} />
    </div>
  );
}

export interface SelectRowProps {
  label: string;
  tooltip: string;
  value: string;
  ariaLabel?: string;
  badge?: string;
  portalContainer?: HTMLElement | null;
  onValueChange: (value: string) => void;
  children: React.ReactNode;
}

export function SelectRow({
  label,
  tooltip,
  value,
  ariaLabel,
  badge,
  portalContainer,
  onValueChange,
  children,
}: SelectRowProps): React.JSX.Element {
  return (
    <div className="space-y-1">
      <InfoLabel label={label} tooltip={tooltip} badge={badge} portalContainer={portalContainer} />
      <Select value={value} onValueChange={onValueChange}>
        <SelectTrigger aria-label={ariaLabel ?? label} className="h-8 text-xs">
          <SelectValue />
        </SelectTrigger>
        <SelectContent container={portalContainer ?? undefined}>{children}</SelectContent>
      </Select>
    </div>
  );
}

export interface InspectorSectionProps {
  title: string;
  badge?: string;
  summary?: string;
  collapsible?: boolean;
  defaultOpen?: boolean;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  children: React.ReactNode;
}

/**
 * Compact card container for grouping logically related controls.
 * Supports optional collapse/expand to avoid long vertical scrolling.
 */
export function InspectorSection({
  title,
  badge,
  summary,
  collapsible = false,
  defaultOpen = true,
  open: controlledOpen,
  onOpenChange,
  children,
}: InspectorSectionProps): React.JSX.Element {
  const [internalOpen, setInternalOpen] = useState(defaultOpen);
  const isOpen = controlledOpen ?? internalOpen;

  const toggle = () => {
    const next = !isOpen;
    if (controlledOpen === undefined) {
      setInternalOpen(next);
    }
    onOpenChange?.(next);
  };

  return (
    <section className="border-t border-[rgb(var(--noteloo-border-rgb)/0.6)] pt-3">
      {collapsible ? (
        <button
          type="button"
          aria-expanded={isOpen}
          onClick={toggle}
          className="flex w-full items-center justify-between gap-2 rounded py-0.5 text-left focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[var(--noteloo-primary)]"
        >
          <div className="flex min-w-0 items-center gap-1.5">
            <span className="truncate text-[11px] font-medium uppercase tracking-[0.06em] text-[var(--noteloo-text-muted)]">
              {title}
            </span>
            {badge && (
              <span className="shrink-0 font-mono text-[10px] uppercase text-[var(--noteloo-text-muted)]/80">
                {badge}
              </span>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            {!isOpen && summary && (
              <span className="noteloo-studio-tabular max-w-[125px] truncate font-mono text-[10.5px] text-[var(--noteloo-text-muted)]">
                {summary}
              </span>
            )}
            <ChevronDown
              aria-hidden="true"
              className={cn(
                'h-3.5 w-3.5 text-[var(--noteloo-text-muted)] transition-transform',
                isOpen && 'rotate-180 text-[var(--noteloo-text-primary)]',
              )}
            />
          </div>
        </button>
      ) : (
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-medium uppercase tracking-[0.06em] text-[var(--noteloo-text-muted)]">
            {title}
          </span>
          {badge && (
            <span className="shrink-0 font-mono text-[10px] uppercase text-[var(--noteloo-text-muted)]/80">
              {badge}
            </span>
          )}
        </div>
      )}

      {(!collapsible || isOpen) && <div className="mt-2.5 space-y-2.5">{children}</div>}
    </section>
  );
}

export interface SubTabOption<T extends string> {
  value: T;
  label: string;
  badge?: string;
}

/**
 * Keyboard-accessible segmented sub-tab switcher for dense inspector tabs.
 */
export function SubTabBar<T extends string>({
  value,
  options,
  ariaLabel,
  onChange,
}: {
  value: T;
  options: readonly SubTabOption<T>[];
  ariaLabel: string;
  onChange: (next: T) => void;
}): React.JSX.Element {
  const buttonRefs = useRef<(HTMLButtonElement | null)[]>([]);

  const handleKeyDown = (e: React.KeyboardEvent, idx: number) => {
    let targetIdx: number | null = null;
    if (e.key === 'ArrowRight') targetIdx = (idx + 1) % options.length;
    else if (e.key === 'ArrowLeft') targetIdx = (idx - 1 + options.length) % options.length;
    else if (e.key === 'Home') targetIdx = 0;
    else if (e.key === 'End') targetIdx = options.length - 1;

    if (targetIdx !== null) {
      e.preventDefault();
      const target = options[targetIdx];
      if (target) {
        onChange(target.value);
        buttonRefs.current[targetIdx]?.focus();
      }
    }
  };

  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      className="grid gap-1 rounded-lg border border-[rgb(var(--noteloo-border-rgb)/0.75)] bg-[var(--noteloo-background)] p-0.5"
      style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }}
    >
      {options.map((opt, idx) => {
        const active = opt.value === value;
        return (
          <button
            key={opt.value}
            ref={(el) => {
              buttonRefs.current[idx] = el;
            }}
            type="button"
            role="tab"
            aria-selected={active}
            tabIndex={active ? 0 : -1}
            onClick={() => onChange(opt.value)}
            onKeyDown={(e) => handleKeyDown(e, idx)}
            className={cn(
              'noteloo-studio-press flex items-center justify-center gap-1 rounded-md px-1.5 py-1 text-[11px] font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--noteloo-primary)]',
              active
                ? 'noteloo-studio-seg-active'
                : 'text-[var(--noteloo-text-secondary)] hover:text-[var(--noteloo-text-primary)]',
            )}
          >
            <span className="truncate">{opt.label}</span>
            {opt.badge && (
              <span
                className={cn(
                  'rounded px-1 text-[10px] font-medium uppercase',
                  active
                    ? 'bg-[rgb(var(--noteloo-primary-rgb)/0.2)] text-[var(--noteloo-primary-soft)]'
                    : 'text-[var(--noteloo-text-muted)]',
                )}
              >
                {opt.badge}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
