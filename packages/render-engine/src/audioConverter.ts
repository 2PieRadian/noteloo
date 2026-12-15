import {
  renderMidiMasterAudio,
  yieldCooperative,
  type RenderMidiAudioOptions,
  type SampleLoadProgressInfo,
} from '@noteloo/audio-engine';
import {
  summarizeMidiPerformance,
  type AudioBitDepth,
  type AudioEngineConfig,
  type AudioExportFormat,
  type AudioExportSettings,
  type AudioSampleRate,
  type MidiPerformanceSummary,
  type ParsedMidi,
} from '@noteloo/shared';
import { registerAacEncoder } from '@mediabunny/aac-encoder';
import { registerFlacEncoder } from '@mediabunny/flac-encoder';
import { registerMp3Encoder } from '@mediabunny/mp3-encoder';
import {
  AdtsOutputFormat,
  AudioSample,
  AudioSampleSource,
  BufferTarget,
  FlacOutputFormat,
  Mp3OutputFormat,
  Mp4OutputFormat,
  OggOutputFormat,
  Output,
  Quality,
  WavOutputFormat,
  canEncodeAudio,
  type AudioEncodingConfig,
  type OutputFormat,
} from 'mediabunny';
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

export interface AudioFormatDescriptor {
  format: AudioExportFormat;
  label: string;
  shortLabel: string;
  extension: string;
  mimeType: string;
  lossless: boolean;
  description: string;
  supportsBitDepth: boolean;
  supportsBitrate: boolean;
}

export const AUDIO_EXPORT_FORMATS: ReadonlyArray<AudioFormatDescriptor> = [
  {
    format: 'flac',
    label: 'FLAC (Lossless)',
    shortLabel: 'FLAC',
    extension: 'flac',
    mimeType: 'audio/flac',
    lossless: true,
    description: 'Studio-grade bit-exact lossless compression (16-bit or 24-bit).',
    supportsBitDepth: true,
    supportsBitrate: false,
  },
  {
    format: 'wav',
    label: 'WAV (Uncompressed PCM)',
    shortLabel: 'WAV',
    extension: 'wav',
    mimeType: 'audio/wav',
    lossless: true,
    description: 'Raw uncompressed RIFF WAVE studio master (16/24-bit PCM or 32-bit Float).',
    supportsBitDepth: true,
    supportsBitrate: false,
  },
  {
    format: 'mp3',
    label: 'MP3 (MPEG Layer III)',
    shortLabel: 'MP3',
    extension: 'mp3',
    mimeType: 'audio/mpeg',
    lossless: false,
    description: 'Universal LAME-encoded MP3 audio (up to 320 kbps).',
    supportsBitDepth: false,
    supportsBitrate: true,
  },
  {
    format: 'm4a',
    label: 'AAC (.m4a / MP4 Audio)',
    shortLabel: 'M4A / AAC',
    extension: 'm4a',
    mimeType: 'audio/mp4',
    lossless: false,
    description: 'High-efficiency AAC inside MP4 container with metadata tags (Apple / Mobile / Web).',
    supportsBitDepth: false,
    supportsBitrate: true,
  },
  {
    format: 'aac',
    label: 'AAC (.aac ADTS Stream)',
    shortLabel: 'AAC',
    extension: 'aac',
    mimeType: 'audio/aac',
    lossless: false,
    description: 'Raw ADTS AAC audio bitstream.',
    supportsBitDepth: false,
    supportsBitrate: true,
  },
  {
    format: 'ogg',
    label: 'OGG (Opus)',
    shortLabel: 'OGG Opus',
    extension: 'ogg',
    mimeType: 'audio/ogg',
    lossless: false,
    description: 'Modern transparent Opus audio in Ogg container.',
    supportsBitDepth: false,
    supportsBitrate: true,
  },
];

export type AudioExportPhase =
  | 'preparing'
  | 'samples'
  | 'rendering'
  | 'mastering'
  | 'encoding'
  | 'finalizing'
  | 'completed';

export interface AudioConversionProgressEvent {
  phase: AudioExportPhase;
  percent: number;
  currentFormat?: AudioExportFormat;
  completedFormats: number;
  totalFormats: number;
  message: string;
  stageLabel: string;
  detail: string;
  elapsedMs: number;
  estimatedRemainingSec: number | null;
  etaScope: ExportEtaScope | null;
  stages: ExportStageRecord[];
}

export interface ConvertedAudioArtifact {
  format: AudioExportFormat;
  fileName: string;
  mimeType: string;
  blob: Blob;
  bytes: Uint8Array;
  sizeBytes: number;
  durationSec: number;
  sampleRate: number;
  qualitySummary: string;
  lossless: boolean;
}

export interface AudioConversionResult {
  artifacts: ConvertedAudioArtifact[];
  masterDurationSec: number;
  sampleRate: number;
  peakDb: number;
  rmsDb: number;
  usedStudioSamples: boolean;
  performanceSummary: MidiPerformanceSummary;
  timings: ExportTimingSummary;
}

let encodersInitialized = false;
let encoderInitPromise: Promise<void> | null = null;

function nowMs(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

function isSampledGrandPreset(preset: AudioEngineConfig['preset']): boolean {
  return (
    preset === 'salamander' ||
    preset === 'concert-grand' ||
    preset === 'rich-grand' ||
    preset === 'reference-grand'
  );
}

export async function ensureAudioEncodersRegistered(): Promise<void> {
  if (encodersInitialized) return;
  if (encoderInitPromise) return encoderInitPromise;

  encoderInitPromise = (async () => {
    registerFlacEncoder();
    registerMp3Encoder();
    const nativeAac = await canEncodeAudio('aac', {
      numberOfChannels: 2,
      sampleRate: 48000,
      quality: new Quality({ bitrate: 192000 }),
    }).catch(() => false);
    if (!nativeAac) {
      registerAacEncoder();
    }
    encodersInitialized = true;
  })();

  try {
    await encoderInitPromise;
  } finally {
    encoderInitPromise = null;
  }
}

export async function detectAudioFormatSupport(): Promise<Record<AudioExportFormat, boolean>> {
  await ensureAudioEncodersRegistered();
  const [flac, wav, mp3, aac, ogg] = await Promise.all([
    canEncodeAudio('flac', { numberOfChannels: 2, sampleRate: 48000 }).catch(() => true),
    canEncodeAudio('pcm-s24', { numberOfChannels: 2, sampleRate: 48000 }).catch(() => true),
    canEncodeAudio('mp3', {
      numberOfChannels: 2,
      sampleRate: 48000,
      quality: new Quality({ bitrate: 320000 }),
    }).catch(() => true),
    canEncodeAudio('aac', {
      numberOfChannels: 2,
      sampleRate: 48000,
      quality: new Quality({ bitrate: 256000 }),
    }).catch(() => true),
    canEncodeAudio('opus', {
      numberOfChannels: 2,
      sampleRate: 48000,
      quality: new Quality({ bitrate: 192000 }),
    }).catch(() => false),
  ]);

  return {
    flac,
    wav,
    mp3,
    m4a: aac,
    aac,
    ogg,
  };
}

function sanitizeAudioFilename(title: string): string {
  return (
    title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'noteloo-piano'
  );
}

function resolveEncodingTargetForFormat(
  format: AudioExportFormat,
  sampleRate: AudioSampleRate,
  bitDepth: AudioBitDepth,
  bitrateKbps: number,
): {
  outputFormat: OutputFormat;
  encodingConfig: AudioEncodingConfig;
  effectiveSampleRate: number;
  qualitySummary: string;
  extension: string;
  mimeType: string;
  lossless: boolean;
} {
  const bitrateBps = Math.min(320, Math.max(96, bitrateKbps)) * 1000;

  switch (format) {
    case 'flac': {
      const effectiveBitDepth = bitDepth === 16 ? 16 : 24;
      const sampleFormat = effectiveBitDepth === 16 ? 's16' : 's32';
      return {
        outputFormat: new FlacOutputFormat(),
        encodingConfig: {
          codec: 'flac',
          transform: { sampleFormat },
        },
        effectiveSampleRate: sampleRate,
        qualitySummary: `Lossless ${effectiveBitDepth}-bit • ${(sampleRate / 1000).toFixed(1).replace(/\.0$/, '')} kHz`,
        extension: 'flac',
        mimeType: 'audio/flac',
        lossless: true,
      };
    }

    case 'wav': {
      const codec = bitDepth === 16 ? 'pcm-s16' : bitDepth === 32 ? 'pcm-f32' : 'pcm-s24';
      const depthLabel = bitDepth === 16 ? '16-bit PCM' : bitDepth === 32 ? '32-bit Float' : '24-bit PCM';
      return {
        outputFormat: new WavOutputFormat(),
        encodingConfig: { codec },
        effectiveSampleRate: sampleRate,
        qualitySummary: `${depthLabel} • ${(sampleRate / 1000).toFixed(1).replace(/\.0$/, '')} kHz`,
        extension: 'wav',
        mimeType: 'audio/wav',
        lossless: true,
      };
    }

    case 'mp3': {
      // LAME MP3 supports up to 48 kHz
      const targetSr = sampleRate > 48000 ? 48000 : sampleRate;
      return {
        outputFormat: new Mp3OutputFormat(),
        encodingConfig: {
          codec: 'mp3',
          quality: new Quality({ bitrate: bitrateBps }),
          ...(targetSr !== sampleRate ? { transform: { sampleRate: targetSr } } : {}),
        },
        effectiveSampleRate: targetSr,
        qualitySummary: `${bitrateKbps} kbps • ${(targetSr / 1000).toFixed(1).replace(/\.0$/, '')} kHz`,
        extension: 'mp3',
        mimeType: 'audio/mpeg',
        lossless: false,
      };
    }

    case 'm4a': {
      return {
        outputFormat: new Mp4OutputFormat({ fastStart: 'in-memory' }),
        encodingConfig: {
          codec: 'aac',
          quality: new Quality({ bitrate: bitrateBps }),
        },
        effectiveSampleRate: sampleRate,
        qualitySummary: `AAC ${bitrateKbps} kbps • ${(sampleRate / 1000).toFixed(1).replace(/\.0$/, '')} kHz`,
        extension: 'm4a',
        mimeType: 'audio/mp4',
        lossless: false,
      };
    }

    case 'aac': {
      return {
        outputFormat: new AdtsOutputFormat(),
        encodingConfig: {
          codec: 'aac',
          quality: new Quality({ bitrate: bitrateBps }),
        },
        effectiveSampleRate: sampleRate,
        qualitySummary: `ADTS AAC ${bitrateKbps} kbps • ${(sampleRate / 1000).toFixed(1).replace(/\.0$/, '')} kHz`,
        extension: 'aac',
        mimeType: 'audio/aac',
        lossless: false,
      };
    }

    case 'ogg': {
      // Opus always operates at 48 kHz
      const targetSr = 48000;
      return {
        outputFormat: new OggOutputFormat(),
        encodingConfig: {
          codec: 'opus',
          quality: new Quality({ bitrate: bitrateBps }),
          ...(sampleRate !== targetSr ? { transform: { sampleRate: targetSr } } : {}),
        },
        effectiveSampleRate: targetSr,
        qualitySummary: `Opus ${bitrateKbps} kbps • 48 kHz`,
        extension: 'ogg',
        mimeType: 'audio/ogg',
        lossless: false,
      };
    }
  }
}

function writeAscii(bytes: Uint8Array, offset: number, text: string): void {
  for (let i = 0; i < text.length; i++) {
    bytes[offset + i] = text.charCodeAt(i) & 0x7f;
  }
}

function buildInfoListChunk(tags: Array<[string, string]>): Uint8Array {
  const enc = new TextEncoder();
  const subchunks: Array<{ id: string; payload: Uint8Array; paddedLen: number }> = [];
  let listBodySize = 4; // 'INFO'

  for (const [id, value] of tags) {
    if (!value) continue;
    const raw = enc.encode(value);
    const payload = new Uint8Array(raw.length + 1); // NUL-terminated
    payload.set(raw);
    const paddedLen = payload.length + (payload.length & 1);
    subchunks.push({ id, payload, paddedLen });
    listBodySize += 8 + paddedLen;
  }

  if (subchunks.length === 0) return new Uint8Array(0);

  const out = new Uint8Array(8 + listBodySize);
  const view = new DataView(out.buffer);
  writeAscii(out, 0, 'LIST');
  view.setUint32(4, listBodySize, true);
  writeAscii(out, 8, 'INFO');

  let pos = 12;
  for (const sc of subchunks) {
    writeAscii(out, pos, sc.id);
    view.setUint32(pos + 4, sc.payload.length, true);
    out.set(sc.payload, pos + 8);
    pos += 8 + sc.paddedLen;
  }
  return out;
}

/**
 * Direct high-speed RIFF WAVE encoder (16-bit PCM, 24-bit PCM, or 32-bit IEEE Float)
 * with RIFF INFO metadata tags. Runs ~20x faster than packetized WebCodecs AudioSample slicing
 * while yielding cooperatively and reporting exact chunk progress.
 */
async function encodeFastWavArtifact(
  channels: ReadonlyArray<Float32Array>,
  sampleRate: AudioSampleRate,
  bitDepth: AudioBitDepth,
  options: {
    title: string;
    signal?: AbortSignal;
    metadataComment?: string;
    onChunkProgress?: (encodedFrames: number, totalFrames: number) => void;
  },
): Promise<ConvertedAudioArtifact> {
  const numChannels = Math.max(1, channels.length);
  const totalFrames = channels[0]?.length ?? 0;
  const isFloat = bitDepth === 32;
  const bytesPerSample = bitDepth === 16 ? 2 : bitDepth === 32 ? 4 : 3;
  const blockAlign = numChannels * bytesPerSample;
  const dataByteLength = totalFrames * blockAlign;
  const dataPad = dataByteLength & 1;

  const infoChunk = buildInfoListChunk([
    ['INAM', options.title],
    ['IART', 'Noteloo Studio Piano'],
    ['IPRD', 'MIDI Piano Studio Render'],
    ['ICMT', options.metadataComment ?? 'Converted faithfully from MIDI via Noteloo'],
  ]);

  const fmtChunkSize = isFloat ? 18 : 16;
  const factChunkSize = isFloat ? 12 : 0; // 'fact' + size(4) + sampleLength(4)
  const headerSize = 12 + (8 + fmtChunkSize) + factChunkSize + 8;
  const totalSize = headerSize + dataByteLength + dataPad + infoChunk.byteLength;

  const rawBuffer = new ArrayBuffer(totalSize);
  const bytes = new Uint8Array(rawBuffer);
  const view = new DataView(rawBuffer);

  writeAscii(bytes, 0, 'RIFF');
  view.setUint32(4, totalSize - 8, true);
  writeAscii(bytes, 8, 'WAVE');

  let pos = 12;
  writeAscii(bytes, pos, 'fmt ');
  view.setUint32(pos + 4, fmtChunkSize, true);
  view.setUint16(pos + 8, isFloat ? 3 : 1, true);
  view.setUint16(pos + 10, numChannels, true);
  view.setUint32(pos + 12, sampleRate, true);
  view.setUint32(pos + 16, sampleRate * blockAlign, true);
  view.setUint16(pos + 20, blockAlign, true);
  view.setUint16(pos + 22, bitDepth, true);
  if (isFloat) {
    view.setUint16(pos + 24, 0, true);
  }
  pos += 8 + fmtChunkSize;

  if (isFloat) {
    writeAscii(bytes, pos, 'fact');
    view.setUint32(pos + 4, 4, true);
    view.setUint32(pos + 8, totalFrames, true);
    pos += 12;
  }

  writeAscii(bytes, pos, 'data');
  view.setUint32(pos + 4, dataByteLength, true);
  pos += 8;

  const chunkFrames = Math.min(totalFrames, Math.max(65536, sampleRate * 4));
  let lastYieldMs = nowMs();

  for (let offset = 0; offset < totalFrames; offset += chunkFrames) {
    if (options.signal?.aborted) {
      throw new DOMException('Conversion canceled', 'AbortError');
    }
    const end = Math.min(totalFrames, offset + chunkFrames);

    if (bitDepth === 24) {
      if (numChannels === 2) {
        const ch0 = channels[0]!;
        const ch1 = channels[1]!;
        for (let i = offset; i < end; i++) {
          let s0 = ch0[i]!;
          if (s0 > 1) s0 = 1;
          else if (s0 < -1) s0 = -1;
          const v0 = s0 < 0 ? Math.max(-8388608, Math.round(s0 * 8388608)) : Math.min(8388607, Math.round(s0 * 8388607));
          bytes[pos++] = v0 & 0xff;
          bytes[pos++] = (v0 >> 8) & 0xff;
          bytes[pos++] = (v0 >> 16) & 0xff;

          let s1 = ch1[i]!;
          if (s1 > 1) s1 = 1;
          else if (s1 < -1) s1 = -1;
          const v1 = s1 < 0 ? Math.max(-8388608, Math.round(s1 * 8388608)) : Math.min(8388607, Math.round(s1 * 8388607));
          bytes[pos++] = v1 & 0xff;
          bytes[pos++] = (v1 >> 8) & 0xff;
          bytes[pos++] = (v1 >> 16) & 0xff;
        }
      } else {
        for (let i = offset; i < end; i++) {
          for (let c = 0; c < numChannels; c++) {
            let s = channels[c]![i]!;
            if (s > 1) s = 1;
            else if (s < -1) s = -1;
            const v = s < 0 ? Math.max(-8388608, Math.round(s * 8388608)) : Math.min(8388607, Math.round(s * 8388607));
            bytes[pos++] = v & 0xff;
            bytes[pos++] = (v >> 8) & 0xff;
            bytes[pos++] = (v >> 16) & 0xff;
          }
        }
      }
    } else if (bitDepth === 16) {
      for (let i = offset; i < end; i++) {
        for (let c = 0; c < numChannels; c++) {
          let s = channels[c]![i]!;
          if (s > 1) s = 1;
          else if (s < -1) s = -1;
          const v = s < 0 ? Math.max(-32768, Math.round(s * 32768)) : Math.min(32767, Math.round(s * 32767));
          view.setInt16(pos, v, true);
          pos += 2;
        }
      }
    } else {
      for (let i = offset; i < end; i++) {
        for (let c = 0; c < numChannels; c++) {
          view.setFloat32(pos, channels[c]![i]!, true);
          pos += 4;
        }
      }
    }

    options.onChunkProgress?.(end, totalFrames);
    if (end < totalFrames && nowMs() - lastYieldMs >= 20) {
      await yieldCooperative();
      lastYieldMs = nowMs();
    }
  }

  if (dataPad) pos += 1;
  if (infoChunk.byteLength > 0) {
    bytes.set(infoChunk, pos);
  }

  const depthLabel = bitDepth === 16 ? '16-bit PCM' : bitDepth === 32 ? '32-bit Float' : '24-bit PCM';
  const blob = new Blob([bytes], { type: 'audio/wav' });
  return {
    format: 'wav',
    fileName: `${sanitizeAudioFilename(options.title)}.wav`,
    mimeType: 'audio/wav',
    blob,
    bytes,
    sizeBytes: bytes.byteLength,
    durationSec: totalFrames / sampleRate,
    sampleRate,
    qualitySummary: `${depthLabel} • ${(sampleRate / 1000).toFixed(1).replace(/\.0$/, '')} kHz`,
    lossless: true,
  };
}

/**
 * Encodes raw stereo/mono Float32 planar PCM channels into any supported audio container/codec.
 * Works identically in browser and Node.js runtimes.
 */
export async function encodePcmChannelsToAudioArtifact(
  channels: ReadonlyArray<Float32Array>,
  sampleRate: AudioSampleRate,
  format: AudioExportFormat,
  options: {
    title: string;
    bitDepth?: AudioBitDepth;
    bitrateKbps?: number;
    signal?: AbortSignal;
    metadataComment?: string;
    onChunkProgress?: (encodedFrames: number, totalFrames: number) => void;
  },
): Promise<ConvertedAudioArtifact> {
  if (options.signal?.aborted) {
    throw new DOMException('Conversion canceled', 'AbortError');
  }

  const numChannels = Math.max(1, channels.length);
  const totalFrames = channels[0]?.length ?? 0;
  if (totalFrames === 0) {
    throw new Error('Cannot encode an empty audio buffer.');
  }

  const bitDepth = options.bitDepth ?? 24;
  if (format === 'wav') {
    return encodeFastWavArtifact(channels, sampleRate, bitDepth, options);
  }

  await ensureAudioEncodersRegistered();

  if (options.signal?.aborted) {
    throw new DOMException('Conversion canceled', 'AbortError');
  }

  const bitrateKbps = options.bitrateKbps ?? 320;
  const spec = resolveEncodingTargetForFormat(format, sampleRate, bitDepth, bitrateKbps);

  const target = new BufferTarget();
  const output = new Output({
    format: spec.outputFormat,
    target,
  });

  if (format === 'flac' || format === 'mp3' || format === 'm4a' || format === 'ogg') {
    output.setMetadataTags({
      title: options.title,
      artist: 'Noteloo Studio Piano',
      album: 'MIDI Piano Studio Render',
      comment: options.metadataComment ?? 'Converted faithfully from MIDI via Noteloo',
    });
  }

  const audioSource = new AudioSampleSource(spec.encodingConfig);
  output.addAudioTrack(audioSource);
  await output.start();

  // Stream 2-second chunks reusing one planar scratch buffer for smooth progress + minimal GC
  const chunkFrames = Math.min(totalFrames, Math.max(16384, sampleRate * 2));
  const reusablePlanar = new Float32Array(chunkFrames * numChannels);
  let lastYieldMs = nowMs();

  for (let offset = 0; offset < totalFrames; offset += chunkFrames) {
    if (options.signal?.aborted) {
      await output.cancel();
      throw new DOMException('Conversion canceled', 'AbortError');
    }
    const len = Math.min(chunkFrames, totalFrames - offset);
    const planar = len === chunkFrames ? reusablePlanar : new Float32Array(len * numChannels);
    for (let c = 0; c < numChannels; c++) {
      planar.set(channels[c]!.subarray(offset, offset + len), c * len);
    }

    const sample = new AudioSample({
      data: planar,
      format: 'f32-planar',
      numberOfChannels: numChannels,
      sampleRate,
      timestamp: offset / sampleRate,
    });
    try {
      await audioSource.add(sample);
    } finally {
      sample.close();
    }

    const doneFrames = Math.min(totalFrames, offset + len);
    options.onChunkProgress?.(doneFrames, totalFrames);
    if (doneFrames < totalFrames && nowMs() - lastYieldMs >= 30) {
      await yieldCooperative();
      lastYieldMs = nowMs();
    }
  }

  audioSource.close();
  await output.finalize();

  const rawBuffer = target.buffer;
  if (!rawBuffer) {
    throw new Error(`Encoder failed to produce ${format.toUpperCase()} output.`);
  }

  const bytes = new Uint8Array(rawBuffer);
  const blob = new Blob([bytes], { type: spec.mimeType });
  const durationSec = totalFrames / sampleRate;

  return {
    format,
    fileName: `${sanitizeAudioFilename(options.title)}.${spec.extension}`,
    mimeType: spec.mimeType,
    blob,
    bytes,
    sizeBytes: bytes.byteLength,
    durationSec,
    sampleRate: spec.effectiveSampleRate,
    qualitySummary: spec.qualitySummary,
    lossless: spec.lossless,
  };
}

/**
 * Full MIDI-to-Audio conversion pipeline:
 * 1) Renders the MIDI performance once into a master studio AudioBuffer using exact note timings,
 *    key velocities, sustain/sostenuto/soft pedals, and CC 7/11 volume & expression automation.
 * 2) Encodes the master audio into every requested format (FLAC, WAV, MP3, M4A, AAC, OGG)
 *    with granular 0..100% progress, stage timings, and accurate ETA.
 */
export async function convertMidiToAudioFormats(
  midi: ParsedMidi,
  audioConfig: AudioEngineConfig,
  exportSettings: AudioExportSettings,
  options?: {
    title?: string;
    renderOptions?: RenderMidiAudioOptions;
    onProgress?: (ev: AudioConversionProgressEvent) => void;
    signal?: AbortSignal;
  },
): Promise<AudioConversionResult> {
  const formats = Array.from(new Set(exportSettings.formats));
  if (formats.length === 0) {
    throw new Error('Select at least one output audio format.');
  }

  if (options?.signal?.aborted) {
    throw new DOMException('Conversion canceled', 'AbortError');
  }

  const title = options?.title?.trim() || midi.name || 'noteloo-piano';
  const performanceSummary = summarizeMidiPerformance(midi);
  const startTime = Math.max(0, exportSettings.startTime);
  const requestedEnd =
    exportSettings.endTime > startTime ? exportSettings.endTime : midi.duration;

  // In Faithful MIDI Mode, enforce exact original tempo (1.0x) and honor MIDI CC 64/66/67 pedals
  const effectiveAudioConfig: AudioEngineConfig = exportSettings.faithfulMidiMode
    ? {
        ...audioConfig,
        playbackRate: 1,
        sustainMode: audioConfig.sustainMode === 'off' ? 'midi' : audioConfig.sustainMode,
      }
    : audioConfig;

  const srLabel = `${(exportSettings.sampleRate / 1000).toFixed(1).replace(/\.0$/, '')} kHz`;
  const willLoadSamples = isSampledGrandPreset(effectiveAudioConfig.preset);

  const tracker = new ExportPipelineTracker([
    { id: 'init', label: 'Initialize audio pipeline', weight: 4 },
    { id: 'samples', label: 'Load piano samples', weight: willLoadSamples ? 24 : 0.01 },
    { id: 'audio-render', label: 'Synthesize piano audio', weight: 32 },
    { id: 'audio-master', label: 'Master & normalize levels', weight: 6 },
    { id: 'encoding', label: 'Encode output formats', weight: 32 },
    { id: 'finalizing', label: 'Package audio files', weight: 2 },
  ]);

  tracker.setMetric('preset', effectiveAudioConfig.preset);
  tracker.setMetric('sampleRate', srLabel);
  tracker.setMetric('formats', formats.map((f) => f.toUpperCase()).join(', '));
  tracker.setMetric('audibleNotes', performanceSummary.audibleNotes);

  if (!willLoadSamples) {
    tracker.skipStage('samples', 'Synth preset (no sample bank)');
  }

  let currentFormat: AudioExportFormat | undefined = undefined;
  let completedFormats = 0;

  const emit = (phase: AudioExportPhase, isFinal = false): void => {
    const snap = tracker.snapshot(nowMs(), isFinal);
    options?.onProgress?.({
      phase,
      percent: snap.percent,
      currentFormat,
      completedFormats,
      totalFormats: formats.length,
      message: snap.detail,
      stageLabel: snap.activeStageLabel,
      detail: snap.detail,
      elapsedMs: snap.elapsedMs,
      estimatedRemainingSec: snap.estimatedRemainingSec,
      etaScope: snap.etaScope,
      stages: snap.stages,
    });
  };

  // Stage 1: Emit 0% immediately and yield so UI paints 0% before doing any work
  tracker.startStage(
    'init',
    `Preparing ${performanceSummary.audibleNotes.toLocaleString()} notes for ${srLabel} audio...`,
  );
  emit('preparing');
  await yieldForPaint();

  if (options?.signal?.aborted) {
    throw new DOMException('Conversion canceled', 'AbortError');
  }

  tracker.updateStage('init', 0.55, {
    detail: 'Registering studio audio encoders (FLAC / MP3 / AAC / Opus)...',
  });
  emit('preparing');
  await ensureAudioEncodersRegistered();

  if (options?.signal?.aborted) {
    throw new DOMException('Conversion canceled', 'AbortError');
  }

  tracker.completeStage('init', `${srLabel} pipeline & encoders ready`);
  emit('preparing');

  // Stage 2, 3, 4: Load samples -> Render piano performance -> Master levels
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

  const master = await renderMidiMasterAudio(
    midi,
    effectiveAudioConfig,
    startTime,
    requestedEnd,
    exportSettings.sampleRate,
    {
      includeDecayTail: exportSettings.includeDecayTail,
      maxPolyphony: 192,
      normalizePeak: exportSettings.normalizePeak,
      preventClipping: exportSettings.preventClipping,
      signal: options?.signal,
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
      onPhaseChange: (phase) => {
        if (phase === 'samples' && willLoadSamples) {
          sampleEta = new StageEtaEstimator({
            minElapsedMs: 800,
            minUnits: 3,
            minFraction: 0.05,
          });
          tracker.startStage('samples', 'Preparing studio piano samples...');
          emit('samples');
        } else if (phase === 'rendering') {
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
          tracker.startStage('audio-render', `Mixing piano performance (${srLabel})...`);
          emit('rendering');
        } else if (phase === 'reverb') {
          tracker.updateStage('audio-render', 0.85, {
            detail: 'Applying stereo room reverb...',
            estimatedRemainingSec: null,
          });
          emit('rendering');
        } else if (phase === 'postprocess') {
          tracker.completeStage('audio-render', `Piano master synthesized (${srLabel})`);
          tracker.startStage(
            'audio-master',
            exportSettings.normalizePeak
              ? 'Analyzing levels & normalizing to -1.0 dBFS...'
              : 'Analyzing peak/RMS levels & anti-clipping headroom...',
          );
          emit('mastering');
        }
      },
      onRenderProgress: (fraction, info) => {
        if (info.substage === 'postprocess') {
          tracker.updateStage('audio-master', 0.6, {
            detail: exportSettings.normalizePeak
              ? 'Normalizing peak to -1.0 dBFS...'
              : 'Verifying anti-clipping headroom...',
          });
          emit('mastering');
          return;
        }
        const tNow = nowMs();
        const isBoundary = fraction <= 0 || fraction >= 0.99;
        if (!isBoundary && tNow - lastAudioEmitMs < 70) return;
        lastAudioEmitMs = tNow;

        let detail: string;
        let etaSec: number | null = null;
        if (info.substage === 'reverb') {
          detail = `Applying room reverb (${Math.round(info.currentSec)}s / ${Math.round(info.totalSec)}s)`;
        } else if (info.totalNotes && info.totalNotes > 0) {
          const doneNotes = info.renderedNotes ?? 0;
          detail = `Mixing piano performance (${doneNotes.toLocaleString()} / ${info.totalNotes.toLocaleString()} notes)`;
          etaSec = audioEta?.update(doneNotes, info.totalNotes, tNow) ?? null;
        } else {
          detail = `Rendering studio piano (${info.currentSec.toFixed(0)}s / ${info.totalSec.toFixed(0)}s)`;
          etaSec = audioEta?.update(info.currentSec, info.totalSec, tNow) ?? null;
        }

        tracker.updateStage('audio-render', Math.min(0.99, fraction), {
          detail,
          estimatedRemainingSec: etaSec,
          etaScope: etaSec !== null ? 'step' : null,
          atMs: tNow,
        });
        emit('rendering');
      },
      ...options?.renderOptions,
    },
  );

  if (options?.signal?.aborted) {
    throw new DOMException('Conversion canceled', 'AbortError');
  }

  const audioTimings = master.timings;
  tracker.setMetric('durationSec', Number(master.durationSec.toFixed(2)));
  tracker.setMetric('audioMixMs', Math.round(audioTimings.mixMs));
  tracker.setMetric('audioReverbMs', Math.round(audioTimings.reverbMs));
  tracker.setMetric('peakDb', master.peakDb);
  if (audioTimings.sampleStats) {
    tracker.setMetric('samplesDownloaded', audioTimings.sampleStats.downloaded);
    tracker.setMetric('samplesCached', audioTimings.sampleStats.cached);
    tracker.setMetric(
      'samplesBytesMB',
      Number((audioTimings.sampleStats.bytesLoaded / (1024 * 1024)).toFixed(2)),
    );
  }

  tracker.completeStage(
    'audio-master',
    `Peak ${master.peakDb} dBFS • RMS ${master.rmsDb} dBFS`,
  );
  emit('mastering');

  // Stage 5: Parallel Multi-Format Encoding with Live Chunk Progress & Honest Overall ETA
  const channels: Float32Array[] = [];
  for (let c = 0; c < master.audioBuffer.numberOfChannels; c++) {
    channels.push(master.audioBuffer.getChannelData(c));
  }

  const formatLabel = formats.map((f) => f.toUpperCase()).join(', ');
  currentFormat = formats[0];
  tracker.startStage(
    'encoding',
    formats.length === 1
      ? `Encoding ${formatLabel} (0%)...`
      : `Encoding ${formats.length} formats in parallel (${formatLabel})...`,
  );
  emit('encoding');
  await yieldCooperative();

  const perFormatFrac = new Map<AudioExportFormat, number>();
  for (const fmt of formats) perFormatFrac.set(fmt, 0);

  const totalWorkUnits = formats.length * 1000;
  const encodeEta = new StageEtaEstimator({
    minElapsedMs: 650,
    minUnits: 80,
    minFraction: 0.08,
  });
  let lastEncodeEmitMs = 0;

  const emitEncodeAggregate = (fmt: AudioExportFormat, force = false): void => {
    const tNow = nowMs();
    if (!force && tNow - lastEncodeEmitMs < 75) return;
    lastEncodeEmitMs = tNow;
    currentFormat = fmt;

    let sumFrac = 0;
    const parts: string[] = [];
    for (const f of formats) {
      const fr = perFormatFrac.get(f) ?? 0;
      sumFrac += fr;
      parts.push(`${f.toUpperCase()} ${Math.round(fr * 100)}%`);
    }
    const overallFrac = sumFrac / formats.length;
    const doneUnits = overallFrac * totalWorkUnits;
    const etaSec = encodeEta.update(doneUnits, totalWorkUnits, tNow);

    const detail =
      formats.length === 1
        ? `Encoding ${formats[0]!.toUpperCase()} (${Math.round(overallFrac * 100)}%)`
        : `Encoding ${formats.length} formats • ${parts.join(' • ')}`;

    tracker.updateStage('encoding', overallFrac, {
      detail,
      estimatedRemainingSec: etaSec,
      etaScope: etaSec !== null ? 'overall' : null,
      atMs: tNow,
    });
    emit('encoding');
  };

  const metadataComment = `Noteloo ${effectiveAudioConfig.preset} • ${performanceSummary.totalNotes} notes • Peak ${master.peakDb} dBFS`;
  const formatDurations: Record<string, string> = {};

  const artifacts = await Promise.all(
    formats.map(async (fmt) => {
      const fmtStart = nowMs();
      const artifact = await encodePcmChannelsToAudioArtifact(
        channels,
        exportSettings.sampleRate,
        fmt,
        {
          title,
          bitDepth: exportSettings.bitDepth,
          bitrateKbps: exportSettings.bitrateKbps,
          signal: options?.signal,
          metadataComment,
          onChunkProgress: (encodedFrames, totalFrames) => {
            perFormatFrac.set(fmt, Math.min(0.98, encodedFrames / Math.max(1, totalFrames)));
            emitEncodeAggregate(fmt, false);
          },
        },
      );
      formatDurations[fmt] = formatTimingMs(nowMs() - fmtStart);
      perFormatFrac.set(fmt, 1);
      completedFormats++;
      emitEncodeAggregate(fmt, true);
      return artifact;
    }),
  );

  for (const [fmt, durStr] of Object.entries(formatDurations)) {
    tracker.setMetric(`encode_${fmt}`, durStr);
  }
  const totalOutBytes = artifacts.reduce((acc, a) => acc + a.sizeBytes, 0);
  tracker.setMetric('totalOutputMB', Number((totalOutBytes / (1024 * 1024)).toFixed(2)));

  tracker.completeStage(
    'encoding',
    formats.map((f) => `${f.toUpperCase()} (${formatDurations[f] ?? ''})`).join(' • '),
  );
  emit('encoding');

  // Stage 6: Finalize
  tracker.startStage('finalizing', 'Packaging downloadable audio files...');
  emit('finalizing');
  await yieldCooperative();

  tracker.completeStage(
    'finalizing',
    `${artifacts.length} file${artifacts.length > 1 ? 's' : ''} (${formatMegabytes(totalOutBytes)}) ready`,
  );

  const timings = tracker.buildSummary();
  tracker.completeAll(
    `Converted ${formats.length} audio format${formats.length > 1 ? 's' : ''} in ${formatTimingMs(timings.totalDurationMs)}.`,
  );
  logExportTimingSummary('Audio', timings);
  emit('completed', true);

  return {
    artifacts,
    masterDurationSec: master.durationSec,
    sampleRate: master.sampleRate,
    peakDb: master.peakDb,
    rmsDb: master.rmsDb,
    usedStudioSamples: master.usedStudioSamples,
    performanceSummary,
    timings,
  };
}
