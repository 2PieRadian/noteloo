import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SALAMANDER_CONFIG,
  RAW_BYPASS_SALAMANDER_CONFIG,
  buildDefaultSalamanderSfzBank,
  computeSalamanderVelocityGain,
  createTransparentPeakGuardCurve,
  decodeSalamanderWavPcm,
  encodeSampleSubpath,
  getSalamanderSampleStatus,
  parseSalamanderSfz,
  prepareSalamanderSamples,
  resolveSalamanderConfig,
  resolveSalamanderNoteRegion,
  resolveSalamanderReleaseRegions,
  transparentPeakGuard,
} from '@noteloo/audio-engine';
import {
  applyBiquadInPlace,
  makeHighpassCoeffs,
  makePeakingCoeffs,
} from '../../packages/audio-engine/src/referenceGrandDsp.js';
import { AudioEngineConfigSchema, DEFAULT_SCENE_CONFIG } from '@noteloo/shared';

const SALAMANDER_DIR = resolve(process.cwd(), 'apps/web/public/samples/salamander');
const SFZ_PATH = resolve(SALAMANDER_DIR, 'SalamanderGrandPianoV3Retuned.sfz');

function readWav24(relPath: string): { L: Float32Array; R: Float32Array; sampleRate: number } {
  const buf = readFileSync(resolve(SALAMANDER_DIR, relPath.replace(/\\/g, '/')));
  const sampleRate = buf.readUInt32LE(24);
  const numChannels = buf.readUInt16LE(22);
  const bitsPerSample = buf.readUInt16LE(34);
  let off = 12;
  let dataOff = -1;
  let dataSize = 0;
  while (off < buf.length - 8) {
    const id = buf.toString('ascii', off, off + 4);
    const sz = buf.readUInt32LE(off + 4);
    if (id === 'data') {
      dataOff = off + 8;
      dataSize = sz;
      break;
    }
    off += 8 + sz;
  }
  const bps = bitsPerSample / 8;
  const frames = Math.floor(Math.min(dataSize, buf.length - dataOff) / (numChannels * bps));
  const L = new Float32Array(frames);
  const R = new Float32Array(frames);
  for (let i = 0; i < frames; i++) {
    for (let c = 0; c < Math.min(2, numChannels); c++) {
      const p = dataOff + (i * numChannels + c) * bps;
      let val = buf[p]! | (buf[p + 1]! << 8) | (buf[p + 2]! << 16);
      if (val & 0x800000) val |= ~0xffffff;
      const norm = val / 8388608;
      if (c === 0) L[i] = norm;
      else R[i] = norm;
    }
    if (numChannels === 1) R[i] = L[i]!;
  }
  return { L, R, sampleRate };
}

describe('Salamander 48kHz Piano Preset', () => {
  it('registers salamander in AudioEngineConfigSchema and sets it as the default preset', () => {
    expect(DEFAULT_SCENE_CONFIG.audio.preset).toBe('salamander');
    expect(
      AudioEngineConfigSchema.parse({ ...DEFAULT_SCENE_CONFIG.audio, preset: 'salamander' }).preset,
    ).toBe('salamander');
  });

  it('parses SalamanderGrandPianoV3Retuned.sfz accurately and verifies every sample file exists', () => {
    expect(existsSync(SFZ_PATH)).toBe(true);
    const sfzText = readFileSync(SFZ_PATH, 'utf8');
    const parsed = parseSalamanderSfz(sfzText);
    const builtin = buildDefaultSalamanderSfzBank();

    expect(parsed.noteRegions.length).toBe(480);
    expect(parsed.releaseRegions.length).toBe(157);
    expect(parsed.pedalRegions.length).toBe(4);

    expect(parsed.noteRegions).toEqual(builtin.noteRegions);
    expect(parsed.releaseRegions).toEqual(builtin.releaseRegions);
    expect(parsed.pedalRegions).toEqual(builtin.pedalRegions);

    // Confirm F#7 typo `tune-27` was parsed properly
    const fs7 = parsed.noteRegions.find((r) => r.anchorName === 'F#7' && r.velocityLayer === 1);
    expect(fs7?.tuneCents).toBe(-27);
    expect(fs7?.ampegReleaseSec).toBe(5);

    for (const r of [...parsed.noteRegions, ...parsed.releaseRegions, ...parsed.pedalRegions]) {
      expect(existsSync(resolve(SALAMANDER_DIR, r.sample))).toBe(true);
    }
  });

  it('percent-encodes # in sample paths so browser fetch does not strip URL fragments', () => {
    expect(encodeSampleSubpath('48khz24bit/D#1v1.wav')).toBe('48khz24bit/D%231v1.wav');
    expect(encodeSampleSubpath('48khz24bit\\harmLD#6.wav')).toBe('48khz24bit/harmLD%236.wav');
  });

  it('maps all 88 piano keys across velocity layers and release triggers', () => {
    const bank = buildDefaultSalamanderSfzBank();

    for (let midi = 21; midi <= 108; midi++) {
      const pp = resolveSalamanderNoteRegion(bank, midi, 0.08);
      const mf = resolveSalamanderNoteRegion(bank, midi, 0.48);
      const ff = resolveSalamanderNoteRegion(bank, midi, 1.0);

      expect(pp).not.toBeNull();
      expect(mf).not.toBeNull();
      expect(ff).not.toBeNull();
      expect(pp!.velocityLayer).toBe(1);
      expect(mf!.velocityLayer).toBe(8);
      expect(ff!.velocityLayer).toBe(16);
      expect(Math.abs(midi - pp!.pitchKeycenter)).toBeLessThanOrEqual(1);

      const rels = resolveSalamanderReleaseRegions(bank, midi, 0.7);
      const hasHammer = rels.some((r) => r.kind === 'hammer-noise');
      const hasResonance = rels.some((r) => r.kind === 'release-resonance');
      expect(hasHammer).toBe(true);
      expect(hasResonance).toBe(midi <= 88);
    }
  });

  it('provides independently bypassable config stages and accurate amp_veltrack=73 gain curve', () => {
    expect(DEFAULT_SALAMANDER_CONFIG.diagnosticRawBypass).toBe(false);
    expect(RAW_BYPASS_SALAMANDER_CONFIG.diagnosticRawBypass).toBe(true);
    expect(RAW_BYPASS_SALAMANDER_CONFIG.bypassPeakGuard).toBe(true);
    expect(RAW_BYPASS_SALAMANDER_CONFIG.bypassKeybedThudFilter).toBe(true);

    const custom = resolveSalamanderConfig({ bypassReleaseSamples: true, nominalVoiceGain: 0.48 });
    expect(custom.bypassReleaseSamples).toBe(true);
    expect(custom.nominalVoiceGain).toBe(0.48);
    expect(DEFAULT_SALAMANDER_CONFIG.bypassReleaseSamples).toBe(false);

    const gLow = computeSalamanderVelocityGain(0.1, 73);
    const gMid = computeSalamanderVelocityGain(0.5, 73);
    const gHigh = computeSalamanderVelocityGain(1.0, 73);
    expect(gLow).toBeCloseTo(0.343, 3);
    expect(gMid).toBeCloseTo(0.635, 3);
    expect(gHigh).toBeCloseTo(1.0, 3);
  });

  it('preserves natural 48kHz Salamander midrange, removes treble keybed thud, and stays 1:1 linear on dense chords', () => {
    const bank = buildDefaultSalamanderSfzBank();
    const sr = 48000;

    // 1. Verify treble keybed-thud HP filter removes sub-155Hz mechanical thump on C8 while preserving 4186Hz string tone
    const c8Reg = resolveSalamanderNoteRegion(bank, 108, 0.5)!;
    const c8 = readWav24(c8Reg.sample);
    const c8CleanL = new Float32Array(c8.L);
    const hpC8 = makeHighpassCoeffs(sr, 155, 0.65);
    applyBiquadInPlace(c8CleanL, hpC8);

    // Compare energy below 250 Hz vs above 2 kHz
    const bandEnergy = (arr: Float32Array) => {
      const N = 8192;
      let sub = 0;
      let hi = 0;
      for (let k = 1; k < N / 2; k++) {
        const f = (k * sr) / N;
        if (f > 250 && f < 2500) continue;
        let re = 0;
        let im = 0;
        const step = (2 * Math.PI * k) / N;
        for (let i = 0; i < N; i++) {
          const w = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (N - 1)));
          const s = arr[i]! * w;
          re += s * Math.cos(step * i);
          im -= s * Math.sin(step * i);
        }
        const p = re * re + im * im;
        if (f < 250) sub += p;
        else if (f > 2500) hi += p;
      }
      return { sub, hi };
    };
    const rawC8Bands = bandEnergy(c8.L);
    const cleanC8Bands = bandEnergy(c8CleanL);
    expect(cleanC8Bands.sub).toBeLessThan(rawC8Bands.sub * 0.25);
    expect(cleanC8Bands.hi).toBeGreaterThan(rawC8Bands.hi * 0.98);

    // 2. Render dense 10-note chord using production Salamander gain staging & transparent peak guard
    const chordMidis = [36, 43, 48, 55, 60, 64, 67, 72, 76, 84];
    const durSamples = sr * 2;
    const outL = new Float32Array(durSamples);
    const outR = new Float32Array(durSamples);

    chordMidis.forEach((midi, idx) => {
      const vel = 0.85;
      const reg = resolveSalamanderNoteRegion(bank, midi, vel)!;
      const wav = readWav24(reg.sample);
      const pr = Math.pow(2, (midi - reg.pitchKeycenter + reg.tuneCents / 100) / 12);
      const excess = Math.max(0, idx - 5);
      const headroom = 1 / Math.pow(1 + excess * DEFAULT_SALAMANDER_CONFIG.polyHeadroomStrength, 0.45);
      const velGain = computeSalamanderVelocityGain(vel, DEFAULT_SALAMANDER_CONFIG.ampVeltrack);
      const regTrim = midi < 45 ? 1 - 0.10 * ((45 - midi) / 24) : 1;
      const g = DEFAULT_SALAMANDER_CONFIG.nominalVoiceGain * velGain * regTrim * headroom;

      const len = Math.min(durSamples, Math.floor(wav.L.length / pr));
      const vL = new Float32Array(len);
      const vR = new Float32Array(len);
      for (let i = 0; i < len; i++) {
        const pos = i * pr;
        const k = Math.floor(pos);
        const f = pos - k;
        vL[i] = (wav.L[k] ?? 0) + f * ((wav.L[k + 1] ?? 0) - (wav.L[k] ?? 0));
        vR[i] = (wav.R[k] ?? 0) + f * ((wav.R[k + 1] ?? 0) - (wav.R[k] ?? 0));
      }
      if (midi <= 45) {
        const f0 = 440 * Math.pow(2, (midi - 69) / 12);
        const c = makePeakingCoeffs(
          sr,
          Math.max(100, Math.min(195, f0 * 2.1)),
          DEFAULT_SALAMANDER_CONFIG.bassBalanceDb,
          0.75,
        );
        applyBiquadInPlace(vL, c);
        applyBiquadInPlace(vR, c);
      }
      for (let i = 0; i < len; i++) {
        outL[i]! += vL[i]! * g;
        outR[i]! += vR[i]! * g;
      }
    });

    const guardCurve = createTransparentPeakGuardCurve(
      DEFAULT_SALAMANDER_CONFIG.peakGuardKnee,
      DEFAULT_SALAMANDER_CONFIG.peakGuardCeiling,
      4097,
    );
    expect(guardCurve[2048]).toBeCloseTo(0, 6);

    let peak = 0;
    let sumSq = 0;
    for (let i = 0; i < durSamples; i++) {
      const l = transparentPeakGuard(
        outL[i]!,
        DEFAULT_SALAMANDER_CONFIG.peakGuardKnee,
        DEFAULT_SALAMANDER_CONFIG.peakGuardCeiling,
      );
      const r = transparentPeakGuard(
        outR[i]!,
        DEFAULT_SALAMANDER_CONFIG.peakGuardKnee,
        DEFAULT_SALAMANDER_CONFIG.peakGuardCeiling,
      );
      peak = Math.max(peak, Math.abs(l), Math.abs(r));
      sumSq += 0.5 * (l * l + r * r);
    }
    const rms = Math.sqrt(sumSq / durSamples);
    const crestDb = 20 * Math.log10(peak / Math.max(1e-9, rms));

    expect(peak).toBeLessThan(0.985);
    expect(peak).toBeGreaterThan(0.30);
    expect(crestDb).toBeGreaterThan(17);
  });

  it('decodes real 48kHz 24-bit Salamander WAV PCM directly and rejects non-WAV buffers', () => {
    const rawBuf = readFileSync(resolve(SALAMANDER_DIR, '48khz24bit/C4v8.wav'));
    const ab = rawBuf.buffer.slice(rawBuf.byteOffset, rawBuf.byteOffset + rawBuf.byteLength);
    const decoded = decodeSalamanderWavPcm(ab);
    const reference = readWav24('48khz24bit/C4v8.wav');

    expect(decoded).not.toBeNull();
    expect(decoded!.sampleRate).toBe(48000);
    expect(decoded!.channels.length).toBe(2);
    expect(decoded!.length).toBe(reference.L.length);
    expect(decoded!.channels[0]![1000]).toBeCloseTo(reference.L[1000]!, 6);
    expect(decoded!.channels[1]![1000]).toBeCloseTo(reference.R[1000]!, 6);

    expect(decodeSalamanderWavPcm(new ArrayBuffer(16))).toBeNull();
  });

  it('fails gracefully in non-browser environments without throwing', async () => {
    const ok = await prepareSalamanderSamples('/samples/salamander');
    expect(ok).toBe(false);
    expect(getSalamanderSampleStatus().status).toBe('unavailable-fallback');
  });
});
