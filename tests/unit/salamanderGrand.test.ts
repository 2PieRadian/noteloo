import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  buildDefaultSalamanderSfzBank,
  encodeSampleSubpath,
  getSalamanderSampleStatus,
  parseSalamanderSfz,
  prepareSalamanderSamples,
  resolveSalamanderNoteRegion,
  resolveSalamanderReleaseRegions,
} from '@noteloo/audio-engine';
import { AudioEngineConfigSchema, DEFAULT_SCENE_CONFIG } from '@noteloo/shared';

const SALAMANDER_DIR = resolve(process.cwd(), 'apps/web/public/samples/salamander');
const SFZ_PATH = resolve(SALAMANDER_DIR, 'SalamanderGrandPianoV3Retuned.sfz');

describe('Salamander 48kHz Piano Preset', () => {
  it('registers salamander in AudioEngineConfigSchema without changing defaults', () => {
    expect(DEFAULT_SCENE_CONFIG.audio.preset).toBe('rich-grand');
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

  it('fails gracefully in non-browser environments without throwing', async () => {
    const ok = await prepareSalamanderSamples('/samples/salamander');
    expect(ok).toBe(false);
    expect(getSalamanderSampleStatus().status).toBe('unavailable-fallback');
  });
});
