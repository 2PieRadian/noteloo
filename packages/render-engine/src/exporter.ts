import {
  renderMidiMasterAudio,
  yieldCooperative,
  type SampleLoadProgressInfo,
} from '@noteloo/audio-engine';
import { createCompiledKeyframeEvaluator } from '@noteloo/editor-core';
import type { ExportSettings, ProjectDocument, QualityLevel } from '@noteloo/shared';
import { NotelooSceneRenderer } from '@noteloo/visual-engine';
import {
  AudioSample,
  AudioSampleSource,
  BufferTarget,
  CanvasSource,
  Mp4OutputFormat,
  Output,
  Quality,
  WebMOutputFormat,
} from 'mediabunny';
import { ensureAudioEncodersRegistered } from './audioConverter.js';
import { detectExportCapabilities, resolveExportDimensions } from './capabilities.js';
import {
  ExportPipelineTracker,
  StageEtaEstimator,
  formatMegabytes,
  formatTimingMs,
  logExportTimingSummary,
  yieldForPaint,
  type ExportEtaScope,
  type ExportStageRecord,
  type ExportTimingSummary,
} from './progressTracker.js';

export type VideoExportPhase =
  | 'preparing'
  | 'samples'
  | 'audio'
  | 'encoder'
  | 'frames'
  | 'muxing'
  | 'finalizing'
  | 'completed';

export interface ExportProgressEvent {
  phase: VideoExportPhase;
  percent: number;
  currentFrame: number;
  totalFrames: number;
  message: string;
  stageLabel: string;
  detail: string;
  elapsedMs: number;
  estimatedRemainingSec: number | null;
  etaScope: ExportEtaScope | null;
  framesPerSec?: number;
  stages: ExportStageRecord[];
}

export interface ExportResult {
  blob: Blob;
  mimeType: string;
  fileName: string;
  durationSec: number;
  width: number;
  height: number;
  sizeBytes: number;
  timings: ExportTimingSummary;
}

function nowMs(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

function sanitizeFilename(title: string): string {
  return (
    title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'noteloo-render'
  );
}

function isSampledGrandPreset(preset: ProjectDocument['scene']['audio']['preset']): boolean {
  return (
    preset === 'salamander' ||
    preset === 'concert-grand' ||
    preset === 'rich-grand' ||
    preset === 'reference-grand'
  );
}

function checkAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new DOMException('Export canceled', 'AbortError');
  }
}

/**
 * Deterministic timeline-based video + audio exporter using WebCodecs & Mediabunny.
 * Steps through exact frame timestamps at locked 1x target resolution rather than
 * recording the live UI viewport, with full multi-stage progress and timing telemetry.
 */
export async function exportProjectVideo(
  project: ProjectDocument,
  settings: ExportSettings,
  quality: QualityLevel,
  onProgress?: (ev: ExportProgressEvent) => void,
  signal?: AbortSignal,
): Promise<ExportResult> {
  checkAborted(signal);

  const { width, height } = resolveExportDimensions(settings.aspectRatio, settings.resolution);
  const startTime = Math.max(0, settings.startTime);
  const endTime = Math.max(startTime + 1, settings.endTime || project.duration || 10);
  const durationSec = endTime - startTime;
  const frameDuration = 1 / settings.frameRate;
  const totalFrames = Math.max(1, Math.ceil(durationSec * settings.frameRate));
  const willRenderAudio = Boolean(settings.includeAudio && project.midi);
  const willLoadSamples = willRenderAudio && isSampledGrandPreset(project.scene.audio.preset);

  const tracker = new ExportPipelineTracker([
    { id: 'init', label: 'Initialize renderer', weight: 4 },
    { id: 'samples', label: 'Load piano samples', weight: willLoadSamples ? 12 : 0.01 },
    { id: 'audio-render', label: 'Render studio audio', weight: willRenderAudio ? 14 : 0.01 },
    { id: 'encoder-setup', label: 'Configure encoders', weight: 2 },
    { id: 'video-frames', label: 'Render & encode frames', weight: 58 },
    { id: 'audio-mux', label: 'Encode & mux audio', weight: willRenderAudio ? 6 : 0.01 },
    { id: 'finalizing', label: 'Finalize video file', weight: 4 },
  ]);

  tracker.setMetric('resolution', `${width}×${height}`);
  tracker.setMetric('frameRate', `${settings.frameRate} fps`);
  tracker.setMetric('format', settings.format.toUpperCase());
  tracker.setMetric('quality', quality);
  tracker.setMetric('pixelRatio', '1x (locked)');
  tracker.setMetric('durationSec', Number(durationSec.toFixed(2)));
  tracker.setMetric('totalFrames', totalFrames);
  tracker.setMetric('audioPreset', willRenderAudio ? project.scene.audio.preset : 'none');

  if (!willLoadSamples) {
    tracker.skipStage('samples', willRenderAudio ? 'Synth preset (no sample bank)' : 'Audio disabled');
  }
  if (!willRenderAudio) {
    tracker.skipStage('audio-render', 'Audio disabled');
    tracker.skipStage('audio-mux', 'Audio disabled');
  }

  let currentFrame = 0;
  let lastFps: number | undefined = undefined;

  const emit = (phase: VideoExportPhase, isFinal = false): void => {
    const snap = tracker.snapshot(nowMs(), isFinal);
    onProgress?.({
      phase,
      percent: snap.percent,
      currentFrame,
      totalFrames,
      message: snap.detail,
      stageLabel: snap.activeStageLabel,
      detail: snap.detail,
      elapsedMs: snap.elapsedMs,
      estimatedRemainingSec: snap.estimatedRemainingSec,
      etaScope: snap.etaScope,
      framesPerSec: lastFps,
      stages: snap.stages,
    });
  };

  // Stage 1: Initialize renderer — emit 0% immediately and yield so UI paints 0% right away
  tracker.startStage('init', `Starting ${width}×${height} @ ${settings.frameRate}fps export...`);
  emit('preparing');
  await yieldForPaint();
  checkAborted(signal);

  tracker.updateStage('init', 0.25, {
    detail: 'Checking browser WebCodecs video & audio support...',
  });
  emit('preparing');

  const caps = await detectExportCapabilities();
  checkAborted(signal);
  if (!caps.webCodecsVideo) {
    throw new Error(
      'WebCodecs VideoEncoder is not available in this browser. Please use Desktop Chrome or Edge for MP4/WebM export.',
    );
  }

  tracker.updateStage('init', 0.55, {
    detail: `Creating isolated ${width}×${height} WebGL render surface...`,
  });
  emit('preparing');
  await yieldCooperative();
  checkAborted(signal);

  // Create isolated render surface (OffscreenCanvas if supported, else hidden HTMLCanvasElement)
  const useOffscreen = typeof OffscreenCanvas !== 'undefined';
  const renderCanvas: HTMLCanvasElement | OffscreenCanvas = useOffscreen
    ? new OffscreenCanvas(width, height)
    : Object.assign(document.createElement('canvas'), { width, height });

  // Lock fixedPixelRatio: 1 so 1080p renders at exact 1920x1080 even on 1.5x/2x HiDPI screens
  const sceneRenderer = new NotelooSceneRenderer(
    { canvas: renderCanvas, width, height },
    project.scene,
    {
      interactive: false,
      preserveDrawingBuffer: true,
      fixedPixelRatio: 1,
      initialQuality: quality,
    },
  );
  sceneRenderer.setQuality(quality);
  sceneRenderer.setMidi(project.midi);
  sceneRenderer.resize(width, height);

  tracker.updateStage('init', 0.85, {
    detail: 'Loading scene textures and visual assets...',
  });
  emit('preparing');
  await sceneRenderer.waitForAssets();
  checkAborted(signal);

  tracker.completeStage('init', `${width}×${height} @ ${settings.frameRate}fps ready`);
  emit('preparing');

  try {
    // Stage 2 & 3: Piano sample loading + Offline Studio Audio Rendering
    let audioBuffer: AudioBuffer | null = null;
    if (willRenderAudio && project.midi) {
      checkAborted(signal);

      let sampleEta: StageEtaEstimator | null = null;
      let audioEta: StageEtaEstimator | null = null;
      let lastSampleEmitMs = 0;
      let lastAudioEmitMs = 0;
      let sampleInfoFinal: SampleLoadProgressInfo | undefined = undefined;

      if (willLoadSamples) {
        tracker.startStage('samples', 'Checking cached studio piano samples...');
        emit('samples');
        await yieldCooperative();
      }

      const masterAudio = await renderMidiMasterAudio(
        project.midi,
        project.scene.audio,
        startTime,
        endTime,
        48000,
        {
          signal,
          onPhaseChange: (audioPhase) => {
            if (audioPhase === 'samples' && willLoadSamples) {
              sampleEta = new StageEtaEstimator({
                minElapsedMs: 800,
                minUnits: 3,
                minFraction: 0.05,
              });
              tracker.startStage('samples', 'Preparing studio piano samples...');
              emit('samples');
            } else if (audioPhase === 'rendering') {
              if (willLoadSamples) {
                const summaryText = sampleInfoFinal
                  ? sampleInfoFinal.fetchedCount === 0
                    ? `All ${sampleInfoFinal.total} samples ready from cache`
                    : `${sampleInfoFinal.fetchedCount} loaded (${formatMegabytes(sampleInfoFinal.bytesLoaded)})${sampleInfoFinal.cachedCount > 0 ? ` • ${sampleInfoFinal.cachedCount} cached` : ''}`
                  : 'Piano samples ready';
                tracker.completeStage('samples', summaryText);
              }
              audioEta = new StageEtaEstimator({
                minElapsedMs: 800,
                minUnits: 30,
                minFraction: 0.08,
              });
              tracker.startStage('audio-render', 'Mixing deterministic piano audio track...');
              emit('audio');
            } else if (audioPhase === 'reverb') {
              tracker.updateStage('audio-render', 0.85, {
                detail: 'Applying stereo room reverb...',
                estimatedRemainingSec: null,
              });
              emit('audio');
            } else if (audioPhase === 'postprocess') {
              tracker.updateStage('audio-render', 0.96, {
                detail: 'Mastering studio audio (peak guard & levels)...',
                estimatedRemainingSec: null,
              });
              emit('audio');
            }
          },
          onSampleProgress: (completed, total, info) => {
            if (!willLoadSamples) return;
            sampleInfoFinal = info;
            const tNow = nowMs();
            const frac = total > 0 ? completed / total : 1;
            const isBoundary = completed === 0 || completed >= total;
            if (!isBoundary && tNow - lastSampleEmitMs < 65) return;
            lastSampleEmitMs = tNow;

            let detail: string;
            if (info && info.fetchedCount === 0 && completed >= total) {
              detail = `All ${total} piano samples ready from cache`;
            } else if (info) {
              const sizeStr = info.bytesLoaded > 0 ? ` • ${formatMegabytes(info.bytesLoaded)}` : '';
              const cacheStr = info.cachedCount > 0 ? ` (${info.cachedCount} cached)` : '';
              detail = `Loading piano samples (${completed}/${total}${sizeStr})${cacheStr}`;
            } else {
              detail = `Loading piano samples (${completed}/${total})`;
            }

            const etaSec =
              info && info.fetchedCount === 0 && completed >= total
                ? 0
                : sampleEta?.update(completed, total, tNow) ?? null;

            tracker.updateStage('samples', frac, {
              detail,
              estimatedRemainingSec: etaSec,
              etaScope: etaSec !== null ? 'step' : null,
              atMs: tNow,
            });
            emit('samples');
          },
          onRenderProgress: (fraction, info) => {
            const tNow = nowMs();
            const isBoundary = fraction <= 0 || fraction >= 0.99;
            if (!isBoundary && tNow - lastAudioEmitMs < 70) return;
            lastAudioEmitMs = tNow;

            let detail: string;
            let etaSec: number | null = null;
            if (info.substage === 'reverb') {
              detail = `Applying room reverb (${Math.round(info.currentSec)}s / ${Math.round(info.totalSec)}s)`;
            } else if (info.substage === 'postprocess') {
              detail = 'Mastering studio audio...';
            } else if (info.totalNotes && info.totalNotes > 0) {
              const doneNotes = info.renderedNotes ?? 0;
              detail = `Mixing piano audio (${doneNotes.toLocaleString()} / ${info.totalNotes.toLocaleString()} notes)`;
              etaSec = audioEta?.update(doneNotes, info.totalNotes, tNow) ?? null;
            } else {
              detail = `Synthesizing piano audio (${info.currentSec.toFixed(0)}s / ${info.totalSec.toFixed(0)}s)`;
              etaSec = audioEta?.update(info.currentSec, info.totalSec, tNow) ?? null;
            }

            tracker.updateStage('audio-render', Math.min(0.95, fraction * 0.95), {
              detail,
              estimatedRemainingSec: etaSec,
              etaScope: etaSec !== null ? 'step' : null,
              atMs: tNow,
            });
            emit('audio');
          },
        },
      );

      audioBuffer = masterAudio.audioBuffer;
      const t = masterAudio.timings;
      tracker.setMetric('audioNotes', t.noteCount);
      tracker.setMetric('audioMixMs', Math.round(t.mixMs));
      tracker.setMetric('audioReverbMs', Math.round(t.reverbMs));
      if (t.sampleStats) {
        tracker.setMetric('samplesDownloaded', t.sampleStats.downloaded);
        tracker.setMetric('samplesCached', t.sampleStats.cached);
        tracker.setMetric('samplesBytesMB', Number((t.sampleStats.bytesLoaded / (1024 * 1024)).toFixed(2)));
      }

      const audioDetail =
        t.reverbMs > 10
          ? `${t.noteCount.toLocaleString()} notes mixed (${formatTimingMs(t.mixMs)} + ${formatTimingMs(t.reverbMs)} reverb)`
          : `${t.noteCount.toLocaleString()} notes mixed (${formatTimingMs(t.mixMs)})`;
      tracker.completeStage('audio-render', audioDetail);
      emit('audio');
    }

    checkAborted(signal);

    // Stage 4: Configure encoders & output container
    const useMp4 = settings.format === 'mp4';
    const codecSummary = useMp4 ? 'H.264 + AAC (MP4)' : 'VP9 + Opus (WebM)';
    tracker.startStage('encoder-setup', `Configuring ${codecSummary} encoders...`);
    emit('encoder');
    await yieldCooperative();

    if (useMp4 && audioBuffer) {
      await ensureAudioEncodersRegistered();
    }
    checkAborted(signal);

    const target = new BufferTarget();
    const format = useMp4 ? new Mp4OutputFormat({ fastStart: 'in-memory' }) : new WebMOutputFormat();
    const output = new Output({ format, target });

    const keyFrameIntervalSec = 2;
    const keyFrameCadence = Math.max(1, settings.frameRate * keyFrameIntervalSec);

    const videoSource = new CanvasSource(renderCanvas, {
      codec: useMp4 ? 'avc' : 'vp9',
      quality: new Quality({ bitrate: settings.videoBitrateMbps * 1_000_000 }),
      keyFrameInterval: keyFrameIntervalSec,
    });
    output.addVideoTrack(videoSource, { frameRate: settings.frameRate });

    let audioSource: AudioSampleSource | null = null;
    if (audioBuffer) {
      audioSource = new AudioSampleSource({
        codec: useMp4 ? 'aac' : 'opus',
        quality: new Quality({ bitrate: settings.audioBitrateKbps * 1000 }),
      });
      output.addAudioTrack(audioSource);
    }

    await output.start();

    // Pre-warm particles slightly before startTime for smooth frame 0
    if (startTime > 0) {
      tracker.updateStage('encoder-setup', 0.7, {
        detail: 'Pre-warming visual effects & particle state...',
      });
      emit('encoder');
      for (let w = -10; w < 0; w++) {
        const wt = Math.max(0, startTime + w * frameDuration);
        sceneRenderer.updateAndRender(wt, frameDuration);
      }
    }

    // Pre-compile keyframes once so the per-frame render loop allocates zero Maps/arrays
    const keyframesActive = (project.scene.keyframesEnabled ?? true) && project.keyframes.length > 0;
    const compiledKeyframes = keyframesActive
      ? createCompiledKeyframeEvaluator(project.scene, project.keyframes)
      : null;

    tracker.completeStage('encoder-setup', `${codecSummary} ready`);
    emit('encoder');

    // Stage 5: Deterministic frame-by-frame rendering & WebCodecs encoding
    tracker.startStage('video-frames', `Rendering frame 0 / ${totalFrames.toLocaleString()}...`);
    emit('frames');
    await yieldCooperative();

    const frameStartMs = nowMs();
    const frameEta = new StageEtaEstimator({
      startMs: frameStartMs,
      minElapsedMs: 900,
      minUnits: 12,
      minFraction: 0.02,
    });
    let lastUiUpdateMs = frameStartMs;
    // Small conservative buffer for remaining audio-mux + MP4 fast-start finalize
    const postFramesBufferSec = audioBuffer ? Math.min(4, Math.max(0.8, durationSec * 0.012)) : 0.4;

    for (let f = 0; f < totalFrames; f++) {
      if (signal?.aborted) {
        await output.cancel();
        throw new DOMException('Export canceled', 'AbortError');
      }

      const songTime = startTime + f * frameDuration;
      if (compiledKeyframes) {
        const resolvedScene = compiledKeyframes.evaluate(songTime);
        sceneRenderer.applyKeyframeOverrides(resolvedScene, compiledKeyframes.hasCameraKeyframes);
      }

      sceneRenderer.updateAndRender(songTime, frameDuration);

      const timestampSec = f * frameDuration;
      await videoSource.add(timestampSec, frameDuration, {
        keyFrame: f % keyFrameCadence === 0,
      });

      currentFrame = f + 1;
      const tNow = nowMs();
      const isLast = f === totalFrames - 1;
      // Wall-clock paced UI updates (~12 Hz) with non-throttled MessageChannel yield
      if (isLast || tNow - lastUiUpdateMs >= 80) {
        lastUiUpdateMs = tNow;
        const avgFps = frameEta.getAverageRate(currentFrame, tNow);
        lastFps = avgFps > 0 ? Number(avgFps.toFixed(1)) : undefined;
        const framesRemainingSec = frameEta.update(currentFrame, totalFrames, tNow);
        const totalEtaSec =
          framesRemainingSec !== null ? framesRemainingSec + (isLast ? 0 : postFramesBufferSec) : null;
        const speedMult = avgFps > 0 ? avgFps / settings.frameRate : 0;
        const fpsLabel =
          avgFps > 0.5
            ? ` • ${avgFps.toFixed(0)} fps (${speedMult.toFixed(2)}× realtime)`
            : '';

        tracker.updateStage('video-frames', currentFrame / totalFrames, {
          detail: `Frame ${currentFrame.toLocaleString()} / ${totalFrames.toLocaleString()}${fpsLabel}`,
          estimatedRemainingSec: totalEtaSec,
          etaScope: totalEtaSec !== null ? 'overall' : null,
          atMs: tNow,
        });
        emit('frames');

        if (!isLast) {
          await yieldCooperative();
        }
      }
    }

    videoSource.close();
    const videoLoopMs = Math.max(1, nowMs() - frameStartMs);
    const finalAvgFps = (totalFrames * 1000) / videoLoopMs;
    lastFps = Number(finalAvgFps.toFixed(1));
    tracker.setMetric('avgRenderFps', Number(finalAvgFps.toFixed(1)));
    tracker.setMetric('realtimeFactor', `${(finalAvgFps / settings.frameRate).toFixed(2)}×`);
    tracker.completeStage(
      'video-frames',
      `${totalFrames.toLocaleString()} frames @ ${finalAvgFps.toFixed(1)} fps avg`,
    );
    emit('frames');

    // Stage 6: Chunked Audio Encoding & Muxing with live progress
    if (audioSource && audioBuffer) {
      checkAborted(signal);
      const audioCodecLabel = useMp4 ? 'AAC' : 'Opus';
      tracker.startStage('audio-mux', `Encoding ${audioCodecLabel} audio track (0%)...`);
      emit('muxing');
      await yieldCooperative();

      const numChannels = audioBuffer.numberOfChannels;
      const totalSamples = audioBuffer.length;
      const sr = audioBuffer.sampleRate;
      const channelData: Float32Array[] = [];
      for (let c = 0; c < numChannels; c++) {
        channelData.push(audioBuffer.getChannelData(c));
      }

      const chunkFrames = Math.min(totalSamples, Math.max(16384, sr * 2));
      const reusablePlanar = new Float32Array(chunkFrames * numChannels);
      const muxEta = new StageEtaEstimator({ minElapsedMs: 600, minUnits: 2, minFraction: 0.1 });
      let lastMuxEmitMs = nowMs();

      for (let offset = 0; offset < totalSamples; offset += chunkFrames) {
        if (signal?.aborted) {
          await output.cancel();
          throw new DOMException('Export canceled', 'AbortError');
        }
        const len = Math.min(chunkFrames, totalSamples - offset);
        const planar =
          len === chunkFrames ? reusablePlanar : new Float32Array(len * numChannels);
        for (let c = 0; c < numChannels; c++) {
          planar.set(channelData[c]!.subarray(offset, offset + len), c * len);
        }

        const sample = new AudioSample({
          data: planar,
          format: 'f32-planar',
          numberOfChannels: numChannels,
          sampleRate: sr,
          timestamp: offset / sr,
        });
        try {
          await audioSource.add(sample);
        } finally {
          sample.close();
        }

        const doneSamples = Math.min(totalSamples, offset + len);
        const tNow = nowMs();
        if (doneSamples >= totalSamples || tNow - lastMuxEmitMs >= 75) {
          lastMuxEmitMs = tNow;
          const frac = doneSamples / Math.max(1, totalSamples);
          const etaSec = muxEta.update(doneSamples, totalSamples, tNow);
          tracker.updateStage('audio-mux', frac, {
            detail: `Encoding ${audioCodecLabel} audio (${Math.round(frac * 100)}%)`,
            estimatedRemainingSec: etaSec !== null ? etaSec + 0.4 : null,
            etaScope: etaSec !== null ? 'overall' : null,
            atMs: tNow,
          });
          emit('muxing');
          await yieldCooperative();
        }
      }

      audioSource.close();
      tracker.completeStage('audio-mux', `${audioCodecLabel} audio encoded & synchronized`);
      emit('muxing');
    }

    // Stage 7: Finalize container (flush encoders + write MP4 fast-start moov / WebM cues)
    tracker.startStage(
      'finalizing',
      useMp4
        ? 'Flushing encoders & writing fast-start MP4 index...'
        : 'Flushing encoders & writing WebM container...',
    );
    emit('finalizing');
    await yieldCooperative();

    await output.finalize();

    const buffer = target.buffer;
    if (!buffer) {
      throw new Error('Container muxing failed to produce an output buffer.');
    }

    const mimeType = useMp4 ? 'video/mp4' : 'video/webm';
    const ext = useMp4 ? 'mp4' : 'webm';
    const blob = new Blob([buffer], { type: mimeType });

    tracker.setMetric('outputSizeMB', Number((blob.size / (1024 * 1024)).toFixed(2)));
    tracker.completeStage('finalizing', `${(blob.size / (1024 * 1024)).toFixed(2)} MB ${ext.toUpperCase()} ready`);
    tracker.completeAll(
      `Export complete in ${formatTimingMs(tracker.buildSummary().totalDurationMs)}.`,
    );

    const timings = tracker.buildSummary();
    logExportTimingSummary('Video', timings);
    emit('completed', true);

    return {
      blob,
      mimeType,
      fileName: `${sanitizeFilename(project.title)}-${settings.resolution}.${ext}`,
      durationSec,
      width,
      height,
      sizeBytes: blob.size,
      timings,
    };
  } finally {
    sceneRenderer.dispose();
  }
}
