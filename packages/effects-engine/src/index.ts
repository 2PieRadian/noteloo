import {
  EFFECT_CATALOG,
  EffectParamsSchema,
  type EffectDefinitionMeta,
  type EffectId,
  type EffectInstance,
  type EffectParams,
} from '@noteloo/shared';

export function getEffectMeta(effectId: EffectId): EffectDefinitionMeta {
  return EFFECT_CATALOG.find((e) => e.id === effectId) ?? EFFECT_CATALOG[0]!;
}

export function createEffectInstance(
  effectId: EffectId,
  overrides?: Partial<EffectParams>,
): EffectInstance {
  const meta = getEffectMeta(effectId);
  const params = EffectParamsSchema.parse({
    ...meta.defaultParams,
    ...overrides,
  });
  return {
    id: `fx-${effectId}-${Math.random().toString(36).slice(2, 7)}`,
    effectId: meta.id,
    name: meta.name,
    enabled: true,
    blendMode: 'additive',
    params,
  };
}

export interface PooledParticle {
  active: boolean;
  effectId: EffectId;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  age: number;
  life: number;
  size: number;
  r: number;
  g: number;
  b: number;
  alpha: number;
  seed: number;
}

function hexToRgbNormalized(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return [0.55, 0.36, 0.96];
  const n = parseInt(clean, 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

// Deterministic pseudo-random helper for repeatable offline renders
function detRand(seed: number): number {
  const x = Math.sin(seed * 12.9898 + 78.233) * 43758.5453;
  return x - Math.floor(x);
}

/**
 * Zero-allocation object-pooled GPU particle & burst simulation kernel.
 * Works identically in real-time 60fps preview and deterministic offline export.
 */
export class EffectsSimulationPool {
  readonly capacity: number;
  readonly pool: PooledParticle[];
  private cursor = 0;
  private stepCounter = 0;

  constructor(capacity = 1800) {
    this.capacity = capacity;
    this.pool = Array.from({ length: capacity }, (_, i) => ({
      active: false,
      effectId: 'aurora-particles',
      x: 0,
      y: 0,
      z: 0,
      vx: 0,
      vy: 0,
      vz: 0,
      age: 0,
      life: 1,
      size: 0.1,
      r: 0.54,
      g: 0.36,
      b: 0.96,
      alpha: 0,
      seed: i + 1,
    }));
  }

  reset(): void {
    for (let i = 0; i < this.capacity; i++) {
      this.pool[i]!.active = false;
    }
    this.cursor = 0;
    this.stepCounter = 0;
  }

  spawnForKeyPress(
    keyX: number,
    keyY: number,
    keyZ: number,
    velocity: number,
    effect: EffectInstance,
    qualityMultiplier: number,
  ): void {
    if (!effect.enabled) return;
    const p = effect.params;
    const velFactor = 1 - p.velocitySensitivity + p.velocitySensitivity * velocity;
    const count = Math.max(
      1,
      Math.round(3 * p.particleDensity * p.intensity * velFactor * qualityMultiplier),
    );

    const [r1, g1, b1] = hexToRgbNormalized(p.color);
    const [r2, g2, b2] = hexToRgbNormalized(p.secondaryColor);

    for (let c = 0; c < count; c++) {
      const slot = this.pool[this.cursor]!;
      this.cursor = (this.cursor + 1) % this.capacity;
      this.stepCounter += 1;

      const s1 = detRand(this.stepCounter * 1.13);
      const s2 = detRand(this.stepCounter * 2.71);
      const s3 = detRand(this.stepCounter * 4.37);

      const mix = s1;
      slot.active = true;
      slot.effectId = effect.effectId;
      slot.x = keyX + (s1 - 0.5) * 0.22;
      slot.y = keyY + 0.12;
      slot.z = keyZ + (s2 - 0.5) * 0.35;

      const speedScale = p.speed * (0.7 + s3 * 0.7) * velFactor;

      if (p.direction === 'radial') {
        const angle = s1 * Math.PI * 2;
        slot.vx = Math.cos(angle) * 1.4 * speedScale;
        slot.vy = (0.4 + s2 * 1.2) * speedScale;
        slot.vz = Math.sin(angle) * 1.4 * speedScale;
      } else if (p.direction === 'swirl') {
        const angle = s1 * Math.PI * 2;
        slot.vx = Math.cos(angle) * 0.9 * speedScale;
        slot.vy = (1.1 + s2 * 1.4) * speedScale;
        slot.vz = Math.sin(angle) * 0.9 * speedScale;
      } else if (p.direction === 'down') {
        slot.vx = (s1 - 0.5) * 0.4 * speedScale;
        slot.vy = -(0.8 + s2 * 1.1) * speedScale;
        slot.vz = (s3 - 0.5) * 0.4 * speedScale;
      } else {
        // up
        slot.vx = (s1 - 0.5) * 0.65 * speedScale;
        slot.vy = (1.3 + s2 * 1.8) * speedScale;
        slot.vz = (s3 - 0.5) * 0.65 * speedScale;
      }

      if (effect.effectId === 'fire') {
        slot.vy = Math.abs(slot.vy) * 1.35;
        slot.vx *= 0.45;
      } else if (effect.effectId === 'dust-sparkles') {
        slot.vy *= 0.35;
        slot.x += (s1 - 0.5) * 1.4;
      }

      slot.age = 0;
      slot.life = Math.max(0.15, p.duration * (0.65 + s2 * 0.55));
      slot.size = 0.08 * p.size * (0.7 + s3 * 0.6);
      slot.r = r1 * (1 - mix) + r2 * mix;
      slot.g = g1 * (1 - mix) + g2 * mix;
      slot.b = b1 * (1 - mix) + b2 * mix;
      slot.alpha = p.opacity;
      slot.seed = this.stepCounter;
    }
  }

  step(dt: number): number {
    let activeCount = 0;
    const clampedDt = Math.min(0.05, Math.max(0, dt));
    for (let i = 0; i < this.capacity; i++) {
      const pt = this.pool[i]!;
      if (!pt.active) continue;
      pt.age += clampedDt;
      if (pt.age >= pt.life) {
        pt.active = false;
        continue;
      }

      // Swirl or buoyancy adjustments
      if (pt.effectId === 'aurora-particles' || pt.effectId === 'galaxy-particles') {
        const angle = clampedDt * 2.2;
        const cosA = Math.cos(angle);
        const sinA = Math.sin(angle);
        const nx = pt.vx * cosA - pt.vz * sinA;
        const nz = pt.vx * sinA + pt.vz * cosA;
        pt.vx = nx;
        pt.vz = nz;
      } else if (pt.effectId === 'fire') {
        pt.vx *= 0.96;
        pt.vz *= 0.96;
        pt.vy += clampedDt * 0.6;
      }

      pt.x += pt.vx * clampedDt;
      pt.y += pt.vy * clampedDt;
      pt.z += pt.vz * clampedDt;

      const lifeT = pt.age / pt.life;
      pt.alpha = (1 - lifeT) * (1 - lifeT * 0.3);
      activeCount += 1;
    }
    return activeCount;
  }
}
