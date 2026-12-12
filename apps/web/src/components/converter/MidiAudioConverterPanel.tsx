import React, { useEffect, useMemo, useRef, useState } from 'react';
import { PianoAudioEngine } from '@noteloo/audio-engine';
import { buildMidiIndex, midiToNoteName } from '@noteloo/midi-engine';
import {
  AUDIO_EXPORT_FORMATS,
  convertMidiToAudioFormats,
  detectAudioFormatSupport,
  type AudioConversionProgressEvent,
  type AudioConversionResult,
  type ConvertedAudioArtifact,
} from '@noteloo/render-engine';
import {
  DEFAULT_AUDIO_EXPORT_SETTINGS,
  summarizeMidiPerformance,
  type AudioBitDepth,
  type AudioEngineConfig,
  type AudioExportFormat,
  type AudioExportSettings,
  type AudioSampleRate,
  type ParsedMidi,
  type SustainMode,
} from '@noteloo/shared';
import {
  Badge,
  Button,
  Input,
  Label,
  Progress,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Slider,
  Switch,
  cn,
} from '@noteloo/ui';
import {
  CheckCircle2,
  Download,
  FileAudio,
  Loader2,
  Music2,
  Pause,
  Play,
  Sliders,
  Sparkles,
  Square,
  Volume2,
  VolumeX,
  XCircle,
} from 'lucide-react';
import { notifyToast } from '../../lib/toast.js';

interface ArtifactWithUrl {
  artifact: ConvertedAudioArtifact;
  url: string;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatDurationClock(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  const ms = Math.floor((sec % 1) * 10);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${ms}`;
}

export interface MidiAudioConverterPanelProps {
  midi: ParsedMidi | null;
  title: string;
  audioConfig: AudioEngineConfig;
  onAudioConfigChange: (patch: Partial<AudioEngineConfig>) => void;
  onToggleTrackMute?: (trackIndex: number) => void;
  onToggleTrackSolo?: (trackIndex: number) => void;
  compact?: boolean;
  defaultFormats?: AudioExportFormat[];
}

export function MidiAudioConverterPanel({
  midi,
  title,
  audioConfig,
  onAudioConfigChange,
  onToggleTrackMute,
  onToggleTrackSolo,
  compact = false,
  defaultFormats,
}: MidiAudioConverterPanelProps): React.JSX.Element {
  const [settings, setSettings] = useState<AudioExportSettings>(() => ({
    ...DEFAULT_AUDIO_EXPORT_SETTINGS,
    formats: defaultFormats && defaultFormats.length > 0 ? defaultFormats : ['flac'],
  }));
  const [formatSupport, setFormatSupport] = useState<Record<AudioExportFormat, boolean> | null>(
    null,
  );
  const [converting, setConverting] = useState(false);
  const [progress, setProgress] = useState<AudioConversionProgressEvent | null>(null);
  const [result, setResult] = useState<AudioConversionResult | null>(null);
  const [artifactUrls, setArtifactUrls] = useState<ArtifactWithUrl[]>([]);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [showAdvancedTone, setShowAdvancedTone] = useState(false);
  const abortRef = useRef<AbortController | null>(null);

  // Live preview audio engine
  const previewEngine = useMemo(() => new PianoAudioEngine(), []);
  const [previewPlaying, setPreviewPlaying] = useState(false);
  const [previewTime, setPreviewTime] = useState(0);
  const previewPlayingRef = useRef(false);
  previewPlayingRef.current = previewPlaying;

  useEffect(() => {
    void detectAudioFormatSupport().then(setFormatSupport);
  }, []);

  // Clean up preview engine on unmount
  useEffect(() => {
    return () => {
      previewEngine.dispose();
    };
  }, [previewEngine]);

  // Clean up generated ObjectURLs when replaced or unmounted
  const artifactUrlsRef = useRef<ArtifactWithUrl[]>([]);
  artifactUrlsRef.current = artifactUrls;
  useEffect(() => {
    return () => {
      for (const item of artifactUrlsRef.current) {
        URL.revokeObjectURL(item.url);
      }
    };
  }, []);

  // Reset range & playback when MIDI changes
  useEffect(() => {
    previewEngine.pausePlayback();
    setPreviewPlaying(false);
    setPreviewTime(0);
    setSettings((prev) => ({
      ...prev,
      startTime: 0,
      endTime: midi ? Number(midi.duration.toFixed(2)) : 0,
    }));
  }, [midi?.id, previewEngine]);

  // Apply real-time audio config updates to preview engine
  useEffect(() => {
    previewEngine.applyConfig({
      ...audioConfig,
      playbackRate: settings.faithfulMidiMode ? 1 : audioConfig.playbackRate,
    });
  }, [audioConfig, settings.faithfulMidiMode, previewEngine]);

  // Sync preview playhead UI tick
  useEffect(() => {
    previewEngine.setPlaybackTickHandler((songTime) => {
      if (!previewPlayingRef.current) return;
      const dur = midi?.duration ?? 0;
      if (dur > 0 && songTime >= dur) {
        previewEngine.pausePlayback();
        setPreviewPlaying(false);
        setPreviewTime(dur);
      } else {
        setPreviewTime(songTime);
      }
    });
    return () => {
      previewEngine.setPlaybackTickHandler(null);
    };
  }, [midi?.duration, previewEngine]);

  const performance = useMemo(() => summarizeMidiPerformance(midi), [midi]);

  const previewNotes = useMemo(() => {
    if (!midi) return [];
    return buildMidiIndex(midi, {
      sustainMode: audioConfig.sustainMode,
      sustainAmount: audioConfig.sustainAmount,
    }).audioNotes;
  }, [midi, audioConfig.sustainMode, audioConfig.sustainAmount]);

  useEffect(() => {
    if (previewPlaying) {
      previewEngine.setActiveNotes(previewNotes);
    }
  }, [previewEngine, previewNotes, previewPlaying]);

  const handleTogglePreview = async () => {
    if (!midi) return;
    const effectiveConfig: AudioEngineConfig = settings.faithfulMidiMode
      ? { ...audioConfig, playbackRate: 1 }
      : audioConfig;
    if (previewPlaying) {
      await previewEngine.ensureStarted(effectiveConfig);
      const pausedAt = previewEngine.pausePlayback();
      setPreviewTime(pausedAt);
      setPreviewPlaying(false);
    } else {
      previewEngine.setActiveNotes(previewNotes);
      await previewEngine.ensureStarted(effectiveConfig);
      const startAt = previewTime >= midi.duration ? 0 : previewTime;
      previewEngine.startPlayback(previewNotes, startAt, effectiveConfig.playbackRate);
      setPreviewPlaying(true);
    }
  };

  const handleStopPreview = () => {
    previewEngine.pausePlayback();
    setPreviewPlaying(false);
    setPreviewTime(0);
  };

  const handleSeekPreview = (sec: number) => {
    setPreviewTime(sec);
    previewEngine.seek(sec, previewNotes);
  };

  const toggleFormat = (fmt: AudioExportFormat) => {
    setSettings((prev) => {
      const exists = prev.formats.includes(fmt);
      if (exists && prev.formats.length === 1) {
        return prev; // Keep at least one format selected
      }
      const nextFormats = exists
        ? prev.formats.filter((f) => f !== fmt)
        : [...prev.formats, fmt];
      return { ...prev, formats: nextFormats };
    });
  };

  const selectFormatPreset = (formats: AudioExportFormat[]) => {
    setSettings((prev) => ({ ...prev, formats }));
  };

  const handleConvert = async () => {
    if (!midi || settings.formats.length === 0) return;

    if (previewPlaying) {
      previewEngine.pausePlayback();
      setPreviewPlaying(false);
    }

    setErrorMsg(null);
    setResult(null);
    for (const item of artifactUrls) {
      URL.revokeObjectURL(item.url);
    }
    setArtifactUrls([]);

    const controller = new AbortController();
    abortRef.current = controller;
    setConverting(true);

    try {
      const conversion = await convertMidiToAudioFormats(midi, audioConfig, settings, {
        title,
        onProgress: setProgress,
        signal: controller.signal,
      });

      const urls: ArtifactWithUrl[] = conversion.artifacts.map((artifact) => ({
        artifact,
        url: URL.createObjectURL(artifact.blob),
      }));
      setResult(conversion);
      setArtifactUrls(urls);

      notifyToast('Audio conversion complete', {
        description: `Generated ${conversion.artifacts.map((a) => a.format.toUpperCase()).join(', ')}`,
        variant: 'success',
      });
    } catch (err) {
      const msg =
        err instanceof DOMException && err.name === 'AbortError'
          ? 'Audio conversion was canceled.'
          : err instanceof Error
            ? err.message
            : 'Failed to convert MIDI to audio.';
      setErrorMsg(msg);
    } finally {
      setConverting(false);
      abortRef.current = null;
    }
  };

  const handleDownloadAll = () => {
    artifactUrls.forEach(({ artifact, url }, idx) => {
      setTimeout(() => {
        const a = document.createElement('a');
        a.href = url;
        a.download = artifact.fileName;
        document.body.appendChild(a);
        a.click();
        a.remove();
      }, idx * 140);
    });
  };

  const hasLosslessSelected =
    settings.formats.includes('flac') || settings.formats.includes('wav');
  const hasLossySelected = settings.formats.some(
    (f) => f === 'mp3' || f === 'm4a' || f === 'aac' || f === 'ogg',
  );

  if (!midi) {
    return (
      <div className="rounded-xl border border-dashed border-[#292933] bg-[#121216]/70 p-8 text-center">
        <Music2 className="mx-auto mb-3 h-8 w-8 text-[#8B5CF6]" />
        <p className="text-sm font-medium text-[#E4E4E7]">No MIDI file loaded yet</p>
        <p className="mt-1 text-xs text-[#A1A1AA]">
          Upload a `.mid` / `.midi` file or load a built-in demo piece to convert into Lossless FLAC,
          WAV, MP3, and AAC.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* 1. MIDI Performance Data Analysis & Live Audition */}
      <div className="rounded-xl border border-[#292933] bg-[#121216] p-4 space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <FileAudio className="h-4 w-4 shrink-0 text-[#22D3EE]" />
              <h3 className="truncate font-display text-sm font-semibold text-[#E4E4E7]">
                {title || midi.name}
              </h3>
              <Badge variant="secondary" className="font-mono text-[10px]">
                {midi.timeSignature.join('/')} • {midi.bpm} BPM
              </Badge>
            </div>
            <p className="mt-0.5 font-mono text-[11px] text-[#A1A1AA]">
              {performance.audibleNotes} / {performance.totalNotes} notes • Range{' '}
              {midiToNoteName(performance.minPitch)}–{midiToNoteName(performance.maxPitch)} •{' '}
              {formatDurationClock(performance.durationSec)}
              {performance.tempoChanges > 1 ? ` • ${performance.tempoChanges} tempo map points` : ''}
            </p>
          </div>

          {/* Live Piano Preview Controls */}
          <div className="flex items-center gap-1.5">
            <Button
              type="button"
              size="sm"
              variant={previewPlaying ? 'cyan' : 'secondary'}
              className="h-8 gap-1.5 px-3 text-xs"
              disabled={converting}
              onClick={() => void handleTogglePreview()}
            >
              {previewPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
              {previewPlaying ? 'Pause Preview' : 'Preview Piano'}
            </Button>
            {previewTime > 0 && (
              <Button
                type="button"
                size="icon-sm"
                variant="ghost"
                disabled={converting}
                onClick={handleStopPreview}
                title="Stop preview"
              >
                <Square className="h-3.5 w-3.5" />
              </Button>
            )}
          </div>
        </div>

        {/* Preview Scrubbing Bar */}
        <div className="flex items-center gap-3">
          <span className="w-12 font-mono text-[11px] text-[#E4E4E7]">
            {formatDurationClock(previewTime)}
          </span>
          <Slider
            value={[Math.min(midi.duration, previewTime)]}
            min={0}
            max={Math.max(1, midi.duration)}
            step={0.05}
            disabled={converting}
            onValueChange={([v]) => typeof v === 'number' && handleSeekPreview(v)}
            aria-label="Preview audio seekbar"
            className="flex-1"
          />
          <span className="w-12 text-right font-mono text-[11px] text-[#A1A1AA]">
            {formatDurationClock(midi.duration)}
          </span>
        </div>

        {/* Detected MIDI Performance Data Badges */}
        <div className="flex flex-wrap gap-1.5 pt-1">
          <Badge variant="default" className="font-mono text-[10px]">
            Velocity {Math.round(performance.minVelocity * 127)}–
            {Math.round(performance.maxVelocity * 127)} (avg {Math.round(performance.avgVelocity * 127)})
          </Badge>
          <Badge
            variant={performance.sustainEventsCount > 0 ? 'cyan' : 'secondary'}
            className="font-mono text-[10px]"
          >
            Sustain CC64: {performance.sustainEventsCount}
            {performance.hasHalfPedal ? ' (Half-Pedal)' : ''}
          </Badge>
          {performance.sostenutoEventsCount > 0 && (
            <Badge variant="cyan" className="font-mono text-[10px]">
              Sostenuto CC66: {performance.sostenutoEventsCount}
            </Badge>
          )}
          {performance.softPedalEventsCount > 0 && (
            <Badge variant="cyan" className="font-mono text-[10px]">
              Soft Pedal CC67: {performance.softPedalEventsCount}
            </Badge>
          )}
          {(performance.volumeEventsCount > 0 || performance.expressionEventsCount > 0) && (
            <Badge variant="cyan" className="font-mono text-[10px]">
              Vol/Expr CC7+11: {performance.volumeEventsCount + performance.expressionEventsCount}
            </Badge>
          )}
          {performance.panEventsCount > 0 && (
            <Badge variant="secondary" className="font-mono text-[10px]">
              Pan CC10: {performance.panEventsCount}
            </Badge>
          )}
        </div>

        {/* Track Mute/Solo Bar (when handlers provided and multi-track) */}
        {midi.tracks.length > 0 && (onToggleTrackMute || onToggleTrackSolo) && (
          <div className="flex flex-wrap gap-1.5 border-t border-[#292933] pt-2.5">
            {midi.tracks.map((tr) => (
              <div
                key={tr.index}
                className="flex items-center gap-1.5 rounded-md border border-[#292933] bg-[#09090B] px-2 py-1 text-[11px]"
              >
                <span
                  className="h-2 w-2 rounded-full"
                  style={{ backgroundColor: tr.color }}
                />
                <span className={cn('max-w-[130px] truncate', tr.muted && 'line-through opacity-50')}>
                  {tr.name}
                </span>
                <span className="font-mono text-[10px] text-[#A1A1AA]">({tr.noteCount})</span>
                {onToggleTrackMute && (
                  <button
                    type="button"
                    disabled={converting}
                    onClick={() => onToggleTrackMute(tr.index)}
                    className={cn(
                      'rounded p-0.5 transition-colors',
                      tr.muted ? 'text-[#EF4444]' : 'text-[#A1A1AA] hover:text-[#E4E4E7]',
                    )}
                    title={tr.muted ? 'Unmute track' : 'Mute track'}
                  >
                    {tr.muted ? <VolumeX className="h-3 w-3" /> : <Volume2 className="h-3 w-3" />}
                  </button>
                )}
                {onToggleTrackSolo && (
                  <button
                    type="button"
                    disabled={converting}
                    onClick={() => onToggleTrackSolo(tr.index)}
                    className={cn(
                      'rounded px-1 font-mono text-[10px] transition-colors',
                      tr.solo
                        ? 'bg-[#22D3EE]/20 text-[#22D3EE]'
                        : 'text-[#A1A1AA] hover:text-[#E4E4E7]',
                    )}
                    title="Solo track"
                  >
                    S
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* 2. Piano Sound & Fidelity + Output Formats */}
      <div className={cn('grid gap-4', compact ? 'grid-cols-1' : 'grid-cols-1 lg:grid-cols-12')}>
        {/* Left: Piano Voice & MIDI Fidelity */}
        <div
          className={cn(
            'rounded-xl border border-[#292933] bg-[#121216] p-4 space-y-4',
            !compact && 'lg:col-span-5',
          )}
        >
          <div className="flex items-center justify-between">
            <div>
              <h4 className="font-display text-sm font-semibold text-[#E4E4E7]">
                Piano Voice &amp; Fidelity
              </h4>
              <p className="text-[11px] text-[#A1A1AA]">
                Studio Yamaha C5 samples with pedal &amp; velocity dynamics.
              </p>
            </div>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-7 gap-1 px-2 text-[11px]"
              onClick={() => setShowAdvancedTone((v) => !v)}
            >
              <Sliders className="h-3 w-3" />
              {showAdvancedTone ? 'Simple' : 'Tone'}
            </Button>
          </div>

          <div className="space-y-1.5">
            <Label>Piano Instrument</Label>
            <Select
              disabled={converting}
              value={audioConfig.preset}
              onValueChange={(v) =>
                onAudioConfigChange({ preset: v as AudioEngineConfig['preset'] })
              }
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="salamander">Salamander</SelectItem>
                <SelectItem value="reference-grand">Reference Grand Piano (Studio Natural)</SelectItem>
                <SelectItem value="rich-grand">Rich Grand Piano (Warm Studio)</SelectItem>
                <SelectItem value="concert-grand">Concert Grand Piano (Yamaha C5)</SelectItem>
                <SelectItem value="soft-felt">Soft Felt Piano</SelectItem>
                <SelectItem value="electric-rhodes">Electric Rhodes</SelectItem>
                <SelectItem value="aurora-synth">Aurora Synth</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label>Sustain Pedal Mode</Label>
              <Select
                disabled={converting}
                value={audioConfig.sustainMode ?? 'auto'}
                onValueChange={(v) => onAudioConfigChange({ sustainMode: v as SustainMode })}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="auto">Auto (MIDI + Smart)</SelectItem>
                  <SelectItem value="midi">MIDI CC 64 Only</SelectItem>
                  <SelectItem value="always">Always Sustained</SelectItem>
                  <SelectItem value="off">Off</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <Label>Stage Reverb</Label>
                <span className="font-mono text-[11px] text-[#A1A1AA]">
                  {Math.round(audioConfig.reverbWet * 100)}%
                </span>
              </div>
              <Slider
                disabled={converting}
                value={[audioConfig.reverbWet]}
                min={0}
                max={1}
                step={0.05}
                onValueChange={([v]) => v !== undefined && onAudioConfigChange({ reverbWet: v })}
              />
            </div>
          </div>

          {showAdvancedTone && (
            <div className="space-y-3 border-t border-[#292933] pt-3">
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <Label>Master Gain</Label>
                    <span className="font-mono text-[11px] text-[#A1A1AA]">
                      {audioConfig.masterVolume.toFixed(2)}x
                    </span>
                  </div>
                  <Slider
                    disabled={converting}
                    value={[audioConfig.masterVolume]}
                    min={0.1}
                    max={2}
                    step={0.05}
                    onValueChange={([v]) =>
                      v !== undefined && onAudioConfigChange({ masterVolume: v })
                    }
                  />
                </div>
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <Label>Damper Release</Label>
                    <span className="font-mono text-[11px] text-[#A1A1AA]">
                      {(audioConfig.noteRelease ?? 0.38).toFixed(2)}s
                    </span>
                  </div>
                  <Slider
                    disabled={converting}
                    value={[audioConfig.noteRelease ?? 0.38]}
                    min={0.05}
                    max={2.5}
                    step={0.05}
                    onValueChange={([v]) =>
                      v !== undefined && onAudioConfigChange({ noteRelease: v })
                    }
                  />
                </div>
              </div>

              {(audioConfig.sustainMode ?? 'auto') !== 'off' && (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <Label>Smart Sustain Hold</Label>
                    <span className="font-mono text-[11px] text-[#A1A1AA]">
                      {Math.round((audioConfig.sustainAmount ?? 0.65) * 100)}%
                    </span>
                  </div>
                  <Slider
                    disabled={converting}
                    value={[audioConfig.sustainAmount ?? 0.65]}
                    min={0}
                    max={1}
                    step={0.05}
                    onValueChange={([v]) =>
                      v !== undefined && onAudioConfigChange({ sustainAmount: v })
                    }
                  />
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <Label>Low EQ</Label>
                    <span className="font-mono text-[11px] text-[#A1A1AA]">
                      {audioConfig.eqLow > 0 ? `+${audioConfig.eqLow}` : audioConfig.eqLow} dB
                    </span>
                  </div>
                  <Slider
                    disabled={converting}
                    value={[audioConfig.eqLow]}
                    min={-12}
                    max={12}
                    step={0.5}
                    onValueChange={([v]) => v !== undefined && onAudioConfigChange({ eqLow: v })}
                  />
                </div>
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <Label>High EQ</Label>
                    <span className="font-mono text-[11px] text-[#A1A1AA]">
                      {audioConfig.eqHigh > 0 ? `+${audioConfig.eqHigh}` : audioConfig.eqHigh} dB
                    </span>
                  </div>
                  <Slider
                    disabled={converting}
                    value={[audioConfig.eqHigh]}
                    min={-12}
                    max={12}
                    step={0.5}
                    onValueChange={([v]) => v !== undefined && onAudioConfigChange({ eqHigh: v })}
                  />
                </div>
              </div>
            </div>
          )}

          <div className="space-y-2 border-t border-[#292933] pt-3">
            <div className="flex items-center justify-between gap-3">
              <div>
                <p className="text-xs font-medium text-[#E4E4E7]">Exact Original MIDI Fidelity</p>
                <p className="text-[11px] text-[#A1A1AA]">
                  Locks 1.0x tempo map &amp; honors all CC 64/66/67/7/11 events.
                </p>
              </div>
              <Switch
                disabled={converting}
                checked={settings.faithfulMidiMode}
                onCheckedChange={(v) => setSettings((p) => ({ ...p, faithfulMidiMode: v }))}
              />
            </div>

            <div className="flex items-center justify-between gap-3">
              <div>
                <p className="text-xs font-medium text-[#E4E4E7]">Natural Acoustic Decay Tail</p>
                <p className="text-[11px] text-[#A1A1AA]">
                  Lets final sustained chords &amp; reverb ring out cleanly.
                </p>
              </div>
              <Switch
                disabled={converting}
                checked={settings.includeDecayTail}
                onCheckedChange={(v) => setSettings((p) => ({ ...p, includeDecayTail: v }))}
              />
            </div>

            <div className="flex items-center justify-between gap-3">
              <div>
                <p className="text-xs font-medium text-[#E4E4E7]">Normalize Loudness (-1 dBFS)</p>
                <p className="text-[11px] text-[#A1A1AA]">
                  Maximizes clean headroom while preventing clipping.
                </p>
              </div>
              <Switch
                disabled={converting}
                checked={settings.normalizePeak}
                onCheckedChange={(v) => setSettings((p) => ({ ...p, normalizePeak: v }))}
              />
            </div>
          </div>
        </div>

        {/* Right: Multi-Format Selection & Mastering */}
        <div
          className={cn(
            'rounded-xl border border-[#292933] bg-[#121216] p-4 space-y-4',
            !compact && 'lg:col-span-7',
          )}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h4 className="font-display text-sm font-semibold text-[#E4E4E7]">
                Output Audio Formats
              </h4>
              <p className="text-[11px] text-[#A1A1AA]">
                Select one or multiple formats to render in a single mastering pass.
              </p>
            </div>
            <div className="flex flex-wrap gap-1.5">
              <Button
                type="button"
                size="sm"
                variant="secondary"
                className="h-7 px-2 text-[10px]"
                disabled={converting}
                onClick={() => selectFormatPreset(['flac', 'wav', 'mp3', 'm4a'])}
              >
                FLAC + WAV + MP3 + AAC
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="h-7 px-2 text-[10px]"
                disabled={converting}
                onClick={() => selectFormatPreset(['flac', 'wav'])}
              >
                Lossless Only
              </Button>
            </div>
          </div>

          <div className={cn('grid gap-2', compact ? 'grid-cols-2' : 'grid-cols-2 sm:grid-cols-3')}>
            {AUDIO_EXPORT_FORMATS.map((fmt) => {
              const selected = settings.formats.includes(fmt.format);
              const supported = formatSupport ? formatSupport[fmt.format] : true;
              return (
                <button
                  key={fmt.format}
                  type="button"
                  disabled={converting || !supported}
                  onClick={() => toggleFormat(fmt.format)}
                  className={cn(
                    'flex flex-col items-start gap-1 rounded-lg border p-2.5 text-left transition-all',
                    selected
                      ? 'border-[#8B5CF6] bg-[#8B5CF6]/15 shadow-[0_0_0_1px_rgba(139,92,246,0.35)]'
                      : 'border-[#292933] bg-[#09090B] hover:border-[#3f3f4e]',
                    !supported && 'cursor-not-allowed opacity-45',
                  )}
                >
                  <div className="flex w-full items-center justify-between gap-1">
                    <span className="font-display text-xs font-semibold text-[#E4E4E7]">
                      {fmt.shortLabel}
                    </span>
                    {fmt.lossless ? (
                      <Badge variant="cyan" className="px-1.5 py-0 text-[9px]">
                        LOSSLESS
                      </Badge>
                    ) : (
                      <span className="font-mono text-[10px] text-[#A1A1AA]">
                        .{fmt.extension}
                      </span>
                    )}
                  </div>
                  <p className="line-clamp-2 text-[10px] leading-snug text-[#A1A1AA]">
                    {fmt.description}
                  </p>
                </button>
              );
            })}
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 border-t border-[#292933] pt-3">
            <div className="space-y-1.5">
              <Label>Sample Rate</Label>
              <Select
                disabled={converting}
                value={String(settings.sampleRate)}
                onValueChange={(v) =>
                  setSettings((p) => ({ ...p, sampleRate: Number(v) as AudioSampleRate }))
                }
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="44100">44.1 kHz (CD)</SelectItem>
                  <SelectItem value="48000">48 kHz (Studio)</SelectItem>
                  <SelectItem value="96000">96 kHz (Hi-Res)</SelectItem>
                </SelectContent>
              </Select>
            </div>

            {hasLosslessSelected && (
              <div className="space-y-1.5">
                <Label>Lossless Bit Depth</Label>
                <Select
                  disabled={converting}
                  value={String(settings.bitDepth)}
                  onValueChange={(v) =>
                    setSettings((p) => ({ ...p, bitDepth: Number(v) as AudioBitDepth }))
                  }
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="16">16-bit PCM</SelectItem>
                    <SelectItem value="24">24-bit Studio (Recommended)</SelectItem>
                    <SelectItem value="32">32-bit Float (WAV; 24-bit FLAC)</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            )}

            {hasLossySelected && (
              <div className="space-y-1.5">
                <Label>MP3 / AAC Bitrate</Label>
                <Select
                  disabled={converting}
                  value={String(settings.bitrateKbps)}
                  onValueChange={(v) => setSettings((p) => ({ ...p, bitrateKbps: Number(v) }))}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="128">128 kbps</SelectItem>
                    <SelectItem value="192">192 kbps</SelectItem>
                    <SelectItem value="256">256 kbps</SelectItem>
                    <SelectItem value="320">320 kbps (Max Quality)</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            )}

            <div className="space-y-1.5 col-span-2 sm:col-span-1">
              <Label>Range (Seconds)</Label>
              <div className="flex items-center gap-1.5">
                <Input
                  type="number"
                  min={0}
                  max={midi.duration}
                  step={0.5}
                  disabled={converting}
                  value={settings.startTime}
                  onChange={(e) =>
                    setSettings((p) => ({
                      ...p,
                      startTime: Math.max(0, Number(e.target.value) || 0),
                    }))
                  }
                  className="h-9 font-mono text-xs"
                />
                <span className="text-xs text-[#A1A1AA]">to</span>
                <Input
                  type="number"
                  min={0.5}
                  max={midi.duration}
                  step={0.5}
                  disabled={converting}
                  value={settings.endTime || Number(midi.duration.toFixed(2))}
                  onChange={(e) =>
                    setSettings((p) => ({
                      ...p,
                      endTime: Math.min(midi.duration, Math.max(0.5, Number(e.target.value) || 0)),
                    }))
                  }
                  className="h-9 font-mono text-xs"
                />
              </div>
            </div>
          </div>

          {/* Convert Button / Progress */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#292933] pt-3">
            <div className="text-[11px] text-[#A1A1AA]">
              Selected:{' '}
              <span className="font-mono text-[#E4E4E7]">
                {settings.formats.map((f) => f.toUpperCase()).join(', ')}
              </span>{' '}
              • {(settings.sampleRate / 1000).toFixed(1).replace(/\.0$/, '')} kHz
            </div>

            {converting ? (
              <Button
                type="button"
                variant="destructive"
                size="sm"
                onClick={() => abortRef.current?.abort()}
              >
                Cancel Conversion
              </Button>
            ) : (
              <Button
                type="button"
                onClick={() => void handleConvert()}
                disabled={settings.formats.length === 0}
                className="gap-2"
              >
                <Sparkles className="h-4 w-4" />
                Convert to {settings.formats.length} Format
                {settings.formats.length > 1 ? 's' : ''}
              </Button>
            )}
          </div>

          {converting && progress && (
            <div className="space-y-2 rounded-lg border border-[#292933] bg-[#09090B] p-3">
              <div className="flex items-center justify-between text-xs">
                <span className="flex items-center gap-2 text-[#E4E4E7]">
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-[#8B5CF6]" />
                  {progress.message}
                </span>
                <span className="font-mono text-[#22D3EE]">{progress.percent}%</span>
              </div>
              <Progress value={progress.percent} />
            </div>
          )}

          {errorMsg && (
            <div className="flex items-center gap-2 rounded-lg border border-[#EF4444]/40 bg-[#EF4444]/10 p-3 text-xs text-[#FCA5A5]">
              <XCircle className="h-4 w-4 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}
        </div>
      </div>

      {/* 3. Converted Outputs & Audition */}
      {result && artifactUrls.length > 0 && (
        <div className="rounded-xl border border-[#22C55E]/35 bg-[#121216] p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 text-[#22C55E]" />
              <h4 className="font-display text-sm font-semibold text-[#E4E4E7]">
                Converted Studio Audio Ready
              </h4>
              <Badge variant={result.usedStudioSamples ? 'cyan' : 'secondary'} className="text-[10px]">
                {result.usedStudioSamples ? 'Yamaha C5 Salamander Samples' : 'Physical Piano Model'}
              </Badge>
              <span className="font-mono text-[11px] text-[#A1A1AA]">
                {result.masterDurationSec.toFixed(1)}s • Peak {result.peakDb} dBFS • RMS{' '}
                {result.rmsDb} dBFS
              </span>
            </div>

            {artifactUrls.length > 1 && (
              <Button type="button" size="sm" variant="cyan" onClick={handleDownloadAll} className="gap-1.5">
                <Download className="h-3.5 w-3.5" />
                Download All ({artifactUrls.length})
              </Button>
            )}
          </div>

          <div className="space-y-2">
            {artifactUrls.map(({ artifact, url }) => (
              <div
                key={artifact.format}
                className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-lg border border-[#292933] bg-[#09090B] p-3"
              >
                <div className="min-w-0 space-y-0.5">
                  <div className="flex items-center gap-2">
                    <span className="truncate font-mono text-xs font-semibold text-[#E4E4E7]">
                      {artifact.fileName}
                    </span>
                    <Badge
                      variant={artifact.lossless ? 'cyan' : 'secondary'}
                      className="text-[9px]"
                    >
                      {artifact.format.toUpperCase()}
                    </Badge>
                  </div>
                  <p className="font-mono text-[11px] text-[#A1A1AA]">
                    {formatBytes(artifact.sizeBytes)} • {artifact.qualitySummary}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <audio
                    controls
                    preload="metadata"
                    src={url}
                    className="h-8 max-w-[230px]"
                  />
                  <Button asChild size="sm" variant="secondary" className="gap-1.5">
                    <a href={url} download={artifact.fileName}>
                      <Download className="h-3.5 w-3.5" />
                      Download
                    </a>
                  </Button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
