import { yieldCooperative } from '@noteloo/audio-engine';

export type ExportStageStatus = 'pending' | 'active' | 'completed' | 'skipped';

export type ExportEtaScope = 'step' | 'overall';

export interface ExportStageRecord {
  id: string;
  label: string;
  status: ExportStageStatus;
  /** 0..1 progress within this stage. */
  progress: number;
  /** Plain-language detail about what is happening in this stage. */
  detail?: string;
  startedAtMs: number | null;
  endedAtMs: number | null;
  durationMs: number;
}

export interface ExportTimingSummary {
  totalDurationMs: number;
  stages: ExportStageRecord[];
  metrics: Record<string, string | number | boolean>;
}

export interface StageDefinition {
  id: string;
  label: string;
  weight: number;
}

export interface TrackerSnapshot {
  percent: number;
  activeStageId: string;
  activeStageLabel: string;
  detail: string;
  elapsedMs: number;
  estimatedRemainingSec: number | null;
  etaScope: ExportEtaScope | null;
  stages: ExportStageRecord[];
}

function nowMs(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

/**
 * Yields long enough for the browser to paint the current progress state (e.g. 0%)
 * when the tab is visible, or falls back to a non-throttled MessageChannel yield
 * when running in a background tab or non-DOM test runtime.
 */
export async function yieldForPaint(): Promise<void> {
  if (
    typeof document !== 'undefined' &&
    !document.hidden &&
    typeof requestAnimationFrame === 'function'
  ) {
    await new Promise<void>((resolve) => {
      requestAnimationFrame(() => resolve());
    });
    return;
  }
  await yieldCooperative();
}

/**
 * Exponentially weighted moving-average throughput estimator for linear stages.
 * Strictly returns `null` until enough real work and elapsed time have been measured
 * so callers never show misleading early guesses.
 */
export class StageEtaEstimator {
  private readonly startMs: number;
  private readonly minElapsedMs: number;
  private readonly minUnits: number;
  private readonly minFraction: number;
  private lastSampleMs: number;
  private lastSampleUnits = 0;
  private ewmaRatePerSec: number | null = null;
  private lastEtaSec: number | null = null;

  constructor(options?: {
    minElapsedMs?: number;
    minUnits?: number;
    minFraction?: number;
    startMs?: number;
  }) {
    this.startMs = options?.startMs ?? nowMs();
    this.lastSampleMs = this.startMs;
    this.minElapsedMs = options?.minElapsedMs ?? 800;
    this.minUnits = options?.minUnits ?? 4;
    this.minFraction = options?.minFraction ?? 0.03;
  }

  update(completedUnits: number, totalUnits: number, currentMs = nowMs()): number | null {
    if (totalUnits <= 0 || completedUnits <= 0) return null;
    if (completedUnits >= totalUnits) return 0;

    const elapsedMs = currentMs - this.startMs;
    const deltaMs = currentMs - this.lastSampleMs;
    const deltaUnits = completedUnits - this.lastSampleUnits;

    if (deltaMs >= 200 && deltaUnits > 0) {
      const instRate = (deltaUnits * 1000) / deltaMs;
      this.ewmaRatePerSec =
        this.ewmaRatePerSec === null ? instRate : 0.28 * instRate + 0.72 * this.ewmaRatePerSec;
      this.lastSampleMs = currentMs;
      this.lastSampleUnits = completedUnits;
    }

    const fraction = completedUnits / totalUnits;
    if (elapsedMs < this.minElapsedMs) return null;
    if (completedUnits < this.minUnits && fraction < this.minFraction) return null;

    const avgRate = (completedUnits * 1000) / Math.max(1, elapsedMs);
    const blendedRate =
      this.ewmaRatePerSec !== null ? 0.55 * this.ewmaRatePerSec + 0.45 * avgRate : avgRate;
    if (!Number.isFinite(blendedRate) || blendedRate <= 1e-6) return null;

    const remainingUnits = Math.max(0, totalUnits - completedUnits);
    const rawEta = remainingUnits / blendedRate;
    if (!Number.isFinite(rawEta) || rawEta < 0) return null;

    // Gentle damping prevents single-frame jitter while staying responsive to true speed changes
    const smoothed =
      this.lastEtaSec !== null ? 0.35 * rawEta + 0.65 * this.lastEtaSec : rawEta;
    this.lastEtaSec = smoothed;
    return smoothed;
  }

  getAverageRate(completedUnits: number, currentMs = nowMs()): number {
    const elapsedSec = (currentMs - this.startMs) / 1000;
    if (elapsedSec <= 0.01 || completedUnits <= 0) return 0;
    return completedUnits / elapsedSec;
  }
}

interface InternalStage extends ExportStageRecord {
  weight: number;
}

/**
 * Tracks ordered export stages, exact per-stage durations, monotonic 0..100% progress,
 * and honest ETA metadata for both user display and developer performance inspection.
 */
export class ExportPipelineTracker {
  private readonly pipelineStartMs: number;
  private readonly stages: InternalStage[];
  private readonly stageById = new Map<string, InternalStage>();
  private readonly metrics: Record<string, string | number | boolean> = {};
  private maxPercent = 0;
  private activeStageId: string;
  private currentDetail = '';
  private currentEtaSec: number | null = null;
  private currentEtaScope: ExportEtaScope | null = null;

  constructor(definitions: ReadonlyArray<StageDefinition>, startMs = nowMs()) {
    this.pipelineStartMs = startMs;
    this.stages = definitions.map((def) => {
      const st: InternalStage = {
        id: def.id,
        label: def.label,
        weight: Math.max(0.01, def.weight),
        status: 'pending',
        progress: 0,
        startedAtMs: null,
        endedAtMs: null,
        durationMs: 0,
      };
      this.stageById.set(def.id, st);
      return st;
    });
    this.activeStageId = this.stages[0]?.id ?? 'init';
  }

  setMetric(key: string, value: string | number | boolean): void {
    this.metrics[key] = value;
  }

  startStage(id: string, detail?: string, atMs = nowMs()): void {
    const stage = this.stageById.get(id);
    if (!stage) return;

    // Automatically close any previously active stage if not already closed
    for (const s of this.stages) {
      if (s.status === 'active' && s.id !== id) {
        s.status = 'completed';
        s.progress = 1;
        s.endedAtMs = atMs;
        s.durationMs = s.startedAtMs !== null ? Math.max(0, atMs - s.startedAtMs) : 0;
      }
    }

    stage.status = 'active';
    stage.progress = 0;
    if (stage.startedAtMs === null) {
      stage.startedAtMs = atMs;
    }
    stage.endedAtMs = null;
    if (detail !== undefined) {
      stage.detail = detail;
      this.currentDetail = detail;
    } else {
      this.currentDetail = stage.label;
    }
    this.activeStageId = id;
    this.currentEtaSec = null;
    this.currentEtaScope = null;
  }

  updateStage(
    id: string,
    progress01: number,
    options?: {
      detail?: string;
      estimatedRemainingSec?: number | null;
      etaScope?: ExportEtaScope | null;
      atMs?: number;
    },
  ): void {
    const stage = this.stageById.get(id);
    if (!stage) return;
    const t = options?.atMs ?? nowMs();
    if (stage.status === 'pending') {
      this.startStage(id, options?.detail, t);
    }
    const clamped = Math.max(0, Math.min(1, progress01));
    stage.progress = Math.max(stage.progress, clamped);
    if (stage.startedAtMs !== null) {
      stage.durationMs = Math.max(0, t - stage.startedAtMs);
    }
    if (options?.detail !== undefined) {
      stage.detail = options.detail;
      this.currentDetail = options.detail;
    }
    if (options && 'estimatedRemainingSec' in options) {
      this.currentEtaSec = options.estimatedRemainingSec ?? null;
      this.currentEtaScope =
        this.currentEtaSec !== null ? (options.etaScope ?? 'step') : null;
    }
  }

  completeStage(id: string, detail?: string, atMs = nowMs()): void {
    const stage = this.stageById.get(id);
    if (!stage) return;
    if (stage.startedAtMs === null) {
      stage.startedAtMs = atMs;
    }
    stage.status = 'completed';
    stage.progress = 1;
    stage.endedAtMs = atMs;
    stage.durationMs = Math.max(0, atMs - stage.startedAtMs);
    if (detail !== undefined) {
      stage.detail = detail;
      this.currentDetail = detail;
    }
    if (this.activeStageId === id) {
      this.currentEtaSec = null;
      this.currentEtaScope = null;
    }
  }

  skipStage(id: string, detail?: string): void {
    const stage = this.stageById.get(id);
    if (!stage) return;
    stage.status = 'skipped';
    stage.progress = 1;
    stage.durationMs = 0;
    if (detail !== undefined) {
      stage.detail = detail;
    }
  }

  completeAll(detail = 'Export complete.', atMs = nowMs()): TrackerSnapshot {
    for (const s of this.stages) {
      if (s.status === 'active') {
        s.status = 'completed';
        s.progress = 1;
        s.endedAtMs = atMs;
        s.durationMs = s.startedAtMs !== null ? Math.max(0, atMs - s.startedAtMs) : 0;
      } else if (s.status === 'pending') {
        s.status = 'completed';
        s.progress = 1;
        s.startedAtMs = atMs;
        s.endedAtMs = atMs;
        s.durationMs = 0;
      }
    }
    this.maxPercent = 100;
    this.currentDetail = detail;
    this.currentEtaSec = 0;
    this.currentEtaScope = 'overall';
    return this.snapshot(atMs, true);
  }

  private computePercent(isFinal: boolean): number {
    if (isFinal) return 100;
    let totalActiveWeight = 0;
    let weightedDone = 0;
    for (const s of this.stages) {
      if (s.status === 'skipped') continue;
      totalActiveWeight += s.weight;
      if (s.status === 'completed') {
        weightedDone += s.weight;
      } else if (s.status === 'active') {
        weightedDone += s.weight * s.progress;
      }
    }
    if (totalActiveWeight <= 0) return 0;
    const raw = (weightedDone / totalActiveWeight) * 100;
    const rounded = Math.min(99, Math.max(0, Math.round(raw)));
    if (rounded > this.maxPercent) {
      this.maxPercent = rounded;
    }
    return this.maxPercent;
  }

  snapshot(atMs = nowMs(), isFinal = false): TrackerSnapshot {
    const percent = this.computePercent(isFinal);
    const active = this.stageById.get(this.activeStageId);
    return {
      percent,
      activeStageId: this.activeStageId,
      activeStageLabel: active?.label ?? 'Exporting',
      detail: this.currentDetail || active?.detail || active?.label || 'Preparing...',
      elapsedMs: Math.max(0, atMs - this.pipelineStartMs),
      estimatedRemainingSec: isFinal ? 0 : this.currentEtaSec,
      etaScope: isFinal ? 'overall' : this.currentEtaScope,
      stages: this.stages.map((s) => ({
        id: s.id,
        label: s.label,
        status: s.status,
        progress: s.progress,
        detail: s.detail,
        startedAtMs: s.startedAtMs,
        endedAtMs: s.endedAtMs,
        durationMs:
          s.status === 'active' && s.startedAtMs !== null
            ? Math.max(0, atMs - s.startedAtMs)
            : s.durationMs,
      })),
    };
  }

  buildSummary(atMs = nowMs()): ExportTimingSummary {
    const totalDurationMs = Math.max(1, atMs - this.pipelineStartMs);
    return {
      totalDurationMs,
      stages: this.stages.map((s) => ({
        id: s.id,
        label: s.label,
        status: s.status,
        progress: s.progress,
        detail: s.detail,
        startedAtMs: s.startedAtMs,
        endedAtMs: s.endedAtMs,
        durationMs: s.durationMs,
      })),
      metrics: { ...this.metrics },
    };
  }
}

export function formatTimingMs(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return '0.0s';
  if (ms < 1000) return `${Math.round(ms)}ms`;
  const sec = ms / 1000;
  if (sec < 60) return `${sec.toFixed(1)}s`;
  const mins = Math.floor(sec / 60);
  const remSec = Math.round(sec % 60);
  return `${mins}m ${String(remSec).padStart(2, '0')}s`;
}

export function formatEtaSeconds(sec: number): string {
  if (!Number.isFinite(sec) || sec <= 0.5) return '< 1s';
  if (sec < 60) return `~${Math.ceil(sec)}s`;
  const mins = Math.floor(sec / 60);
  const rem = Math.round(sec % 60);
  return `~${mins}m ${String(rem).padStart(2, '0')}s`;
}

export function formatMegabytes(bytes: number): string {
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(0)} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function logExportTimingSummary(kind: 'Video' | 'Audio', summary: ExportTimingSummary): void {
  if (typeof console === 'undefined') return;
  try {
    const total = formatTimingMs(summary.totalDurationMs);
    const rows = summary.stages.map((s) => ({
      stage: s.label,
      status: s.status,
      duration: s.status === 'skipped' ? '—' : formatTimingMs(s.durationMs),
      share:
        s.status === 'skipped'
          ? '0%'
          : `${((s.durationMs / Math.max(1, summary.totalDurationMs)) * 100).toFixed(1)}%`,
      detail: s.detail ?? '',
    }));
    if (typeof console.groupCollapsed === 'function') {
      console.groupCollapsed(`[Noteloo ${kind} Export] Completed in ${total}`);
      if (typeof console.table === 'function') {
        console.table(rows);
      } else {
        console.log(rows);
      }
      if (Object.keys(summary.metrics).length > 0) {
        console.log('Metrics:', summary.metrics);
      }
      console.groupEnd();
    }
  } catch {
    // Ignore console formatting errors in restricted runtimes
  }
}
