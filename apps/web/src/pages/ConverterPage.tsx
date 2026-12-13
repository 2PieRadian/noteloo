import React, { useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { MidiParseError, parseMidiArrayBuffer } from '@noteloo/midi-engine';
import {
  DEFAULT_SCENE_CONFIG,
  DEMO_MIDI_CATALOG,
  buildDemoMidiBytes,
  type AudioEngineConfig,
  type ParsedMidi,
} from '@noteloo/shared';
import {
  Button,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  cn,
} from '@noteloo/ui';
import { FileAudio, FolderOpen, Piano, Upload } from 'lucide-react';
import { MidiAudioConverterPanel } from '../components/converter/MidiAudioConverterPanel.js';
import { createApiClient } from '../lib/apiClient.js';
import { useNotelooAuth } from '../lib/authProvider.js';
import { notifyToast } from '../lib/toast.js';

export function ConverterPage(): React.JSX.Element {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const { getToken } = useNotelooAuth();
  const api = useMemo(() => createApiClient(getToken), [getToken]);

  const [midi, setMidi] = useState<ParsedMidi>(() => {
    const spec = DEMO_MIDI_CATALOG[0]!;
    const bytes = buildDemoMidiBytes(spec.id);
    return parseMidiArrayBuffer(bytes.buffer.slice(0) as ArrayBuffer, spec.fileName);
  });
  const [title, setTitle] = useState<string>(DEMO_MIDI_CATALOG[0]!.title);
  const [isDragging, setIsDragging] = useState(false);
  const [audioConfig, setAudioConfig] = useState<AudioEngineConfig>(() => ({
    ...DEFAULT_SCENE_CONFIG.audio,
    preset: 'salamander',
    sustainMode: 'auto',
    playbackRate: 1,
  }));

  const projectsQuery = useQuery({
    queryKey: ['projects'],
    queryFn: api.listProjects,
  });

  const handleMidiFile = async (file: File) => {
    try {
      const buf = await file.arrayBuffer();
      const parsed = parseMidiArrayBuffer(buf, file.name);
      setMidi(parsed);
      setTitle(parsed.name || file.name.replace(/\.(mid|midi)$/i, ''));
      notifyToast(`Loaded ${parsed.name}`, {
        description: `${parsed.totalNotes} notes • ${parsed.bpm} BPM`,
        variant: 'success',
      });
    } catch (err) {
      notifyToast('Invalid MIDI file', {
        description: err instanceof MidiParseError ? err.message : 'Unable to parse MIDI file.',
        variant: 'error',
      });
    }
  };

  const handleLoadDemo = (demoId: string) => {
    const spec = DEMO_MIDI_CATALOG.find((d) => d.id === demoId);
    if (!spec) return;
    const bytes = buildDemoMidiBytes(spec.id);
    const parsed = parseMidiArrayBuffer(bytes.buffer.slice(0) as ArrayBuffer, spec.fileName);
    setMidi(parsed);
    setTitle(spec.title);
    notifyToast(`Loaded ${spec.title}`, { variant: 'success' });
  };

  const handleLoadProjectMidi = async (projectId: string) => {
    try {
      const proj = await api.getProject(projectId);
      if (!proj.midi) {
        notifyToast('Project has no MIDI track', { variant: 'warning' });
        return;
      }
      setMidi(proj.midi);
      setTitle(proj.title);
      setAudioConfig(proj.scene.audio);
      notifyToast(`Loaded MIDI from "${proj.title}"`, { variant: 'success' });
    } catch (err) {
      notifyToast('Could not load project MIDI', {
        description: err instanceof Error ? err.message : 'Request failed',
        variant: 'error',
      });
    }
  };

  const handleToggleTrackMute = (trackIndex: number) => {
    setMidi((prev) => ({
      ...prev,
      tracks: prev.tracks.map((t) =>
        t.index === trackIndex ? { ...t, muted: !t.muted } : t,
      ),
    }));
  };

  const handleToggleTrackSolo = (trackIndex: number) => {
    setMidi((prev) => ({
      ...prev,
      tracks: prev.tracks.map((t) =>
        t.index === trackIndex ? { ...t, solo: !t.solo } : t,
      ),
    }));
  };

  const projectsWithMidi = (projectsQuery.data ?? []).filter((p) => p.noteCount > 0);

  return (
    <div className="mx-auto max-w-6xl space-y-4 p-6">
      <input
        ref={fileInputRef}
        type="file"
        accept=".mid,.midi,audio/midi,audio/x-midi"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) void handleMidiFile(file);
          e.target.value = '';
        }}
      />

      {/* Compact Header & MIDI Source Bar */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setIsDragging(true);
        }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setIsDragging(false);
          const file = e.dataTransfer.files?.[0];
          if (file) void handleMidiFile(file);
        }}
        className={cn(
          'flex flex-col gap-4 rounded-xl border p-4 transition-colors lg:flex-row lg:items-center lg:justify-between',
          isDragging
            ? 'border-dashed border-[#8B5CF6] bg-[#8B5CF6]/10'
            : 'border-[#292933] bg-[#121216]',
        )}
      >
        <div className="flex items-center gap-3 min-w-0">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-[#8B5CF6]/35 bg-[#8B5CF6]/15 text-[#C4B5FD]">
            <FileAudio className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <h1 className="font-display text-lg font-semibold tracking-tight text-[#E4E4E7]">
              MIDI to Audio
            </h1>
            <p className="text-xs text-[#A1A1AA]">
              Drop a `.mid` / `.midi` file or pick a source — rendered locally to FLAC, WAV, MP3,
              AAC, or OGG.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <Button onClick={() => fileInputRef.current?.click()} size="sm" className="h-9 gap-1.5">
            <Upload className="h-3.5 w-3.5" />
            Upload MIDI
          </Button>

          <Select onValueChange={handleLoadDemo}>
            <SelectTrigger className="w-44 h-9 text-xs">
              <Piano className="mr-1.5 h-3.5 w-3.5 text-[#8B5CF6]" />
              <SelectValue placeholder="Demo MIDI..." />
            </SelectTrigger>
            <SelectContent>
              {DEMO_MIDI_CATALOG.map((d) => (
                <SelectItem key={d.id} value={d.id}>
                  {d.title} ({d.bpm} BPM)
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          {projectsWithMidi.length > 0 && (
            <Select onValueChange={(id) => void handleLoadProjectMidi(id)}>
              <SelectTrigger className="w-44 h-9 text-xs">
                <FolderOpen className="mr-1.5 h-3.5 w-3.5 text-[#22D3EE]" />
                <SelectValue placeholder="Studio Project..." />
              </SelectTrigger>
              <SelectContent>
                {projectsWithMidi.map((p) => (
                  <SelectItem key={p.id} value={p.id}>
                    {p.title} ({p.noteCount} notes)
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        </div>
      </div>

      {/* Main Converter Workspace */}
      <MidiAudioConverterPanel
        midi={midi}
        title={title}
        audioConfig={audioConfig}
        onAudioConfigChange={(patch) => setAudioConfig((prev) => ({ ...prev, ...patch }))}
        onToggleTrackMute={handleToggleTrackMute}
        onToggleTrackSolo={handleToggleTrackSolo}
        defaultFormats={['flac', 'mp3', 'wav', 'm4a']}
      />
    </div>
  );
}
