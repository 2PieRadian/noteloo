import React, { useState } from 'react';
import { useStudioStore } from '@noteloo/editor-core';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@noteloo/ui';
import { FileAudio } from 'lucide-react';
import { MidiAudioConverterPanel } from '../converter/MidiAudioConverterPanel.js';

export function ExportAudioModal({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}): React.JSX.Element {
  const project = useStudioStore((s) => s.project);
  const updateAudio = useStudioStore((s) => s.updateAudio);
  const toggleTrackMute = useStudioStore((s) => s.toggleTrackMute);
  const toggleTrackSolo = useStudioStore((s) => s.toggleTrackSolo);
  const [converting, setConverting] = useState(false);

  if (!project) return <div />;

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (converting && !next) return;
        onOpenChange(next);
      }}
    >
      <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <FileAudio className="h-5 w-5 text-[#22D3EE]" />
            Convert MIDI to Studio Audio (FLAC / WAV / MP3 / AAC)
          </DialogTitle>
          <DialogDescription>
            Renders your MIDI notes, velocities, sustain &amp; soft pedals, and volume expression
            curves with studio piano acoustics.
          </DialogDescription>
        </DialogHeader>

        <MidiAudioConverterPanel
          midi={project.midi}
          title={project.title}
          audioConfig={project.scene.audio}
          onAudioConfigChange={updateAudio}
          onToggleTrackMute={toggleTrackMute}
          onToggleTrackSolo={toggleTrackSolo}
          onConvertingChange={setConverting}
          compact
          defaultFormats={['flac', 'mp3']}
        />
      </DialogContent>
    </Dialog>
  );
}
