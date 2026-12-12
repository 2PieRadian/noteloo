export interface ReferenceGrandConfig {
  /** Master output trim applied before destination (default 1.0). */
  masterOutputGain: number;
  /** Nominal per-voice gain at velocity 1.0 before polyphony headroom scaling. */
  nominalVoiceGain: number;
  /** Exponent for MIDI velocity -> linear amplitude curve (higher = wider dynamic range). */
  velocityCurveExponent: number;
  /** Minimum gain floor for pianissimo (vel -> 0) notes so soft playing stays audible. */
  velocityMinGain: number;
  /** Brightness multiplier for velocity-dependent lowpass cutoff (1.0 = natural Salamander). */
  brightness: number;
  /** Register-aware low-mid trim in dB for bass keys (<= B2) to prevent chord mud. */
  bassBalanceDb: number;
  /** Gentle wide-Q midrange contour in dB (controls ~285 Hz boxiness and ~1.85 kHz glare). */
  midrangeCharacterDb: number;
  /** Gentle high-shelf trim in dB above 5.2 kHz for smooth, non-metallic treble. */
  trebleSoftnessDb: number;
  /** Stereo width multiplier (1.0 = preserve original AB stereo recordings untouched, 0 = mono). */
  stereoWidth: number;
  /** Base sympathetic string & soundboard resonance level (0 disables). */
  resonanceAmount: number;
  /** Sympathetic resonance multiplier when the sustain pedal is depressed. */
  sustainResonanceBoost: number;
  /** Default room ambience wet scaling applied to AudioEngineConfig.reverbWet. */
  roomAmbienceScale: number;
  /** Room ambience maximum wet cap so dense passages stay clear. */
  roomAmbienceMaxWet: number;
  /** Room ambience decay time in seconds (shared identically by live and offline paths). */
  roomDecaySec: number;
  /** Room ambience pre-delay in seconds (shared identically by live and offline paths). */
  roomPreDelaySec: number;
  /** Default damper release duration in seconds. */
  noteReleaseSec: number;
  /** Polyphony limit for live playback. */
  maxPolyphony: number;
  /** Polyphony limit for offline video/audio rendering. */
  offlineMaxPolyphony: number;
  /** Soft-ceiling knee (1:1 linear below this amplitude). */
  peakGuardKnee: number;
  /** Soft-ceiling asymptotic maximum amplitude strictly below 1.0. */
  peakGuardCeiling: number;
  /** Development/benchmark bypass toggles for independent stage testing. */
  bypassRegisterTonalShaping: boolean;
  bypassBusEq: boolean;
  bypassResonance: boolean;
  bypassPeakProtection: boolean;
  bypassVelocityFilter: boolean;
}

export const DEFAULT_REFERENCE_GRAND_CONFIG: Readonly<ReferenceGrandConfig> = {
  masterOutputGain: 1.0,
  nominalVoiceGain: 0.50,
  velocityCurveExponent: 1.55,
  velocityMinGain: 0.045,
  brightness: 1.0,
  bassBalanceDb: -1.3,
  midrangeCharacterDb: -0.95,
  trebleSoftnessDb: -1.0,
  stereoWidth: 1.0,
  resonanceAmount: 0.14,
  sustainResonanceBoost: 1.85,
  roomAmbienceScale: 0.36,
  roomAmbienceMaxWet: 0.30,
  roomDecaySec: 1.25,
  roomPreDelaySec: 0.015,
  noteReleaseSec: 0.40,
  maxPolyphony: 96,
  offlineMaxPolyphony: 192,
  peakGuardKnee: 0.86,
  peakGuardCeiling: 0.96,
  bypassRegisterTonalShaping: false,
  bypassBusEq: false,
  bypassResonance: false,
  bypassPeakProtection: false,
  bypassVelocityFilter: false,
};

export function resolveReferenceGrandConfig(
  overrides?: Partial<ReferenceGrandConfig>,
): ReferenceGrandConfig {
  if (!overrides) return { ...DEFAULT_REFERENCE_GRAND_CONFIG };
  return {
    ...DEFAULT_REFERENCE_GRAND_CONFIG,
    ...overrides,
  };
}
