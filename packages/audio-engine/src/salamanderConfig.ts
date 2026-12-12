export interface SalamanderConfig {
  /** Base per-voice gain calibrated to preserve 48kHz 24-bit dynamics without clipping chords. */
  nominalVoiceGain: number;
  /** Polyphonic headroom curve strength applied smoothly above 5 concurrent voices. */
  polyHeadroomStrength: number;
  /** SFZ amp_veltrack percentage (0..100, default 73 from SalamanderGrandPianoV3Retuned.sfz). */
  ampVeltrack: number;
  /** Damper release scale for damped keys (MIDI 21..88). */
  damperReleaseScale: number;
  /** Hammer-noise release layer gain scale (rel1..rel88). */
  hammerReleaseGainScale: number;
  /** String-resonance release layer gain scale (harmL/S/V3). */
  resonanceReleaseGainScale: number;
  /** Maximum concurrent string-resonance release voices to prevent low-mid buildup. */
  maxResonanceVoices: number;
  /** Subtle low-mid dip (dB) on bass notes <= A2 (MIDI 45) to preserve fundamentals without mud. */
  bassBalanceDb: number;
  /** Peak-guard soft knee (1:1 linear below this amplitude). */
  peakGuardKnee: number;
  /** Peak-guard asymptotic ceiling strictly below 1.0. */
  peakGuardCeiling: number;
  /** Room ambience wet scale applied to AudioEngineConfig.reverbWet. */
  roomAmbienceScale: number;
  /** Room ambience maximum wet cap. */
  roomAmbienceMaxWet: number;
  /** Room ambience decay time in seconds. */
  roomDecaySec: number;
  /** Room ambience pre-delay in seconds. */
  roomPreDelaySec: number;

  // Independent diagnostic / A/B bypass toggles
  /** Phase 1 raw bypass: plays pure AudioBufferSourceNode straight out with zero processing. */
  diagnosticRawBypass: boolean;
  bypassEnvelopes: boolean;
  bypassVelocityCurve: boolean;
  bypassPolyHeadroom: boolean;
  bypassReleaseSamples: boolean;
  bypassResonanceSamples: boolean;
  bypassPedalSamples: boolean;
  bypassKeybedThudFilter: boolean;
  bypassRegisterBalance: boolean;
  bypassPeakGuard: boolean;
  bypassRoomDamping: boolean;
}

export const DEFAULT_SALAMANDER_CONFIG: Readonly<SalamanderConfig> = {
  nominalVoiceGain: 0.52,
  polyHeadroomStrength: 0.042,
  ampVeltrack: 73,
  damperReleaseScale: 1.0,
  hammerReleaseGainScale: 0.65,
  resonanceReleaseGainScale: 0.55,
  maxResonanceVoices: 12,
  bassBalanceDb: -1.1,
  peakGuardKnee: 0.90,
  peakGuardCeiling: 0.985,
  roomAmbienceScale: 0.34,
  roomAmbienceMaxWet: 0.28,
  roomDecaySec: 1.25,
  roomPreDelaySec: 0.015,

  diagnosticRawBypass: false,
  bypassEnvelopes: false,
  bypassVelocityCurve: false,
  bypassPolyHeadroom: false,
  bypassReleaseSamples: false,
  bypassResonanceSamples: false,
  bypassPedalSamples: false,
  bypassKeybedThudFilter: false,
  bypassRegisterBalance: false,
  bypassPeakGuard: false,
  bypassRoomDamping: false,
};

export const RAW_BYPASS_SALAMANDER_CONFIG: Readonly<SalamanderConfig> = {
  ...DEFAULT_SALAMANDER_CONFIG,
  nominalVoiceGain: 1.0,
  diagnosticRawBypass: true,
  bypassEnvelopes: true,
  bypassVelocityCurve: true,
  bypassPolyHeadroom: true,
  bypassReleaseSamples: true,
  bypassResonanceSamples: true,
  bypassPedalSamples: true,
  bypassKeybedThudFilter: true,
  bypassRegisterBalance: true,
  bypassPeakGuard: true,
  bypassRoomDamping: true,
};

export function resolveSalamanderConfig(
  overrides?: Partial<SalamanderConfig>,
): SalamanderConfig {
  if (!overrides) return { ...DEFAULT_SALAMANDER_CONFIG };
  return {
    ...DEFAULT_SALAMANDER_CONFIG,
    ...overrides,
  };
}
