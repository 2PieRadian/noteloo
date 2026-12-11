import { EffectsSimulationPool } from '@noteloo/effects-engine';
import {
  buildMidiIndex,
  getPianoLayoutForCount,
  PIANO_88_KEYS,
  PIANO_KEY_BY_MIDI,
  PIANO_TOTAL_WIDTH,
  queryVisibleNotes,
  type FlattenedMidiIndex,
} from '@noteloo/midi-engine';
import {
  QUALITY_PRESETS,
  type CameraPresetId,
  type MidiNote,
  type ParsedMidi,
  type PianoKeyCount,
  type QualityLevel,
  type StudioSceneConfig,
} from '@noteloo/shared';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { NoteRectLayoutPool } from './noteLayout.js';
import {
  AURORA_SKY_FRAGMENT,
  AURORA_SKY_VERTEX,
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

interface Key2DMeshEntry {
  midi: number;
  isBlack: boolean;
  mesh: THREE.Mesh;
  material: THREE.MeshBasicMaterial;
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
  material: THREE.MeshStandardMaterial;
  restY: number;
  currentPress: number;
}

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

interface PerimeterPoint {
  qx: number;
  qy: number;
  ax: number;
  ay: number;
}

/**
 * Builds a parametric rounded-rectangle extruded prism BufferGeometry whose
 * corner radius is evaluated dynamically in the vertex shader without stretching
 * across arbitrary note widths or lengths.
 */
export function createRoundedNoteGeometry(cornerSegments = 8): THREE.BufferGeometry {
  const segs = Math.max(1, Math.floor(cornerSegments));
  const perim: PerimeterPoint[] = [];

  // Quadrant 0: top-right (+X, +Y), 0 -> pi/2
  for (let i = 0; i <= segs; i++) {
    const theta = (i / segs) * (Math.PI / 2);
    perim.push({ qx: 1, qy: 1, ax: Math.cos(theta), ay: Math.sin(theta) });
  }
  // Quadrant 1: top-left (-X, +Y), pi/2 -> 0
  for (let i = 0; i <= segs; i++) {
    const theta = ((segs - i) / segs) * (Math.PI / 2);
    perim.push({ qx: -1, qy: 1, ax: Math.cos(theta), ay: Math.sin(theta) });
  }
  // Quadrant 2: bottom-left (-X, -Y), 0 -> pi/2
  for (let i = 0; i <= segs; i++) {
    const theta = (i / segs) * (Math.PI / 2);
    perim.push({ qx: -1, qy: -1, ax: Math.cos(theta), ay: Math.sin(theta) });
  }
  // Quadrant 3: bottom-right (+X, -Y), pi/2 -> 0
  for (let i = 0; i <= segs; i++) {
    const theta = ((segs - i) / segs) * (Math.PI / 2);
    perim.push({ qx: 1, qy: -1, ax: Math.cos(theta), ay: Math.sin(theta) });
  }

  const m = perim.length;
  // Front cap (1 + m) + Back cap (1 + m) + Side walls (2 * m)
  const totalVerts = 2 + 4 * m;
  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  const uvs = new Float32Array(totalVerts * 2);
  const quadSigns = new Float32Array(totalVerts * 2);
  const arcDirs = new Float32Array(totalVerts * 2);
  const zSigns = new Float32Array(totalVerts);
  const faceKinds = new Float32Array(totalVerts);

  let v = 0;
  const pushVertex = (
    qx: number,
    qy: number,
    ax: number,
    ay: number,
    zSign: number,
    faceKind: number,
  ): number => {
    const idx = v++;
    const px = qx * ax * 0.5;
    const py = qy * ay * 0.5;
    const pz = zSign * 0.5;

    positions[idx * 3] = px;
    positions[idx * 3 + 1] = py;
    positions[idx * 3 + 2] = pz;

    if (faceKind > 0.5) {
      normals[idx * 3 + 2] = 1;
    } else if (faceKind < -0.5) {
      normals[idx * 3 + 2] = -1;
    } else {
      const nx = qx * ax;
      const ny = qy * ay;
      const nLen = Math.hypot(nx, ny) || 1;
      normals[idx * 3] = nx / nLen;
      normals[idx * 3 + 1] = ny / nLen;
    }

    uvs[idx * 2] = 0.5 + px;
    uvs[idx * 2 + 1] = 0.5 + py;
    quadSigns[idx * 2] = qx;
    quadSigns[idx * 2 + 1] = qy;
    arcDirs[idx * 2] = ax;
    arcDirs[idx * 2 + 1] = ay;
    zSigns[idx] = zSign;
    faceKinds[idx] = faceKind;
    return idx;
  };

  // Front cap vertices
  const frontCenter = pushVertex(0, 0, 0, 0, 1, 1);
  const frontStart = v;
  for (const pt of perim) {
    pushVertex(pt.qx, pt.qy, pt.ax, pt.ay, 1, 1);
  }

  // Back cap vertices
  const backCenter = pushVertex(0, 0, 0, 0, -1, -1);
  const backStart = v;
  for (const pt of perim) {
    pushVertex(pt.qx, pt.qy, pt.ax, pt.ay, -1, -1);
  }

  // Side wall front & back vertices
  const sideFrontStart = v;
  for (const pt of perim) {
    pushVertex(pt.qx, pt.qy, pt.ax, pt.ay, 1, 0);
  }
  const sideBackStart = v;
  for (const pt of perim) {
    pushVertex(pt.qx, pt.qy, pt.ax, pt.ay, -1, 0);
  }

  const indices: number[] = [];
  for (let i = 0; i < m; i++) {
    const next = (i + 1) % m;
    // Front cap (CCW from +Z)
    indices.push(frontCenter, frontStart + i, frontStart + next);
    // Back cap (CCW from -Z)
    indices.push(backCenter, backStart + next, backStart + i);
    // Side quad
    const sf0 = sideFrontStart + i;
    const sf1 = sideFrontStart + next;
    const sb0 = sideBackStart + i;
    const sb1 = sideBackStart + next;
    indices.push(sf0, sb0, sb1);
    indices.push(sf0, sb1, sf1);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setAttribute('aQuadSign', new THREE.BufferAttribute(quadSigns, 2));
  geo.setAttribute('aArcDir', new THREE.BufferAttribute(arcDirs, 2));
  geo.setAttribute('aZSign', new THREE.BufferAttribute(zSigns, 1));
  geo.setAttribute('aFaceKind', new THREE.BufferAttribute(faceKinds, 1));
  geo.setIndex(indices);
  return geo;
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

  // 2D flat piano group (keys only, no piano body)
  private piano2DGroup = new THREE.Group();
  private key2DEntries: Key2DMeshEntry[] = [];
  private key2DHitLine!: THREE.Mesh;
  private key2DHitLineMat!: THREE.MeshBasicMaterial;
  private current2DKeyCount: PianoKeyCount = 88;
  private current2DTotalWidth = PIANO_TOTAL_WIDTH;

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

  // Instanced falling notes (customizable simple rectangles, no trails)
  private noteMesh!: THREE.InstancedMesh;
  private noteMaterial!: THREE.ShaderMaterial;
  private noteUniforms!: {
    uIs2D: { value: number };
    uBackgroundMode: { value: number };
    uBackgroundColor: { value: THREE.Color };
    uBackgroundOpacity: { value: number };
    uBorderWidth: { value: number };
    uBorderRadius: { value: number };
    uBorderColorMode: { value: number };
    uBorderColor: { value: THREE.Color };
    uBorderOpacity: { value: number };
    uGlowIntensity: { value: number };
    uViewportScale: { value: number };
    uViewportHeight: { value: number };
  };
  private readonly noteOpacityArray = new Float32Array(MAX_FALLING_NOTES).fill(1);
  private noteOpacityAttr!: THREE.InstancedBufferAttribute;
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
  private readonly noteLayoutPool = new NoteRectLayoutPool(MAX_FALLING_NOTES);
  private readonly activeKeyVelocities = new Float32Array(88);
  private readonly prevKeyVelocities = new Float32Array(88);
  private readonly dummy = new THREE.Object3D();
  private readonly tempColor = new THREE.Color();
  private readonly tempColorB = new THREE.Color();
  private elapsedClock = 0;
  private lastBodyModel = '';
  private customBgTexture: THREE.Texture | null = null;
  private lastCustomBgUrl: string | null = null;
  private onContextLostCb?: () => void;
  private onContextRestoredCb?: () => void;

  constructor(
    canvasOrOptions:
      | HTMLCanvasElement
      | OffscreenCanvas
      | { canvas: HTMLCanvasElement | OffscreenCanvas; width: number; height: number },
    initialConfig: StudioSceneConfig,
    options?: {
      interactive?: boolean;
      preserveDrawingBuffer?: boolean;
      onContextLost?: () => void;
      onContextRestored?: () => void;
    },
  ) {
    this.config = structuredClone(initialConfig);
    this.onContextLostCb = options?.onContextLost;
    this.onContextRestoredCb = options?.onContextRestored;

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
      typeof window !== 'undefined'
        ? Math.min(window.devicePixelRatio || 1, QUALITY_PRESETS[this.quality].dpr)
        : 1,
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
      color: '#121216',
      roughness: 0.22,
      metalness: 0.45,
    });

    // Build 88 keys
    const whiteGeo = new THREE.BoxGeometry(0.24, 0.14, 1.48);
    const blackGeo = new THREE.BoxGeometry(0.145, 0.18, 0.94);

    for (const k of PIANO_88_KEYS) {
      const mat = new THREE.MeshStandardMaterial({
        color: k.isBlack ? '#18181B' : '#F4F4F5',
        roughness: k.isBlack ? 0.35 : 0.18,
        metalness: 0.1,
        emissive: new THREE.Color('#000000'),
        emissiveIntensity: 0,
      });
      const mesh = new THREE.Mesh(k.isBlack ? blackGeo : whiteGeo, mat);
      const restY = k.isBlack ? 0.11 : 0.03;
      mesh.position.set(k.x, restY, k.z);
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
      });
    }

    this.rebuildPianoChassis(this.config.piano.model);
    this.scene.add(this.pianoGroup);
  }

  private build2DPiano(keyCount: PianoKeyCount): void {
    // Dispose any prior 2D key meshes
    while (this.piano2DGroup.children.length > 0) {
      const child = this.piano2DGroup.children[0]!;
      this.piano2DGroup.remove(child);
      if (child instanceof THREE.Mesh) {
        child.geometry.dispose();
        if (Array.isArray(child.material)) {
          child.material.forEach((m) => m.dispose());
        } else {
          child.material.dispose();
        }
      }
    }
    this.key2DEntries = [];
    this.current2DKeyCount = keyCount;

    const layout = getPianoLayoutForCount(keyCount);
    this.current2DTotalWidth = layout.totalWidth;

    const whiteH = 1.0;
    const blackH = 0.62;
    const whiteY = 0.5;
    const blackY = 1.0 - blackH * 0.5;

    // Subtle dark separator backdrop behind white keys (no piano body)
    const backingMat = new THREE.MeshBasicMaterial({ color: '#09090B' });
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
      const w = k.isBlack ? k.width * 0.94 : k.width * 0.94;
      const h = k.isBlack ? blackH : whiteH;
      const y = k.isBlack ? blackY : whiteY;
      const z = k.isBlack ? 0.06 : 0.02;

      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
      mesh.position.set(k.x, y, z);
      this.piano2DGroup.add(mesh);

      this.key2DEntries.push({
        midi: k.midi,
        isBlack: k.isBlack,
        mesh,
        material: mat,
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

  private get2DKeyMetrics(): { bottomY: number; heightWorld: number; topY: number } {
    return compute2DKeyMetrics(this.config.piano.keyHeight2D ?? 1);
  }

  private update2DPianoScale(): void {
    const targetWorldWidth = 2 * ORTHO_2D_HALF_H * this.currentAspect;
    const { bottomY, heightWorld } = this.get2DKeyMetrics();
    this.piano2DGroup.position.y = bottomY;
    this.piano2DGroup.scale.x = targetWorldWidth / Math.max(0.1, this.current2DTotalWidth);
    this.piano2DGroup.scale.y = heightWorld;
    if (this.key2DHitLine) {
      this.key2DHitLine.scale.y = 1 / Math.max(0.1, heightWorld);
    }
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
    const keybed = new THREE.Mesh(new THREE.BoxGeometry(totalW, 0.26, 1.85), this.bodyMaterial);
    keybed.position.set(0, -0.11, -0.05);
    keybed.castShadow = true;
    keybed.receiveShadow = true;
    this.bodyMeshes.push(keybed);

    const leftCheek = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.34, 1.85), this.bodyMaterial);
    leftCheek.position.set(-totalW / 2 + 0.16, 0.04, -0.05);
    this.bodyMeshes.push(leftCheek);

    const rightCheek = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.34, 1.85), this.bodyMaterial);
    rightCheek.position.set(totalW / 2 - 0.16, 0.04, -0.05);
    this.bodyMeshes.push(rightCheek);

    const backRail = new THREE.Mesh(new THREE.BoxGeometry(totalW, 0.42, 0.32), this.bodyMaterial);
    backRail.position.set(0, 0.1, -0.88);
    this.bodyMeshes.push(backRail);

    if (model === 'concert-grand') {
      const grandCase = new THREE.Mesh(new THREE.BoxGeometry(totalW * 0.96, 0.55, 3.8), this.bodyMaterial);
      grandCase.position.set(0, 0.05, -2.85);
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

    this.noteUniforms = {
      uIs2D: { value: 0 },
      uBackgroundMode: { value: 0 },
      uBackgroundColor: { value: new THREE.Color('#121216') },
      uBackgroundOpacity: { value: 1 },
      uBorderWidth: { value: 1.5 },
      uBorderRadius: { value: 0 },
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
  }

  setLiveNoteMode(enabled: boolean): void {
    this.liveNoteMode = enabled;
    if (!enabled) {
      for (const b of this.liveBars) b.active = false;
      this.activeLiveBarByKey.fill(null);
    }
  }

  setQuality(quality: QualityLevel): void {
    this.quality = quality;
    const preset = QUALITY_PRESETS[quality];
    this.renderer.setPixelRatio(
      typeof window !== 'undefined' ? Math.min(window.devicePixelRatio || 1, preset.dpr) : 1,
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
      this.controls.enabled = !is2D;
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

    for (const k of this.keyEntries) {
      k.material.color.set(k.isBlack ? next.piano.blackKeyColor : next.piano.whiteKeyColor);
    }
    for (const k2 of this.key2DEntries) {
      k2.material.color.set(k2.isBlack ? next.piano.blackKeyColor : next.piano.whiteKeyColor);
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
    this.noteUniforms.uBackgroundOpacity.value = next.notes.backgroundOpacity ?? 1;
    this.noteUniforms.uBorderWidth.value = next.notes.borderWidth ?? 1.5;
    this.noteUniforms.uBorderRadius.value = next.notes.borderRadius ?? 0;
    this.noteUniforms.uBorderColorMode.value =
      (next.notes.borderColorMode ?? 'custom') === 'custom' ? 1 : 0;
    this.noteUniforms.uBorderColor.value.set(next.notes.borderColor ?? '#FFFFFF');
    this.noteUniforms.uBorderOpacity.value = next.notes.borderOpacity ?? 0.35;
    this.noteUniforms.uGlowIntensity.value = next.notes.glowIntensity ?? 1.0;

    // Camera
    this.perspectiveCamera.fov = next.camera.fov;
    this.perspectiveCamera.position.set(...next.camera.position);
    this.perspectiveCamera.lookAt(...next.camera.target);
    this.perspectiveCamera.updateProjectionMatrix();

    this.orthoCamera.position.set(...next.camera.position);
    this.orthoCamera.lookAt(...next.camera.target);
    this.orthoCamera.zoom = Math.max(0.4, next.camera.orthoZoom / 36);
    this.orthoCamera.updateProjectionMatrix();

    if (this.controls) {
      this.controls.target.set(...next.camera.target);
      this.controls.autoRotate = next.camera.autoOrbit;
      this.controls.autoRotateSpeed = next.camera.autoOrbitSpeed * 2;
      this.controls.update();
    }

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
    this.gridHelper.visible = !is2D && (env.type === 'geometric' || next.notes.showBeatGrid);
    this.stageFloor.visible = !is2D;

    const floorMat = this.stageFloor.material as THREE.MeshStandardMaterial;
    floorMat.opacity = env.floorOpacity;
    floorMat.metalness = env.stageFloorReflective ? 0.72 : 0.15;

    if (env.type === 'custom-image' && env.customImageUrl && env.customImageUrl !== this.lastCustomBgUrl) {
      this.lastCustomBgUrl = env.customImageUrl;
      new THREE.TextureLoader().load(env.customImageUrl, (tex) => {
        this.customBgTexture?.dispose();
        this.customBgTexture = tex;
        this.scene.background = tex;
      });
    } else if (env.type !== 'custom-image') {
      this.scene.background = null;
    }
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
    this.activeKeyVelocities.fill(0);
    this.prevKeyVelocities.fill(0);
  }

  private resolveNoteColor(note: MidiNote, out: THREE.Color): void {
    const { notes: noteCfg } = this.config;
    if (noteCfg.colorMode === 'solid') {
      out.set(noteCfg.solidColor ?? '#8B5CF6');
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
    keyX: number,
    keyWidth: number,
    keyZ: number,
    isBlack: boolean,
    bottomY: number,
    topY: number,
    hitY: number,
    velocity: number,
    is2D: boolean,
    xScale2D: number,
  ): boolean {
    const clampedBottomY = Math.max(hitY, bottomY);
    const visibleLen = topY - clampedBottomY;
    if (visibleLen <= 0.002) return false;

    const { notes: noteCfg } = this.config;
    const centerY = clampedBottomY + visibleLen * 0.5;
    const velWidthScale = noteCfg.velocityWidth ? 0.72 + velocity * 0.45 : 1;
    const x = keyX * xScale2D;
    const w = keyWidth * xScale2D * noteCfg.noteThickness * velWidthScale * 0.92;
    const depth = is2D ? 0.06 : 0.18;
    const zPos = is2D ? (isBlack ? 0.05 : 0.04) : keyZ - 0.15;

    this.dummy.position.set(x, centerY, zPos);
    this.dummy.rotation.set(0, 0, 0);
    this.dummy.scale.set(w, visibleLen, depth);
    this.dummy.updateMatrix();
    this.noteMesh.setMatrixAt(instanceIdx, this.dummy.matrix);
    this.noteMesh.setColorAt(instanceIdx, this.tempColor);
    this.noteOpacityArray[instanceIdx] = noteCfg.velocityOpacity ? 0.5 + velocity * 0.5 : 1.0;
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
    const hitY = is2D ? keyTopY2D : 0.32;

    if (this.liveNoteMode) {
      this.visibleNotes.length = 0;
      this.activeKeyVelocities.fill(0);
    } else {
      queryVisibleNotes(
        this.midiIndex,
        songTime,
        lookaheadSec,
        0.35,
        this.visibleNotes,
        this.activeKeyVelocities,
      );
    }

    if (liveKeyVelocities) {
      for (let i = 0; i < 88; i++) {
        if (liveKeyVelocities[i]! > this.activeKeyVelocities[i]!) {
          this.activeKeyVelocities[i] = liveKeyVelocities[i]!;
        }
      }
    }

    // Track rising live note bars when in liveNoteMode (notes start at keys and travel to top)
    if (this.liveNoteMode) {
      for (let i = 0; i < 88; i++) {
        const vel = this.activeKeyVelocities[i]!;
        const prevVel = this.prevKeyVelocities[i]!;
        if (vel > 0.01 && prevVel <= 0.01) {
          const bar = this.liveBars[this.liveBarCursor]!;
          this.liveBarCursor = (this.liveBarCursor + 1) % MAX_LIVE_BARS;
          bar.active = true;
          bar.midi = 21 + i;
          bar.startTime = this.elapsedClock;
          bar.endTime = null;
          bar.velocity = vel;
          this.activeLiveBarByKey[i] = bar;
        } else if (vel <= 0.01 && prevVel > 0.01) {
          const activeBar = this.activeLiveBarByKey[i];
          if (activeBar) {
            activeBar.endTime = this.elapsedClock;
            this.activeLiveBarByKey[i] = null;
          }
        }
      }
    }

    // 1. Update Falling Notes (Studio) or Upward-Rising Notes (Live) as simple customizable rectangles
    const minNoteGap = is2D ? 0.035 : 0.05;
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

        let bottomY: number;
        let noteLen: number;
        if (bar.endTime === null) {
          bottomY = hitY;
          noteLen = Math.max(0.12, (this.elapsedClock - bar.startTime) * fallSpeed);
        } else {
          noteLen = Math.max(0.12, (bar.endTime - bar.startTime) * fallSpeed);
          bottomY = hitY + (this.elapsedClock - bar.endTime) * fallSpeed;
        }

        if (bottomY > maxTopY) {
          bar.active = false;
          continue;
        }

        this.noteLayoutPool.pushUnordered(i, bar.midi, bottomY, bottomY + noteLen);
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
          this.tempColor.set(noteCfg.solidColor ?? '#8B5CF6');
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
            keyGeo.x,
            keyGeo.width,
            keyGeo.z,
            keyGeo.isBlack,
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

        const noteLen = Math.max(0.14, n.duration * fallSpeed * noteCfg.noteLengthScale);
        const bottomY = hitY + (n.time - songTime) * fallSpeed;
        const topY = bottomY + noteLen;
        if (topY <= hitY) continue;

        this.noteLayoutPool.pushOrdered(i, n.midi, bottomY, topY, hitY, minNoteGap);
      }

      for (let i = 0; i < this.noteLayoutPool.count && renderedNotes < MAX_FALLING_NOTES; i++) {
        const rect = this.noteLayoutPool.items[i]!;
        if (!rect.active) continue;
        const n = this.visibleNotes[rect.sourceIndex]!;
        const keyGeo = is2D
          ? layout2D!.keyByMidi.get(n.midi)
          : PIANO_KEY_BY_MIDI.get(n.midi);
        if (!keyGeo) continue;

        this.resolveNoteColor(n, this.tempColor);
        if (
          this.emitNoteRectInstance(
            renderedNotes,
            keyGeo.x,
            keyGeo.width,
            keyGeo.z,
            keyGeo.isBlack,
            rect.bottomY,
            rect.topY,
            hitY,
            n.velocity,
            is2D,
            xScale2D,
          )
        ) {
          renderedNotes += 1;
        }
      }
    }

    this.noteMesh.count = renderedNotes;
    this.noteMesh.instanceMatrix.needsUpdate = true;
    if (this.noteMesh.instanceColor) this.noteMesh.instanceColor.needsUpdate = true;
    this.noteOpacityAttr.needsUpdate = true;

    // 2. Animate Keys (3D or 2D) + Spawn Triggered Effects on Note Onset
    const qualityMult = QUALITY_PRESETS[this.quality].particleMultiplier;
    const hasLightning = effects.find((e) => e.enabled && e.effectId === 'lightning');
    const hasPillars = effects.find((e) => e.enabled && e.effectId === 'musical-light-pulses');
    const hasRipples = effects.find(
      (e) => e.enabled && (e.effectId === 'water-ripples' || e.effectId === 'energy-waves'),
    );

    let pillarCount = 0;
    let lightningSegCount = 0;

    if (is2D) {
      for (let k = 0; k < this.key2DEntries.length; k++) {
        const entry2D = this.key2DEntries[k]!;
        const vel = this.activeKeyVelocities[entry2D.midi - 21] ?? 0;
        const baseColor = entry2D.isBlack ? pianoCfg.blackKeyColor : pianoCfg.whiteKeyColor;
        if (vel > 0.01 && pianoCfg.keyPressGlow) {
          const activeCol = entry2D.midi < 60 ? noteCfg.leftHandColor : pianoCfg.accentGlowColor;
          entry2D.material.color.set(baseColor).lerp(this.tempColor.set(activeCol), 0.78);
        } else {
          entry2D.material.color.set(baseColor);
        }
      }
    }

    for (let i = 0; i < 88; i++) {
      const entry = this.keyEntries[i]!;
      const vel = this.activeKeyVelocities[i]!;
      const prevVel = this.prevKeyVelocities[i]!;

      if (!is2D) {
        const targetPress = vel > 0.01 ? 1 : 0;
        entry.currentPress += (targetPress - entry.currentPress) * Math.min(1, dt * 26 + 0.15);
        entry.mesh.position.y = entry.restY - entry.currentPress * pianoCfg.keyTravelDepth;
        entry.mesh.rotation.x = entry.currentPress * 0.045;

        if (pianoCfg.keyPressGlow && entry.currentPress > 0.05) {
          entry.material.emissive.set(pianoCfg.accentGlowColor);
          entry.material.emissiveIntensity = entry.currentPress * pianoCfg.keyGlowIntensity;
        } else {
          entry.material.emissiveIntensity = 0;
        }
      }

      const keyGeo = is2D ? layout2D!.keyByMidi.get(21 + i) : PIANO_88_KEYS[i]!;
      if (!keyGeo) {
        this.prevKeyVelocities[i] = vel;
        continue;
      }

      const fxX = keyGeo.x * xScale2D;
      const fxY = is2D ? keyTopY2D : 0.2;
      const fxZ = is2D ? 0.12 : keyGeo.z;

      // Detect rising edge (note onset) to burst particles & ripples
      if (vel > 0.05 && prevVel <= 0.05) {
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
        this.dummy.position.set(fxX, fxY + pillarH * 0.5, is2D ? 0.03 : keyGeo.z - 0.15);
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
    this.pillarMesh.instanceMatrix.needsUpdate = true;
    if (this.pillarMesh.instanceColor) this.pillarMesh.instanceColor.needsUpdate = true;

    this.lightningLines.visible = Boolean(hasLightning && lightningSegCount > 0);
    if (this.lightningLines.visible) {
      this.lightningLines.geometry.setDrawRange(0, lightningSegCount * 2);
      const attr = this.lightningLines.geometry.getAttribute('position') as THREE.BufferAttribute;
      attr.needsUpdate = true;
    }

    // 3. Step Particle Pool & Update Particle InstancedMesh
    this.fxPool.step(dt);
    let activePts = 0;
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
    this.particleMesh.count = activePts;
    this.particleMesh.instanceMatrix.needsUpdate = true;
    if (this.particleMesh.instanceColor) this.particleMesh.instanceColor.needsUpdate = true;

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
    this.rippleMesh.instanceMatrix.needsUpdate = true;
    if (this.rippleMesh.instanceColor) this.rippleMesh.instanceColor.needsUpdate = true;

    if (this.controls && !is2D) {
      this.controls.update();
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
