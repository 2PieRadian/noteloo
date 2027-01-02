import { EffectsSimulationPool } from '@noteloo/effects-engine';
import {
  buildMidiIndex,
  getPianoLayoutForCount,
  isBlackKey,
  PIANO_88_KEYS,
  PIANO_BLACK_KEY_DEPTH,
  PIANO_BLACK_KEY_HEIGHT,
  PIANO_BLACK_KEY_WIDTH,
  PIANO_KEY_BY_MIDI,
  PIANO_TOTAL_WIDTH,
  PIANO_WHITE_KEY_DEPTH,
  PIANO_WHITE_KEY_HEIGHT,
  PIANO_WHITE_KEY_WIDTH,
  PRACTICE_KEY_CORRECT,
  PRACTICE_KEY_NONE,
  PRACTICE_KEY_USER_FREE,
  PRACTICE_KEY_WAITING_LEFT,
  PRACTICE_KEY_WAITING_RIGHT,
  PRACTICE_KEY_WRONG,
  queryVisibleNotes,
  resolvePracticeNoteHand,
  type FlattenedMidiIndex,
  type PianoKeyGeometry,
  type PracticeHandFilter,
} from '@noteloo/midi-engine';
import {
  QUALITY_PRESETS,
  resolveKeyBorderRadii,
  resolveSolidNoteColor,
  type BackgroundImageFit,
  type CameraPresetId,
  type FallingNotesConfig,
  type MidiNote,
  type ParsedMidi,
  type PianoConfig,
  type PianoKeyCount,
  type PianoKeyFinish,
  type QualityLevel,
  type StudioSceneConfig,
} from '@noteloo/shared';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import {
  NOTE_3D_BLACK_TIMING_HIT_Y,
  NOTE_3D_DEPTH,
  NOTE_3D_WHITE_TIMING_HIT_Y,
  NOTE_COALESCE_THRESHOLD,
  NOTE_CONSECUTIVE_MIN_GAP_2D,
  NOTE_CONSECUTIVE_MIN_GAP_3D,
  NoteRectLayoutPool,
  buildNextSameKeyMap,
  computeConsecutiveNoteGap,
  isNoteMaterialOpaque,
  resolve3DNotePlacement,
  resolve3DNoteZ,
  resolveNoteInstanceOpacity,
  resolveStudioFallingNoteTopY,
  type Note3DPlacement,
} from './noteLayout.js';
import {
  AURORA_SKY_FRAGMENT,
  AURORA_SKY_VERTEX,
  BG_2D_FRAGMENT,
  BG_2D_VERTEX,
  NOTE_RECT_FRAGMENT,
  NOTE_RECT_VERTEX,
} from './shaders.js';

const MAX_FALLING_NOTES = 1200;
const MAX_PARTICLES = 1800;
const MAX_PILLARS = 88;
const MAX_RIPPLES = 48;
const MAX_LIVE_BARS = 256;
const ORTHO_2D_HALF_H = 5;
const KEY_2D_BOTTOM_Y = -5.0;
const DEFAULT_KEY_2D_HEIGHT = 1.7;
const MIN_KEY_2D_SCALE = 0.4;
const MAX_KEY_2D_SCALE = 2.5;
const KEY_2D_BLACK_HEIGHT = 0.62;
const KEY_2D_BLACK_WIDTH_SCALE = 0.85;
const KEY_2D_BLACK_OUTLINE_BORDER_LOCAL_X = 0.018;
const KEY_2D_BLACK_OUTLINE_MIN_PX = 1.25;
const KEY_2D_OUTLINE_COLOR = '#09090B';

export const PIANO_KEYBED_TOP_Y = -0.015;
export const WHITE_KEY_REST_TOP_Y = 0.18;
export const BLACK_KEY_REST_TOP_Y = 0.3;
const KEY_HINGE_Z = -PIANO_WHITE_KEY_DEPTH / 2;
const MAX_WHITE_KEY_DIP = WHITE_KEY_REST_TOP_Y - PIANO_KEYBED_TOP_Y - 0.04;
const MAX_BLACK_KEY_DIP = BLACK_KEY_REST_TOP_Y - WHITE_KEY_REST_TOP_Y - 0.025;

/**
 * Computes the forward downward pitch angle (radians around +X) for a piano key
 * pivoted at its back hinge so only the front tilts down and the key never sinks
 * beneath the keybed chassis.
 */
export function computeKeyPressAngle(
  isBlack: boolean,
  keyTravelDepth: number,
  currentPress: number,
): number {
  const press = Math.max(0, Math.min(1, currentPress));
  if (press <= 0) return 0;
  const clampedTravel = Math.max(0.05, Math.min(0.35, keyTravelDepth));
  const baseWhiteDip = Math.min(MAX_WHITE_KEY_DIP, 0.04 + clampedTravel * 0.42);
  const dip = isBlack
    ? Math.min(MAX_BLACK_KEY_DIP, baseWhiteDip * 0.78)
    : baseWhiteDip;
  const keyDepth = isBlack ? PIANO_BLACK_KEY_DEPTH : PIANO_WHITE_KEY_DEPTH;
  return press * Math.asin(Math.min(0.95, dip / keyDepth));
}

export function compute2DKeyMetrics(keyHeight2D = 1): {
  bottomY: number;
  heightWorld: number;
  topY: number;
} {
  const clamped = Math.min(MAX_KEY_2D_SCALE, Math.max(MIN_KEY_2D_SCALE, keyHeight2D));
  const heightWorld = DEFAULT_KEY_2D_HEIGHT * clamped;
  return {
    bottomY: KEY_2D_BOTTOM_Y,
    heightWorld,
    topY: KEY_2D_BOTTOM_Y + heightWorld,
  };
}

export interface BlackKey2DOutlineMetrics {
  innerWidth: number;
  outlineWidth: number;
  outlineHeight: number;
  outlineCenterY: number;
  borderLocalX: number;
  borderLocalY: number;
}

/**
 * Computes the inner black-key width and dark backing outline dimensions in 2D
 * piano-group local coordinates so adjacent white and black keys always keep a
 * crisp black border even when played simultaneously with the same highlight color.
 */
export function compute2DBlackKeyOutlineMetrics(
  keyWidth: number,
  totalWidth: number,
  aspect: number,
  keyHeight2D = 1,
  viewportHeightPx = 720,
): BlackKey2DOutlineMetrics {
  const safeAspect = Math.max(0.1, aspect);
  const safeViewportH = Math.max(1, viewportHeightPx);
  const safeViewportW = Math.max(1, safeViewportH * safeAspect);
  const targetWorldWidth = 2 * ORTHO_2D_HALF_H * safeAspect;
  const scaleX = targetWorldWidth / Math.max(0.1, totalWidth);
  const { heightWorld } = compute2DKeyMetrics(keyHeight2D);
  const worldPerPxX = targetWorldWidth / safeViewportW;
  const worldPerPxY = (2 * ORTHO_2D_HALF_H) / safeViewportH;

  const innerWidth = keyWidth * KEY_2D_BLACK_WIDTH_SCALE;
  const minBorderLocalX = (KEY_2D_BLACK_OUTLINE_MIN_PX * worldPerPxX) / Math.max(0.01, scaleX);
  const borderLocalX = Math.max(KEY_2D_BLACK_OUTLINE_BORDER_LOCAL_X, minBorderLocalX);
  const outlineWidth = innerWidth + 2 * borderLocalX;

  const borderWorldY = Math.max(borderLocalX * scaleX, KEY_2D_BLACK_OUTLINE_MIN_PX * worldPerPxY);
  const borderLocalY = Math.min(0.12, borderWorldY / Math.max(0.1, heightWorld));
  const outlineHeight = Math.min(1.0, KEY_2D_BLACK_HEIGHT + borderLocalY);
  const outlineCenterY = 1.0 - outlineHeight * 0.5;

  return {
    innerWidth,
    outlineWidth,
    outlineHeight,
    outlineCenterY,
    borderLocalX,
    borderLocalY,
  };
}

/**
 * Computes the world-space rectangle covering the 2D falling-notes area above
 * the piano keys (`[keyTopY, ORTHO_2D_HALF_H]`) across the full viewport width.
 */
export function compute2DBackgroundMetrics(
  aspect: number,
  keyHeight2D = 1,
): { width: number; height: number; centerY: number } {
  const safeAspect = Math.max(0.1, aspect);
  const { topY } = compute2DKeyMetrics(keyHeight2D);
  const width = 2 * ORTHO_2D_HALF_H * safeAspect;
  const height = Math.max(0.01, ORTHO_2D_HALF_H - topY);
  const centerY = topY + height * 0.5;
  return { width, height, centerY };
}

export function resolve2DBackgroundFitCode(fit?: BackgroundImageFit): number {
  if (fit === 'contain') return 1;
  if (fit === 'stretch') return 2;
  return 0;
}

export interface BlackWindowDimensions {
  widthPx: number;
  heightPx: number;
  aspect: number;
  fallingHeightFraction: number;
}

export interface CropRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type CropResizeHandle = 'nw' | 'ne' | 'sw' | 'se' | 'n' | 's' | 'e' | 'w';

/**
 * Computes the exact pixel dimensions and aspect ratio of the 2D falling-notes
 * black window above the piano keys for a given viewport size and `keyHeight2D`.
 */
export function compute2DBlackWindowDimensions(
  viewportWidthPx: number,
  viewportHeightPx: number,
  keyHeight2D = 1,
): BlackWindowDimensions {
  const safeW = Math.max(1, Math.round(viewportWidthPx || 1280));
  const safeH = Math.max(1, Math.round(viewportHeightPx || 720));
  const viewportAspect = safeW / safeH;
  const bg = compute2DBackgroundMetrics(viewportAspect, keyHeight2D);
  const fallingHeightFraction = bg.height / (2 * ORTHO_2D_HALF_H);
  const heightPx = Math.max(1, Math.round(safeH * fallingHeightFraction));
  return {
    widthPx: safeW,
    heightPx,
    aspect: bg.width / bg.height,
    fallingHeightFraction,
  };
}

/**
 * Computes the largest centered crop rectangle on a source image matching
 * the exact aspect ratio of the current 2D falling-notes black window.
 */
export function computeDefault2DCropRect(
  imgWidth: number,
  imgHeight: number,
  targetAspect: number,
): CropRect {
  const safeImgW = Math.max(1, imgWidth);
  const safeImgH = Math.max(1, imgHeight);
  const safeAspect = Math.max(0.05, targetAspect);
  const imgAspect = safeImgW / safeImgH;

  if (imgAspect > safeAspect) {
    const height = safeImgH;
    const width = Math.min(safeImgW, height * safeAspect);
    return {
      x: (safeImgW - width) * 0.5,
      y: 0,
      width,
      height,
    };
  }

  const width = safeImgW;
  const height = Math.min(safeImgH, width / safeAspect);
  return {
    x: 0,
    y: (safeImgH - height) * 0.5,
    width,
    height,
  };
}

/**
 * Moves a crop rectangle by `(dx, dy)` in image-pixel coordinates while keeping
 * it fully inside `[0, imgWidth] x [0, imgHeight]`.
 */
export function moveCropRect(
  startRect: CropRect,
  dx: number,
  dy: number,
  imgWidth: number,
  imgHeight: number,
): CropRect {
  const maxX = Math.max(0, imgWidth - startRect.width);
  const maxY = Math.max(0, imgHeight - startRect.height);
  return {
    x: Math.min(maxX, Math.max(0, startRect.x + dx)),
    y: Math.min(maxY, Math.max(0, startRect.y + dy)),
    width: startRect.width,
    height: startRect.height,
  };
}

/**
 * Resizes a crop rectangle from any corner/edge handle within image bounds,
 * optionally preserving `lockedAspect` (width / height).
 */
export function resizeCropRect(
  startRect: CropRect,
  handle: CropResizeHandle,
  dx: number,
  dy: number,
  imgWidth: number,
  imgHeight: number,
  lockedAspect: number | null,
  minSize = 24,
): CropRect {
  const minDim = Math.min(minSize, imgWidth, imgHeight);
  const x0 = startRect.x;
  const y0 = startRect.y;
  const x1 = startRect.x + startRect.width;
  const y1 = startRect.y + startRect.height;

  if (lockedAspect && lockedAspect > 0) {
    const aspect = lockedAspect;
    const minW = aspect >= 1 ? Math.min(imgWidth, Math.max(minDim, minDim * aspect)) : minDim;
    const minH = minW / aspect;

    if (handle === 'se' || handle === 'sw' || handle === 'ne' || handle === 'nw') {
      const anchorLeft = handle === 'se' || handle === 'ne';
      const anchorTop = handle === 'se' || handle === 'sw';
      const anchorX = anchorLeft ? x0 : x1;
      const anchorY = anchorTop ? y0 : y1;
      const maxW = anchorLeft ? imgWidth - anchorX : anchorX;
      const maxH = anchorTop ? imgHeight - anchorY : anchorY;

      const signedDx = anchorLeft ? dx : -dx;
      const signedDy = anchorTop ? dy : -dy;
      const candFromW = startRect.width + signedDx;
      const candFromH = (startRect.height + signedDy) * aspect;
      const useWidth = Math.abs(signedDx) >= Math.abs(signedDy * aspect);
      let w = useWidth ? candFromW : candFromH;
      const effectiveMaxW = Math.min(maxW, maxH * aspect);
      const effectiveMinW = Math.min(effectiveMaxW, minW);
      w = Math.min(effectiveMaxW, Math.max(effectiveMinW, w));
      const h = Math.max(Math.min(maxH, minH), w / aspect);
      w = h * aspect;

      return {
        x: anchorLeft ? anchorX : anchorX - w,
        y: anchorTop ? anchorY : anchorY - h,
        width: w,
        height: h,
      };
    }

    // Edge handles with aspect lock expand/shrink symmetrically around perpendicular center
    if (handle === 'e' || handle === 'w') {
      const anchorLeft = handle === 'e';
      const anchorX = anchorLeft ? x0 : x1;
      const maxW = anchorLeft ? imgWidth - anchorX : anchorX;
      const cy = (y0 + y1) * 0.5;
      const maxHalfH = Math.min(cy, imgHeight - cy);
      const effectiveMaxW = Math.min(maxW, maxHalfH * 2 * aspect);
      const effectiveMinW = Math.min(effectiveMaxW, minW);
      const rawW = startRect.width + (anchorLeft ? dx : -dx);
      const w = Math.min(effectiveMaxW, Math.max(effectiveMinW, rawW));
      const h = w / aspect;
      return {
        x: anchorLeft ? anchorX : anchorX - w,
        y: Math.min(imgHeight - h, Math.max(0, cy - h * 0.5)),
        width: w,
        height: h,
      };
    }

    const anchorTop = handle === 's';
    const anchorY = anchorTop ? y0 : y1;
    const maxH = anchorTop ? imgHeight - anchorY : anchorY;
    const cx = (x0 + x1) * 0.5;
    const maxHalfW = Math.min(cx, imgWidth - cx);
    const effectiveMaxH = Math.min(maxH, (maxHalfW * 2) / aspect);
    const effectiveMinH = Math.min(effectiveMaxH, minH);
    const rawH = startRect.height + (anchorTop ? dy : -dy);
    const h = Math.min(effectiveMaxH, Math.max(effectiveMinH, rawH));
    const w = h * aspect;
    return {
      x: Math.min(imgWidth - w, Math.max(0, cx - w * 0.5)),
      y: anchorTop ? anchorY : anchorY - h,
      width: w,
      height: h,
    };
  }

  // Freeform resizing
  let nextX0 = x0;
  let nextY0 = y0;
  let nextX1 = x1;
  let nextY1 = y1;

  if (handle.includes('w')) {
    nextX0 = Math.min(x1 - minDim, Math.max(0, x0 + dx));
  }
  if (handle.includes('e')) {
    nextX1 = Math.max(x0 + minDim, Math.min(imgWidth, x1 + dx));
  }
  if (handle.includes('n')) {
    nextY0 = Math.min(y1 - minDim, Math.max(0, y0 + dy));
  }
  if (handle.includes('s')) {
    nextY1 = Math.max(y0 + minDim, Math.min(imgHeight, y1 + dy));
  }

  return {
    x: nextX0,
    y: nextY0,
    width: nextX1 - nextX0,
    height: nextY1 - nextY0,
  };
}

/**
 * Resolves the highlight/glow color for a pressed piano key based on hand assignment
 * and optional synced white/black single-color note overrides.
 */
export function resolvePressedKeyColor(
  piano: Pick<PianoConfig, 'accentGlowColor'> & {
    pressedKeyColorMode?: 'hand' | 'key-type';
    leftHandAccentGlowColor?: string;
    whiteKeyPressedColor?: string;
    blackKeyPressedColor?: string;
    customLeftHandPressedColor?: boolean;
    customRightHandPressedColor?: boolean;
  },
  hand: 'left' | 'right',
  leftFallback = '#EF4444',
  notes?: Pick<
    FallingNotesConfig,
    'colorMode' | 'solidColor' | 'solidSplitByKeyType' | 'solidWhiteKeyColor' | 'solidBlackKeyColor'
  >,
  isBlack = false,
): string {
  if (piano.pressedKeyColorMode === 'key-type') {
    return isBlack
      ? (piano.blackKeyPressedColor ?? piano.accentGlowColor)
      : (piano.whiteKeyPressedColor ?? piano.accentGlowColor);
  }
  const isManualCustom =
    hand === 'left'
      ? Boolean(piano.customLeftHandPressedColor)
      : Boolean(piano.customRightHandPressedColor);
  if (!isManualCustom && notes?.colorMode === 'solid' && notes.solidSplitByKeyType) {
    return resolveSolidNoteColor(notes, isBlack);
  }
  return hand === 'left'
    ? (piano.leftHandAccentGlowColor ?? leftFallback)
    : piano.accentGlowColor;
}

/**
 * Resolves the pressed-key highlight opacity (0..1) by hand or white/black key mode.
 */
export function resolvePressedKeyOpacity(
  piano: Partial<
    Pick<
      PianoConfig,
      | 'pressedKeyColorMode'
      | 'leftHandPressedOpacity'
      | 'rightHandPressedOpacity'
      | 'whiteKeyPressedOpacity'
      | 'blackKeyPressedOpacity'
    >
  >,
  hand: 'left' | 'right',
  isBlack = false,
): number {
  const raw =
    piano.pressedKeyColorMode === 'key-type'
      ? isBlack
        ? piano.blackKeyPressedOpacity
        : piano.whiteKeyPressedOpacity
      : hand === 'left'
        ? piano.leftHandPressedOpacity
        : piano.rightHandPressedOpacity;
  return Math.min(1, Math.max(0, raw ?? 1));
}

interface Key2DMeshEntry {
  midi: number;
  isBlack: boolean;
  mesh: THREE.Mesh;
  material: THREE.MeshBasicMaterial;
  isResting: boolean;
}

interface LiveNoteBar {
  active: boolean;
  midi: number;
  startTime: number;
  endTime: number | null;
  velocity: number;
}

interface KeyMeshEntry {
  midi: number;
  isBlack: boolean;
  mesh: THREE.Mesh;
  material: THREE.MeshPhysicalMaterial;
  restY: number;
  currentPress: number;
  lastHand: 'left' | 'right';
  isResting: boolean;
}

interface KeyFinishPreset {
  whiteRoughness: number;
  blackRoughness: number;
  metalness: number;
  clearcoat: number;
  clearcoatRoughness: number;
  reflectivity: number;
  ior: number;
  whiteEnvIntensity: number;
  blackEnvIntensity: number;
  useEnvMap: boolean;
}

export const PIANO_KEY_FINISH_PRESETS: Record<PianoKeyFinish, KeyFinishPreset> = {
  matte: {
    whiteRoughness: 0.18,
    blackRoughness: 0.35,
    metalness: 0.1,
    clearcoat: 0,
    clearcoatRoughness: 0,
    reflectivity: 0.5,
    ior: 1.5,
    whiteEnvIntensity: 0,
    blackEnvIntensity: 0,
    useEnvMap: false,
  },
  shiny: {
    whiteRoughness: 0.08,
    blackRoughness: 0.1,
    metalness: 0.02,
    clearcoat: 0.85,
    clearcoatRoughness: 0.11,
    reflectivity: 0.5,
    ior: 1.48,
    whiteEnvIntensity: 0.25,
    blackEnvIntensity: 0.32,
    useEnvMap: true,
  },
};

interface RippleSlot {
  active: boolean;
  x: number;
  z: number;
  age: number;
  life: number;
  color: THREE.Color;
}

export const CAMERA_PRESETS: Record<
  CameraPresetId,
  { position: [number, number, number]; target: [number, number, number]; fov: number }
> = {
  'hero-angled': { position: [0, 9.5, 13.5], target: [0, 1.2, 0], fov: 44 },
  'top-down': { position: [0, 18.5, 0.05], target: [0, 0, 0], fov: 40 },
  'cinematic-low': { position: [0, 4.4, 14.2], target: [0, 2.5, -2.0], fov: 48 },
  'player-pov': { position: [0, 6.2, 6.8], target: [0, 1.2, -4.0], fov: 56 },
  'side-sweep': { position: [12.5, 7.2, 10.0], target: [0, 1.6, -1.5], fov: 42 },
};

/**
 * Builds a parametric rounded-rectangle extruded prism BufferGeometry whose
 * corner radius and optional 3D black-key side notches are evaluated dynamically
 * in the vertex shader without stretching across arbitrary note widths or lengths.
 */
export function createRoundedNoteGeometry(cornerSegments = 8): THREE.BufferGeometry {
  const segs = Math.max(1, Math.floor(cornerSegments));

  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const quadSigns: number[] = [];
  const arcDirs: number[] = [];
  const zSigns: number[] = [];
  const faceKinds: number[] = [];
  const notchRoles: number[] = [];
  const sideNormals: number[] = [];
  const indices: number[] = [];

  type CornerSpec = readonly [
    anchorX: number,
    anchorY: number,
    qx: number,
    qy: number,
    ax: number,
    ay: number,
    rKind: number,
  ];

  const resolveBaseXY = (axRole: number, ayRole: number): [number, number] => {
    let bx = 0;
    if (axRole <= -1) bx = -0.5;
    else if (axRole >= 1) bx = 0.5;

    let by = -0.5;
    if (ayRole === 1) by = 0.5;
    else if (ayRole === 2) by = 0;
    return [bx, by];
  };

  let v = 0;
  const pushVertex = (
    anchorX: number,
    anchorY: number,
    qx: number,
    qy: number,
    ax: number,
    ay: number,
    rKind: number,
    zSign: number,
    faceKind: number,
    normalKind: number,
    snx = 0,
    sny = 0,
  ): number => {
    const idx = v++;
    const [px, py] = resolveBaseXY(anchorX, anchorY);
    const pz = zSign * 0.5;

    positions.push(px, py, pz);
    if (faceKind > 0.5) {
      normals.push(0, 0, 1);
    } else if (faceKind < -0.5) {
      normals.push(0, 0, -1);
    } else if (normalKind > 1.5) {
      normals.push(snx, sny, 0);
    } else {
      const nx = qx * ax;
      const ny = qy * ay;
      const nLen = Math.hypot(nx, ny) || 1;
      normals.push(nx / nLen, ny / nLen, 0);
    }

    uvs.push(0.5 + px, 0.5 + py);
    quadSigns.push(qx, qy);
    arcDirs.push(ax, ay);
    zSigns.push(zSign);
    faceKinds.push(faceKind);
    notchRoles.push(anchorX, anchorY, rKind, normalKind);
    sideNormals.push(snx, sny);
    return idx;
  };

  const pushArcPoints = (
    anchorX: number,
    anchorY: number,
    qx: number,
    qy: number,
    rKind: number,
    reverse: boolean,
    zSign: number,
    faceKind: number,
    normalKind: number,
  ): number[] => {
    const pts: number[] = [];
    for (let i = 0; i <= segs; i++) {
      const theta = (reverse ? (segs - i) / segs : i / segs) * (Math.PI / 2);
      pts.push(
        pushVertex(
          anchorX,
          anchorY,
          qx,
          qy,
          Math.cos(theta),
          Math.sin(theta),
          rKind,
          zSign,
          faceKind,
          normalKind,
        ),
      );
    }
    return pts;
  };

  const addCap = (centerAnchorY: number, zSign: number, faceKind: number, isTopBand: boolean) => {
    const center = pushVertex(0, centerAnchorY, 0, 0, 0, 0, 0, zSign, faceKind, 0);
    const perim: number[] = [];
    if (isTopBand) {
      perim.push(...pushArcPoints(2, 1, 1, 1, 1, false, zSign, faceKind, 0));
      perim.push(...pushArcPoints(-2, 1, -1, 1, 1, true, zSign, faceKind, 0));
      perim.push(...pushArcPoints(-2, 0, -1, -1, 2, false, zSign, faceKind, 0));
      perim.push(pushVertex(-1, 0, 0, 0, 0, 0, 0, zSign, faceKind, 0));
      perim.push(pushVertex(1, 0, 0, 0, 0, 0, 0, zSign, faceKind, 0));
      perim.push(...pushArcPoints(2, 0, 1, -1, 3, true, zSign, faceKind, 0));
    } else {
      perim.push(pushVertex(1, 0, 0, 0, 0, 0, 0, zSign, faceKind, 0));
      perim.push(pushVertex(-1, 0, 0, 0, 0, 0, 0, zSign, faceKind, 0));
      perim.push(...pushArcPoints(-1, -1, -1, -1, 4, false, zSign, faceKind, 0));
      perim.push(...pushArcPoints(1, -1, 1, -1, 4, true, zSign, faceKind, 0));
    }
    const m = perim.length;
    for (let i = 0; i < m; i++) {
      const next = (i + 1) % m;
      if (faceKind > 0) {
        indices.push(center, perim[i]!, perim[next]!);
      } else {
        indices.push(center, perim[next]!, perim[i]!);
      }
    }
  };

  const addSideArc = (
    anchorX: number,
    anchorY: number,
    qx: number,
    qy: number,
    rKind: number,
    reverse: boolean,
  ) => {
    const frontPts = pushArcPoints(anchorX, anchorY, qx, qy, rKind, reverse, 1, 0, 1);
    const backPts = pushArcPoints(anchorX, anchorY, qx, qy, rKind, reverse, -1, 0, 1);
    for (let i = 0; i < segs; i++) {
      const sf0 = frontPts[i]!;
      const sf1 = frontPts[i + 1]!;
      const sb0 = backPts[i]!;
      const sb1 = backPts[i + 1]!;
      indices.push(sf0, sb0, sb1, sf0, sb1, sf1);
    }
  };

  const addSideFlat = (p0: CornerSpec, p1: CornerSpec, nx: number, ny: number) => {
    const sf0 = pushVertex(p0[0], p0[1], p0[2], p0[3], p0[4], p0[5], p0[6], 1, 0, 2, nx, ny);
    const sf1 = pushVertex(p1[0], p1[1], p1[2], p1[3], p1[4], p1[5], p1[6], 1, 0, 2, nx, ny);
    const sb0 = pushVertex(p0[0], p0[1], p0[2], p0[3], p0[4], p0[5], p0[6], -1, 0, 2, nx, ny);
    const sb1 = pushVertex(p1[0], p1[1], p1[2], p1[3], p1[4], p1[5], p1[6], -1, 0, 2, nx, ny);
    indices.push(sf0, sb0, sb1, sf0, sb1, sf1);
  };

  // Front & back caps (Top Band + Bottom Band)
  addCap(2, 1, 1, true);
  addCap(2, -1, -1, true);
  addCap(-2, 1, 1, false);
  addCap(-2, -1, -1, false);

  // Outer perimeter side walls (CCW around +Z)
  addSideArc(2, 1, 1, 1, 1, false);
  addSideFlat([2, 1, 1, 1, 0, 1, 1], [-2, 1, -1, 1, 0, 1, 1], 0, 1);
  addSideArc(-2, 1, -1, 1, 1, true);
  addSideFlat([-2, 1, -1, 1, 1, 0, 1], [-2, 0, -1, -1, 1, 0, 2], -1, 0);
  addSideArc(-2, 0, -1, -1, 2, false);
  addSideFlat([-2, 0, -1, -1, 0, 1, 2], [-1, 0, 0, 0, 0, 0, 0], 0, -1);
  addSideFlat([-1, 0, 0, 0, 0, 0, 0], [-1, -1, -1, -1, 1, 0, 4], -1, 0);
  addSideArc(-1, -1, -1, -1, 4, false);
  addSideFlat([-1, -1, -1, -1, 0, 1, 4], [1, -1, 1, -1, 0, 1, 4], 0, -1);
  addSideArc(1, -1, 1, -1, 4, true);
  addSideFlat([1, -1, 1, -1, 1, 0, 4], [1, 0, 0, 0, 0, 0, 0], 1, 0);
  addSideFlat([1, 0, 0, 0, 0, 0, 0], [2, 0, 1, -1, 0, 1, 3], 0, -1);
  addSideArc(2, 0, 1, -1, 3, true);
  addSideFlat([2, 0, 1, -1, 1, 0, 3], [2, 1, 1, 1, 1, 0, 1], 1, 0);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(positions), 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(normals), 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(uvs), 2));
  geo.setAttribute('aQuadSign', new THREE.BufferAttribute(new Float32Array(quadSigns), 2));
  geo.setAttribute('aArcDir', new THREE.BufferAttribute(new Float32Array(arcDirs), 2));
  geo.setAttribute('aZSign', new THREE.BufferAttribute(new Float32Array(zSigns), 1));
  geo.setAttribute('aFaceKind', new THREE.BufferAttribute(new Float32Array(faceKinds), 1));
  geo.setAttribute('aNotchRole', new THREE.BufferAttribute(new Float32Array(notchRoles), 4));
  geo.setAttribute('aSideNormal', new THREE.BufferAttribute(new Float32Array(sideNormals), 2));
  geo.setIndex(indices);
  return geo;
}

export interface CameraPose {
  position: [number, number, number];
  target: [number, number, number];
  fov: number;
}

export interface PracticeOverlayState {
  /** Per-key highlight codes (length 88, indexed by midi - 21). */
  keyStates: Uint8Array;
  /** Notes already hit by the user (tinted emerald as they pass). */
  hitNoteIds?: ReadonlySet<string>;
  /** Notes currently paused at the hit-line waiting for user input. */
  waitingNoteIds?: ReadonlySet<string>;
  /** When true, 2D keyboard colors are driven solely by Practice guidance & user input. */
  overrideKeyHighlights?: boolean;
  /** Whether playback is currently paused waiting for the user's key press. */
  isWaitingForInput?: boolean;
  /** Active hand filter so non-practiced hand falling notes dim gracefully. */
  practiceHand?: PracticeHandFilter;
}

function roundPoseCoord(n: number): number {
  return Math.round(n * 1000) / 1000;
}

function vec3TupleClose(
  a: readonly [number, number, number],
  b: THREE.Vector3,
  eps = 1e-3,
): boolean {
  return (
    Math.abs(a[0] - b.x) <= eps &&
    Math.abs(a[1] - b.y) <= eps &&
    Math.abs(a[2] - b.z) <= eps
  );
}

export class NotelooSceneRenderer {
  readonly scene = new THREE.Scene();
  readonly perspectiveCamera: THREE.PerspectiveCamera;
  readonly orthoCamera: THREE.OrthographicCamera;
  readonly ortho2DCamera: THREE.OrthographicCamera;
  renderer: THREE.WebGLRenderer;
  controls: OrbitControls | null = null;

  private config: StudioSceneConfig;
  private quality: QualityLevel = 'high';
  private midiIndex: FlattenedMidiIndex = buildMidiIndex(null);
  private currentAspect = 16 / 9;
  private liveNoteMode = false;
  private practiceOverlay: PracticeOverlayState | null = null;
  private readonly practiceWhiteColor = new THREE.Color('#FFFFFF');
  private readonly practiceCorrectColor = new THREE.Color('#22C55E');
  private readonly practiceWrongColor = new THREE.Color('#EF4444');
  private readonly practiceUserFreeColor = new THREE.Color('#38BDF8');
  private readonly practiceWaitingHitLineColor = new THREE.Color('#F59E0B');

  // Scene elements
  private skyMesh!: THREE.Mesh;
  private skyUniforms!: {
    uTime: { value: number };
    uBaseColor: { value: THREE.Color };
    uAccentA: { value: THREE.Color };
    uAccentB: { value: THREE.Color };
    uMode: { value: number };
    uStarDensity: { value: number };
    uAuroraSpeed: { value: number };
  };
  private stageFloor!: THREE.Mesh;
  private gridHelper!: THREE.GridHelper;
  private ambientLight!: THREE.AmbientLight;
  private keyLight!: THREE.DirectionalLight;
  private rimLight!: THREE.DirectionalLight;

  // Piano group & keys
  private pianoGroup = new THREE.Group();
  private bodyMeshes: THREE.Mesh[] = [];
  private bodyMaterial!: THREE.MeshStandardMaterial;
  private keyEntries: KeyMeshEntry[] = [];

  // 2D flat piano group (keys only, no piano body) & 2D falling-notes backdrop
  private piano2DGroup = new THREE.Group();
  private key2DEntries: Key2DMeshEntry[] = [];
  private key2DBlackOutlines: Array<{ mesh: THREE.Mesh; keyWidth: number }> = [];
  private key2DHitLine!: THREE.Mesh;
  private key2DHitLineMat!: THREE.MeshBasicMaterial;
  private current2DKeyCount: PianoKeyCount = 88;
  private current2DTotalWidth = PIANO_TOTAL_WIDTH;
  private bg2DMesh!: THREE.Mesh;
  private bg2DDummyTex!: THREE.DataTexture;
  private bg2DUniforms!: {
    uBgColor: { value: THREE.Color };
    uBgOpacity: { value: number };
    uHasImage: { value: number };
    uImageTex: { value: THREE.Texture };
    uImageOpacity: { value: number };
    uPlaneAspect: { value: number };
    uTexAspect: { value: number };
    uFitMode: { value: number };
  };

  // Live performance upward-rising note bars
  private readonly liveBars: LiveNoteBar[] = Array.from({ length: MAX_LIVE_BARS }, () => ({
    active: false,
    midi: 60,
    startTime: 0,
    endTime: null,
    velocity: 0,
  }));
  private liveBarCursor = 0;
  private readonly activeLiveBarByKey: (LiveNoteBar | null)[] = new Array(88).fill(null);
  private usingExplicitLiveEvents = false;
  private readonly liveEventCap = 256;
  private readonly liveEventMidi = new Uint8Array(256);
  private readonly liveEventVel = new Float32Array(256);
  private readonly liveEventIsOn = new Uint8Array(256);
  private liveEventHead = 0;
  private liveEventTail = 0;

  // Instanced falling notes (customizable simple rectangles, no trails)
  private noteMesh!: THREE.InstancedMesh;
  private noteMaterial!: THREE.ShaderMaterial;
  private noteUniforms!: {
    uIs2D: { value: number };
    uBackgroundMode: { value: number };
    uBackgroundColor: { value: THREE.Color };
    uBackgroundOpacity: { value: number };
    uBorderWidth: { value: number };
    uWhiteKeyBorderRadius: { value: number };
    uBlackKeyBorderRadius: { value: number };
    uBorderColorMode: { value: number };
    uBorderColor: { value: THREE.Color };
    uBorderOpacity: { value: number };
    uGlowIntensity: { value: number };
    uViewportScale: { value: number };
    uViewportHeight: { value: number };
  };
  private readonly noteOpacityArray = new Float32Array(MAX_FALLING_NOTES).fill(1);
  private noteOpacityAttr!: THREE.InstancedBufferAttribute;
  private readonly noteNotchArray = new Float32Array(MAX_FALLING_NOTES * 4);
  private noteNotchAttr!: THREE.InstancedBufferAttribute;
  private readonly notePlacementScratch: Note3DPlacement = {
    visible: false,
    x: 0,
    width: 0,
    bottomY: 0,
    topY: 0,
    leftInset: 0,
    rightInset: 0,
    wingLift: 0,
  };
  private currentViewportHeight = 720;

  // Effects GPU pools
  private readonly fxPool = new EffectsSimulationPool(MAX_PARTICLES);
  private particleMesh!: THREE.InstancedMesh;
  private pillarMesh!: THREE.InstancedMesh;
  private rippleMesh!: THREE.InstancedMesh;
  private lightningLines!: THREE.LineSegments;
  private lightningPositions = new Float32Array(88 * 6 * 3);
  private readonly ripples: RippleSlot[] = Array.from({ length: MAX_RIPPLES }, () => ({
    active: false,
    x: 0,
    z: 0,
    age: 0,
    life: 1.4,
    color: new THREE.Color('#22D3EE'),
  }));
  private rippleCursor = 0;

  // Scratch objects (zero allocations in frame loop)
  private readonly visibleNotes: MidiNote[] = [];
  private readonly nextSameKeyByNote = new Map<MidiNote, MidiNote>();
  private readonly noteLayoutPool = new NoteRectLayoutPool(MAX_FALLING_NOTES);
  private readonly activeKeyVelocities = new Float32Array(88);
  private readonly prevKeyVelocities = new Float32Array(88);
  private readonly activeKeyHands = new Uint8Array(88);
  private readonly dummy = new THREE.Object3D();
  private readonly tempColor = new THREE.Color();
  private readonly tempColorB = new THREE.Color();
  private readonly baseWhiteColor = new THREE.Color('#F4F4F5');
  private readonly baseBlackColor = new THREE.Color('#18181B');
  private prevPillarCount = 0;
  private prevParticleCount = 0;
  private prevRippleCount = 0;
  private elapsedClock = 0;
  private lastBodyModel = '';
  private customBgTexture: THREE.Texture | null = null;
  private lastCustomBgUrl: string | null = null;
  private bg2DTexture: THREE.Texture | null = null;
  private last2DBgImageUrl: string | null = null;
  private bg2DLoadToken = 0;
  private pendingBg2DLoad: Promise<void> | null = null;
  private keyEnvRenderTarget: THREE.WebGLRenderTarget | null = null;
  private onContextLostCb?: () => void;
  private onContextRestoredCb?: () => void;
  private onUserCameraInteractCb?: () => void;
  private onCameraPoseChangeCb?: (pose: CameraPose, committed: boolean) => void;
  private keyframeCameraDriving = false;
  private keyframePlaybackActive = false;
  private userInteracting = false;
  private pendingCameraCommit = false;
  private applyingConfig = false;
  private readonly fixedPixelRatio: number | null = null;
  private lastControlsPos = new THREE.Vector3();
  private lastControlsTarget = new THREE.Vector3();

  constructor(
    canvasOrOptions:
      | HTMLCanvasElement
      | OffscreenCanvas
      | { canvas: HTMLCanvasElement | OffscreenCanvas; width: number; height: number },
    initialConfig: StudioSceneConfig,
    options?: {
      interactive?: boolean;
      preserveDrawingBuffer?: boolean;
      fixedPixelRatio?: number;
      initialQuality?: QualityLevel;
      onContextLost?: () => void;
      onContextRestored?: () => void;
      onUserCameraInteract?: () => void;
      onCameraPoseChange?: (pose: CameraPose, committed: boolean) => void;
    },
  ) {
    this.config = structuredClone(initialConfig);
    if (options?.initialQuality) {
      this.quality = options.initialQuality;
    }
    this.fixedPixelRatio =
      typeof options?.fixedPixelRatio === 'number' && options.fixedPixelRatio > 0
        ? options.fixedPixelRatio
        : null;
    this.onContextLostCb = options?.onContextLost;
    this.onContextRestoredCb = options?.onContextRestored;
    this.onUserCameraInteractCb = options?.onUserCameraInteract;
    this.onCameraPoseChangeCb = options?.onCameraPoseChange;

    const canvas =
      'canvas' in canvasOrOptions ? canvasOrOptions.canvas : canvasOrOptions;
    const width =
      'width' in canvasOrOptions && typeof canvasOrOptions.width === 'number'
        ? canvasOrOptions.width
        : (canvas as HTMLCanvasElement).clientWidth || 1280;
    const height =
      'height' in canvasOrOptions && typeof canvasOrOptions.height === 'number'
        ? canvasOrOptions.height
        : (canvas as HTMLCanvasElement).clientHeight || 720;

    this.renderer = new THREE.WebGLRenderer({
      canvas: canvas as HTMLCanvasElement,
      antialias: QUALITY_PRESETS[this.quality].antialias,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: options?.preserveDrawingBuffer ?? false,
      alpha: false,
    });
    this.renderer.setSize(width, height, false);
    this.renderer.setPixelRatio(
      this.fixedPixelRatio ??
        (typeof window !== 'undefined'
          ? Math.min(window.devicePixelRatio || 1, QUALITY_PRESETS[this.quality].dpr)
          : 1),
    );
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.12;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    const aspect = Math.max(0.1, width / Math.max(1, height));
    this.currentAspect = aspect;
    this.currentViewportHeight = Math.max(1, height);
    this.perspectiveCamera = new THREE.PerspectiveCamera(this.config.camera.fov, aspect, 0.1, 180);
    const frustum = 14;
    this.orthoCamera = new THREE.OrthographicCamera(
      -frustum * aspect,
      frustum * aspect,
      frustum,
      -frustum,
      0.1,
      180,
    );
    this.ortho2DCamera = new THREE.OrthographicCamera(
      -ORTHO_2D_HALF_H * aspect,
      ORTHO_2D_HALF_H * aspect,
      ORTHO_2D_HALF_H,
      -ORTHO_2D_HALF_H,
      0.1,
      60,
    );
    this.ortho2DCamera.position.set(0, 0, 20);
    this.ortho2DCamera.lookAt(0, 0, 0);

    if (options?.interactive && typeof HTMLElement !== 'undefined' && canvas instanceof HTMLElement) {
      this.controls = new OrbitControls(this.perspectiveCamera, canvas);
      this.controls.enableDamping = true;
      this.controls.dampingFactor = 0.07;
      this.controls.maxPolarAngle = Math.PI * 0.49;
      this.controls.minDistance = 4;
      this.controls.maxDistance = 38;

      this.controls.addEventListener('start', () => {
        if (this.keyframePlaybackActive) return;
        this.userInteracting = true;
        this.pendingCameraCommit = true;
        this.keyframeCameraDriving = false;
        this.onUserCameraInteractCb?.();
      });
      this.controls.addEventListener('change', () => {
        if (
          !this.controls ||
          this.keyframePlaybackActive ||
          this.keyframeCameraDriving ||
          this.applyingConfig
        ) {
          return;
        }
        this.onCameraPoseChangeCb?.(this.getLiveCameraPose(), false);
      });
      this.controls.addEventListener('end', () => {
        if (this.keyframePlaybackActive) return;
        this.userInteracting = false;
        this.pendingCameraCommit = true;
        if (this.controls) {
          this.lastControlsPos.copy(this.perspectiveCamera.position);
          this.lastControlsTarget.copy(this.controls.target);
        }
      });

      canvas.addEventListener('webglcontextlost', this.handleContextLost, false);
      canvas.addEventListener('webglcontextrestored', this.handleContextRestored, false);
    }

    this.buildSkyAndStage();
    this.buildLights();
    this.buildPiano();
    this.build2DPiano(this.config.piano.keyCount2D ?? 88);
    this.buildFallingNotes();
    this.buildEffectsMeshes();
    this.applySceneConfig(this.config);
  }

  private handleContextLost = (ev: Event): void => {
    ev.preventDefault();
    this.onContextLostCb?.();
  };

  private handleContextRestored = (): void => {
    this.onContextRestoredCb?.();
  };

  private buildSkyAndStage(): void {
    this.skyUniforms = {
      uTime: { value: 0 },
      uBaseColor: { value: new THREE.Color('#09090B') },
      uAccentA: { value: new THREE.Color('#8B5CF6') },
      uAccentB: { value: new THREE.Color('#22D3EE') },
      uMode: { value: 1 },
      uStarDensity: { value: 1.0 },
      uAuroraSpeed: { value: 1.0 },
    };
    const skyGeo = new THREE.SphereGeometry(75, 32, 24);
    const skyMat = new THREE.ShaderMaterial({
      vertexShader: AURORA_SKY_VERTEX,
      fragmentShader: AURORA_SKY_FRAGMENT,
      uniforms: this.skyUniforms,
      side: THREE.BackSide,
      depthWrite: false,
    });
    this.skyMesh = new THREE.Mesh(skyGeo, skyMat);
    this.scene.add(this.skyMesh);

    const floorGeo = new THREE.PlaneGeometry(90, 90);
    const floorMat = new THREE.MeshStandardMaterial({
      color: '#0D0D12',
      roughness: 0.25,
      metalness: 0.65,
      transparent: true,
      opacity: 0.72,
    });
    this.stageFloor = new THREE.Mesh(floorGeo, floorMat);
    this.stageFloor.rotation.x = -Math.PI / 2;
    this.stageFloor.position.y = -0.18;
    this.stageFloor.receiveShadow = true;
    this.scene.add(this.stageFloor);

    this.gridHelper = new THREE.GridHelper(60, 48, '#292933', '#18181F');
    this.gridHelper.position.y = -0.17;
    this.scene.add(this.gridHelper);

    this.bg2DDummyTex = new THREE.DataTexture(new Uint8Array([0, 0, 0, 0]), 1, 1);
    this.bg2DDummyTex.needsUpdate = true;
    this.bg2DUniforms = {
      uBgColor: { value: new THREE.Color('#000000') },
      uBgOpacity: { value: 1 },
      uHasImage: { value: 0 },
      uImageTex: { value: this.bg2DDummyTex },
      uImageOpacity: { value: 1 },
      uPlaneAspect: { value: this.currentAspect },
      uTexAspect: { value: 1 },
      uFitMode: { value: 0 },
    };
    const bg2DMat = new THREE.ShaderMaterial({
      vertexShader: BG_2D_VERTEX,
      fragmentShader: BG_2D_FRAGMENT,
      uniforms: this.bg2DUniforms,
      depthWrite: false,
    });
    this.bg2DMesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), bg2DMat);
    this.bg2DMesh.position.set(0, 0, -0.1);
    this.bg2DMesh.visible = false;
    this.scene.add(this.bg2DMesh);
  }

  private buildLights(): void {
    this.ambientLight = new THREE.AmbientLight('#E4E4E7', 0.55);
    this.scene.add(this.ambientLight);

    this.keyLight = new THREE.DirectionalLight('#EDE9FE', 1.8);
    this.keyLight.position.set(6, 16, 12);
    this.keyLight.castShadow = true;
    this.keyLight.shadow.mapSize.set(1024, 1024);
    this.keyLight.shadow.camera.near = 1;
    this.keyLight.shadow.camera.far = 45;
    this.keyLight.shadow.camera.left = -12;
    this.keyLight.shadow.camera.right = 12;
    this.keyLight.shadow.camera.top = 12;
    this.keyLight.shadow.camera.bottom = -12;
    this.scene.add(this.keyLight);

    this.rimLight = new THREE.DirectionalLight('#22D3EE', 1.6);
    this.rimLight.position.set(-8, 10, -10);
    this.scene.add(this.rimLight);
  }

  private buildPiano(): void {
    this.bodyMaterial = new THREE.MeshStandardMaterial({
      color: '#FFFFFF',
      roughness: 0.22,
      metalness: 0.45,
    });

    // Build 88 keys with back-top hinge origin so pressing pivots the front down naturally
    const whiteGeo = new THREE.BoxGeometry(
      PIANO_WHITE_KEY_WIDTH,
      PIANO_WHITE_KEY_HEIGHT,
      PIANO_WHITE_KEY_DEPTH,
    );
    whiteGeo.translate(0, -PIANO_WHITE_KEY_HEIGHT / 2, PIANO_WHITE_KEY_DEPTH / 2);
    const blackGeo = new THREE.BoxGeometry(
      PIANO_BLACK_KEY_WIDTH,
      PIANO_BLACK_KEY_HEIGHT,
      PIANO_BLACK_KEY_DEPTH,
    );
    blackGeo.translate(0, -PIANO_BLACK_KEY_HEIGHT / 2, PIANO_BLACK_KEY_DEPTH / 2);

    for (const k of PIANO_88_KEYS) {
      const mat = new THREE.MeshPhysicalMaterial({
        color: k.isBlack ? '#18181B' : '#F4F4F5',
        roughness: k.isBlack ? 0.35 : 0.18,
        metalness: 0.1,
        clearcoat: 0,
        clearcoatRoughness: 0,
        emissive: new THREE.Color('#000000'),
        emissiveIntensity: 0,
      });
      const mesh = new THREE.Mesh(k.isBlack ? blackGeo : whiteGeo, mat);
      const restY = k.isBlack ? BLACK_KEY_REST_TOP_Y : WHITE_KEY_REST_TOP_Y;
      mesh.position.set(k.x, restY, KEY_HINGE_Z);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      this.pianoGroup.add(mesh);

      this.keyEntries.push({
        midi: k.midi,
        isBlack: k.isBlack,
        mesh,
        material: mat,
        restY,
        currentPress: 0,
        lastHand: k.midi < 60 ? 'left' : 'right',
        isResting: true,
      });
    }

    this.rebuildPianoChassis(this.config.piano.model);
    this.scene.add(this.pianoGroup);
  }

  private build2DPiano(keyCount: PianoKeyCount): void {
    // Dispose any prior 2D key meshes
    const disposedMaterials = new Set<THREE.Material>();
    while (this.piano2DGroup.children.length > 0) {
      const child = this.piano2DGroup.children[0]!;
      this.piano2DGroup.remove(child);
      if (child instanceof THREE.Mesh) {
        child.geometry.dispose();
        const mats = Array.isArray(child.material) ? child.material : [child.material];
        for (const m of mats) {
          if (!disposedMaterials.has(m)) {
            disposedMaterials.add(m);
            m.dispose();
          }
        }
      }
    }
    this.key2DEntries = [];
    this.key2DBlackOutlines = [];
    this.current2DKeyCount = keyCount;

    const layout = getPianoLayoutForCount(keyCount);
    this.current2DTotalWidth = layout.totalWidth;

    const whiteH = 1.0;
    const blackH = KEY_2D_BLACK_HEIGHT;
    const whiteY = 0.5;
    const blackY = 1.0 - blackH * 0.5;

    // Subtle dark separator backdrop behind white keys and black-key outlines (no piano body)
    const backingMat = new THREE.MeshBasicMaterial({ color: KEY_2D_OUTLINE_COLOR });
    const backingMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(layout.totalWidth, whiteH),
      backingMat,
    );
    backingMesh.position.set(0, whiteY, 0.0);
    this.piano2DGroup.add(backingMesh);

    for (const k of layout.keys) {
      const mat = new THREE.MeshBasicMaterial({
        color: k.isBlack ? this.config.piano.blackKeyColor : this.config.piano.whiteKeyColor,
      });
      const w = k.isBlack ? k.width * KEY_2D_BLACK_WIDTH_SCALE : k.width * 0.94;
      const h = k.isBlack ? blackH : whiteH;
      const y = k.isBlack ? blackY : whiteY;
      const z = k.isBlack ? 0.06 : 0.02;

      if (k.isBlack) {
        const outlineMesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), backingMat);
        outlineMesh.position.set(k.x, blackY, 0.04);
        this.piano2DGroup.add(outlineMesh);
        this.key2DBlackOutlines.push({
          mesh: outlineMesh,
          keyWidth: k.width,
        });
      }

      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
      mesh.position.set(k.x, y, z);
      this.piano2DGroup.add(mesh);

      this.key2DEntries.push({
        midi: k.midi,
        isBlack: k.isBlack,
        mesh,
        material: mat,
        isResting: true,
      });
    }

    // Crisp 2D hit-line along top edge of keys
    this.key2DHitLineMat = new THREE.MeshBasicMaterial({
      color: this.config.piano.accentGlowColor,
      transparent: true,
      opacity: 0.45,
    });
    this.key2DHitLine = new THREE.Mesh(
      new THREE.PlaneGeometry(layout.totalWidth, 0.032),
      this.key2DHitLineMat,
    );
    this.key2DHitLine.position.set(0, 1.0, 0.08);
    this.piano2DGroup.add(this.key2DHitLine);

    if (!this.piano2DGroup.parent) {
      this.scene.add(this.piano2DGroup);
    }
    this.update2DPianoScale();
  }

  private ensureKeyEnvMap(): THREE.Texture {
    if (this.keyEnvRenderTarget) {
      return this.keyEnvRenderTarget.texture;
    }

    const envScene = new THREE.Scene();
    const disposables: Array<{ dispose: () => void }> = [];

    const skyGeo = new THREE.SphereGeometry(30, 16, 12);
    const skyMat = new THREE.MeshBasicMaterial({ color: '#04050A', side: THREE.BackSide });
    disposables.push(skyGeo, skyMat);
    envScene.add(new THREE.Mesh(skyGeo, skyMat));

    const stripGeo = new THREE.PlaneGeometry(1, 1);
    disposables.push(stripGeo);

    const addStrip = (
      x: number,
      y: number,
      z: number,
      w: number,
      h: number,
      r: number,
      g: number,
      b: number,
    ) => {
      const mat = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
      mat.color.setRGB(r, g, b);
      disposables.push(mat);
      const mesh = new THREE.Mesh(stripGeo, mat);
      mesh.position.set(x, y, z);
      mesh.scale.set(w, h, 1);
      mesh.lookAt(0, 0, 0);
      envScene.add(mesh);
    };

    // Localized off-axis studio softboxes so glossy keys keep deep blacks & crisp highlights
    addStrip(-13, 15, -10, 9, 1.8, 0.75, 0.78, 0.92);
    addStrip(13, 15, -10, 9, 1.8, 0.7, 0.82, 0.95);
    addStrip(0, 22, 2, 18, 1.4, 0.55, 0.58, 0.65);
    addStrip(-20, 6, -5, 7, 3.0, 0.55, 0.35, 0.9);
    addStrip(20, 6, -5, 7, 3.0, 0.28, 0.72, 0.9);
    addStrip(0, -10, 8, 24, 6.0, 0.06, 0.07, 0.1);

    const pmrem = new THREE.PMREMGenerator(this.renderer);
    pmrem.compileEquirectangularShader();
    this.keyEnvRenderTarget = pmrem.fromScene(envScene, 0.02);
    pmrem.dispose();
    for (const d of disposables) {
      d.dispose();
    }
    return this.keyEnvRenderTarget.texture;
  }

  private get2DKeyMetrics(): { bottomY: number; heightWorld: number; topY: number } {
    return compute2DKeyMetrics(this.config.piano.keyHeight2D ?? 1);
  }

  private update2DPianoScale(): void {
    const targetWorldWidth = 2 * ORTHO_2D_HALF_H * this.currentAspect;
    const keyHeight2D = this.config.piano.keyHeight2D ?? 1;
    const { bottomY, heightWorld } = this.get2DKeyMetrics();
    this.piano2DGroup.position.y = bottomY;
    this.piano2DGroup.scale.x = targetWorldWidth / Math.max(0.1, this.current2DTotalWidth);
    this.piano2DGroup.scale.y = heightWorld;
    if (this.key2DHitLine) {
      this.key2DHitLine.scale.y = 1 / Math.max(0.1, heightWorld);
    }
    for (const outline of this.key2DBlackOutlines) {
      const metrics = compute2DBlackKeyOutlineMetrics(
        outline.keyWidth,
        this.current2DTotalWidth,
        this.currentAspect,
        keyHeight2D,
        this.currentViewportHeight,
      );
      outline.mesh.scale.set(metrics.outlineWidth, metrics.outlineHeight, 1);
      outline.mesh.position.y = metrics.outlineCenterY;
    }
    this.update2DBackgroundScale();
  }

  private update2DBackgroundScale(): void {
    if (!this.bg2DMesh) return;
    const { width, height, centerY } = compute2DBackgroundMetrics(
      this.currentAspect,
      this.config.piano.keyHeight2D ?? 1,
    );
    this.bg2DMesh.position.set(0, centerY, -0.1);
    this.bg2DMesh.scale.set(width, height, 1);
    this.bg2DUniforms.uPlaneAspect.value = width / Math.max(0.001, height);
  }

  private rebuildPianoChassis(model: StudioSceneConfig['piano']['model']): void {
    if (this.lastBodyModel === model && this.bodyMeshes.length > 0) return;
    this.lastBodyModel = model;

    for (const m of this.bodyMeshes) {
      this.pianoGroup.remove(m);
      m.geometry.dispose();
    }
    this.bodyMeshes = [];

    const totalW = PIANO_TOTAL_WIDTH + 0.9;
    const keybedHeight = 0.26;
    const keybed = new THREE.Mesh(new THREE.BoxGeometry(totalW, keybedHeight, 1.85), this.bodyMaterial);
    keybed.position.set(0, PIANO_KEYBED_TOP_Y - keybedHeight / 2, -0.05);
    keybed.castShadow = true;
    keybed.receiveShadow = true;
    this.bodyMeshes.push(keybed);

    const leftCheek = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.42, 1.85), this.bodyMaterial);
    leftCheek.position.set(-totalW / 2 + 0.16, 0.08, -0.05);
    this.bodyMeshes.push(leftCheek);

    const rightCheek = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.42, 1.85), this.bodyMaterial);
    rightCheek.position.set(totalW / 2 - 0.16, 0.08, -0.05);
    this.bodyMeshes.push(rightCheek);

    const backRail = new THREE.Mesh(new THREE.BoxGeometry(totalW, 0.5, 0.32), this.bodyMaterial);
    backRail.position.set(0, 0.14, -0.88);
    this.bodyMeshes.push(backRail);

    if (model === 'concert-grand') {
      const grandCase = new THREE.Mesh(new THREE.BoxGeometry(totalW * 0.96, 0.58, 3.8), this.bodyMaterial);
      grandCase.position.set(0, 0.09, -2.85);
      grandCase.castShadow = true;
      this.bodyMeshes.push(grandCase);

      const lid = new THREE.Mesh(new THREE.BoxGeometry(totalW * 0.94, 0.08, 3.6), this.bodyMaterial);
      lid.position.set(0, 1.25, -2.95);
      lid.rotation.x = 0.36;
      this.bodyMeshes.push(lid);
    } else if (model === 'studio-upright') {
      const upright = new THREE.Mesh(new THREE.BoxGeometry(totalW, 2.6, 1.15), this.bodyMaterial);
      upright.position.set(0, 1.15, -1.45);
      this.bodyMeshes.push(upright);
    } else if (model === 'glass-futuristic') {
      const glassWing = new THREE.Mesh(new THREE.BoxGeometry(totalW * 0.92, 0.14, 2.9), this.bodyMaterial);
      glassWing.position.set(0, 0.02, -2.4);
      this.bodyMeshes.push(glassWing);
    }

    for (const m of this.bodyMeshes) {
      this.pianoGroup.add(m);
    }
  }

  private buildFallingNotes(): void {
    const noteGeo = createRoundedNoteGeometry(8);
    this.noteOpacityAttr = new THREE.InstancedBufferAttribute(this.noteOpacityArray, 1);
    this.noteOpacityAttr.setUsage(THREE.DynamicDrawUsage);
    noteGeo.setAttribute('aNoteOpacity', this.noteOpacityAttr);
    this.noteNotchAttr = new THREE.InstancedBufferAttribute(this.noteNotchArray, 4);
    this.noteNotchAttr.setUsage(THREE.DynamicDrawUsage);
    noteGeo.setAttribute('aNoteNotch', this.noteNotchAttr);

    this.noteUniforms = {
      uIs2D: { value: 0 },
      uBackgroundMode: { value: 0 },
      uBackgroundColor: { value: new THREE.Color('#121216') },
      uBackgroundOpacity: { value: 1 },
      uBorderWidth: { value: 1.5 },
      uWhiteKeyBorderRadius: { value: 0 },
      uBlackKeyBorderRadius: { value: 0 },
      uBorderColorMode: { value: 1 },
      uBorderColor: { value: new THREE.Color('#FFFFFF') },
      uBorderOpacity: { value: 0.35 },
      uGlowIntensity: { value: 1.0 },
      uViewportScale: { value: Math.max(0.75, Math.min(3, this.currentViewportHeight / 720)) },
      uViewportHeight: { value: Math.max(1, this.currentViewportHeight) },
    };

    this.noteMaterial = new THREE.ShaderMaterial({
      vertexShader: NOTE_RECT_VERTEX,
      fragmentShader: NOTE_RECT_FRAGMENT,
      uniforms: this.noteUniforms,
      transparent: true,
      depthWrite: true,
    });
    this.noteMesh = new THREE.InstancedMesh(noteGeo, this.noteMaterial, MAX_FALLING_NOTES);
    this.noteMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.noteMesh.setColorAt(0, new THREE.Color('#ffffff'));
    this.noteMesh.count = 0;
    this.noteMesh.frustumCulled = false;
    this.scene.add(this.noteMesh);
  }

  private buildEffectsMeshes(): void {
    const ptGeo = new THREE.SphereGeometry(0.5, 6, 6);
    const ptMat = new THREE.MeshBasicMaterial({
      color: '#ffffff',
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.particleMesh = new THREE.InstancedMesh(ptGeo, ptMat, MAX_PARTICLES);
    this.particleMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.particleMesh.count = 0;
    this.particleMesh.frustumCulled = false;
    this.scene.add(this.particleMesh);

    const pillarGeo = new THREE.CylinderGeometry(0.11, 0.16, 1, 8, 1, true);
    const pillarMat = new THREE.MeshBasicMaterial({
      color: '#ffffff',
      transparent: true,
      opacity: 0.26,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.pillarMesh = new THREE.InstancedMesh(pillarGeo, pillarMat, MAX_PILLARS);
    this.pillarMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.pillarMesh.count = 0;
    this.pillarMesh.frustumCulled = false;
    this.scene.add(this.pillarMesh);

    const rippleGeo = new THREE.RingGeometry(0.68, 0.85, 28);
    const rippleMat = new THREE.MeshBasicMaterial({
      color: '#ffffff',
      transparent: true,
      opacity: 0.5,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.rippleMesh = new THREE.InstancedMesh(rippleGeo, rippleMat, MAX_RIPPLES);
    this.rippleMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.rippleMesh.count = 0;
    this.rippleMesh.frustumCulled = false;
    this.scene.add(this.rippleMesh);

    const lightningGeo = new THREE.BufferGeometry();
    lightningGeo.setAttribute('position', new THREE.BufferAttribute(this.lightningPositions, 3));
    const lightningMat = new THREE.LineBasicMaterial({
      color: '#22D3EE',
      transparent: true,
      opacity: 0.88,
      blending: THREE.AdditiveBlending,
    });
    this.lightningLines = new THREE.LineSegments(lightningGeo, lightningMat);
    this.lightningLines.frustumCulled = false;
    this.lightningLines.visible = false;
    this.scene.add(this.lightningLines);
  }

  setMidi(midi: ParsedMidi | null): void {
    this.midiIndex = buildMidiIndex(midi);
    buildNextSameKeyMap(this.midiIndex.notes, this.nextSameKeyByNote);
  }

  setLiveNoteMode(enabled: boolean): void {
    this.liveNoteMode = enabled;
    if (!enabled) {
      for (const b of this.liveBars) b.active = false;
      this.activeLiveBarByKey.fill(null);
      this.liveEventHead = 0;
      this.liveEventTail = 0;
      this.usingExplicitLiveEvents = false;
    }
  }

  /**
   * Queues an exact live MIDI note-on event so rapid staccato taps and
   * same-frame re-strikes never merge or drop between animation frames.
   */
  pushLiveNoteOn(midi: number, velocity: number): void {
    if (!this.liveNoteMode || midi < 21 || midi > 108) return;
    this.usingExplicitLiveEvents = true;
    const nextTail = (this.liveEventTail + 1) % this.liveEventCap;
    if (nextTail === this.liveEventHead) {
      this.liveEventHead = (this.liveEventHead + 1) % this.liveEventCap;
    }
    this.liveEventMidi[this.liveEventTail] = midi;
    this.liveEventVel[this.liveEventTail] = Math.max(0.02, Math.min(1, velocity));
    this.liveEventIsOn[this.liveEventTail] = 1;
    this.liveEventTail = nextTail;
  }

  /**
   * Queues an exact live MIDI note-off event to cleanly detach the rising note bar.
   */
  pushLiveNoteOff(midi: number): void {
    if (!this.liveNoteMode || midi < 21 || midi > 108) return;
    this.usingExplicitLiveEvents = true;
    const nextTail = (this.liveEventTail + 1) % this.liveEventCap;
    if (nextTail === this.liveEventHead) {
      this.liveEventHead = (this.liveEventHead + 1) % this.liveEventCap;
    }
    this.liveEventMidi[this.liveEventTail] = midi;
    this.liveEventVel[this.liveEventTail] = 0;
    this.liveEventIsOn[this.liveEventTail] = 0;
    this.liveEventTail = nextTail;
  }

  private allocateLiveBar(): LiveNoteBar {
    // Prefer an inactive slot first so currently rising or held bars are never prematurely evicted
    for (let step = 0; step < MAX_LIVE_BARS; step++) {
      const idx = (this.liveBarCursor + step) % MAX_LIVE_BARS;
      const cand = this.liveBars[idx]!;
      if (!cand.active) {
        this.liveBarCursor = (idx + 1) % MAX_LIVE_BARS;
        return cand;
      }
    }
    // Fall back to evicting the oldest already-released bar (skip currently held bars)
    for (let step = 0; step < MAX_LIVE_BARS; step++) {
      const idx = (this.liveBarCursor + step) % MAX_LIVE_BARS;
      const cand = this.liveBars[idx]!;
      if (cand.endTime !== null) {
        this.liveBarCursor = (idx + 1) % MAX_LIVE_BARS;
        return cand;
      }
    }
    const bar = this.liveBars[this.liveBarCursor]!;
    this.liveBarCursor = (this.liveBarCursor + 1) % MAX_LIVE_BARS;
    return bar;
  }

  private startLiveBar(keyIdx: number, velocity: number): void {
    const prevOpen = this.activeLiveBarByKey[keyIdx];
    if (prevOpen && prevOpen.endTime === null) {
      prevOpen.endTime = this.elapsedClock;
    }
    const bar = this.allocateLiveBar();
    bar.active = true;
    bar.midi = 21 + keyIdx;
    bar.startTime = this.elapsedClock;
    bar.endTime = null;
    bar.velocity = velocity;
    this.activeLiveBarByKey[keyIdx] = bar;
  }

  private stopLiveBar(keyIdx: number): void {
    const activeBar = this.activeLiveBarByKey[keyIdx];
    if (activeBar) {
      activeBar.endTime = this.elapsedClock;
      this.activeLiveBarByKey[keyIdx] = null;
    }
  }

  /**
   * Enables or clears 2D Practice Mode visual overrides (target key highlights,
   * correct/wrong user feedback, hit-note tinting, and non-practiced hand dimming).
   */
  setPracticeOverlay(overlay: PracticeOverlayState | null): void {
    this.practiceOverlay = overlay;
    if (this.noteMaterial) {
      const bgOpacity = Math.min(1, Math.max(0, this.config.notes.backgroundOpacity ?? 1));
      const needsAlpha =
        Boolean(overlay) || !isNoteMaterialOpaque(bgOpacity, this.config.notes.velocityOpacity);
      if (this.noteMaterial.transparent !== needsAlpha) {
        this.noteMaterial.transparent = needsAlpha;
        this.noteMaterial.needsUpdate = true;
      }
    }
  }

  setQuality(quality: QualityLevel): void {
    this.quality = quality;
    const preset = QUALITY_PRESETS[quality];
    this.renderer.setPixelRatio(
      this.fixedPixelRatio ??
        (typeof window !== 'undefined' ? Math.min(window.devicePixelRatio || 1, preset.dpr) : 1),
    );
    this.renderer.shadowMap.enabled = preset.shadows && this.config.lighting.enableShadows;
    this.stageFloor.visible = this.config.camera.projection !== '2d';
  }

  applySceneConfig(next: StudioSceneConfig): void {
    this.config = structuredClone(next);
    const is2D = next.camera.projection === '2d';
    const targetKeyCount: PianoKeyCount = next.piano.keyCount2D ?? 88;
    if (this.current2DKeyCount !== targetKeyCount || this.key2DEntries.length === 0) {
      this.build2DPiano(targetKeyCount);
    }

    this.pianoGroup.visible = !is2D;
    this.piano2DGroup.visible = is2D;
    if (this.controls) {
      this.controls.enabled = !is2D && !this.keyframePlaybackActive;
    }

    // Piano chassis & materials
    this.rebuildPianoChassis(next.piano.model);
    this.bodyMaterial.color.set(next.piano.bodyColor);
    this.bodyMaterial.roughness = next.piano.roughness;
    this.bodyMaterial.metalness = next.piano.metalness;
    if (next.piano.model === 'glass-futuristic') {
      this.bodyMaterial.transparent = true;
      this.bodyMaterial.opacity = 0.55;
    } else {
      this.bodyMaterial.transparent = false;
      this.bodyMaterial.opacity = 1;
    }

    const finish: PianoKeyFinish = next.piano.keyFinish ?? 'matte';
    const finishPreset = PIANO_KEY_FINISH_PRESETS[finish] ?? PIANO_KEY_FINISH_PRESETS.matte;
    const keyEnvMap = finishPreset.useEnvMap ? this.ensureKeyEnvMap() : null;

    this.baseWhiteColor.set(next.piano.whiteKeyColor);
    this.baseBlackColor.set(next.piano.blackKeyColor);

    for (const k of this.keyEntries) {
      k.material.color.copy(k.isBlack ? this.baseBlackColor : this.baseWhiteColor);
      k.isResting = false;
      k.material.roughness = k.isBlack
        ? finishPreset.blackRoughness
        : finishPreset.whiteRoughness;
      k.material.metalness = finishPreset.metalness;
      k.material.clearcoat = finishPreset.clearcoat;
      k.material.clearcoatRoughness = finishPreset.clearcoatRoughness;
      k.material.reflectivity = finishPreset.reflectivity;
      k.material.ior = finishPreset.ior;
      k.material.envMapIntensity = k.isBlack
        ? finishPreset.blackEnvIntensity
        : finishPreset.whiteEnvIntensity;
      if ((k.material.envMap === null) !== (keyEnvMap === null)) {
        k.material.envMap = keyEnvMap;
        k.material.needsUpdate = true;
      } else {
        k.material.envMap = keyEnvMap;
      }
    }
    for (const k2 of this.key2DEntries) {
      k2.material.color.copy(k2.isBlack ? this.baseBlackColor : this.baseWhiteColor);
      k2.isResting = true;
    }
    if (this.key2DHitLineMat) {
      this.key2DHitLineMat.color.set(next.piano.accentGlowColor);
    }
    this.update2DPianoScale();

    // Note rectangle appearance uniforms (colors, background, borders, glow)
    this.noteUniforms.uIs2D.value = is2D ? 1 : 0;
    this.noteUniforms.uBackgroundMode.value =
      (next.notes.backgroundMode ?? 'note') === 'custom' ? 1 : 0;
    this.noteUniforms.uBackgroundColor.value.set(next.notes.backgroundColor ?? '#121216');
    const bgOpacity = Math.min(1, Math.max(0, next.notes.backgroundOpacity ?? 1));
    this.noteUniforms.uBackgroundOpacity.value = bgOpacity;
    const isOpaqueNotes =
      !this.practiceOverlay && isNoteMaterialOpaque(bgOpacity, next.notes.velocityOpacity);
    if (this.noteMaterial.transparent === isOpaqueNotes) {
      this.noteMaterial.transparent = !isOpaqueNotes;
      this.noteMaterial.needsUpdate = true;
    }
    const keyRadii = resolveKeyBorderRadii(next.notes);
    this.noteUniforms.uBorderWidth.value = next.notes.borderWidth ?? 1.5;
    this.noteUniforms.uWhiteKeyBorderRadius.value = keyRadii.white;
    this.noteUniforms.uBlackKeyBorderRadius.value = keyRadii.black;
    this.noteUniforms.uBorderColorMode.value =
      (next.notes.borderColorMode ?? 'custom') === 'custom' ? 1 : 0;
    this.noteUniforms.uBorderColor.value.set(next.notes.borderColor ?? '#FFFFFF');
    this.noteUniforms.uBorderOpacity.value = next.notes.borderOpacity ?? 0.35;
    this.noteUniforms.uGlowIntensity.value = next.notes.glowIntensity ?? 1.0;

    // Camera
    this.applyingConfig = true;
    const active3DCam =
      next.camera.projection === 'orthographic' ? this.orthoCamera : this.perspectiveCamera;
    const cameraPoseChanged =
      !vec3TupleClose(next.camera.position, active3DCam.position) ||
      (this.controls ? !vec3TupleClose(next.camera.target, this.controls.target) : false);

    this.perspectiveCamera.fov = next.camera.fov;
    if (cameraPoseChanged) {
      this.perspectiveCamera.position.set(...next.camera.position);
      this.perspectiveCamera.lookAt(...next.camera.target);
    }
    this.perspectiveCamera.updateProjectionMatrix();

    if (cameraPoseChanged) {
      this.orthoCamera.position.set(...next.camera.position);
      this.orthoCamera.lookAt(...next.camera.target);
    }
    this.orthoCamera.zoom = Math.max(0.4, next.camera.orthoZoom / 36);
    this.orthoCamera.updateProjectionMatrix();

    if (this.controls) {
      if (cameraPoseChanged) {
        this.controls.target.set(...next.camera.target);
      }
      this.controls.autoRotate = next.camera.autoOrbit;
      this.controls.autoRotateSpeed = next.camera.autoOrbitSpeed * 2;
      if (cameraPoseChanged) {
        this.controls.update();
      }
    }
    this.applyingConfig = false;

    // Lighting & Fog
    this.ambientLight.intensity = next.lighting.ambientIntensity;
    this.keyLight.intensity = next.lighting.keyLightIntensity;
    this.keyLight.color.set(next.lighting.keyLightColor);
    this.keyLight.castShadow = next.lighting.enableShadows && QUALITY_PRESETS[this.quality].shadows;
    this.rimLight.intensity = next.lighting.rimLightIntensity;
    this.rimLight.color.set(next.lighting.rimLightColor);

    if (next.lighting.fogEnabled && next.lighting.fogDensity > 0) {
      this.scene.fog = new THREE.FogExp2(next.lighting.fogColor, next.lighting.fogDensity);
    } else {
      this.scene.fog = null;
    }

    // Environment & Sky
    const env = next.environment;
    this.skyUniforms.uBaseColor.value.set(env.backgroundColor);
    this.skyUniforms.uAccentA.value.set(env.accentColor);
    this.skyUniforms.uAccentB.value.set(env.secondaryAccentColor);
    this.skyUniforms.uStarDensity.value = env.starDensity;
    this.skyUniforms.uAuroraSpeed.value = env.auroraSpeed;

    const modeMap: Record<StudioSceneConfig['environment']['type'], number> = {
      'minimal-dark': 0,
      'custom-color': 0,
      'custom-image': 0,
      aurora: 1,
      cosmic: 2,
      geometric: 3,
      atmospheric: 4,
    };
    this.skyUniforms.uMode.value = modeMap[env.type] ?? 1;
    this.skyMesh.visible = !is2D;
    this.bg2DMesh.visible = is2D;
    this.gridHelper.visible = !is2D && (env.type === 'geometric' || next.notes.showBeatGrid);
    this.stageFloor.visible = !is2D;

    const floorMat = this.stageFloor.material as THREE.MeshStandardMaterial;
    floorMat.opacity = env.floorOpacity;
    floorMat.metalness = env.stageFloorReflective ? 0.72 : 0.15;

    // 2D falling-notes background customization
    this.bg2DUniforms.uBgColor.value.set(env.background2DColor ?? '#000000');
    this.bg2DUniforms.uBgOpacity.value = Math.min(1, Math.max(0, env.background2DOpacity ?? 1));
    this.bg2DUniforms.uImageOpacity.value = Math.min(
      1,
      Math.max(0, env.background2DImageOpacity ?? 1),
    );
    this.bg2DUniforms.uFitMode.value = resolve2DBackgroundFitCode(env.background2DImageFit);

    const next2DImg = env.background2DImageUrl ?? null;
    if (!next2DImg) {
      if (this.last2DBgImageUrl !== null) {
        this.bg2DLoadToken += 1;
        this.last2DBgImageUrl = null;
        this.pendingBg2DLoad = null;
        this.bg2DUniforms.uHasImage.value = 0;
        this.bg2DUniforms.uImageTex.value = this.bg2DDummyTex;
        this.bg2DTexture?.dispose();
        this.bg2DTexture = null;
      }
    } else if (next2DImg !== this.last2DBgImageUrl) {
      this.last2DBgImageUrl = next2DImg;
      const loadToken = ++this.bg2DLoadToken;
      this.pendingBg2DLoad = new Promise<void>((resolveLoad) => {
        new THREE.TextureLoader().load(
          next2DImg,
          (tex) => {
            if (loadToken !== this.bg2DLoadToken) {
              tex.dispose();
              resolveLoad();
              return;
            }
            tex.colorSpace = THREE.SRGBColorSpace;
            tex.wrapS = THREE.ClampToEdgeWrapping;
            tex.wrapT = THREE.ClampToEdgeWrapping;
            tex.minFilter = THREE.LinearFilter;
            tex.magFilter = THREE.LinearFilter;
            tex.generateMipmaps = false;
            tex.needsUpdate = true;
            const img = tex.image as { width?: number; height?: number } | undefined;
            const texAspect =
              img && img.width && img.height ? img.width / Math.max(1, img.height) : 1;
            this.bg2DTexture?.dispose();
            this.bg2DTexture = tex;
            this.bg2DUniforms.uTexAspect.value = texAspect;
            this.bg2DUniforms.uImageTex.value = tex;
            this.bg2DUniforms.uHasImage.value = 1;
            resolveLoad();
          },
          undefined,
          () => {
            if (loadToken === this.bg2DLoadToken) {
              this.bg2DUniforms.uHasImage.value = 0;
              this.bg2DUniforms.uImageTex.value = this.bg2DDummyTex;
            }
            resolveLoad();
          },
        );
      });
    }

    if (!is2D && env.type === 'custom-image' && env.customImageUrl && env.customImageUrl !== this.lastCustomBgUrl) {
      this.lastCustomBgUrl = env.customImageUrl;
      new THREE.TextureLoader().load(env.customImageUrl, (tex) => {
        this.customBgTexture?.dispose();
        this.customBgTexture = tex;
        this.scene.background = tex;
      });
    } else if (is2D || env.type !== 'custom-image') {
      this.scene.background = null;
    } else if (!is2D && env.type === 'custom-image' && this.customBgTexture) {
      this.scene.background = this.customBgTexture;
    }
  }

  async waitForAssets(): Promise<void> {
    if (this.pendingBg2DLoad) {
      await this.pendingBg2DLoad;
    }
  }

  /**
   * Returns the active 3D camera pose directly from the live Three.js camera & OrbitControls.
   */
  getLiveCameraPose(): CameraPose {
    const activeCam =
      this.config.camera.projection === 'orthographic' ? this.orthoCamera : this.perspectiveCamera;
    const targetVec = this.controls?.target;
    return {
      position: [
        roundPoseCoord(activeCam.position.x),
        roundPoseCoord(activeCam.position.y),
        roundPoseCoord(activeCam.position.z),
      ],
      target: targetVec
        ? [
            roundPoseCoord(targetVec.x),
            roundPoseCoord(targetVec.y),
            roundPoseCoord(targetVec.z),
          ]
        : [...this.config.camera.target],
      fov: roundPoseCoord(this.perspectiveCamera.fov),
    };
  }

  /**
   * Toggles whether keyframe evaluation owns the 3D camera instead of OrbitControls.
   */
  setKeyframeCameraDriving(driving: boolean): void {
    this.keyframeCameraDriving = driving;
  }

  /**
   * Locks OrbitControls during active camera-keyframe playback so wheel/drag cannot cancel playback.
   */
  setKeyframePlaybackActive(active: boolean): void {
    this.keyframePlaybackActive = active;
    if (active) {
      this.userInteracting = false;
      this.pendingCameraCommit = false;
    }
    if (this.controls) {
      const is2D = this.config.camera.projection === '2d';
      this.controls.enabled = !is2D && !active;
    }
  }

  /**
   * Lightweight per-frame keyframe application without rebuilding meshes or reloading textures.
   */
  applyKeyframeOverrides(resolved: StudioSceneConfig, driveCamera = true): void {
    if (driveCamera) {
      if (!this.keyframeCameraDriving && this.controls) {
        const prevDamping = this.controls.enableDamping;
        this.controls.enableDamping = false;
        this.controls.update();
        this.controls.enableDamping = prevDamping;
      }
      this.keyframeCameraDriving = true;
      this.pendingCameraCommit = false;
      this.config.camera.position = [...resolved.camera.position];
      this.config.camera.target = [...resolved.camera.target];
      this.config.camera.fov = resolved.camera.fov;

      this.applyingConfig = true;
      this.perspectiveCamera.fov = resolved.camera.fov;
      this.perspectiveCamera.position.set(...resolved.camera.position);
      this.perspectiveCamera.lookAt(...resolved.camera.target);
      this.perspectiveCamera.updateProjectionMatrix();

      this.orthoCamera.position.set(...resolved.camera.position);
      this.orthoCamera.lookAt(...resolved.camera.target);
      this.orthoCamera.updateProjectionMatrix();

      if (this.controls) {
        this.controls.target.set(...resolved.camera.target);
      }
      this.applyingConfig = false;
    }

    this.keyLight.intensity = resolved.lighting.keyLightIntensity;
    this.rimLight.intensity = resolved.lighting.rimLightIntensity;
    this.config.notes.fallSpeed = resolved.notes.fallSpeed;
    this.config.notes.glowIntensity = resolved.notes.glowIntensity;
    this.noteUniforms.uGlowIntensity.value = resolved.notes.glowIntensity ?? 1.0;

    if (this.config.piano.keyHeight2D !== resolved.piano.keyHeight2D) {
      this.config.piano.keyHeight2D = resolved.piano.keyHeight2D;
      this.update2DPianoScale();
    }

    this.bg2DUniforms.uBgOpacity.value = Math.min(
      1,
      Math.max(0, resolved.environment.background2DOpacity ?? 1),
    );
    this.bg2DUniforms.uImageOpacity.value = Math.min(
      1,
      Math.max(0, resolved.environment.background2DImageOpacity ?? 1),
    );
  }

  resize(width: number, height: number): void {
    const w = Math.max(1, width);
    const h = Math.max(1, height);
    const aspect = w / h;
    this.currentAspect = aspect;
    this.currentViewportHeight = h;
    this.noteUniforms.uViewportScale.value = Math.max(0.75, Math.min(3, h / 720));
    this.noteUniforms.uViewportHeight.value = h;
    this.renderer.setSize(w, h, false);

    this.perspectiveCamera.aspect = aspect;
    this.perspectiveCamera.updateProjectionMatrix();

    const frustum = 14;
    this.orthoCamera.left = -frustum * aspect;
    this.orthoCamera.right = frustum * aspect;
    this.orthoCamera.top = frustum;
    this.orthoCamera.bottom = -frustum;
    this.orthoCamera.updateProjectionMatrix();

    this.ortho2DCamera.left = -ORTHO_2D_HALF_H * aspect;
    this.ortho2DCamera.right = ORTHO_2D_HALF_H * aspect;
    this.ortho2DCamera.top = ORTHO_2D_HALF_H;
    this.ortho2DCamera.bottom = -ORTHO_2D_HALF_H;
    this.ortho2DCamera.updateProjectionMatrix();
    this.update2DPianoScale();
  }

  resetEffects(): void {
    this.fxPool.reset();
    for (const r of this.ripples) r.active = false;
    for (const b of this.liveBars) b.active = false;
    this.activeLiveBarByKey.fill(null);
    this.liveEventHead = 0;
    this.liveEventTail = 0;
    this.activeKeyVelocities.fill(0);
    this.prevKeyVelocities.fill(0);
    this.activeKeyHands.fill(0);
  }

  private resolveNoteColor(note: MidiNote, out: THREE.Color): void {
    const { notes: noteCfg } = this.config;
    if (noteCfg.colorMode === 'solid') {
      const keyIsBlack = PIANO_KEY_BY_MIDI.get(note.midi)?.isBlack ?? isBlackKey(note.midi);
      out.set(resolveSolidNoteColor(noteCfg, keyIsBlack));
      return;
    }
    if (noteCfg.colorMode === 'hand') {
      out.set(note.hand === 'left' ? noteCfg.leftHandColor : noteCfg.rightHandColor);
      return;
    }
    if (noteCfg.colorMode === 'pitch-gradient') {
      const t = (note.midi - 21) / 87;
      out.set(noteCfg.leftHandColor).lerp(this.tempColorB.set(noteCfg.rightHandColor), t);
      return;
    }
    if (noteCfg.colorMode === 'aurora') {
      const t = 0.5 + 0.5 * Math.sin(note.midi * 0.25 + note.time * 0.5);
      out.set(this.config.environment.accentColor).lerp(
        this.tempColorB.set(this.config.environment.secondaryAccentColor),
        t,
      );
      return;
    }
    const track = this.midiIndex.trackByIndex.get(note.trackIndex);
    out.set(track?.color ?? '#8B5CF6');
  }

  private emitNoteRectInstance(
    instanceIdx: number,
    keyGeo: PianoKeyGeometry,
    bottomY: number,
    topY: number,
    hitY: number,
    velocity: number,
    is2D: boolean,
    xScale2D: number,
    opacityScale = 1,
  ): boolean {
    const { notes: noteCfg } = this.config;
    const velWidthScale = noteCfg.velocityWidth ? 0.72 + velocity * 0.45 : 1;
    const rawWidth = keyGeo.width * xScale2D * noteCfg.noteThickness * velWidthScale * 0.92;
    const depth = is2D ? 0.06 : NOTE_3D_DEPTH;
    const zPos = is2D ? (keyGeo.isBlack ? 0.05 : 0.04) : resolve3DNoteZ(keyGeo.isBlack);

    let x: number;
    let w: number;
    let clampedBottomY: number;
    let visibleLen: number;
    let leftInset = 0;
    let rightInset = 0;
    let wingLift = 0;

    if (is2D) {
      clampedBottomY = Math.max(hitY, bottomY);
      visibleLen = topY - clampedBottomY;
      if (visibleLen <= 0.002) return false;
      x = keyGeo.x * xScale2D;
      w = rawWidth;
    } else {
      const placement = resolve3DNotePlacement(
        keyGeo,
        rawWidth,
        bottomY,
        topY,
        PIANO_KEY_BY_MIDI,
        BLACK_KEY_REST_TOP_Y,
        this.notePlacementScratch,
      );
      if (!placement.visible) return false;
      x = placement.x;
      w = placement.width;
      clampedBottomY = placement.bottomY;
      visibleLen = placement.topY - placement.bottomY;
      leftInset = placement.leftInset;
      rightInset = placement.rightInset;
      wingLift = placement.wingLift;
    }

    const centerY = clampedBottomY + visibleLen * 0.5;
    this.dummy.position.set(x, centerY, zPos);
    this.dummy.rotation.set(0, 0, 0);
    this.dummy.scale.set(w, visibleLen, depth);
    this.dummy.updateMatrix();
    this.noteMesh.setMatrixAt(instanceIdx, this.dummy.matrix);
    this.noteMesh.setColorAt(instanceIdx, this.tempColor);
    this.noteOpacityArray[instanceIdx] =
      resolveNoteInstanceOpacity(noteCfg.velocityOpacity, velocity) * opacityScale;
    const notchOffset = instanceIdx * 4;
    this.noteNotchArray[notchOffset] = leftInset;
    this.noteNotchArray[notchOffset + 1] = rightInset;
    this.noteNotchArray[notchOffset + 2] = wingLift;
    this.noteNotchArray[notchOffset + 3] = keyGeo.isBlack ? 1 : 0;
    return true;
  }

  /**
   * Advances graphics simulation by dt and renders a frame at exact songTime.
   * Uses direct Three.js object/buffer mutation for zero React overhead.
   */
  updateAndRender(
    songTime: number,
    dt: number,
    liveKeyVelocities?: Float32Array,
  ): void {
    this.elapsedClock += Math.max(0, dt);
    this.skyUniforms.uTime.value = this.elapsedClock;

    const { notes: noteCfg, piano: pianoCfg, effects } = this.config;
    const is2D = this.config.camera.projection === '2d';
    const layout2D = is2D ? getPianoLayoutForCount(pianoCfg.keyCount2D ?? 88) : null;
    const xScale2D = is2D
      ? (2 * ORTHO_2D_HALF_H * this.currentAspect) / Math.max(0.1, this.current2DTotalWidth)
      : 1;

    const fallSpeed = is2D ? noteCfg.fallSpeed * 0.72 : noteCfg.fallSpeed;
    const lookaheadSec = 18 / Math.max(1, fallSpeed);
    const keyTopY2D = is2D ? this.get2DKeyMetrics().topY : 0;
    const hitY = is2D ? keyTopY2D : NOTE_3D_WHITE_TIMING_HIT_Y;

    if (this.liveNoteMode) {
      this.visibleNotes.length = 0;
      this.activeKeyVelocities.fill(0);
      this.activeKeyHands.fill(0);
    } else {
      queryVisibleNotes(
        this.midiIndex,
        songTime,
        lookaheadSec,
        0.35,
        this.visibleNotes,
        this.activeKeyVelocities,
        this.activeKeyHands,
      );
    }

    if (liveKeyVelocities) {
      for (let i = 0; i < 88; i++) {
        if (liveKeyVelocities[i]! > this.activeKeyVelocities[i]!) {
          this.activeKeyVelocities[i] = liveKeyVelocities[i]!;
          this.activeKeyHands[i] = 21 + i < 60 ? 1 : 2;
        }
      }
    }

    // Track rising live note bars when in liveNoteMode (notes start at keys and travel to top)
    if (this.liveNoteMode) {
      if (this.usingExplicitLiveEvents) {
        while (this.liveEventHead !== this.liveEventTail) {
          const midi = this.liveEventMidi[this.liveEventHead]!;
          const vel = this.liveEventVel[this.liveEventHead]!;
          const isOn = this.liveEventIsOn[this.liveEventHead]! === 1;
          this.liveEventHead = (this.liveEventHead + 1) % this.liveEventCap;
          const keyIdx = midi - 21;
          if (keyIdx < 0 || keyIdx >= 88) continue;
          if (isOn) {
            this.startLiveBar(keyIdx, vel);
          } else {
            this.stopLiveBar(keyIdx);
          }
        }
      } else {
        for (let i = 0; i < 88; i++) {
          const vel = this.activeKeyVelocities[i]!;
          const prevVel = this.prevKeyVelocities[i]!;
          if (vel > 0.01 && prevVel <= 0.01) {
            this.startLiveBar(i, vel);
          } else if (vel <= 0.01 && prevVel > 0.01) {
            this.stopLiveBar(i);
          }
        }
      }
    }

    // 1. Update Falling Notes (Studio) or Upward-Rising Notes (Live) as simple customizable rectangles
    const minNoteGap = is2D ? NOTE_CONSECUTIVE_MIN_GAP_2D : NOTE_CONSECUTIVE_MIN_GAP_3D;
    let renderedNotes = 0;
    this.noteLayoutPool.reset();

    if (this.liveNoteMode) {
      const maxTopY = is2D ? ORTHO_2D_HALF_H + 1.5 : 16.5;
      for (let i = 0; i < MAX_LIVE_BARS; i++) {
        const bar = this.liveBars[i]!;
        if (!bar.active) continue;

        const keyGeo = is2D
          ? layout2D!.keyByMidi.get(bar.midi)
          : PIANO_KEY_BY_MIDI.get(bar.midi);
        if (!keyGeo) continue;

        const barHitY = is2D
          ? keyTopY2D
          : keyGeo.isBlack
            ? NOTE_3D_BLACK_TIMING_HIT_Y
            : NOTE_3D_WHITE_TIMING_HIT_Y;

        let bottomY: number;
        let noteLen: number;
        if (bar.endTime === null) {
          bottomY = barHitY;
          noteLen = Math.max(0.12, (this.elapsedClock - bar.startTime) * fallSpeed);
        } else {
          noteLen = Math.max(0.12, (bar.endTime - bar.startTime) * fallSpeed);
          bottomY = barHitY + (this.elapsedClock - bar.endTime) * fallSpeed;
        }

        if (bottomY > maxTopY) {
          bar.active = false;
          continue;
        }

        this.noteLayoutPool.pushUnordered(i, bar.midi, bottomY, bottomY + noteLen, barHitY);
      }

      this.noteLayoutPool.resolveUnordered(hitY, minNoteGap);

      for (let i = 0; i < this.noteLayoutPool.count && renderedNotes < MAX_FALLING_NOTES; i++) {
        const rect = this.noteLayoutPool.items[i]!;
        if (!rect.active) continue;
        const bar = this.liveBars[rect.sourceIndex]!;
        const keyGeo = is2D
          ? layout2D!.keyByMidi.get(bar.midi)
          : PIANO_KEY_BY_MIDI.get(bar.midi);
        if (!keyGeo) continue;

        if (noteCfg.colorMode === 'solid') {
          this.tempColor.set(resolveSolidNoteColor(noteCfg, keyGeo.isBlack));
        } else if (noteCfg.colorMode === 'hand') {
          this.tempColor.set(bar.midi < 60 ? noteCfg.leftHandColor : noteCfg.rightHandColor);
        } else if (noteCfg.colorMode === 'aurora') {
          const t = 0.5 + 0.5 * Math.sin(bar.midi * 0.25 + bar.startTime * 0.5);
          this.tempColor
            .set(this.config.environment.accentColor)
            .lerp(this.tempColorB.set(this.config.environment.secondaryAccentColor), t);
        } else {
          const t = (bar.midi - 21) / 87;
          this.tempColor.set(noteCfg.leftHandColor).lerp(
            this.tempColorB.set(noteCfg.rightHandColor),
            t,
          );
        }

        if (
          this.emitNoteRectInstance(
            renderedNotes,
            keyGeo,
            rect.bottomY,
            rect.topY,
            hitY,
            bar.velocity,
            is2D,
            xScale2D,
          )
        ) {
          renderedNotes += 1;
        }
      }
    } else {
      const noteCount = this.visibleNotes.length;
      for (let i = 0; i < noteCount; i++) {
        const n = this.visibleNotes[i]!;
        const keyGeo = is2D
          ? layout2D!.keyByMidi.get(n.midi)
          : PIANO_KEY_BY_MIDI.get(n.midi);
        if (!keyGeo) continue;

        const keyHitY = is2D
          ? keyTopY2D
          : keyGeo.isBlack
            ? NOTE_3D_BLACK_TIMING_HIT_Y
            : NOTE_3D_WHITE_TIMING_HIT_Y;
        const noteLen = Math.max(0.14, n.duration * fallSpeed * noteCfg.noteLengthScale);
        const bottomY = keyHitY + (n.time - songTime) * fallSpeed;
        const topY = resolveStudioFallingNoteTopY(
          n,
          bottomY,
          noteLen,
          fallSpeed,
          minNoteGap,
          this.nextSameKeyByNote,
          NOTE_COALESCE_THRESHOLD,
        );
        if (topY <= keyHitY) continue;

        const prevBottomY = this.noteLayoutPool.peekLastBottomY(n.midi);
        const gapFromPrev =
          prevBottomY !== null
            ? computeConsecutiveNoteGap(bottomY - prevBottomY, minNoteGap)
            : minNoteGap;

        this.noteLayoutPool.pushOrdered(
          i,
          n.midi,
          bottomY,
          topY,
          keyHitY,
          gapFromPrev,
          NOTE_COALESCE_THRESHOLD,
        );
      }

      const practiceOverlay = is2D ? this.practiceOverlay : null;
      const waitPulse = practiceOverlay ? 0.5 + 0.5 * Math.sin(this.elapsedClock * 6.5) : 0;

      for (let i = 0; i < this.noteLayoutPool.count && renderedNotes < MAX_FALLING_NOTES; i++) {
        const rect = this.noteLayoutPool.items[i]!;
        if (!rect.active) continue;
        const n = this.visibleNotes[rect.sourceIndex]!;
        const keyGeo = is2D
          ? layout2D!.keyByMidi.get(n.midi)
          : PIANO_KEY_BY_MIDI.get(n.midi);
        if (!keyGeo) continue;

        this.resolveNoteColor(n, this.tempColor);
        let noteOpacityScale = 1;

        if (practiceOverlay) {
          const track = this.midiIndex.trackByIndex.get(n.trackIndex);
          const noteHand = resolvePracticeNoteHand(n, track);
          const isNonPracticedHand =
            practiceOverlay.practiceHand &&
            practiceOverlay.practiceHand !== 'both' &&
            noteHand !== practiceOverlay.practiceHand;

          if (isNonPracticedHand) {
            noteOpacityScale = 0.28;
          } else if (practiceOverlay.waitingNoteIds?.has(n.id)) {
            this.tempColor.lerp(this.practiceWhiteColor, 0.22 + waitPulse * 0.22);
          } else if (practiceOverlay.hitNoteIds?.has(n.id)) {
            this.tempColor.lerp(this.practiceCorrectColor, 0.65);
          }
        }

        if (
          this.emitNoteRectInstance(
            renderedNotes,
            keyGeo,
            rect.bottomY,
            rect.topY,
            hitY,
            n.velocity,
            is2D,
            xScale2D,
            noteOpacityScale,
          )
        ) {
          renderedNotes += 1;
        }
      }
    }

    this.noteMesh.count = renderedNotes;
    if (renderedNotes > 0) {
      this.noteMesh.instanceMatrix.clearUpdateRanges();
      this.noteMesh.instanceMatrix.addUpdateRange(0, renderedNotes * 16);
      this.noteMesh.instanceMatrix.needsUpdate = true;
      if (this.noteMesh.instanceColor) {
        this.noteMesh.instanceColor.clearUpdateRanges();
        this.noteMesh.instanceColor.addUpdateRange(0, renderedNotes * 3);
        this.noteMesh.instanceColor.needsUpdate = true;
      }
      this.noteOpacityAttr.clearUpdateRanges();
      this.noteOpacityAttr.addUpdateRange(0, renderedNotes);
      this.noteOpacityAttr.needsUpdate = true;
      this.noteNotchAttr.clearUpdateRanges();
      this.noteNotchAttr.addUpdateRange(0, renderedNotes * 4);
      this.noteNotchAttr.needsUpdate = true;
    }

    // 2. Animate Keys (3D or 2D) + Spawn Triggered Effects on Note Onset
    const qualityMult = QUALITY_PRESETS[this.quality].particleMultiplier;
    const hasLightning = effects.find((e) => e.enabled && e.effectId === 'lightning');
    const hasPillars = effects.find((e) => e.enabled && e.effectId === 'musical-light-pulses');
    const hasRipples = effects.find(
      (e) => e.enabled && (e.effectId === 'water-ripples' || e.effectId === 'energy-waves'),
    );
    const hasParticleFx = effects.some(
      (fx) =>
        fx.enabled &&
        (fx.effectId === 'aurora-particles' ||
          fx.effectId === 'galaxy-particles' ||
          fx.effectId === 'fire' ||
          fx.effectId === 'dust-sparkles' ||
          fx.effectId === 'crystal-glass'),
    );

    let pillarCount = 0;
    let lightningSegCount = 0;

    if (is2D) {
      const practiceOverlay = this.practiceOverlay;
      const highlight2D = pianoCfg.keyPressGlow2D ?? true;
      const waitPulse = practiceOverlay ? 0.5 + 0.5 * Math.sin(this.elapsedClock * 6.5) : 0;

      if (this.key2DHitLineMat && practiceOverlay) {
        if (practiceOverlay.isWaitingForInput) {
          this.key2DHitLineMat.color
            .copy(this.practiceWaitingHitLineColor)
            .lerp(this.practiceWhiteColor, waitPulse * 0.25);
          this.key2DHitLineMat.opacity = 0.7 + waitPulse * 0.25;
        } else {
          this.key2DHitLineMat.color.set(pianoCfg.accentGlowColor);
          this.key2DHitLineMat.opacity = 0.55;
        }
      }

      for (let k = 0; k < this.key2DEntries.length; k++) {
        const entry2D = this.key2DEntries[k]!;
        const keyIdx = entry2D.midi - 21;
        const baseColorObj = entry2D.isBlack ? this.baseBlackColor : this.baseWhiteColor;

        if (practiceOverlay) {
          const pState = practiceOverlay.keyStates[keyIdx] ?? PRACTICE_KEY_NONE;
          if (pState === PRACTICE_KEY_WAITING_LEFT) {
            this.tempColor.set(noteCfg.leftHandColor);
            const blend = entry2D.isBlack ? 0.72 + waitPulse * 0.24 : 0.65 + waitPulse * 0.28;
            entry2D.material.color.copy(baseColorObj).lerp(this.tempColor, blend);
            entry2D.isResting = false;
            continue;
          }
          if (pState === PRACTICE_KEY_WAITING_RIGHT) {
            this.tempColor.set(noteCfg.rightHandColor);
            const blend = entry2D.isBlack ? 0.72 + waitPulse * 0.24 : 0.65 + waitPulse * 0.28;
            entry2D.material.color.copy(baseColorObj).lerp(this.tempColor, blend);
            entry2D.isResting = false;
            continue;
          }
          if (pState === PRACTICE_KEY_CORRECT) {
            entry2D.material.color.copy(baseColorObj).lerp(this.practiceCorrectColor, 0.92);
            entry2D.isResting = false;
            continue;
          }
          if (pState === PRACTICE_KEY_WRONG) {
            entry2D.material.color.copy(baseColorObj).lerp(this.practiceWrongColor, 0.94);
            entry2D.isResting = false;
            continue;
          }
          if (pState === PRACTICE_KEY_USER_FREE) {
            entry2D.material.color.copy(baseColorObj).lerp(this.practiceUserFreeColor, 0.84);
            entry2D.isResting = false;
            continue;
          }
          if (practiceOverlay.overrideKeyHighlights) {
            if (!entry2D.isResting) {
              entry2D.material.color.copy(baseColorObj);
              entry2D.isResting = true;
            }
            continue;
          }
        }

        const vel = this.activeKeyVelocities[keyIdx] ?? 0;
        if (vel > 0.01 && highlight2D) {
          const hand = this.activeKeyHands[keyIdx] === 1 ? 'left' : 'right';
          const activeCol = resolvePressedKeyColor(
            pianoCfg,
            hand,
            noteCfg.leftHandColor,
            noteCfg,
            entry2D.isBlack,
          );
          const pressedOpacity = resolvePressedKeyOpacity(pianoCfg, hand, entry2D.isBlack);
          entry2D.material.color
            .copy(baseColorObj)
            .lerp(this.tempColor.set(activeCol), pressedOpacity);
          entry2D.isResting = false;
        } else if (!entry2D.isResting) {
          entry2D.material.color.copy(baseColorObj);
          entry2D.isResting = true;
        }
      }
    }

    for (let i = 0; i < 88; i++) {
      const entry = this.keyEntries[i]!;
      const vel = this.activeKeyVelocities[i]!;
      const prevVel = this.prevKeyVelocities[i]!;

      if (!is2D) {
        if (vel > 0.01 || entry.currentPress > 0.001 || !entry.isResting) {
          const targetPress = vel > 0.01 ? 1 : 0;
          entry.currentPress += (targetPress - entry.currentPress) * Math.min(1, dt * 26 + 0.15);
          if (targetPress === 0 && entry.currentPress < 0.002) {
            entry.currentPress = 0;
          }
          entry.mesh.rotation.x = computeKeyPressAngle(
            entry.isBlack,
            pianoCfg.keyTravelDepth,
            entry.currentPress,
          );

          if (vel > 0.01) {
            entry.lastHand = this.activeKeyHands[i] === 1 ? 'left' : 'right';
          }

          const baseColorObj = entry.isBlack ? this.baseBlackColor : this.baseWhiteColor;
          if (pianoCfg.keyPressGlow && entry.currentPress > 0.05) {
            const activeCol = resolvePressedKeyColor(
              pianoCfg,
              entry.lastHand,
              noteCfg.leftHandColor,
              noteCfg,
              entry.isBlack,
            );
            const pressedOpacity = resolvePressedKeyOpacity(
              pianoCfg,
              entry.lastHand,
              entry.isBlack,
            );
            entry.material.color
              .copy(baseColorObj)
              .lerp(this.tempColor.set(activeCol), entry.currentPress * pressedOpacity);
            entry.material.emissive.set(activeCol);
            entry.material.emissiveIntensity =
              entry.currentPress * pianoCfg.keyGlowIntensity * pressedOpacity;
            entry.isResting = false;
          } else {
            entry.material.color.copy(baseColorObj);
            entry.material.emissiveIntensity = 0;
            entry.isResting = entry.currentPress === 0;
          }
        }
      }

      const keyGeo = is2D ? layout2D!.keyByMidi.get(21 + i) : PIANO_88_KEYS[i]!;
      if (!keyGeo) {
        this.prevKeyVelocities[i] = vel;
        continue;
      }

      const fxX = keyGeo.x * xScale2D;
      const fxY = is2D ? keyTopY2D : 0.28;
      const fxZ = is2D ? 0.12 : keyGeo.z;

      // Detect rising edge (note onset) to burst particles & ripples
      if (vel > 0.05 && prevVel <= 0.05) {
        if (hasParticleFx) {
          for (const fx of effects) {
            if (!fx.enabled) continue;
            if (
              fx.effectId === 'aurora-particles' ||
              fx.effectId === 'galaxy-particles' ||
              fx.effectId === 'fire' ||
              fx.effectId === 'dust-sparkles' ||
              fx.effectId === 'crystal-glass'
            ) {
              this.fxPool.spawnForKeyPress(fxX, fxY, fxZ, vel, fx, qualityMult);
            }
          }
        }
        if (hasRipples) {
          const rSlot = this.ripples[this.rippleCursor]!;
          this.rippleCursor = (this.rippleCursor + 1) % MAX_RIPPLES;
          rSlot.active = true;
          rSlot.x = fxX;
          rSlot.z = is2D ? keyTopY2D : keyGeo.z;
          rSlot.age = 0;
          rSlot.life = hasRipples.params.duration;
          rSlot.color.set(hasRipples.params.color);
        }
      }

      if (vel > 0.05 && hasPillars && pillarCount < MAX_PILLARS) {
        const pillarH = (is2D ? 1.8 + vel * 3.0 : 2.2 + vel * 4.5) * hasPillars.params.intensity;
        this.dummy.position.set(
          fxX,
          fxY + pillarH * 0.5,
          is2D ? 0.03 : resolve3DNoteZ(keyGeo.isBlack),
        );
        this.dummy.rotation.set(0, 0, 0);
        this.dummy.scale.set(
          hasPillars.params.size * (is2D ? 0.65 : 1),
          pillarH,
          hasPillars.params.size,
        );
        this.dummy.updateMatrix();
        this.pillarMesh.setMatrixAt(pillarCount, this.dummy.matrix);
        this.tempColor.set(hasPillars.params.color);
        this.pillarMesh.setColorAt(pillarCount, this.tempColor);
        pillarCount += 1;
      }

      if (vel > 0.05 && hasLightning && lightningSegCount < 88 * 3) {
        const base = lightningSegCount * 6;
        const j1 = Math.sin(this.elapsedClock * 40 + i) * 0.22;
        const j2 = Math.cos(this.elapsedClock * 35 + i * 2) * 0.22;
        this.lightningPositions[base] = fxX;
        this.lightningPositions[base + 1] = fxY;
        this.lightningPositions[base + 2] = fxZ;
        this.lightningPositions[base + 3] = fxX + j1;
        this.lightningPositions[base + 4] = fxY + 1.6 + vel * 2.0;
        this.lightningPositions[base + 5] = fxZ + (is2D ? 0 : j2);
        lightningSegCount += 1;
      }

      this.prevKeyVelocities[i] = vel;
    }

    this.pillarMesh.count = pillarCount;
    if (pillarCount > 0 || this.prevPillarCount > 0) {
      this.pillarMesh.instanceMatrix.needsUpdate = true;
      if (this.pillarMesh.instanceColor) this.pillarMesh.instanceColor.needsUpdate = true;
    }
    this.prevPillarCount = pillarCount;

    this.lightningLines.visible = Boolean(hasLightning && lightningSegCount > 0);
    if (this.lightningLines.visible) {
      this.lightningLines.geometry.setDrawRange(0, lightningSegCount * 2);
      const attr = this.lightningLines.geometry.getAttribute('position') as THREE.BufferAttribute;
      attr.needsUpdate = true;
    }

    // 3. Step Particle Pool & Update Particle InstancedMesh
    const activePoolCount = this.fxPool.step(dt);
    let activePts = 0;
    if (activePoolCount > 0) {
      for (let i = 0; i < this.fxPool.capacity; i++) {
        const pt = this.fxPool.pool[i]!;
        if (!pt.active) continue;
        const scale = pt.size * (0.4 + pt.alpha * 0.8);
        this.dummy.position.set(pt.x, pt.y, is2D ? 0.14 : pt.z);
        this.dummy.rotation.set(0, 0, 0);
        this.dummy.scale.setScalar(scale);
        this.dummy.updateMatrix();
        this.particleMesh.setMatrixAt(activePts, this.dummy.matrix);
        this.tempColor.setRGB(pt.r * pt.alpha * 1.4, pt.g * pt.alpha * 1.4, pt.b * pt.alpha * 1.4);
        this.particleMesh.setColorAt(activePts, this.tempColor);
        activePts += 1;
      }
    }
    this.particleMesh.count = activePts;
    if (activePts > 0 || this.prevParticleCount > 0) {
      this.particleMesh.instanceMatrix.needsUpdate = true;
      if (this.particleMesh.instanceColor) this.particleMesh.instanceColor.needsUpdate = true;
    }
    this.prevParticleCount = activePts;

    // 4. Step Ripples
    let activeRipples = 0;
    for (let i = 0; i < MAX_RIPPLES; i++) {
      const r = this.ripples[i]!;
      if (!r.active) continue;
      r.age += dt;
      if (r.age >= r.life) {
        r.active = false;
        continue;
      }
      const t = r.age / r.life;
      const rad = (is2D ? 0.18 : 0.25) + t * (is2D ? 1.6 : 2.8);
      if (is2D) {
        this.dummy.position.set(r.x, r.z, 0.09);
        this.dummy.rotation.set(0, 0, 0);
      } else {
        this.dummy.position.set(r.x, -0.14, r.z);
        this.dummy.rotation.set(-Math.PI / 2, 0, 0);
      }
      this.dummy.scale.setScalar(rad);
      this.dummy.updateMatrix();
      this.rippleMesh.setMatrixAt(activeRipples, this.dummy.matrix);
      this.tempColor.copy(r.color).multiplyScalar(1 - t);
      this.rippleMesh.setColorAt(activeRipples, this.tempColor);
      activeRipples += 1;
    }
    this.rippleMesh.count = activeRipples;
    if (activeRipples > 0 || this.prevRippleCount > 0) {
      this.rippleMesh.instanceMatrix.needsUpdate = true;
      if (this.rippleMesh.instanceColor) this.rippleMesh.instanceColor.needsUpdate = true;
    }
    this.prevRippleCount = activeRipples;

    if (this.controls && !is2D && !this.keyframeCameraDriving) {
      this.controls.update();
      if (!this.userInteracting && this.pendingCameraCommit) {
        const posDeltaSq = this.perspectiveCamera.position.distanceToSquared(this.lastControlsPos);
        const targetDeltaSq = this.controls.target.distanceToSquared(this.lastControlsTarget);
        if (posDeltaSq < 1e-6 && targetDeltaSq < 1e-6) {
          this.pendingCameraCommit = false;
          this.onCameraPoseChangeCb?.(this.getLiveCameraPose(), true);
        } else {
          this.lastControlsPos.copy(this.perspectiveCamera.position);
          this.lastControlsTarget.copy(this.controls.target);
          this.onCameraPoseChangeCb?.(this.getLiveCameraPose(), false);
        }
      }
    }

    const activeCamera =
      this.config.camera.projection === '2d'
        ? this.ortho2DCamera
        : this.config.camera.projection === 'orthographic'
          ? this.orthoCamera
          : this.perspectiveCamera;
    this.renderer.render(this.scene, activeCamera);
  }

  dispose(): void {
    const dom = this.renderer.domElement;
    if (typeof HTMLElement !== 'undefined' && dom instanceof HTMLElement) {
      dom.removeEventListener('webglcontextlost', this.handleContextLost);
      dom.removeEventListener('webglcontextrestored', this.handleContextRestored);
    }
    this.controls?.dispose();
    this.customBgTexture?.dispose();
    this.bg2DTexture?.dispose();
    this.bg2DDummyTex?.dispose();
    this.keyEnvRenderTarget?.dispose();
    this.scene.traverse((obj) => {
      if (obj instanceof THREE.Mesh || obj instanceof THREE.InstancedMesh || obj instanceof THREE.LineSegments) {
        obj.geometry.dispose();
        if (Array.isArray(obj.material)) {
          obj.material.forEach((m) => m.dispose());
        } else {
          obj.material.dispose();
        }
      }
    });
    this.renderer.dispose();
  }
}
