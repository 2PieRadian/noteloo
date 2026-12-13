import { renderMidiToAudioBuffer } from '@noteloo/audio-engine';
import { evaluateKeyframesAtTime } from '@noteloo/editor-core';
import type { ExportSettings, ProjectDocument, QualityLevel } from '@noteloo/shared';
import { NotelooSceneRenderer } from '@noteloo/visual-engine';
import {
  AudioBufferSource,
  BufferTarget,
  CanvasSource,
  Mp4OutputFormat,
  Output,
  WebMOutputFormat,
} from 'mediabunny';
import { detectExportCapabilities, resolveExportDimensions } from './capabilities.js';

export interface ExportProgressEvent {
  phase: 'preparing' | 'audio' | 'frames' | 'finalizing' | 'completed';
  percent: number;
  currentFrame: number;
  totalFrames: number;
  message: string;
}

export interface ExportResult {
  blob: Blob;
  mimeType: string;
  fileName: string;
  durationSec: number;
  width: number;
  height: number;
  sizeBytes: number;
}

function sanitizeFilename(title: string): string {
  return (
    title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'noteloo-render'
  );
}

/**
 * Deterministic timeline-based video + audio exporter using WebCodecs & Mediabunny.
 * Steps through exact frame timestamps rather than recording the live UI viewport.
 */
export async function exportProjectVideo(
  project: ProjectDocument,
  settings: ExportSettings,
  quality: QualityLevel,
  onProgress?: (ev: ExportProgressEvent) => void,
  signal?: AbortSignal,
): Promise<ExportResult> {
  const caps = await detectExportCapabilities();
  const { width, height } = resolveExportDimensions(settings.aspectRatio, settings.resolution);

  const startTime = Math.max(0, settings.startTime);
  const endTime = Math.max(startTime + 1, settings.endTime || project.duration || 10);
  const durationSec = endTime - startTime;
  const frameDuration = 1 / settings.frameRate;
  const totalFrames = Math.max(1, Math.ceil(durationSec * settings.frameRate));

  onProgress?.({
    phase: 'preparing',
    percent: 2,
    currentFrame: 0,
    totalFrames,
    message: `Initializing ${width}x${height} @ ${settings.frameRate}fps deterministic renderer...`,
  });

  // Create isolated render surface (OffscreenCanvas if supported, else hidden HTMLCanvasElement)
  const useOffscreen = typeof OffscreenCanvas !== 'undefined';
  const renderCanvas: HTMLCanvasElement | OffscreenCanvas = useOffscreen
    ? new OffscreenCanvas(width, height)
    : Object.assign(document.createElement('canvas'), { width, height });

  const sceneRenderer = new NotelooSceneRenderer(
    { canvas: renderCanvas, width, height },
    project.scene,
    { interactive: false, preserveDrawingBuffer: true },
  );
  sceneRenderer.setQuality(quality);
  sceneRenderer.setMidi(project.midi);
  sceneRenderer.resize(width, height);
  await sceneRenderer.waitForAssets();

  try {
    // 1. Offline Audio Rendering
    let audioBuffer: AudioBuffer | null = null;
    if (settings.includeAudio && project.midi) {
      if (signal?.aborted) throw new DOMException('Export canceled', 'AbortError');
      onProgress?.({
        phase: 'audio',
        percent: 8,
        currentFrame: 0,
        totalFrames,
        message: 'Synthesizing deterministic studio audio track...',
      });
      audioBuffer = await renderMidiToAudioBuffer(
        project.midi,
        project.scene.audio,
        startTime,
        endTime,
        48000,
      );
    }

    if (!caps.webCodecsVideo) {
      throw new Error(
        'WebCodecs VideoEncoder is not available in this browser. Please use Desktop Chrome or Edge for MP4/WebM export.',
      );
    }

    const useMp4 = settings.format === 'mp4';
    const target = new BufferTarget();
    const format = useMp4 ? new Mp4OutputFormat({ fastStart: 'in-memory' }) : new WebMOutputFormat();
    const output = new Output({ format, target });

    const videoSource = new CanvasSource(renderCanvas, {
      codec: useMp4 ? 'avc' : 'vp9',
      bitrate: settings.videoBitrateMbps * 1_000_000,
    });
    output.addVideoTrack(videoSource, { frameRate: settings.frameRate });

    let audioSource: AudioBufferSource | null = null;
    if (audioBuffer) {
      audioSource = new AudioBufferSource({
        codec: useMp4 ? 'aac' : 'opus',
        bitrate: settings.audioBitrateKbps * 1000,
      });
      output.addAudioTrack(audioSource);
    }

    await output.start();

    // Pre-warm particles slightly before startTime for smooth frame 0
    if (startTime > 0) {
      for (let w = -10; w < 0; w++) {
        const wt = Math.max(0, startTime + w * frameDuration);
        sceneRenderer.updateAndRender(wt, frameDuration);
      }
    }

    // 2. Deterministic frame-by-frame stepping
    for (let f = 0; f < totalFrames; f++) {
      if (signal?.aborted) {
        await output.cancel();
        throw new DOMException('Export canceled', 'AbortError');
      }

      const songTime = startTime + f * frameDuration;
      if ((project.scene.keyframesEnabled ?? true) && project.keyframes.length > 0) {
        const resolvedScene = evaluateKeyframesAtTime(
          project.scene,
          project.keyframes,
          songTime,
        );
        sceneRenderer.applySceneConfig(resolvedScene);
      }

      sceneRenderer.updateAndRender(songTime, frameDuration);

      const timestampSec = f * frameDuration;
      await videoSource.add(timestampSec, frameDuration, {
        keyFrame: f % settings.frameRate === 0,
      });

      if (f % 4 === 0 || f === totalFrames - 1) {
        const pct = Math.min(92, Math.round(12 + ((f + 1) / totalFrames) * 80));
        onProgress?.({
          phase: 'frames',
          percent: pct,
          currentFrame: f + 1,
          totalFrames,
          message: `Rendering frame ${f + 1} / ${totalFrames}`,
        });
        // Yield briefly to keep UI responsive
        await new Promise((r) => setTimeout(r, 0));
      }
    }

    // 3. Encode & mux audio
    if (audioSource && audioBuffer) {
      onProgress?.({
        phase: 'finalizing',
        percent: 95,
        currentFrame: totalFrames,
        totalFrames,
        message: 'Muxing synchronized audio & video container...',
      });
      await audioSource.add(audioBuffer);
    }

    await output.finalize();

    const buffer = target.buffer;
    if (!buffer) {
      throw new Error('Container muxing failed to produce an output buffer.');
    }

    const mimeType = useMp4 ? 'video/mp4' : 'video/webm';
    const ext = useMp4 ? 'mp4' : 'webm';
    const blob = new Blob([buffer], { type: mimeType });

    onProgress?.({
      phase: 'completed',
      percent: 100,
      currentFrame: totalFrames,
      totalFrames,
      message: 'Export complete.',
    });

    return {
      blob,
      mimeType,
      fileName: `${sanitizeFilename(project.title)}-${settings.resolution}.${ext}`,
      durationSec,
      width,
      height,
      sizeBytes: blob.size,
    };
  } finally {
    sceneRenderer.dispose();
  }
}
