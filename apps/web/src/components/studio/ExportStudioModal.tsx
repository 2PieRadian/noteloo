import React, { useEffect, useState } from 'react';
import { useStudioStore } from '@noteloo/editor-core';
import {
  Badge,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '@noteloo/ui';
import { Download, FileAudio, Film, Music2 } from 'lucide-react';
import { MidiAudioConverterPanel } from '../converter/MidiAudioConverterPanel.js';
import { ExportMidiPanel } from './ExportMidiPanel.js';
import { ExportVideoPanel } from './ExportVideoModal.js';

export type ExportHubTab = 'video' | 'audio' | 'midi';

export function ExportStudioModal({
  open,
  onOpenChange,
  defaultTab = 'video',
  onExportingChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  defaultTab?: ExportHubTab;
  onExportingChange?: (exporting: boolean) => void;
}): React.JSX.Element {
  const project = useStudioStore((s) => s.project);
  const updateAudio = useStudioStore((s) => s.updateAudio);
  const toggleTrackMute = useStudioStore((s) => s.toggleTrackMute);
  const toggleTrackSolo = useStudioStore((s) => s.toggleTrackSolo);

  const [activeTab, setActiveTab] = useState<ExportHubTab>(defaultTab);
  const [videoRendering, setVideoRendering] = useState(false);
  const [audioConverting, setAudioConverting] = useState(false);
  const busy = videoRendering || audioConverting;

  useEffect(() => {
    onExportingChange?.(busy);
  }, [busy, onExportingChange]);

  if (!project) return <div />;

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (busy && !next) return;
        onOpenChange(next);
      }}
    >
      <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <div className="flex flex-wrap items-center justify-between gap-2 pr-6">
            <DialogTitle className="flex items-center gap-2">
              <Download className="h-5 w-5 text-[#8B5CF6]" />
              Export Studio
            </DialogTitle>
            <div className="flex items-center gap-1.5">
              <Badge variant="secondary" className="max-w-[200px] truncate text-[10px]">
                {project.title}
              </Badge>
              <Badge variant="cyan" className="font-mono text-[10px]">
                {Math.round(project.duration)}s
              </Badge>
            </div>
          </div>
          <DialogDescription>
            Choose an export format — render 3D/2D video, master studio audio, or download a
            Standard MIDI file.
          </DialogDescription>
        </DialogHeader>

        <Tabs
          value={activeTab}
          onValueChange={(v) => {
            if (busy) return;
            setActiveTab(v as ExportHubTab);
          }}
          className="space-y-4"
        >
          {/* Logically organized Export Category Selector */}
          <TabsList className="grid h-auto w-full grid-cols-3 gap-1.5 p-1.5">
            <TabsTrigger
              value="video"
              disabled={busy && activeTab !== 'video'}
              className="flex flex-col items-start gap-0.5 rounded-md px-3 py-2 text-left"
            >
              <span className="flex items-center gap-1.5 text-xs font-semibold">
                <Film className="h-3.5 w-3.5 text-[#8B5CF6]" />
                Video
              </span>
              <span className="text-[10px] font-normal text-[#A1A1AA]">MP4 / WebM • Visual + Audio</span>
            </TabsTrigger>

            <TabsTrigger
              value="audio"
              disabled={busy && activeTab !== 'audio'}
              className="flex flex-col items-start gap-0.5 rounded-md px-3 py-2 text-left"
            >
              <span className="flex items-center gap-1.5 text-xs font-semibold">
                <FileAudio className="h-3.5 w-3.5 text-[#22D3EE]" />
                Audio
              </span>
              <span className="text-[10px] font-normal text-[#A1A1AA]">FLAC / WAV / MP3 / AAC</span>
            </TabsTrigger>

            <TabsTrigger
              value="midi"
              disabled={busy}
              className="flex flex-col items-start gap-0.5 rounded-md px-3 py-2 text-left"
            >
              <span className="flex items-center gap-1.5 text-xs font-semibold">
                <Music2 className="h-3.5 w-3.5 text-[#A78BFA]" />
                MIDI
              </span>
              <span className="text-[10px] font-normal text-[#A1A1AA]">.mid • Notes &amp; Pedals</span>
            </TabsTrigger>
          </TabsList>

          <TabsContent value="video" className="mt-0">
            <ExportVideoPanel
              active={open && activeTab === 'video'}
              onClose={() => onOpenChange(false)}
              onRenderingChange={setVideoRendering}
            />
          </TabsContent>

          <TabsContent value="audio" className="mt-0">
            <MidiAudioConverterPanel
              midi={project.midi}
              title={project.title}
              audioConfig={project.scene.audio}
              onAudioConfigChange={updateAudio}
              onToggleTrackMute={toggleTrackMute}
              onToggleTrackSolo={toggleTrackSolo}
              onConvertingChange={setAudioConverting}
              compact
              defaultFormats={['flac', 'mp3']}
            />
          </TabsContent>

          <TabsContent value="midi" className="mt-0">
            <ExportMidiPanel onClose={() => onOpenChange(false)} />
          </TabsContent>
        </Tabs>
      </DialogContent>
    </Dialog>
  );
}
