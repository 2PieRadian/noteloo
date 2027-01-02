import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { PianoAudioEngine } from '@noteloo/audio-engine';
import { buildMidiIndex } from '@noteloo/midi-engine';
import { DEFAULT_SCENE_CONFIG, type LiveRecording } from '@noteloo/shared';
import { getRecordingDuration } from './recordingFormatters.js';

export interface RecordingPreviewState {
  playingId: string | null;
  playTimeSec: number;
  stopPreview: () => void;
  togglePreview: (rec: LiveRecording) => Promise<void>;
}

/**
 * Manages the isolated PianoAudioEngine instance used to audition saved live takes,
 * automatically stopping playback when the tab deactivates or unmounts.
 */
export function useRecordingPreview(active: boolean): RecordingPreviewState {
  const previewEngine = useMemo(() => new PianoAudioEngine(), []);
  const [playingId, setPlayingId] = useState<string | null>(null);
  const [playTimeSec, setPlayTimeSec] = useState(0);
  const playingIdRef = useRef<string | null>(null);
  playingIdRef.current = playingId;
  const activeRecordingRef = useRef<LiveRecording | null>(null);

  useEffect(() => {
    return () => {
      previewEngine.dispose();
    };
  }, [previewEngine]);

  useEffect(() => {
    if (!active && playingIdRef.current) {
      previewEngine.pausePlayback();
      setPlayingId(null);
      setPlayTimeSec(0);
      activeRecordingRef.current = null;
    }
  }, [active, previewEngine]);

  useEffect(() => {
    previewEngine.setPlaybackTickHandler((songTime) => {
      const rec = activeRecordingRef.current;
      if (!playingIdRef.current || !rec) return;
      const dur = getRecordingDuration(rec);
      if (dur > 0 && songTime >= dur) {
        previewEngine.pausePlayback();
        setPlayingId(null);
        setPlayTimeSec(0);
        activeRecordingRef.current = null;
      } else {
        setPlayTimeSec(songTime);
      }
    });
    return () => {
      previewEngine.setPlaybackTickHandler(null);
    };
  }, [previewEngine]);

  const stopPreview = useCallback(() => {
    previewEngine.pausePlayback();
    setPlayingId(null);
    setPlayTimeSec(0);
    activeRecordingRef.current = null;
  }, [previewEngine]);

  const togglePreview = useCallback(
    async (rec: LiveRecording) => {
      if (playingIdRef.current === rec.id) {
        stopPreview();
        return;
      }

      stopPreview();
      const audioCfg = {
        ...DEFAULT_SCENE_CONFIG.audio,
        preset: rec.audioPreset ?? DEFAULT_SCENE_CONFIG.audio.preset,
        sustainMode: 'auto' as const,
        playbackRate: 1,
      };
      const notes = buildMidiIndex(rec.midi, {
        sustainMode: audioCfg.sustainMode,
        sustainAmount: audioCfg.sustainAmount,
      }).audioNotes;

      activeRecordingRef.current = rec;
      previewEngine.applyConfig(audioCfg);
      previewEngine.setActiveNotes(notes);
      await previewEngine.ensureStarted(audioCfg);
      previewEngine.startPlayback(notes, 0, 1);
      setPlayingId(rec.id);
      setPlayTimeSec(0);
    },
    [previewEngine, stopPreview],
  );

  return {
    playingId,
    playTimeSec,
    stopPreview,
    togglePreview,
  };
}
