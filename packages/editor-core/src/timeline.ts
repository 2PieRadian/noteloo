import type {
  EasingType,
  Keyframe,
  ParsedMidi,
  StudioSceneConfig,
  TimelineTrack,
} from '@noteloo/shared';

export function applyEasing(t: number, easing: EasingType): number {
  const x = Math.min(1, Math.max(0, t));
  switch (easing) {
    case 'ease-in':
      return x * x;
    case 'ease-out':
      return 1 - (1 - x) * (1 - x);
    case 'ease-in-out':
      return x < 0.5 ? 2 * x * x : 1 - Math.pow(-2 * x + 2, 2) / 2;
    case 'linear':
    default:
      return x;
  }
}

export function interpolateValue(
  a: Keyframe['value'],
  b: Keyframe['value'],
  t: number,
): Keyframe['value'] {
  if (typeof a === 'number' && typeof b === 'number') {
    return a + (b - a) * t;
  }
  if (Array.isArray(a) && Array.isArray(b)) {
    return [
      a[0] + (b[0] - a[0]) * t,
      a[1] + (b[1] - a[1]) * t,
      a[2] + (b[2] - a[2]) * t,
    ];
  }
  return t < 0.5 ? a : b;
}

/**
 * Evaluates all timeline keyframes at `time` on top of `baseScene`, returning a resolved scene config.
 */
export function evaluateKeyframesAtTime(
  baseScene: StudioSceneConfig,
  keyframes: Keyframe[],
  time: number,
): StudioSceneConfig {
  if (keyframes.length === 0) return baseScene;

  const grouped = new Map<string, Keyframe[]>();
  for (const kf of keyframes) {
    let arr = grouped.get(kf.property);
    if (!arr) {
      arr = [];
      grouped.set(kf.property, arr);
    }
    arr.push(kf);
  }

  const next: StudioSceneConfig = {
    ...baseScene,
    camera: { ...baseScene.camera },
    lighting: { ...baseScene.lighting },
    notes: { ...baseScene.notes },
    piano: { ...baseScene.piano },
    environment: { ...baseScene.environment },
  };

  for (const [prop, list] of grouped.entries()) {
    if (list.length > 1) {
      let alreadySorted = true;
      for (let i = 1; i < list.length; i++) {
        if (list[i]!.time < list[i - 1]!.time) {
          alreadySorted = false;
          break;
        }
      }
      if (!alreadySorted) list.sort((a, b) => a.time - b.time);
    }
    let resolved: Keyframe['value'];
    if (time <= list[0]!.time) {
      resolved = list[0]!.value;
    } else if (time >= list[list.length - 1]!.time) {
      resolved = list[list.length - 1]!.value;
    } else {
      let prev = list[0]!;
      let nextKf = list[1]!;
      for (let i = 0; i < list.length - 1; i++) {
        if (time >= list[i]!.time && time <= list[i + 1]!.time) {
          prev = list[i]!;
          nextKf = list[i + 1]!;
          break;
        }
      }
      const span = Math.max(0.0001, nextKf.time - prev.time);
      const rawT = (time - prev.time) / span;
      const easedT = applyEasing(rawT, nextKf.easing);
      resolved = interpolateValue(prev.value, nextKf.value, easedT);
    }

    switch (prop) {
      case 'camera.position':
        if (Array.isArray(resolved)) next.camera.position = resolved;
        break;
      case 'camera.target':
        if (Array.isArray(resolved)) next.camera.target = resolved;
        break;
      case 'camera.fov':
        if (typeof resolved === 'number') next.camera.fov = resolved;
        break;
      case 'lighting.keyLightIntensity':
        if (typeof resolved === 'number') next.lighting.keyLightIntensity = resolved;
        break;
      case 'lighting.rimLightIntensity':
        if (typeof resolved === 'number') next.lighting.rimLightIntensity = resolved;
        break;
      case 'notes.fallSpeed':
        if (typeof resolved === 'number') next.notes.fallSpeed = resolved;
        break;
      case 'notes.glowIntensity':
        if (typeof resolved === 'number') next.notes.glowIntensity = resolved;
        break;
      case 'piano.keyHeight2D':
        if (typeof resolved === 'number') {
          next.piano.keyHeight2D = Math.min(2.5, Math.max(0.4, resolved));
        }
        break;
      case 'environment.background2DOpacity':
        if (typeof resolved === 'number') {
          next.environment.background2DOpacity = Math.min(1, Math.max(0, resolved));
        }
        break;
      case 'environment.background2DImageOpacity':
        if (typeof resolved === 'number') {
          next.environment.background2DImageOpacity = Math.min(1, Math.max(0, resolved));
        }
        break;
      default:
        break;
    }
  }

  return next;
}

export interface CompiledKeyframeEvaluator {
  hasKeyframes: boolean;
  hasCameraKeyframes: boolean;
  evaluate: (time: number) => StudioSceneConfig;
}

/**
 * Pre-groups and pre-sorts timeline keyframes once so deterministic video export
 * evaluates every frame in O(properties) without per-frame Map or sort allocations.
 */
export function createCompiledKeyframeEvaluator(
  baseScene: StudioSceneConfig,
  keyframes: ReadonlyArray<Keyframe>,
): CompiledKeyframeEvaluator {
  if (keyframes.length === 0) {
    return {
      hasKeyframes: false,
      hasCameraKeyframes: false,
      evaluate: () => baseScene,
    };
  }

  const grouped = new Map<string, Keyframe[]>();
  let hasCameraKeyframes = false;
  for (const kf of keyframes) {
    if (kf.property.startsWith('camera.')) {
      hasCameraKeyframes = true;
    }
    let arr = grouped.get(kf.property);
    if (!arr) {
      arr = [];
      grouped.set(kf.property, arr);
    }
    arr.push(kf);
  }

  const tracks: Array<{ property: string; list: Keyframe[]; cursor: number }> = [];
  for (const [property, list] of grouped.entries()) {
    list.sort((a, b) => a.time - b.time);
    tracks.push({ property, list, cursor: 0 });
  }

  // Reusable scratch scene object mutated cleanly per frame (safe for immediate applyKeyframeOverrides)
  const scratch: StudioSceneConfig = {
    ...baseScene,
    camera: {
      ...baseScene.camera,
      position: [...baseScene.camera.position],
      target: [...baseScene.camera.target],
    },
    lighting: { ...baseScene.lighting },
    notes: { ...baseScene.notes },
    piano: { ...baseScene.piano },
    environment: { ...baseScene.environment },
  };

  return {
    hasKeyframes: true,
    hasCameraKeyframes,
    evaluate: (time: number): StudioSceneConfig => {
      // Reset mutable properties back to base values
      scratch.camera.position[0] = baseScene.camera.position[0];
      scratch.camera.position[1] = baseScene.camera.position[1];
      scratch.camera.position[2] = baseScene.camera.position[2];
      scratch.camera.target[0] = baseScene.camera.target[0];
      scratch.camera.target[1] = baseScene.camera.target[1];
      scratch.camera.target[2] = baseScene.camera.target[2];
      scratch.camera.fov = baseScene.camera.fov;
      scratch.lighting.keyLightIntensity = baseScene.lighting.keyLightIntensity;
      scratch.lighting.rimLightIntensity = baseScene.lighting.rimLightIntensity;
      scratch.notes.fallSpeed = baseScene.notes.fallSpeed;
      scratch.notes.glowIntensity = baseScene.notes.glowIntensity;
      scratch.piano.keyHeight2D = baseScene.piano.keyHeight2D;
      scratch.environment.background2DOpacity = baseScene.environment.background2DOpacity;
      scratch.environment.background2DImageOpacity = baseScene.environment.background2DImageOpacity;

      for (let t = 0; t < tracks.length; t++) {
        const track = tracks[t]!;
        const list = track.list;
        const lastIdx = list.length - 1;
        let resolved: Keyframe['value'];

        if (time <= list[0]!.time) {
          track.cursor = 0;
          resolved = list[0]!.value;
        } else if (time >= list[lastIdx]!.time) {
          track.cursor = Math.max(0, lastIdx - 1);
          resolved = list[lastIdx]!.value;
        } else {
          let idx = track.cursor;
          if (idx > lastIdx - 1 || time < list[idx]!.time) {
            idx = 0;
          }
          while (idx < lastIdx - 1 && time > list[idx + 1]!.time) {
            idx++;
          }
          track.cursor = idx;
          const prev = list[idx]!;
          const nextKf = list[idx + 1]!;
          const span = Math.max(0.0001, nextKf.time - prev.time);
          const rawT = (time - prev.time) / span;
          const easedT = applyEasing(rawT, nextKf.easing);
          resolved = interpolateValue(prev.value, nextKf.value, easedT);
        }

        switch (track.property) {
          case 'camera.position':
            if (Array.isArray(resolved)) {
              scratch.camera.position[0] = resolved[0];
              scratch.camera.position[1] = resolved[1];
              scratch.camera.position[2] = resolved[2];
            }
            break;
          case 'camera.target':
            if (Array.isArray(resolved)) {
              scratch.camera.target[0] = resolved[0];
              scratch.camera.target[1] = resolved[1];
              scratch.camera.target[2] = resolved[2];
            }
            break;
          case 'camera.fov':
            if (typeof resolved === 'number') scratch.camera.fov = resolved;
            break;
          case 'lighting.keyLightIntensity':
            if (typeof resolved === 'number') scratch.lighting.keyLightIntensity = resolved;
            break;
          case 'lighting.rimLightIntensity':
            if (typeof resolved === 'number') scratch.lighting.rimLightIntensity = resolved;
            break;
          case 'notes.fallSpeed':
            if (typeof resolved === 'number') scratch.notes.fallSpeed = resolved;
            break;
          case 'notes.glowIntensity':
            if (typeof resolved === 'number') scratch.notes.glowIntensity = resolved;
            break;
          case 'piano.keyHeight2D':
            if (typeof resolved === 'number') {
              scratch.piano.keyHeight2D = Math.min(2.5, Math.max(0.4, resolved));
            }
            break;
          case 'environment.background2DOpacity':
            if (typeof resolved === 'number') {
              scratch.environment.background2DOpacity = Math.min(1, Math.max(0, resolved));
            }
            break;
          case 'environment.background2DImageOpacity':
            if (typeof resolved === 'number') {
              scratch.environment.background2DImageOpacity = Math.min(1, Math.max(0, resolved));
            }
            break;
          default:
            break;
        }
      }

      return scratch;
    },
  };
}

export function buildTimelineTracksForProject(
  midi: ParsedMidi | null,
  scene: StudioSceneConfig,
  duration: number,
): TimelineTrack[] {
  const safeDuration = Math.max(10, duration);
  const tracks: TimelineTrack[] = [];

  if (midi) {
    for (const t of midi.tracks) {
      const start = t.notes[0]?.time ?? 0;
      const end = t.notes.length
        ? Math.max(...t.notes.map((n) => n.time + n.duration))
        : safeDuration;
      tracks.push({
        id: `tl-midi-${t.index}`,
        kind: 'midi',
        name: t.name,
        muted: t.muted,
        locked: false,
        color: t.color,
        clips: [
          {
            id: `clip-midi-${t.index}`,
            trackId: `tl-midi-${t.index}`,
            label: `${t.name} (${t.noteCount} notes)`,
            startTime: start,
            endTime: Math.max(start + 1, end),
            color: t.color,
            payload: { trackIndex: t.index },
          },
        ],
      });
    }
  }

  tracks.push({
    id: 'tl-camera',
    kind: 'camera',
    name: 'Camera Motion',
    muted: false,
    locked: false,
    color: '#22D3EE',
    clips: [
      {
        id: 'clip-cam-main',
        trackId: 'tl-camera',
        label: `Preset: ${scene.camera.preset}`,
        startTime: 0,
        endTime: safeDuration,
        color: '#22D3EE',
        payload: { preset: scene.camera.preset },
      },
    ],
  });

  tracks.push({
    id: 'tl-effects',
    kind: 'effect',
    name: 'Visual Effects Layer',
    muted: false,
    locked: false,
    color: '#8B5CF6',
    clips: scene.effects.map((fx, idx) => ({
      id: `clip-fx-${fx.id}`,
      trackId: 'tl-effects',
      label: fx.name,
      startTime: 0,
      endTime: safeDuration,
      color: fx.params.color || (idx % 2 === 0 ? '#8B5CF6' : '#22D3EE'),
      payload: { effectInstanceId: fx.id },
    })),
  });

  tracks.push({
    id: 'tl-bg',
    kind: 'background',
    name: 'Stage Environment',
    muted: false,
    locked: false,
    color: '#A78BFA',
    clips: [
      {
        id: 'clip-bg-main',
        trackId: 'tl-bg',
        label: `Stage: ${scene.environment.type}`,
        startTime: 0,
        endTime: safeDuration,
        color: scene.environment.accentColor,
        payload: { envType: scene.environment.type },
      },
    ],
  });

  return tracks;
}
