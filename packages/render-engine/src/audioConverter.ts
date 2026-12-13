import { renderMidiMasterAudio, type RenderMidiAudioOptions } from '@noteloo/audio-engine';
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

export interface AudioConversionProgressEvent {
  phase: 'preparing' | 'rendering' | 'encoding' | 'completed';
  percent: number;
  currentFormat?: AudioExportFormat;
  completedFormats: number;
  totalFormats: number;
  message: string;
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
}

let encodersInitialized = false;
let encoderInitPromise: Promise<void> | null = null;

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
  },
): Promise<ConvertedAudioArtifact> {
  await ensureAudioEncodersRegistered();

  if (options.signal?.aborted) {
    throw new DOMException('Conversion canceled', 'AbortError');
  }

  const numChannels = Math.max(1, channels.length);
  const totalFrames = channels[0]?.length ?? 0;
  if (totalFrames === 0) {
    throw new Error('Cannot encode an empty audio buffer.');
  }

  const bitDepth = options.bitDepth ?? 24;
  const bitrateKbps = options.bitrateKbps ?? 320;
  const spec = resolveEncodingTargetForFormat(format, sampleRate, bitDepth, bitrateKbps);

  const target = new BufferTarget();
  const output = new Output({
    format: spec.outputFormat,
    target,
  });

  if (format === 'flac' || format === 'mp3' || format === 'm4a' || format === 'wav' || format === 'ogg') {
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

  // Stream 4-second chunks to minimize AudioSample/IPC overhead while keeping cancellation responsive
  const chunkFrames = Math.min(totalFrames, Math.max(16384, sampleRate * 4));
  for (let offset = 0; offset < totalFrames; offset += chunkFrames) {
    if (options.signal?.aborted) {
      await output.cancel();
      throw new DOMException('Conversion canceled', 'AbortError');
    }
    const len = Math.min(chunkFrames, totalFrames - offset);
    const planar = new Float32Array(len * numChannels);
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
  }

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
 * 2) Encodes the master audio into every requested format (FLAC, WAV, MP3, M4A, AAC, OGG).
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

  options?.onProgress?.({
    phase: 'preparing',
    percent: 5,
    completedFormats: 0,
    totalFormats: formats.length,
    message: 'Loading studio piano samples & audio encoders...',
  });

  await ensureAudioEncodersRegistered();
  if (options?.signal?.aborted) {
    throw new DOMException('Conversion canceled', 'AbortError');
  }

  const srLabel = `${(exportSettings.sampleRate / 1000).toFixed(1).replace(/\.0$/, '')} kHz`;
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
      onSampleProgress: (loaded, total) => {
        const pct = 8 + Math.round((loaded / Math.max(1, total)) * 20);
        options?.onProgress?.({
          phase: 'preparing',
          percent: pct,
          completedFormats: 0,
          totalFormats: formats.length,
          message: `Loading studio piano samples (${loaded}/${total})...`,
        });
      },
      onPhaseChange: (phase) => {
        if (phase === 'rendering') {
          options?.onProgress?.({
            phase: 'rendering',
            percent: 30,
            completedFormats: 0,
            totalFormats: formats.length,
            message: `Rendering studio piano performance (${srLabel})...`,
          });
        } else if (phase === 'postprocess') {
          options?.onProgress?.({
            phase: 'rendering',
            percent: 42,
            completedFormats: 0,
            totalFormats: formats.length,
            message: 'Mastering studio audio...',
          });
        }
      },
      ...options?.renderOptions,
    },
  );

  if (options?.signal?.aborted) {
    throw new DOMException('Conversion canceled', 'AbortError');
  }

  const channels: Float32Array[] = [];
  for (let c = 0; c < master.audioBuffer.numberOfChannels; c++) {
    channels.push(master.audioBuffer.getChannelData(c));
  }

  const formatLabel = formats.map((f) => f.toUpperCase()).join(', ');
  options?.onProgress?.({
    phase: 'encoding',
    percent: 44,
    currentFormat: formats[0],
    completedFormats: 0,
    totalFormats: formats.length,
    message:
      formats.length === 1
        ? `Encoding ${formatLabel}...`
        : `Encoding ${formats.length} formats in parallel (${formatLabel})...`,
  });

  const metadataComment = `Noteloo ${effectiveAudioConfig.preset} • ${performanceSummary.totalNotes} notes • Peak ${master.peakDb} dBFS`;
  let completedFormats = 0;
  const artifacts = await Promise.all(
    formats.map(async (fmt) => {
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
        },
      );
      completedFormats++;
      const pct = 44 + Math.round((completedFormats / formats.length) * 52);
      options?.onProgress?.({
        phase: 'encoding',
        percent: pct,
        currentFormat: fmt,
        completedFormats,
        totalFormats: formats.length,
        message: `Encoded ${fmt.toUpperCase()} (${completedFormats}/${formats.length})`,
      });
      return artifact;
    }),
  );

  options?.onProgress?.({
    phase: 'completed',
    percent: 100,
    completedFormats: formats.length,
    totalFormats: formats.length,
    message: `Converted ${formats.length} audio format${formats.length > 1 ? 's' : ''} successfully.`,
  });

  return {
    artifacts,
    masterDurationSec: master.durationSec,
    sampleRate: master.sampleRate,
    peakDb: master.peakDb,
    rmsDb: master.rmsDb,
    usedStudioSamples: master.usedStudioSamples,
    performanceSummary,
  };
}
