import type {
  ExportAspectRatio,
  ExportFrameRate,
  ExportResolution,
} from '@noteloo/shared';

export interface ExportDimensions {
  width: number;
  height: number;
}

export function resolveExportDimensions(
  aspectRatio: ExportAspectRatio,
  resolution: ExportResolution,
): ExportDimensions {
  const shortSideMap: Record<ExportResolution, number> = {
    '720p': 720,
    '1080p': 1080,
    '1440p': 1440,
    '4k': 2160,
  };
  const base = shortSideMap[resolution];

  if (aspectRatio === '9:16') {
    const h = Math.round((base * 16) / 9);
    return { width: base % 2 === 0 ? base : base + 1, height: h % 2 === 0 ? h : h + 1 };
  }
  if (aspectRatio === '1:1') {
    return { width: base, height: base };
  }
  // 16:9
  const w = Math.round((base * 16) / 9);
  return { width: w % 2 === 0 ? w : w + 1, height: base % 2 === 0 ? base : base + 1 };
}

export interface ExportCapabilityReport {
  webCodecsVideo: boolean;
  webCodecsAudio: boolean;
  supports4k: boolean;
  supports120fps: boolean;
  recommendedFormat: 'mp4' | 'webm';
  notes: string[];
}

export async function detectExportCapabilities(): Promise<ExportCapabilityReport> {
  const hasVideoEncoder = typeof VideoEncoder !== 'undefined';
  const hasAudioEncoder = typeof AudioEncoder !== 'undefined';
  const notes: string[] = [];

  let supports4k = false;
  let supports120fps = false;

  if (hasVideoEncoder && typeof VideoEncoder.isConfigSupported === 'function') {
    try {
      const uhd = await VideoEncoder.isConfigSupported({
        codec: 'avc1.42001f',
        width: 3840,
        height: 2160,
        bitrate: 25_000_000,
        framerate: 60,
      });
      supports4k = Boolean(uhd.supported);

      const hfr = await VideoEncoder.isConfigSupported({
        codec: 'avc1.42001f',
        width: 1920,
        height: 1080,
        bitrate: 18_000_000,
        framerate: 120,
      });
      supports120fps = Boolean(hfr.supported);
    } catch {
      notes.push('Hardware codec probe fell back to 1080p/60fps baseline.');
    }
  } else {
    notes.push('WebCodecs VideoEncoder unavailable; MediaRecorder WebM fallback will be used.');
  }

  return {
    webCodecsVideo: hasVideoEncoder,
    webCodecsAudio: hasAudioEncoder,
    supports4k,
    supports120fps,
    recommendedFormat: hasVideoEncoder ? 'mp4' : 'webm',
    notes,
  };
}

export function estimateExportSizeMb(
  durationSec: number,
  videoBitrateMbps: number,
  audioBitrateKbps: number,
  frameRate: ExportFrameRate,
): number {
  const fpsFactor = frameRate === 120 ? 1.25 : frameRate === 60 ? 1 : 0.75;
  const totalMbps = videoBitrateMbps * fpsFactor + audioBitrateKbps / 1000;
  return Math.max(0.5, Number(((totalMbps * durationSec) / 8).toFixed(1)));
}
