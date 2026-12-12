import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_REFERENCE_GRAND_CONFIG,
  SALAMANDER_ANCHOR_MIDIS,
  SALAMANDER_SAMPLE_MAP,
  computeReferenceDamperReleaseSec,
  computeReferenceVoiceParams,
  createTransparentPeakGuardCurve,
  getReferenceGrandFallbackBank,
  getReferenceGrandSampleStatus,
  prepareReferenceGrandSamples,
  resolveReferenceGrandConfig,
  synthesizeSympatheticResonanceIr,
  transparentPeakGuard,
  trimMp3LeadingPadding,
} from '@noteloo/audio-engine';
import {
  applyBiquadInPlace,
  makeHighShelfCoeffs,
  makeHighpassCoeffs,
  makeLowpassCoeffs,
  makePeakingCoeffs,
} from '../../packages/audio-engine/src/referenceGrandDsp.js';
import { AudioEngineConfigSchema, DEFAULT_SCENE_CONFIG } from '@noteloo/shared';

function hasFfmpeg(): boolean {
  try {
    execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

function decodeSalamanderMp3(file: string, sampleRate = 48000): { L: Float32Array; R: Float32Array } {
  const p = resolve(process.cwd(), 'apps/web/public/samples/concert-grand', file);
  const buf = execFileSync(
    'ffmpeg',
    ['-v', 'error', '-i', p, '-f', 'f32le', '-ac', '2', '-ar', String(sampleRate), '-'],
    { maxBuffer: 64 * 1024 * 1024 },
  );
  const floats = new Float32Array(buf.buffer, buf.byteOffset, buf.byteLength / 4);
  const rawLen = floats.length / 2;
  const L = new Float32Array(rawLen);
  const R = new Float32Array(rawLen);
  for (let i = 0; i < rawLen; i++) {
    L[i] = floats[i * 2]!;
    R[i] = floats[i * 2 + 1]!;
  }
  const trimmed = trimMp3LeadingPadding([L, R], sampleRate);
  return { L: trimmed.channels[0]!, R: trimmed.channels[1]! };
}

describe('Reference Grand Piano Preset', () => {
  it('registers reference-grand in AudioEngineConfigSchema without altering existing defaults', () => {
    expect(DEFAULT_SCENE_CONFIG.audio.preset).toBe('rich-grand');
    expect(
      AudioEngineConfigSchema.parse({ ...DEFAULT_SCENE_CONFIG.audio, preset: 'reference-grand' })
        .preset,
    ).toBe('reference-grand');
    expect(
      AudioEngineConfigSchema.parse({ ...DEFAULT_SCENE_CONFIG.audio, preset: 'rich-grand' }).preset,
    ).toBe('rich-grand');
    expect(
      AudioEngineConfigSchema.parse({ ...DEFAULT_SCENE_CONFIG.audio, preset: 'concert-grand' })
        .preset,
    ).toBe('concert-grand');

    expect(DEFAULT_REFERENCE_GRAND_CONFIG.stereoWidth).toBe(1.0);
    expect(DEFAULT_REFERENCE_GRAND_CONFIG.maxPolyphony).toBeGreaterThanOrEqual(64);
    expect(DEFAULT_REFERENCE_GRAND_CONFIG.peakGuardKnee).toBeGreaterThanOrEqual(0.8);
    expect(DEFAULT_REFERENCE_GRAND_CONFIG.peakGuardCeiling).toBeLessThan(1.0);

    const custom = resolveReferenceGrandConfig({ brightness: 1.12, resonanceAmount: 0.2 });
    expect(custom.brightness).toBe(1.12);
    expect(custom.resonanceAmount).toBe(0.2);
    expect(DEFAULT_REFERENCE_GRAND_CONFIG.brightness).toBe(1.0);
  });

  it('maps all 88 piano keys within +/-1 semitone of Salamander anchors without excessive pitch shifting', () => {
    for (let midi = 21; midi <= 108; midi++) {
      const p = computeReferenceVoiceParams(
        midi,
        0.75,
        1,
        SALAMANDER_ANCHOR_MIDIS,
        DEFAULT_REFERENCE_GRAND_CONFIG,
      );
      expect(Math.abs(midi - p.anchorMidi)).toBeLessThanOrEqual(1);
      expect(p.pitchRatio).toBeGreaterThan(0.94);
      expect(p.pitchRatio).toBeLessThan(1.065);
      // Preserves original stereo image by default (no forced panning)
      expect(p.pan).toBe(0);
    }
  });

  it('implements expressive velocity dynamics across amplitude, brightness, attack ramp, and soft pedal', () => {
    const pp = computeReferenceVoiceParams(
      60,
      0.18,
      1,
      SALAMANDER_ANCHOR_MIDIS,
      DEFAULT_REFERENCE_GRAND_CONFIG,
    );
    const mf = computeReferenceVoiceParams(
      60,
      0.60,
      1,
      SALAMANDER_ANCHOR_MIDIS,
      DEFAULT_REFERENCE_GRAND_CONFIG,
    );
    const ff = computeReferenceVoiceParams(
      60,
      0.98,
      1,
      SALAMANDER_ANCHOR_MIDIS,
      DEFAULT_REFERENCE_GRAND_CONFIG,
    );

    // Amplitude grows expressively (~18-26 dB dynamic span from pp to ff)
    expect(mf.gainLevel).toBeGreaterThan(pp.gainLevel * 2.5);
    expect(ff.gainLevel).toBeGreaterThan(mf.gainLevel * 1.5);

    // Brightness filter opens smoothly with velocity
    expect(mf.cutoffSustainHz).toBeGreaterThan(pp.cutoffSustainHz * 1.5);
    expect(ff.cutoffSustainHz).toBeGreaterThan(mf.cutoffSustainHz * 1.3);
    expect(ff.cutoffAttackHz).toBeGreaterThan(ff.cutoffSustainHz);

    // Attack ramp is softer/slower on pp and crisper on ff
    expect(pp.attackRampSec).toBeGreaterThan(mf.attackRampSec);
    expect(mf.attackRampSec).toBeGreaterThan(ff.attackRampSec);

    // Even on C8 (4186 Hz) at pianissimo, cutoff stays safely above 2x fundamental
    const c8pp = computeReferenceVoiceParams(
      108,
      0.15,
      1,
      SALAMANDER_ANCHOR_MIDIS,
      DEFAULT_REFERENCE_GRAND_CONFIG,
    );
    expect(c8pp.cutoffSustainHz).toBeGreaterThan(4186 * 2.2);

    // Soft pedal (Una Corda) reduces gain, lowers brightness, and softens attack
    const c4Una = computeReferenceVoiceParams(
      60,
      0.75,
      1,
      SALAMANDER_ANCHOR_MIDIS,
      DEFAULT_REFERENCE_GRAND_CONFIG,
      { softPedal: 1 },
    );
    const c4Normal = computeReferenceVoiceParams(
      60,
      0.75,
      1,
      SALAMANDER_ANCHOR_MIDIS,
      DEFAULT_REFERENCE_GRAND_CONFIG,
    );
    expect(c4Una.gainLevel).toBeLessThan(c4Normal.gainLevel * 0.85);
    expect(c4Una.cutoffSustainHz).toBeLessThan(c4Normal.cutoffSustainHz * 0.75);
    expect(c4Una.attackRampSec).toBeGreaterThan(c4Normal.attackRampSec);
  });

  it('applies subtle register-aware tonal filters and polyphonic headroom scaling without broadband pumping', () => {
    const bass = computeReferenceVoiceParams(
      36,
      0.8,
      1,
      SALAMANDER_ANCHOR_MIDIS,
      DEFAULT_REFERENCE_GRAND_CONFIG,
    );
    const mid = computeReferenceVoiceParams(
      60,
      0.8,
      1,
      SALAMANDER_ANCHOR_MIDIS,
      DEFAULT_REFERENCE_GRAND_CONFIG,
    );
    const treble = computeReferenceVoiceParams(
      96,
      0.8,
      1,
      SALAMANDER_ANCHOR_MIDIS,
      DEFAULT_REFERENCE_GRAND_CONFIG,
    );

    expect(bass.registerFilter.kind).toBe('bass-peaking');
    if (bass.registerFilter.kind === 'bass-peaking') {
      expect(bass.registerFilter.gainDb).toBeLessThan(0);
      expect(bass.registerFilter.gainDb).toBeGreaterThanOrEqual(-3.0);
    }
    expect(mid.registerFilter.kind).toBe('none');
    expect(treble.registerFilter.kind).toBe('treble-highpass');
    if (treble.registerFilter.kind === 'treble-highpass') {
      expect(treble.registerFilter.freqHz).toBeLessThanOrEqual(165);
    }

    // Bypass toggle removes register filters cleanly
    const bypassed = computeReferenceVoiceParams(
      36,
      0.8,
      1,
      SALAMANDER_ANCHOR_MIDIS,
      resolveReferenceGrandConfig({ bypassRegisterTonalShaping: true }),
    );
    expect(bypassed.registerFilter.kind).toBe('none');

    // Polyphonic scaling leaves <= 6 voices untouched and gently scales dense chords
    const solo = computeReferenceVoiceParams(
      60,
      0.9,
      4,
      SALAMANDER_ANCHOR_MIDIS,
      DEFAULT_REFERENCE_GRAND_CONFIG,
    );
    const dense = computeReferenceVoiceParams(
      60,
      0.9,
      24,
      SALAMANDER_ANCHOR_MIDIS,
      DEFAULT_REFERENCE_GRAND_CONFIG,
    );
    expect(dense.gainLevel).toBeLessThan(solo.gainLevel);
    expect(dense.gainLevel).toBeGreaterThan(solo.gainLevel * 0.7);
  });

  it('provides transparent peak protection (1:1 below knee) and acoustic damper/resonance behavior', () => {
    // Exact 1:1 linear below 0.86 knee
    for (const x of [-0.85, -0.5, -0.1, 0, 0.25, 0.7, 0.86]) {
      expect(transparentPeakGuard(x, 0.86, 0.96)).toBeCloseTo(x, 6);
    }
    // Extreme peaks stay strictly below or at asymptotic ceiling
    expect(transparentPeakGuard(1.15, 0.86, 0.96)).toBeLessThan(0.96);
    expect(transparentPeakGuard(-1.15, 0.86, 0.96)).toBeGreaterThan(-0.96);
    expect(transparentPeakGuard(4.5, 0.86, 0.96)).toBeLessThanOrEqual(0.96);
    expect(transparentPeakGuard(-4.5, 0.86, 0.96)).toBeGreaterThanOrEqual(-0.96);

    const curve = createTransparentPeakGuardCurve(0.86, 0.96, 4097);
    expect(curve).toHaveLength(4097);
    expect(curve[2048]).toBeCloseTo(0, 6);
    expect(curve[4096]!).toBeLessThan(0.96);
    expect(curve[0]!).toBeGreaterThan(-0.96);

    // Sympathetic resonance IR is stereo, finite, normalized, and decaying
    const ir = synthesizeSympatheticResonanceIr(48000);
    expect(ir.left.length).toBe(ir.right.length);
    let energy = 0;
    let nonFinite = 0;
    for (let i = 0; i < ir.left.length; i++) {
      const l = ir.left[i]!;
      const r = ir.right[i]!;
      if (!Number.isFinite(l) || !Number.isFinite(r)) nonFinite += 1;
      energy += l * l + r * r;
    }
    expect(nonFinite).toBe(0);
    expect(energy * 0.5).toBeCloseTo(1, 1);

    // Damperless upper treble rings longer than damped midrange
    expect(computeReferenceDamperReleaseSec(96, 0.4)).toBeGreaterThan(
      computeReferenceDamperReleaseSec(60, 0.4) * 1.5,
    );
    expect(computeReferenceDamperReleaseSec(30, 0.4)).toBeGreaterThan(
      computeReferenceDamperReleaseSec(60, 0.4),
    );
  });

  it('reports unavailable sample bank status explicitly when browser fetch is absent and keeps fallback clean', async () => {
    const loaded = await prepareReferenceGrandSamples('/samples/concert-grand');
    expect(loaded).toBe(false);
    const status = getReferenceGrandSampleStatus();
    expect(status.status).toBe('unavailable-fallback');
    expect(status.reason).toBeTruthy();

    const bank = getReferenceGrandFallbackBank(48000);
    expect(bank.size).toBe(SALAMANDER_ANCHOR_MIDIS.length);
    for (const pcm of bank.values()) {
      expect(pcm[0]).toBe(0);
      let peak = 0;
      let nonFinite = 0;
      for (let i = 0; i < pcm.length; i++) {
        const v = pcm[i]!;
        if (!Number.isFinite(v)) nonFinite += 1;
        const av = Math.abs(v);
        if (av > peak) peak = av;
      }
      expect(nonFinite).toBe(0);
      expect(peak).toBeGreaterThan(0.1);
      expect(peak).toBeLessThanOrEqual(0.65);
    }

    for (const entry of SALAMANDER_SAMPLE_MAP) {
      expect(
        existsSync(resolve(process.cwd(), 'apps/web/public/samples/concert-grand', entry.file)),
      ).toBe(true);
    }
  });

  it('renders real Salamander samples with zero clipping, clean treble, and controlled dense-chord headroom', () => {
    if (!hasFfmpeg()) return;
    const sr = 48000;
    const chordMidis = [36, 43, 48, 55, 60, 64, 67, 72, 76, 88];
    const samples = new Map<number, { L: Float32Array; R: Float32Array }>();
    for (const m of chordMidis) {
      const p = computeReferenceVoiceParams(
        m,
        0.95,
        0,
        SALAMANDER_ANCHOR_MIDIS,
        DEFAULT_REFERENCE_GRAND_CONFIG,
      );
      if (!samples.has(p.anchorMidi)) {
        const entry = SALAMANDER_SAMPLE_MAP.find((s) => s.midi === p.anchorMidi)!;
        samples.set(p.anchorMidi, decodeSalamanderMp3(entry.file, sr));
      }
    }

    const durSamples = Math.round(sr * 1.5);
    const outL = new Float32Array(durSamples);
    const outR = new Float32Array(durSamples);

    chordMidis.forEach((m, idx) => {
      const p = computeReferenceVoiceParams(
        m,
        0.95,
        idx,
        SALAMANDER_ANCHOR_MIDIS,
        DEFAULT_REFERENCE_GRAND_CONFIG,
      );
      const s = samples.get(p.anchorMidi)!;
      const len = Math.min(durSamples, Math.floor(s.L.length / p.pitchRatio));
      const vL = new Float32Array(len);
      const vR = new Float32Array(len);
      for (let i = 0; i < len; i++) {
        const pos = i * p.pitchRatio;
        const k = Math.floor(pos);
        const f = pos - k;
        vL[i] = (s.L[k] ?? 0) + f * ((s.L[k + 1] ?? 0) - (s.L[k] ?? 0));
        vR[i] = (s.R[k] ?? 0) + f * ((s.R[k + 1] ?? 0) - (s.R[k] ?? 0));
      }
      if (p.registerFilter.kind === 'bass-peaking') {
        const c = makePeakingCoeffs(
          sr,
          p.registerFilter.freqHz,
          p.registerFilter.gainDb,
          p.registerFilter.q,
        );
        applyBiquadInPlace(vL, c);
        applyBiquadInPlace(vR, c);
      } else if (p.registerFilter.kind === 'treble-highpass') {
        const c = makeHighpassCoeffs(sr, p.registerFilter.freqHz, p.registerFilter.q);
        applyBiquadInPlace(vL, c);
        applyBiquadInPlace(vR, c);
      }
      const lp = makeLowpassCoeffs(sr, p.cutoffSustainHz, 0.48);
      applyBiquadInPlace(vL, lp);
      applyBiquadInPlace(vR, lp);

      for (let i = 0; i < len; i++) {
        outL[i]! += vL[i]! * p.gainLevel * 0.9;
        outR[i]! += vR[i]! * p.gainLevel * 0.9;
      }
    });

    for (const c of [
      makeHighpassCoeffs(sr, 24, 0.65),
      makePeakingCoeffs(sr, 285, DEFAULT_REFERENCE_GRAND_CONFIG.midrangeCharacterDb, 0.72),
      makePeakingCoeffs(
        sr,
        1850,
        DEFAULT_REFERENCE_GRAND_CONFIG.midrangeCharacterDb * 0.85,
        0.65,
      ),
      makeHighShelfCoeffs(sr, 5200, DEFAULT_REFERENCE_GRAND_CONFIG.trebleSoftnessDb, 0.7),
    ]) {
      applyBiquadInPlace(outL, c);
      applyBiquadInPlace(outR, c);
    }

    let peak = 0;
    let sumSq = 0;
    let clips = 0;
    for (let i = 0; i < durSamples; i++) {
      const l = transparentPeakGuard(
        outL[i]!,
        DEFAULT_REFERENCE_GRAND_CONFIG.peakGuardKnee,
        DEFAULT_REFERENCE_GRAND_CONFIG.peakGuardCeiling,
      );
      const r = transparentPeakGuard(
        outR[i]!,
        DEFAULT_REFERENCE_GRAND_CONFIG.peakGuardKnee,
        DEFAULT_REFERENCE_GRAND_CONFIG.peakGuardCeiling,
      );
      peak = Math.max(peak, Math.abs(l), Math.abs(r));
      if (Math.abs(l) >= 0.99 || Math.abs(r) >= 0.99) clips++;
      sumSq += 0.5 * (l * l + r * r);
    }
    const rms = Math.sqrt(sumSq / durSamples);
    const crestDb = 20 * Math.log10(peak / Math.max(1e-9, rms));

    expect(clips).toBe(0);
    expect(peak).toBeLessThan(0.96);
    expect(peak).toBeGreaterThan(0.25);
    expect(crestDb).toBeGreaterThan(12); // Preserves natural acoustic dynamic transients
  });
});
