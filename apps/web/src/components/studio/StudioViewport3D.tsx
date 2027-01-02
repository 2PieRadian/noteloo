import React, { useEffect, useMemo, useRef, useState } from 'react';
import gsap from 'gsap';
import { PianoAudioEngine } from '@noteloo/audio-engine';
import { evaluateKeyframesAtTime, useStudioStore } from '@noteloo/editor-core';
import { buildMidiIndex, buildMidiMetronomeBeats } from '@noteloo/midi-engine';
import type { CameraPresetId, QualityLevel } from '@noteloo/shared';
import {
  CAMERA_PRESETS,
  NotelooSceneRenderer,
  detectGraphicsCapabilities,
  type GraphicsCapabilities,
} from '@noteloo/visual-engine';
import {
  Button,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Slider,
  Switch,
} from '@noteloo/ui';
import {
  AlertTriangle,
  Camera,
  Eye,
  EyeOff,
  Image as ImageIcon,
  Maximize2,
  Minimize2,
} from 'lucide-react';
import { Background2DControls } from './Background2DControls.js';

export interface StudioViewport3DProps {
  audioEngine: PianoAudioEngine;
  liveKeyVelocitiesRef?: React.MutableRefObject<Float32Array>;
  onTimeUiTick?: (sec: number) => void;
  seekRequestRef?: React.MutableRefObject<((sec: number) => void) | null>;
  paused?: boolean;
}

export function StudioViewport3D({
  audioEngine,
  liveKeyVelocitiesRef,
  onTimeUiTick,
  seekRequestRef,
  paused = false,
}: StudioViewport3DProps): React.JSX.Element {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const rendererRef = useRef<NotelooSceneRenderer | null>(null);

  const project = useStudioStore((s) => s.project);
  const isPlaying = useStudioStore((s) => s.isPlaying);
  const metronomeEnabled = useStudioStore((s) => s.metronomeEnabled);
  const quality = useStudioStore((s) => s.quality);
  const viewportSize = useStudioStore((s) => s.viewportSize);
  const setQuality = useStudioStore((s) => s.setQuality);
  const setViewportSize = useStudioStore((s) => s.setViewportSize);
  const setLiveCameraPose = useStudioStore((s) => s.setLiveCameraPose);
  const updateCamera = useStudioStore((s) => s.updateCamera);
  const updatePiano = useStudioStore((s) => s.updatePiano);
  const updateEnvironment = useStudioStore((s) => s.updateEnvironment);
  const setSelection = useStudioStore((s) => s.setSelection);

  const [contextLost, setContextLost] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [hudVisible, setHudVisible] = useState(true);
  const [caps, setCaps] = useState<GraphicsCapabilities | null>(null);
  const [fpsDisplay, setFpsDisplay] = useState(60);

  // Mutable refs for zero-overhead 60fps loop
  const songTimeRef = useRef(0);
  const isPlayingRef = useRef(isPlaying);
  const pausedRef = useRef(paused);
  const projectRef = useRef(project);
  const userCameraOverrideRef = useRef(false);
  pausedRef.current = paused;
  const midiIndex = useMemo(
    () =>
      project?.midi
        ? buildMidiIndex(project.midi, {
            sustainMode: project.scene.audio.sustainMode,
            sustainAmount: project.scene.audio.sustainAmount,
          })
        : null,
    [project?.midi, project?.scene.audio.sustainMode, project?.scene.audio.sustainAmount],
  );
  const metronomeBeats = useMemo(
    () => buildMidiMetronomeBeats(project?.midi ?? null, project?.duration ?? 0),
    [project?.midi, project?.duration],
  );
  const midiIndexRef = useRef(midiIndex);
  isPlayingRef.current = isPlaying;
  projectRef.current = project;
  midiIndexRef.current = midiIndex;

  useEffect(() => {
    if (midiIndex && (isPlaying || project?.scene.audio.preset === 'salamander')) {
      audioEngine.setActiveNotes(midiIndex.audioNotes);
    }
  }, [audioEngine, midiIndex, isPlaying, project?.scene.audio.preset]);

  useEffect(() => {
    audioEngine.setMetronomeBeats(metronomeBeats);
  }, [audioEngine, metronomeBeats]);

  useEffect(() => {
    audioEngine.setMetronomeEnabled(metronomeEnabled);
  }, [audioEngine, metronomeEnabled]);

  useEffect(() => {
    audioEngine.setLoopRange(
      Boolean(project?.loopEnabled),
      project?.loopStart ?? 0,
      project?.loopEnd ?? 0,
    );
  }, [audioEngine, project?.loopEnabled, project?.loopStart, project?.loopEnd]);

  useEffect(() => {
    void detectGraphicsCapabilities().then(setCaps);
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (e.key.toLowerCase() === 'h') {
        setHudVisible((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // Expose imperative seek handler for timeline scrubbing
  useEffect(() => {
    if (!seekRequestRef) return;
    seekRequestRef.current = (sec: number) => {
      songTimeRef.current = sec;
      userCameraOverrideRef.current = false;
      const idx = midiIndexRef.current;
      if (idx) {
        audioEngine.seek(sec, idx.audioNotes);
      }
      const renderer = rendererRef.current;
      const proj = projectRef.current;
      if (renderer) {
        renderer.resetEffects();
        const kfEnabled = proj?.scene.keyframesEnabled ?? true;
        if (proj && kfEnabled && proj.keyframes.length > 0) {
          const hasCamKf = proj.keyframes.some((kf) => kf.property.startsWith('camera.'));
          const resolved = evaluateKeyframesAtTime(proj.scene, proj.keyframes, sec);
          renderer.applyKeyframeOverrides(resolved, hasCamKf);
        }
      }
    };
    return () => {
      seekRequestRef.current = null;
    };
  }, [audioEngine, seekRequestRef]);

  // Mount Three.js NotelooSceneRenderer once
  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    const initialProj = projectRef.current;
    if (!canvas || !container || !initialProj) return;

    userCameraOverrideRef.current = false;
    let renderer: NotelooSceneRenderer | null = null;
    try {
      renderer = new NotelooSceneRenderer(canvas, initialProj.scene, {
        interactive: true,
        onContextLost: () => setContextLost(true),
        onContextRestored: () => setContextLost(false),
        onUserCameraInteract: () => {
          if (!isPlayingRef.current) {
            userCameraOverrideRef.current = true;
          }
        },
        onCameraPoseChange: (pose, committed) => {
          const kfEnabled = projectRef.current?.scene.keyframesEnabled ?? true;
          const hasCamKf = Boolean(
            kfEnabled &&
              projectRef.current?.keyframes.some((kf) => kf.property.startsWith('camera.')),
          );
          if (isPlayingRef.current && hasCamKf) {
            return;
          }
          setLiveCameraPose(pose);
          if (committed) {
            updateCamera({ position: pose.position, target: pose.target });
          }
        },
      });
      renderer.setQuality(quality);
      renderer.setMidi(initialProj.midi);
      if ((initialProj.scene.keyframesEnabled ?? true) && initialProj.keyframes.length > 0) {
        const hasCamKf = initialProj.keyframes.some((kf) => kf.property.startsWith('camera.'));
        const resolved = evaluateKeyframesAtTime(initialProj.scene, initialProj.keyframes, 0);
        renderer.applyKeyframeOverrides(resolved, hasCamKf);
      }
      rendererRef.current = renderer;
    } catch {
      setContextLost(true);
      return;
    }

    const resizeObserver = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (rect && renderer) {
        renderer.resize(rect.width, rect.height);
        setViewportSize(rect.width, rect.height);
      }
    });
    resizeObserver.observe(container);

    let rafId = 0;
    let lastNow = performance.now();
    let lastUiReportedTime = -1;
    let fpsAccum = 0;
    let frameCount = 0;

    const syncPlaybackBounds = (rawTime: number): number => {
      const proj = projectRef.current;
      if (!proj) return rawTime;
      const prevTime = songTimeRef.current;
      let nextTime = rawTime;
      let wrapped = false;
      if (proj.loopEnabled && proj.loopEnd > proj.loopStart) {
        if (nextTime >= proj.loopEnd) {
          const span = proj.loopEnd - proj.loopStart;
          nextTime = proj.loopStart + ((nextTime - proj.loopEnd) % span);
          const idx =
            midiIndexRef.current ??
            buildMidiIndex(proj.midi, {
              sustainMode: proj.scene.audio.sustainMode,
              sustainAmount: proj.scene.audio.sustainAmount,
            });
          audioEngine.seek(nextTime, idx.audioNotes);
          audioEngine.pumpLookahead();
          wrapped = true;
        } else if (nextTime < prevTime - 0.05) {
          // audioEngine wrapped internally at the Web Audio clock boundary
          wrapped = true;
        }
      } else if (nextTime >= proj.duration) {
        audioEngine.pausePlayback();
        nextTime = proj.duration;
        useStudioStore.getState().setPlaying(false);
      }
      songTimeRef.current = nextTime;
      if (wrapped) {
        renderer?.resetEffects();
        lastUiReportedTime = nextTime;
        onTimeUiTick?.(nextTime);
      }
      return nextTime;
    };

    audioEngine.setPlaybackTickHandler((songTime) => {
      if (!isPlayingRef.current) return;
      syncPlaybackBounds(songTime);
    });

    const tick = (now: number) => {
      rafId = requestAnimationFrame(tick);
      if (pausedRef.current) {
        lastNow = now;
        return;
      }
      const dt = Math.min(0.05, Math.max(0.001, (now - lastNow) / 1000));
      lastNow = now;

      const proj = projectRef.current;
      if (!proj || !renderer) return;

      if (isPlayingRef.current) {
        audioEngine.pumpLookahead();
        syncPlaybackBounds(audioEngine.getCurrentSongTime());
      }

      if (
        (proj.scene.keyframesEnabled ?? true) &&
        proj.keyframes.length > 0 &&
        isPlayingRef.current &&
        !userCameraOverrideRef.current
      ) {
        const hasCamKf = proj.keyframes.some((kf) => kf.property.startsWith('camera.'));
        const resolved = evaluateKeyframesAtTime(
          proj.scene,
          proj.keyframes,
          songTimeRef.current,
        );
        renderer.applyKeyframeOverrides(resolved, hasCamKf);
      }

      renderer.updateAndRender(
        songTimeRef.current,
        dt,
        liveKeyVelocitiesRef?.current,
      );

      fpsAccum += dt;
      frameCount += 1;

      if (
        Math.abs(songTimeRef.current - lastUiReportedTime) >= 0.004 ||
        (isPlayingRef.current && songTimeRef.current !== lastUiReportedTime)
      ) {
        lastUiReportedTime = songTimeRef.current;
        onTimeUiTick?.(songTimeRef.current);
      }
      if (fpsAccum >= 0.75) {
        const nextFps = Math.round(frameCount / fpsAccum);
        React.startTransition(() => {
          setFpsDisplay(nextFps);
        });
        fpsAccum = 0;
        frameCount = 0;
      }
    };

    rafId = requestAnimationFrame(tick);

    return () => {
      audioEngine.setPlaybackTickHandler(null);
      cancelAnimationFrame(rafId);
      resizeObserver.disconnect();
      renderer?.dispose();
      rendererRef.current = null;
    };
  }, [project?.id]);

  // Sync scene config changes without recreating WebGL context
  useEffect(() => {
    if (!project || !rendererRef.current) return;
    const kfEnabled = project.scene.keyframesEnabled ?? true;
    if (kfEnabled && project.keyframes.length > 0 && !userCameraOverrideRef.current) {
      const hasCamKf = project.keyframes.some((kf) => kf.property.startsWith('camera.'));
      const resolved = evaluateKeyframesAtTime(
        project.scene,
        project.keyframes,
        songTimeRef.current,
      );
      rendererRef.current.applySceneConfig(hasCamKf ? resolved : project.scene);
      if (!hasCamKf) {
        rendererRef.current.applyKeyframeOverrides(resolved, false);
      }
    } else {
      rendererRef.current.setKeyframeCameraDriving(false);
      rendererRef.current.applySceneConfig(project.scene);
    }
  }, [project?.scene]);

  // Evaluate keyframes immediately when keyframes are added/removed/undone or toggled
  useEffect(() => {
    if (!project || !rendererRef.current) return;
    userCameraOverrideRef.current = false;
    const kfEnabled = project.scene.keyframesEnabled ?? true;
    if (kfEnabled && project.keyframes.length > 0) {
      const hasCamKf = project.keyframes.some((kf) => kf.property.startsWith('camera.'));
      const resolved = evaluateKeyframesAtTime(
        project.scene,
        project.keyframes,
        songTimeRef.current,
      );
      rendererRef.current.applyKeyframeOverrides(resolved, hasCamKf);
    } else {
      rendererRef.current.setKeyframeCameraDriving(false);
      rendererRef.current.applySceneConfig(project.scene);
    }
  }, [project?.keyframes, project?.scene.keyframesEnabled]);

  useEffect(() => {
    const kfEnabled = project?.scene.keyframesEnabled ?? true;
    const hasCamKf = Boolean(
      kfEnabled && project?.keyframes.some((kf) => kf.property.startsWith('camera.')),
    );
    if (isPlaying) {
      userCameraOverrideRef.current = false;
    }
    rendererRef.current?.setKeyframePlaybackActive(isPlaying && hasCamKf);
  }, [isPlaying, project?.keyframes, project?.scene.keyframesEnabled]);

  useEffect(() => {
    if (!project || !rendererRef.current) return;
    rendererRef.current.setMidi(project.midi);
  }, [project?.midi]);

  useEffect(() => {
    rendererRef.current?.setQuality(quality);
  }, [quality]);

  // Sync playhead when user drags timeline while paused
  const storePlayhead = useStudioStore((s) => s.playheadSec);
  useEffect(() => {
    if (!isPlaying) {
      songTimeRef.current = storePlayhead;
    }
  }, [storePlayhead, isPlaying]);

  const handleCameraPreset = (presetId: CameraPresetId) => {
    const targetPreset = CAMERA_PRESETS[presetId];
    const r = rendererRef.current;
    userCameraOverrideRef.current = true;
    r?.setKeyframeCameraDriving(false);
    if (r && project) {
      const livePose = r.getLiveCameraPose();
      const camPos = {
        x: livePose.position[0],
        y: livePose.position[1],
        z: livePose.position[2],
      };
      gsap.to(camPos, {
        x: targetPreset.position[0],
        y: targetPreset.position[1],
        z: targetPreset.position[2],
        duration: 0.65,
        ease: 'power2.out',
        onUpdate: () => {
          r.perspectiveCamera.position.set(camPos.x, camPos.y, camPos.z);
          r.perspectiveCamera.lookAt(...targetPreset.target);
          r.controls?.target.set(...targetPreset.target);
        },
        onComplete: () => {
          setLiveCameraPose({
            position: targetPreset.position,
            target: targetPreset.target,
            fov: targetPreset.fov,
          });
          updateCamera({
            preset: presetId,
            position: targetPreset.position,
            target: targetPreset.target,
            fov: targetPreset.fov,
          });
        },
      });
    } else {
      setLiveCameraPose({
        position: targetPreset.position,
        target: targetPreset.target,
        fov: targetPreset.fov,
      });
      updateCamera({
        preset: presetId,
        position: targetPreset.position,
        target: targetPreset.target,
        fov: targetPreset.fov,
      });
    }
  };

  useEffect(() => {
    const syncFullscreen = () => {
      setIsFullscreen(document.fullscreenElement === containerRef.current);
    };
    document.addEventListener('fullscreenchange', syncFullscreen);
    return () => document.removeEventListener('fullscreenchange', syncFullscreen);
  }, []);

  const toggleFullscreen = async () => {
    const el = containerRef.current;
    if (!el) return;
    if (!document.fullscreenElement) {
      await el.requestFullscreen().catch(() => null);
    } else {
      await document.exitFullscreen().catch(() => null);
    }
    setIsFullscreen(document.fullscreenElement === el);
  };

  return (
    <div
      ref={containerRef}
      className="relative flex h-full w-full flex-col overflow-hidden bg-[#09090B] noteloo-interactive"
    >
      <canvas ref={canvasRef} className="h-full w-full block outline-none" />

      {contextLost && (
        <div className="absolute inset-0 z-20 flex flex-col items-center justify-center bg-[#09090B]/95 p-6 text-center">
          <AlertTriangle className="mb-3 h-8 w-8 text-[#F59E0B]" />
          <p className="font-display text-base font-semibold text-[#E4E4E7]">
            3D WebGL Context Interrupted
          </p>
          <p className="mt-1 max-w-md text-xs text-[#A1A1AA]">
            Your browser temporarily released GPU resources. Lower viewport quality or reload the
            studio viewport.
          </p>
        </div>
      )}

      {!hudVisible && (
        <Button
          size="icon-sm"
          variant="ghost"
          onClick={() => setHudVisible(true)}
          aria-label="Show viewport UI"
          title="Show UI (H)"
          className="absolute right-3 top-3 z-10 rounded-lg border border-[#292933]/70 bg-[#121216]/60 opacity-35 backdrop-blur-md transition-opacity hover:opacity-100"
        >
          <Eye className="h-3.5 w-3.5" />
        </Button>
      )}

      {/* Top Overlay: Compact Single-Row Camera & Quality HUD */}
      {hudVisible && (
        <div className="pointer-events-none absolute left-3 right-3 top-3 z-10 flex flex-wrap items-center justify-between gap-2">
          <div className="noteloo-studio-hud pointer-events-auto flex flex-wrap items-center gap-1.5 rounded-lg px-2 py-1">
            <Camera aria-hidden="true" className="ml-0.5 h-3.5 w-3.5 text-[var(--noteloo-text-muted)]" />
            <div className="flex items-center rounded-md border border-[rgb(var(--noteloo-border-rgb)/0.8)] bg-[var(--noteloo-background)] p-0.5">
              <Button
                size="sm"
                variant="ghost"
                className={`noteloo-studio-press h-6 rounded-[4px] px-2 text-[11px] ${
                  project?.scene.camera.projection !== '2d'
                    ? 'noteloo-studio-seg-active'
                    : 'text-[var(--noteloo-text-secondary)] hover:text-[var(--noteloo-text-primary)]'
                }`}
                onClick={() => {
                  if (project?.scene.camera.projection === '2d') {
                    updateCamera({ projection: 'perspective' });
                  }
                }}
              >
                3D
              </Button>
              <Button
                size="sm"
                variant="ghost"
                className={`noteloo-studio-press h-6 rounded-[4px] px-2 text-[11px] ${
                  project?.scene.camera.projection === '2d' &&
                  (project.scene.piano.keyCount2D ?? 88) === 88
                    ? 'noteloo-studio-seg-active'
                    : 'text-[var(--noteloo-text-secondary)] hover:text-[var(--noteloo-text-primary)]'
                }`}
                onClick={() => {
                  updateCamera({ projection: '2d' });
                  updatePiano({ keyCount2D: 88 });
                }}
              >
                2D 88
              </Button>
              <Button
                size="sm"
                variant="ghost"
                className={`noteloo-studio-press h-6 rounded-[4px] px-2 text-[11px] ${
                  project?.scene.camera.projection === '2d' &&
                  project.scene.piano.keyCount2D === 61
                    ? 'noteloo-studio-seg-active'
                    : 'text-[var(--noteloo-text-secondary)] hover:text-[var(--noteloo-text-primary)]'
                }`}
                onClick={() => {
                  updateCamera({ projection: '2d' });
                  updatePiano({ keyCount2D: 61 });
                }}
              >
                2D 61
              </Button>
            </div>

            {project?.scene.camera.projection === '2d' && (
              <>
                <div className="flex items-center gap-2 pl-1">
                  <span className="whitespace-nowrap text-[11px] text-[var(--noteloo-text-secondary)]">
                    Key Height
                  </span>
                  <Slider
                    aria-label="2D Key Height"
                    className="w-20"
                    value={[project.scene.piano.keyHeight2D ?? 1]}
                    min={0.4}
                    max={2.5}
                    step={0.05}
                    onValueChange={([v]) => v !== undefined && updatePiano({ keyHeight2D: v })}
                  />
                  <span className="noteloo-studio-tabular w-9 text-right font-mono text-[11px] text-[var(--noteloo-text-primary)]">
                    {(project.scene.piano.keyHeight2D ?? 1).toFixed(2)}×
                  </span>
                </div>

                <span aria-hidden="true" className="noteloo-studio-sep" />

                <Popover>
                  <PopoverTrigger asChild>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="noteloo-studio-press h-6 gap-1.5 px-2 text-[11px] text-[var(--noteloo-text-secondary)] hover:text-[var(--noteloo-text-primary)]"
                      aria-label="2D Background Settings"
                    >
                      <ImageIcon aria-hidden="true" className="h-3.5 w-3.5" />
                      2D BG
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent
                    align="start"
                    container={isFullscreen ? containerRef.current : undefined}
                    className="w-72 p-3.5 noteloo-interactive"
                  >
                    <div className="mb-2.5">
                      <p className="font-display text-xs font-semibold text-[var(--noteloo-text-primary)]">
                        2D Falling Notes Background
                      </p>
                      <p className="text-[11px] text-[var(--noteloo-text-secondary)]">
                        Customize the backdrop color, image, and opacity.
                      </p>
                    </div>
                    <Background2DControls
                      backgroundColor={project.scene.environment.background2DColor ?? '#000000'}
                      backgroundOpacity={project.scene.environment.background2DOpacity ?? 1}
                      imageUrl={project.scene.environment.background2DImageUrl ?? null}
                      imageOpacity={project.scene.environment.background2DImageOpacity ?? 1}
                      imageFit={project.scene.environment.background2DImageFit ?? 'cover'}
                      viewportWidth={viewportSize.width}
                      viewportHeight={viewportSize.height}
                      keyHeight2D={project.scene.piano.keyHeight2D ?? 1}
                      exportAspectRatio={project.exportSettings.aspectRatio}
                      onChange={updateEnvironment}
                      portalContainer={isFullscreen ? containerRef.current : undefined}
                    />
                  </PopoverContent>
                </Popover>
              </>
            )}

            {project?.scene.camera.projection !== '2d' && (
              <>
                <Select
                  value={project?.scene.camera.preset ?? 'hero-angled'}
                  onValueChange={(v) => handleCameraPreset(v as CameraPresetId)}
                >
                  <SelectTrigger
                    aria-label="Camera preset"
                    className="h-6 w-28 border-0 bg-transparent px-1.5 text-[11.5px] shadow-none"
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent container={isFullscreen ? containerRef.current : undefined}>
                    <SelectItem value="hero-angled">Hero Angled</SelectItem>
                    <SelectItem value="top-down">Top-Down Overhead</SelectItem>
                    <SelectItem value="cinematic-low">Cinematic Low</SelectItem>
                    <SelectItem value="player-pov">Player POV</SelectItem>
                    <SelectItem value="side-sweep">Side Sweep</SelectItem>
                  </SelectContent>
                </Select>

                <Button
                  size="sm"
                  variant="ghost"
                  className="noteloo-studio-press h-6 px-1.5 text-[11px] text-[var(--noteloo-text-secondary)] hover:text-[var(--noteloo-text-primary)]"
                  onClick={() => setSelection({ kind: 'camera' })}
                >
                  {project?.scene.camera.projection === 'orthographic' ? 'Ortho' : 'Persp'}
                </Button>
              </>
            )}

            <span aria-hidden="true" className="noteloo-studio-sep" />

            <div className="flex items-center gap-1.5 px-1">
              <span className="whitespace-nowrap text-[11px] text-[var(--noteloo-text-secondary)]">
                Highlight
              </span>
              <Switch
                aria-label="Highlight Pressed Keys"
                checked={
                  project?.scene.camera.projection === '2d'
                    ? (project.scene.piano.keyPressGlow2D ?? true)
                    : Boolean(project?.scene.piano.keyPressGlow)
                }
                onCheckedChange={(v) =>
                  updatePiano(
                    project?.scene.camera.projection === '2d'
                      ? { keyPressGlow2D: v }
                      : { keyPressGlow: v },
                  )
                }
              />
            </div>
          </div>

          <div className="noteloo-studio-hud pointer-events-auto flex items-center gap-1.5 rounded-lg px-2 py-1">
            <span className="noteloo-studio-tabular px-1 font-mono text-[11px] text-[var(--noteloo-text-secondary)]">
              {fpsDisplay} FPS
            </span>
            {caps?.webgpu && (
              <>
                <span aria-hidden="true" className="noteloo-studio-sep" />
                <span className="px-1 font-mono text-[10.5px] text-[var(--noteloo-text-muted)]">
                  WebGPU
                </span>
              </>
            )}
            <span aria-hidden="true" className="noteloo-studio-sep" />
            <Select value={quality} onValueChange={(v) => setQuality(v as QualityLevel)}>
              <SelectTrigger
                aria-label="Viewport quality"
                className="h-6 w-[72px] border-0 bg-transparent px-1 text-[11.5px] shadow-none"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent container={isFullscreen ? containerRef.current : undefined}>
                <SelectItem value="low">Low</SelectItem>
                <SelectItem value="medium">Medium</SelectItem>
                <SelectItem value="high">High</SelectItem>
                <SelectItem value="ultra">Ultra</SelectItem>
              </SelectContent>
            </Select>
            <Button
              size="icon-sm"
              variant="ghost"
              onClick={() => setHudVisible(false)}
              aria-label="Hide viewport UI"
              title="Hide UI (H)"
              className="noteloo-studio-press h-6 w-6"
            >
              <EyeOff aria-hidden="true" className="h-3.5 w-3.5" />
            </Button>
            <Button
              size="icon-sm"
              variant="ghost"
              onClick={toggleFullscreen}
              aria-label="Toggle fullscreen viewport"
              className="noteloo-studio-press h-6 w-6"
            >
              {isFullscreen ? (
                <Minimize2 aria-hidden="true" className="h-3.5 w-3.5" />
              ) : (
                <Maximize2 aria-hidden="true" className="h-3.5 w-3.5" />
              )}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
