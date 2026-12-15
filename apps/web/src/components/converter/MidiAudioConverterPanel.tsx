import React, { useEffect, useMemo, useRef, useState } from 'react';
import { PianoAudioEngine } from '@noteloo/audio-engine';
import { buildMidiIndex, midiToNoteName } from '@noteloo/midi-engine';
import {
  AUDIO_EXPORT_FORMATS,
  convertMidiToAudioFormats,
  detectAudioFormatSupport,
  formatTimingMs,
  type AudioConversionProgressEvent,
  type AudioConversionResult,
  type ConvertedAudioArtifact,
} from '@noteloo/render-engine';
import {
  DEFAULT_AUDIO_EXPORT_SETTINGS,
  isAutoSustainHoldActive,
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
  Music2,
  Pause,
  Play,
  Sliders,
  Square,
  Volume2,
  VolumeX,
  XCircle,
} from 'lucide-react';
import { notifyToast } from '../../lib/toast.js';
import { ExportProgressCard, ExportTimingBreakdownCard } from '../studio/ExportProgressCard.js';

interface ArtifactWithUrl {
  artifact: ConvertedAudioArtifact;
  url: string;
}

const FORMAT_HINTS: Record<AudioExportFormat, string> = {
  flac: 'Bit-exact lossless',
  wav: 'Uncompressed PCM',
  mp3: 'Universal MP3',
  m4a: 'MP4 audio container',
  aac: 'Raw ADTS stream',
  ogg: 'Opus in Ogg',
};

function ConverterSliderField({
  label,
  valueText,
  value,
  min,
  max,
  step,
  disabled,
  onChange,
}: {
  label: string;
  valueText: string;
  value: number;
  min: number;
  max: number;
  step: number;
  disabled: boolean;
  onChange: (value: number) => void;
}): React.JSX.Element {
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between">
        <Label>{label}</Label>
        <span className="font-mono text-[11px] text-[#A1A1AA]">{valueText}</span>
      </div>
      <Slider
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

function ConverterSwitchRow({
  title,
  hint,
  checked,
  disabled,
  onCheckedChange,
}: {
  title: string;
  hint: string;
  checked: boolean;
  disabled: boolean;
  onCheckedChange: (checked: boolean) => void;
}): React.JSX.Element {
  return (
    <div className="flex items-center justify-between gap-3 py-1.5">
      <div className="min-w-0">
        <p className="text-xs font-medium text-[#E4E4E7]">{title}</p>
        <p className="text-[11px] text-[#A1A1AA]">{hint}</p>
      </div>
      <Switch disabled={disabled} checked={checked} onCheckedChange={onCheckedChange} />
    </div>
  );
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
  onConvertingChange?: (converting: boolean) => void;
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
  onConvertingChange,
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
  const [conversionStartedAtMs, setConversionStartedAtMs] = useState<number>(0);
  const [result, setResult] = useState<AudioConversionResult | null>(null);
  const [artifactUrls, setArtifactUrls] = useState<ArtifactWithUrl[]>([]);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [showAdvancedTone, setShowAdvancedTone] = useState(false);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    onConvertingChange?.(converting);
  }, [converting, onConvertingChange]);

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
    setConversionStartedAtMs(globalThis.performance.now());
    setProgress({
      phase: 'preparing',
      percent: 0,
      completedFormats: 0,
      totalFormats: settings.formats.length,
      message: 'Starting studio audio conversion...',
      stageLabel: 'Initialize audio pipeline',
      detail: 'Starting studio audio conversion...',
      elapsedMs: 0,
      estimatedRemainingSec: null,
      etaScope: null,
      stages: [],
    });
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
        description: `Generated ${conversion.artifacts.map((a) => a.format.toUpperCase()).join(', ')} in ${formatTimingMs(conversion.timings.totalDurationMs)}`,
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
          Upload or drop a `.mid` / `.midi` file to convert into Lossless FLAC, WAV, MP3, and AAC.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* 1. MIDI Preview, Stats & Tracks */}
      <div className="rounded-xl border border-[#292933] bg-[#121216] p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="truncate font-display text-sm font-semibold text-[#E4E4E7]">
                {title || midi.name}
              </h3>
              <span className="font-mono text-[11px] text-[#A1A1AA]">
                {midi.timeSignature.join('/')} • {midi.bpm} BPM • {performance.audibleNotes}/
                {performance.totalNotes} notes • {midiToNoteName(performance.minPitch)}–
                {midiToNoteName(performance.maxPitch)} • {formatDurationClock(performance.durationSec)}
                {performance.tempoChanges > 1 ? ` • ${performance.tempoChanges} tempo pts` : ''}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <Button
              type="button"
              size="sm"
              variant={previewPlaying ? 'cyan' : 'secondary'}
              className="h-8 gap-1.5 px-3 text-xs"
              disabled={converting}
              onClick={() => void handleTogglePreview()}
            >
              {previewPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
              {previewPlaying ? 'Pause' : 'Preview'}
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

        <div className="flex items-center gap-3">
          <span className="w-11 font-mono text-[11px] text-[#E4E4E7]">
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
          <span className="w-11 text-right font-mono text-[11px] text-[#A1A1AA]">
            {formatDurationClock(midi.duration)}
          </span>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#292933] pt-2.5">
          {midi.tracks.length > 0 && (onToggleTrackMute || onToggleTrackSolo) ? (
            <div className="flex flex-wrap items-center gap-1.5">
              {midi.tracks.map((tr) => (
                <div
                  key={tr.index}
                  className="flex items-center gap-1.5 rounded-md border border-[#292933] bg-[#09090B] px-2 py-1 text-[11px]"
                >
                  <span className="h-2 w-2 rounded-full" style={{ backgroundColor: tr.color }} />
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
          ) : (
            <div />
          )}

          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[10px] text-[#A1A1AA]">
            <span>
              Vel {Math.round(performance.minVelocity * 127)}–
              {Math.round(performance.maxVelocity * 127)} (avg{' '}
              {Math.round(performance.avgVelocity * 127)})
            </span>
            <span className={performance.sustainEventsCount > 0 ? 'text-[#22D3EE]' : undefined}>
              CC64: {performance.sustainEventsCount}
              {performance.hasHalfPedal ? ' (Half)' : ''}
            </span>
            {performance.sostenutoEventsCount > 0 && (
              <span className="text-[#22D3EE]">CC66: {performance.sostenutoEventsCount}</span>
            )}
            {performance.softPedalEventsCount > 0 && (
              <span className="text-[#22D3EE]">CC67: {performance.softPedalEventsCount}</span>
            )}
            {(performance.volumeEventsCount > 0 || performance.expressionEventsCount > 0) && (
              <span className="text-[#22D3EE]">
                CC7/11: {performance.volumeEventsCount + performance.expressionEventsCount}
              </span>
            )}
            {performance.panEventsCount > 0 && <span>CC10: {performance.panEventsCount}</span>}
          </div>
        </div>
      </div>

      {/* 2. Piano Sound + Output Formats */}
      <div className={cn('grid gap-4', compact ? 'grid-cols-1' : 'grid-cols-1 lg:grid-cols-12')}>
        {/* Left: Sound & Rendering */}
        <div
          className={cn(
            'rounded-xl border border-[#292933] bg-[#121216] p-4 space-y-3.5',
            !compact && 'lg:col-span-5',
          )}
        >
          <div className="flex items-center justify-between">
            <h4 className="font-display text-sm font-semibold text-[#E4E4E7]">
              Piano Sound &amp; Rendering
            </h4>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-7 gap-1 px-2 text-[11px]"
              onClick={() => setShowAdvancedTone((v) => !v)}
            >
              <Sliders className="h-3 w-3" />
              {showAdvancedTone ? 'Hide Tone' : 'Tone & EQ'}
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

          <div className="grid grid-cols-2 gap-3 items-end">
            <div className="space-y-1.5">
              <Label>Sustain Pedal</Label>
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

            <div className="pb-1">
              <ConverterSliderField
                label="Stage Reverb"
                valueText={`${Math.round(audioConfig.reverbWet * 100)}%`}
                value={audioConfig.reverbWet}
                min={0}
                max={1}
                step={0.05}
                disabled={converting}
                onChange={(v) => onAudioConfigChange({ reverbWet: v })}
              />
            </div>
          </div>

          {isAutoSustainHoldActive(audioConfig.sustainMode, midi) && (
            <ConverterSliderField
              label="Smart Sustain Hold"
              valueText={`${Math.round((audioConfig.sustainAmount ?? 0.65) * 100)}%`}
              value={audioConfig.sustainAmount ?? 0.65}
              min={0}
              max={1}
              step={0.05}
              disabled={converting}
              onChange={(v) => onAudioConfigChange({ sustainAmount: v })}
            />
          )}

          {showAdvancedTone && (
            <div className="space-y-3 border-t border-[#292933] pt-3">
              <div className="grid grid-cols-2 gap-3">
                <ConverterSliderField
                  label="Master Gain"
                  valueText={`${audioConfig.masterVolume.toFixed(2)}x`}
                  value={audioConfig.masterVolume}
                  min={0.1}
                  max={2}
                  step={0.05}
                  disabled={converting}
                  onChange={(v) => onAudioConfigChange({ masterVolume: v })}
                />
                <ConverterSliderField
                  label="Damper Release"
                  valueText={`${(audioConfig.noteRelease ?? 0.38).toFixed(2)}s`}
                  value={audioConfig.noteRelease ?? 0.38}
                  min={0.05}
                  max={2.5}
                  step={0.05}
                  disabled={converting}
                  onChange={(v) => onAudioConfigChange({ noteRelease: v })}
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <ConverterSliderField
                  label="Low EQ"
                  valueText={`${audioConfig.eqLow > 0 ? `+${audioConfig.eqLow}` : audioConfig.eqLow} dB`}
                  value={audioConfig.eqLow}
                  min={-12}
                  max={12}
                  step={0.5}
                  disabled={converting}
                  onChange={(v) => onAudioConfigChange({ eqLow: v })}
                />
                <ConverterSliderField
                  label="High EQ"
                  valueText={`${audioConfig.eqHigh > 0 ? `+${audioConfig.eqHigh}` : audioConfig.eqHigh} dB`}
                  value={audioConfig.eqHigh}
                  min={-12}
                  max={12}
                  step={0.5}
                  disabled={converting}
                  onChange={(v) => onAudioConfigChange({ eqHigh: v })}
                />
              </div>
            </div>
          )}

          <div className="divide-y divide-[#292933]/70 border-t border-[#292933] pt-2">
            <ConverterSwitchRow
              title="Exact MIDI Fidelity"
              hint="1.0x tempo & full CC 64/66/67/7/11 events"
              checked={settings.faithfulMidiMode}
              disabled={converting}
              onCheckedChange={(v) => setSettings((p) => ({ ...p, faithfulMidiMode: v }))}
            />
            <ConverterSwitchRow
              title="Acoustic Decay Tail"
              hint="Let final notes and reverb ring out"
              checked={settings.includeDecayTail}
              disabled={converting}
              onCheckedChange={(v) => setSettings((p) => ({ ...p, includeDecayTail: v }))}
            />
            <ConverterSwitchRow
              title="Normalize (-1 dBFS)"
              hint="Maximize volume without clipping"
              checked={settings.normalizePeak}
              disabled={converting}
              onCheckedChange={(v) => setSettings((p) => ({ ...p, normalizePeak: v }))}
            />
          </div>
        </div>

        {/* Right: Output Formats & Export */}
        <div
          className={cn(
            'rounded-xl border border-[#292933] bg-[#121216] p-4 flex flex-col justify-between gap-3.5',
            !compact && 'lg:col-span-7',
          )}
        >
          <div className="space-y-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="font-display text-sm font-semibold text-[#E4E4E7]">Output Formats</h4>
              <div className="flex flex-wrap gap-1.5">
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  className="h-7 px-2.5 text-[11px]"
                  disabled={converting}
                  onClick={() => selectFormatPreset(['flac', 'wav', 'mp3', 'm4a'])}
                >
                  All Main
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-7 px-2.5 text-[11px]"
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
                    title={fmt.description}
                    disabled={converting || !supported}
                    onClick={() => toggleFormat(fmt.format)}
                    className={cn(
                      'flex flex-col items-start gap-1 rounded-lg border px-3 py-2.5 text-left transition-all',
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
                    <span className="text-[11px] text-[#A1A1AA]">{FORMAT_HINTS[fmt.format]}</span>
                  </button>
                );
              })}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 border-t border-[#292933] pt-3">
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
                  <Label>Bit Depth</Label>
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
                      <SelectItem value="24">24-bit Studio</SelectItem>
                      <SelectItem value="32">32-bit Float (WAV)</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              )}

              {hasLossySelected && (
                <div className="space-y-1.5">
                  <Label>Bitrate</Label>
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
                      <SelectItem value="320">320 kbps (Max)</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#292933] bg-[#09090B]/60 px-3 py-2">
              <Label className="text-xs text-[#A1A1AA]">Trim Range (sec)</Label>
              <div className="flex items-center gap-2">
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
                  className="h-8 w-20 font-mono text-xs"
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
                  className="h-8 w-20 font-mono text-xs"
                />
                <span className="font-mono text-[11px] text-[#A1A1AA]">
                  / {midi.duration.toFixed(1)}s
                </span>
              </div>
            </div>
          </div>

          <div className="space-y-3 border-t border-[#292933] pt-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <span className="font-mono text-[11px] text-[#A1A1AA]">
                {settings.formats.map((f) => f.toUpperCase()).join(', ')} •{' '}
                {(settings.sampleRate / 1000).toFixed(1).replace(/\.0$/, '')} kHz
              </span>

              {converting ? (
                <Button
                  type="button"
                  variant="destructive"
                  size="sm"
                  onClick={() => abortRef.current?.abort()}
                >
                  Cancel
                </Button>
              ) : (
                <Button
                  type="button"
                  onClick={() => void handleConvert()}
                  disabled={settings.formats.length === 0}
                >
                  Convert ({settings.formats.length}{' '}
                  {settings.formats.length === 1 ? 'Format' : 'Formats'})
                </Button>
              )}
            </div>

            {converting && progress && (
              <ExportProgressCard progress={progress} startedAtMs={conversionStartedAtMs} />
            )}

            {errorMsg && (
              <div className="flex items-center gap-2 rounded-lg border border-[#EF4444]/40 bg-[#EF4444]/10 p-3 text-xs text-[#FCA5A5]">
                <XCircle className="h-4 w-4 shrink-0" />
                <span>{errorMsg}</span>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* 3. Converted Outputs */}
      {result && artifactUrls.length > 0 && (
        <div className="rounded-xl border border-[#22C55E]/35 bg-[#121216] p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <CheckCircle2 className="h-4 w-4 text-[#22C55E]" />
              <h4 className="font-display text-sm font-semibold text-[#E4E4E7]">
                Ready for Download
              </h4>
              <Badge variant={result.usedStudioSamples ? 'cyan' : 'secondary'} className="text-[10px]">
                {result.usedStudioSamples ? 'Yamaha C5 Samples' : 'Physical Piano Model'}
              </Badge>
              <span className="font-mono text-[11px] text-[#A1A1AA]">
                {result.masterDurationSec.toFixed(1)}s • Peak {result.peakDb} dBFS • RMS{' '}
                {result.rmsDb} dBFS • {formatTimingMs(result.timings.totalDurationMs)}
              </span>
            </div>

            {artifactUrls.length > 1 && (
              <Button type="button" size="sm" variant="cyan" onClick={handleDownloadAll} className="gap-1.5">
                <Download className="h-3.5 w-3.5" />
                Download All ({artifactUrls.length})
              </Button>
            )}
          </div>

          <ExportTimingBreakdownCard summary={result.timings} />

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
