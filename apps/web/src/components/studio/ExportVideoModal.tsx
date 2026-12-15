import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useStudioStore } from '@noteloo/editor-core';
import {
  detectExportCapabilities,
  estimateExportSizeMb,
  exportProjectVideo,
  formatTimingMs,
  resolveExportDimensions,
  type ExportCapabilityReport,
  type ExportProgressEvent,
  type ExportResult,
} from '@noteloo/render-engine';
import type { ExportAspectRatio, ExportFrameRate, ExportResolution } from '@noteloo/shared';
import {
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Switch,
} from '@noteloo/ui';
import { Download, Film, Loader2, XCircle } from 'lucide-react';
import { createApiClient } from '../../lib/apiClient.js';
import { useNotelooAuth } from '../../lib/authProvider.js';
import { notifyToast } from '../../lib/toast.js';
import { ExportProgressCard, ExportTimingBreakdownCard } from './ExportProgressCard.js';

export function ExportVideoPanel({
  active = true,
  onClose,
  onRenderingChange,
}: {
  active?: boolean;
  onClose?: () => void;
  onRenderingChange?: (rendering: boolean) => void;
}): React.JSX.Element {
  const project = useStudioStore((s) => s.project);
  const quality = useStudioStore((s) => s.quality);
  const updateExportSettings = useStudioStore((s) => s.updateExportSettings);

  const { getToken } = useNotelooAuth();
  const api = useMemo(() => createApiClient(getToken), [getToken]);

  const [caps, setCaps] = useState<ExportCapabilityReport | null>(null);
  const [rendering, setRendering] = useState(false);
  const [progress, setProgress] = useState<ExportProgressEvent | null>(null);
  const [exportStartedAtMs, setExportStartedAtMs] = useState<number>(0);
  const [result, setResult] = useState<ExportResult | null>(null);
  const [downloadUrl, setDownloadUrl] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    onRenderingChange?.(rendering);
  }, [rendering, onRenderingChange]);

  useEffect(() => {
    if (active) {
      void detectExportCapabilities().then(setCaps);
    }
    return () => {
      if (downloadUrl) URL.revokeObjectURL(downloadUrl);
    };
  }, [active]);

  if (!project) return <div />;

  const settings = project.exportSettings;
  const dims = resolveExportDimensions(settings.aspectRatio, settings.resolution);
  const spanSec = Math.max(1, (settings.endTime || project.duration) - settings.startTime);
  const estMb = estimateExportSizeMb(
    spanSec,
    settings.videoBitrateMbps,
    settings.audioBitrateKbps,
    settings.frameRate,
  );

  const handleStartExport = async () => {
    setErrorMsg(null);
    setResult(null);
    if (downloadUrl) {
      URL.revokeObjectURL(downloadUrl);
      setDownloadUrl(null);
    }

    const controller = new AbortController();
    abortRef.current = controller;
    const startedMs = performance.now();
    setExportStartedAtMs(startedMs);
    setProgress({
      phase: 'preparing',
      percent: 0,
      currentFrame: 0,
      totalFrames: Math.max(1, Math.ceil(spanSec * settings.frameRate)),
      message: `Starting ${dims.width}×${dims.height} @ ${settings.frameRate}fps export...`,
      stageLabel: 'Initialize renderer',
      detail: `Starting ${dims.width}×${dims.height} @ ${settings.frameRate}fps export...`,
      elapsedMs: 0,
      estimatedRemainingSec: null,
      etaScope: null,
      stages: [],
    });
    setRendering(true);

    // Track remote export job asynchronously so API latency never delays starting at 0%
    const jobPromise = api.createExportJob(project.id, settings).catch(() => null);
    try {
      const exportOut = await exportProjectVideo(
        project,
        settings,
        quality,
        (ev) => setProgress(ev),
        controller.signal,
      );

      const url = URL.createObjectURL(exportOut.blob);
      setDownloadUrl(url);
      setResult(exportOut);

      const job = await jobPromise;
      if (job?.id) {
        await api
          .updateExportJob(job.id, {
            status: 'completed',
            progress: 100,
            fileSizeBytes: exportOut.sizeBytes,
            completedAt: new Date().toISOString(),
          })
          .catch(() => null);
      }
      notifyToast('Video export ready', {
        description: `${exportOut.fileName} (${(exportOut.sizeBytes / (1024 * 1024)).toFixed(1)} MB) in ${formatTimingMs(exportOut.timings.totalDurationMs)}`,
        variant: 'success',
      });
    } catch (err) {
      const msg =
        err instanceof DOMException && err.name === 'AbortError'
          ? 'Export was canceled.'
          : err instanceof Error
            ? err.message
            : 'Export failed.';
      setErrorMsg(msg);
      const job = await jobPromise;
      if (job?.id) {
        await api
          .updateExportJob(job.id, { status: 'failed', errorMessage: msg })
          .catch(() => null);
      }
    } finally {
      setRendering(false);
      abortRef.current = null;
    }
  };

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-[#292933] bg-[#09090B] p-4 space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="flex items-center gap-2 font-display text-sm font-semibold text-[#E4E4E7]">
              <Film className="h-4 w-4 text-[#8B5CF6]" />
              Export Deterministic Studio Video
            </h3>
            <p className="text-[11px] text-[#A1A1AA]">
              Frame-accurate WebCodecs &amp; Mediabunny rendering synchronized with studio audio.
            </p>
          </div>
          <Badge variant={caps?.webCodecsVideo ? 'cyan' : 'warning'}>
            {caps?.webCodecsVideo ? 'WebCodecs Ready' : 'WebCodecs Unavailable'}
          </Badge>
        </div>

        {/* Aspect Ratio Presets */}
        <div className="space-y-1.5">
          <Label>Aspect Ratio Preset</Label>
          <div className="grid grid-cols-3 gap-2">
            {(
              [
                ['16:9', 'YouTube 16:9'],
                ['9:16', 'Shorts / Reels 9:16'],
                ['1:1', 'Square 1:1'],
              ] as [ExportAspectRatio, string][]
            ).map(([ratio, label]) => (
              <Button
                key={ratio}
                type="button"
                size="sm"
                disabled={rendering}
                variant={settings.aspectRatio === ratio ? 'default' : 'secondary'}
                onClick={() => updateExportSettings({ aspectRatio: ratio })}
              >
                {label}
              </Button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <Label>Resolution</Label>
            <Select
              disabled={rendering}
              value={settings.resolution}
              onValueChange={(v) => updateExportSettings({ resolution: v as ExportResolution })}
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="720p">720p HD</SelectItem>
                <SelectItem value="1080p">1080p Full HD (Primary)</SelectItem>
                <SelectItem value="1440p">1440p QHD</SelectItem>
                <SelectItem value="4k" disabled={caps !== null && !caps.supports4k}>
                  4K UHD {caps && !caps.supports4k ? '(Unsupported)' : ''}
                </SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1.5">
            <Label>Frame Rate</Label>
            <Select
              disabled={rendering}
              value={String(settings.frameRate)}
              onValueChange={(v) =>
                updateExportSettings({ frameRate: Number(v) as ExportFrameRate })
              }
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="30">30 FPS</SelectItem>
                <SelectItem value="60">60 FPS (Recommended)</SelectItem>
                <SelectItem value="120" disabled={caps !== null && !caps.supports120fps}>
                  120 FPS {caps && !caps.supports120fps ? '(Unsupported)' : ''}
                </SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1.5">
            <Label>Container Format</Label>
            <Select
              disabled={rendering}
              value={settings.format}
              onValueChange={(v) => updateExportSettings({ format: v as 'mp4' | 'webm' })}
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="mp4">MP4 (H.264 + AAC)</SelectItem>
                <SelectItem value="webm">WebM (VP9 + Opus)</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1.5">
            <Label>Range (Seconds)</Label>
            <div className="flex items-center gap-1.5">
              <Input
                type="number"
                min={0}
                max={project.duration}
                disabled={rendering}
                value={settings.startTime}
                onChange={(e) =>
                  updateExportSettings({ startTime: Math.max(0, Number(e.target.value)) })
                }
                className="h-8 font-mono text-xs"
              />
              <span className="text-xs text-[#A1A1AA]">to</span>
              <Input
                type="number"
                min={1}
                max={project.duration}
                disabled={rendering}
                value={settings.endTime || project.duration}
                onChange={(e) =>
                  updateExportSettings({
                    endTime: Math.min(project.duration, Math.max(1, Number(e.target.value))),
                  })
                }
                className="h-8 font-mono text-xs"
              />
            </div>
          </div>
        </div>

        <div className="flex items-center justify-between rounded-lg border border-[#292933] bg-[#121216] px-3 py-2.5">
          <div>
            <p className="text-xs font-medium text-[#E4E4E7]">Include Synchronized Audio</p>
            <p className="text-[11px] text-[#A1A1AA]">
              Render offline piano audio track directly into muxed container.
            </p>
          </div>
          <Switch
            disabled={rendering}
            checked={settings.includeAudio}
            onCheckedChange={(v) => updateExportSettings({ includeAudio: v })}
          />
        </div>
      </div>

      {/* Summary Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#292933] bg-[#1C1C23] px-3 py-2 font-mono text-[11px]">
        <span className="text-[#E4E4E7]">
          {dims.width}×{dims.height} @ {settings.frameRate}fps ({settings.format.toUpperCase()})
        </span>
        <span className="text-[#A1A1AA]">
          Duration: {spanSec.toFixed(1)}s • Est. ~{estMb} MB
        </span>
      </div>

      {/* Progress or Error */}
      {progress && rendering && (
        <ExportProgressCard progress={progress} startedAtMs={exportStartedAtMs} />
      )}

      {errorMsg && (
        <div className="flex items-center gap-2 rounded-lg border border-[#EF4444]/40 bg-[#EF4444]/10 p-3 text-xs text-[#FCA5A5]">
          <XCircle className="h-4 w-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {result && downloadUrl && (
        <div className="space-y-2">
          <div className="flex items-center justify-between rounded-lg border border-[#22C55E]/40 bg-[#22C55E]/10 p-3">
            <div>
              <p className="text-xs font-semibold text-[#E4E4E7]">{result.fileName}</p>
              <p className="font-mono text-[11px] text-[#86EFAC]">
                {(result.sizeBytes / (1024 * 1024)).toFixed(2)} MB • {result.width}×
                {result.height} • {formatTimingMs(result.timings.totalDurationMs)}
              </p>
            </div>
            <Button asChild variant="cyan" size="sm" className="gap-1.5">
              <a href={downloadUrl} download={result.fileName}>
                <Download className="h-3.5 w-3.5" />
                Download
              </a>
            </Button>
          </div>
          <ExportTimingBreakdownCard summary={result.timings} />
        </div>
      )}

      <div className="flex justify-end gap-2 pt-1">
        {rendering ? (
          <Button variant="destructive" onClick={() => abortRef.current?.abort()}>
            Cancel Export
          </Button>
        ) : (
          <>
            {onClose && (
              <Button variant="ghost" onClick={onClose}>
                Close
              </Button>
            )}
            <Button
              onClick={() => void handleStartExport()}
              disabled={caps !== null && !caps.webCodecsVideo}
              className="gap-2"
            >
              {rendering ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Film className="h-4 w-4" />
              )}
              Render Video
            </Button>
          </>
        )}
      </div>
    </div>
  );
}

export function ExportVideoModal({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}): React.JSX.Element {
  const [rendering, setRendering] = useState(false);

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (rendering && !next) return;
        onOpenChange(next);
      }}
    >
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Film className="h-5 w-5 text-[#8B5CF6]" />
            Export Deterministic Studio Video
          </DialogTitle>
          <DialogDescription>
            Frame-accurate WebCodecs &amp; Mediabunny rendering synchronized with studio audio.
          </DialogDescription>
        </DialogHeader>
        <ExportVideoPanel
          active={open}
          onClose={() => onOpenChange(false)}
          onRenderingChange={setRendering}
        />
      </DialogContent>
    </Dialog>
  );
}
