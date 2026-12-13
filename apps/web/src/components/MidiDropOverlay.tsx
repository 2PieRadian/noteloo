import React, { useEffect, useRef, useState } from 'react';
import { Loader2, Piano, Upload } from 'lucide-react';

function isFileDrag(e: DragEvent): boolean {
  const types = e.dataTransfer?.types;
  if (!types) return false;
  return Array.from(types).includes('Files');
}

export function useWindowMidiDrop({
  enabled,
  onDropFile,
}: {
  enabled: boolean;
  onDropFile: (file: File) => void | Promise<void>;
}): { isDraggingFile: boolean } {
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const dragDepthRef = useRef(0);
  const onDropFileRef = useRef(onDropFile);
  onDropFileRef.current = onDropFile;

  useEffect(() => {
    if (!enabled) {
      dragDepthRef.current = 0;
      setIsDraggingFile(false);
      return;
    }

    const reset = () => {
      dragDepthRef.current = 0;
      setIsDraggingFile(false);
    };

    const handleDragEnter = (e: DragEvent) => {
      if (!isFileDrag(e)) return;
      e.preventDefault();
      dragDepthRef.current += 1;
      setIsDraggingFile(true);
    };

    const handleDragOver = (e: DragEvent) => {
      if (!isFileDrag(e)) return;
      e.preventDefault();
      if (e.dataTransfer) {
        e.dataTransfer.dropEffect = 'copy';
      }
    };

    const handleDragLeave = (e: DragEvent) => {
      if (!isFileDrag(e) && dragDepthRef.current === 0) return;
      dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
      if (dragDepthRef.current === 0) {
        setIsDraggingFile(false);
      }
    };

    const handleDrop = (e: DragEvent) => {
      if (!isFileDrag(e)) return;
      e.preventDefault();
      reset();
      const file = e.dataTransfer?.files?.[0];
      if (file) {
        void onDropFileRef.current(file);
      }
    };

    window.addEventListener('dragenter', handleDragEnter);
    window.addEventListener('dragover', handleDragOver);
    window.addEventListener('dragleave', handleDragLeave);
    window.addEventListener('drop', handleDrop);
    window.addEventListener('blur', reset);
    window.addEventListener('noteloo:midi-drop-handled', reset);

    return () => {
      window.removeEventListener('dragenter', handleDragEnter);
      window.removeEventListener('dragover', handleDragOver);
      window.removeEventListener('dragleave', handleDragLeave);
      window.removeEventListener('drop', handleDrop);
      window.removeEventListener('blur', reset);
      window.removeEventListener('noteloo:midi-drop-handled', reset);
    };
  }, [enabled]);

  return { isDraggingFile };
}

export function MidiDropOverlay({
  visible,
  opening = false,
  title = 'Drop MIDI file to open in Studio',
  subtitle = 'Supports .mid and .midi files — automatically creates and launches a 3D Studio project.',
}: {
  visible: boolean;
  opening?: boolean;
  title?: string;
  subtitle?: string;
}): React.JSX.Element | null {
  if (!visible && !opening) return null;

  return (
    <div className="pointer-events-none fixed inset-0 z-[100] flex items-center justify-center bg-[#09090B]/80 backdrop-blur-sm p-6">
      <div className="flex max-w-md flex-col items-center gap-3 rounded-2xl border-2 border-dashed border-[#8B5CF6] bg-[#121216]/95 px-8 py-8 text-center shadow-2xl shadow-[#8B5CF6]/20">
        <div className="flex h-14 w-14 items-center justify-center rounded-2xl border border-[#8B5CF6]/40 bg-[#8B5CF6]/15 text-[#22D3EE]">
          {opening ? (
            <Loader2 className="h-7 w-7 animate-spin text-[#8B5CF6]" />
          ) : (
            <Upload className="h-7 w-7" />
          )}
        </div>
        <div className="space-y-1">
          <p className="flex items-center justify-center gap-2 font-display text-base font-semibold text-[#E4E4E7]">
            <Piano className="h-4 w-4 text-[#8B5CF6]" />
            {opening ? 'Opening MIDI in Studio...' : title}
          </p>
          <p className="text-xs text-[#A1A1AA]">{subtitle}</p>
        </div>
      </div>
    </div>
  );
}
