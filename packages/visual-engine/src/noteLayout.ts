import type { PianoKeyGeometry } from '@noteloo/midi-engine';
import type { MidiNote } from '@noteloo/shared';

export const NOTE_3D_WHITE_TIMING_HIT_Y = 0.14;
export const NOTE_3D_WHITE_INSIDE_FLOOR_Y = 0.02;
export const NOTE_3D_BLACK_TIMING_HIT_Y = 0.27;
export const NOTE_3D_BLACK_INSIDE_FLOOR_Y = 0.16;
export const NOTE_3D_BLACK_KEY_SIDE_CLEARANCE = 0.002;
export const NOTE_3D_DEPTH = 0.18;
export const NOTE_3D_BACK_RAIL_FRONT_Z = -0.72;
export const NOTE_CONSECUTIVE_MIN_GAP_2D = 0.15;
export const NOTE_CONSECUTIVE_MIN_GAP_3D = 0.2;
export const NOTE_COALESCE_THRESHOLD = 0.004;

/**
 * Resolves the 3D Z center position for a falling or live note bar so its back
 * sits flush against the back rail at the top (hinge end) of the piano keys.
 */
export function resolve3DNoteZ(isBlack: boolean): number {
  return NOTE_3D_BACK_RAIL_FRONT_Z + NOTE_3D_DEPTH * 0.5 + (isBlack ? 0.02 : 0);
}

/**
 * Resolves per-instance note opacity multiplier. When velocity opacity is
 * disabled, returns 1.0 so `backgroundOpacity` controls exact rectangle opacity.
 */
export function resolveNoteInstanceOpacity(velocityOpacity: boolean, velocity: number): number {
  return velocityOpacity ? 0.5 + velocity * 0.5 : 1.0;
}

/**
 * Returns true when falling note rectangles are guaranteed 100% opaque so the
 * WebGL shader material can render without alpha blending.
 */
export function isNoteMaterialOpaque(backgroundOpacity: number, velocityOpacity: boolean): boolean {
  return backgroundOpacity >= 0.999 && !velocityOpacity;
}

export interface Note3DPlacement {
  visible: boolean;
  x: number;
  width: number;
  bottomY: number;
  topY: number;
  leftInset: number;
  rightInset: number;
  wingLift: number;
}

/**
 * Resolves the 3D position, width, vertical bounds, and black-key side-notch
 * parameters for a falling or live note rectangle.
 *
 * When a white-key note descends to the black keys, any portion of its left or
 * right width overlapping an adjacent black key stops at `blackKeyStopY`, while
 * the unobstructed middle channel continues downward into the white key.
 */
export function resolve3DNotePlacement(
  keyGeo: PianoKeyGeometry,
  noteWidth: number,
  bottomY: number,
  topY: number,
  keyByMidi: Map<number, PianoKeyGeometry>,
  blackKeyStopY = 0.3,
  out: Note3DPlacement = {
    visible: false,
    x: 0,
    width: 0,
    bottomY: 0,
    topY: 0,
    leftInset: 0,
    rightInset: 0,
    wingLift: 0,
  },
): Note3DPlacement {
  if (keyGeo.isBlack) {
    const clampedBottomY = Math.max(NOTE_3D_BLACK_INSIDE_FLOOR_Y, bottomY);
    const visibleLen = topY - clampedBottomY;
    if (topY <= NOTE_3D_BLACK_TIMING_HIT_Y || visibleLen <= 0.002 || noteWidth <= 0.002) {
      out.visible = false;
      return out;
    }
    out.visible = true;
    out.x = keyGeo.x;
    out.width = noteWidth;
    out.bottomY = clampedBottomY;
    out.topY = topY;
    out.leftInset = 0;
    out.rightInset = 0;
    out.wingLift = 0;
    return out;
  }

  const clampedBottomY = Math.max(NOTE_3D_WHITE_INSIDE_FLOOR_Y, bottomY);
  const visibleLen = topY - clampedBottomY;
  if (topY <= NOTE_3D_WHITE_TIMING_HIT_Y || visibleLen <= 0.002 || noteWidth <= 0.002) {
    out.visible = false;
    return out;
  }

  const leftNeighbor = keyByMidi.get(keyGeo.midi - 1);
  const rightNeighbor = keyByMidi.get(keyGeo.midi + 1);
  const hasLeftBlack = Boolean(leftNeighbor && leftNeighbor.isBlack);
  const hasRightBlack = Boolean(rightNeighbor && rightNeighbor.isBlack);

  const noteLeft = keyGeo.x - noteWidth * 0.5;
  const noteRight = keyGeo.x + noteWidth * 0.5;
  const leftInnerX = hasLeftBlack
    ? leftNeighbor!.x + leftNeighbor!.width * 0.5 + NOTE_3D_BLACK_KEY_SIDE_CLEARANCE
    : noteLeft;
  const rightInnerX = hasRightBlack
    ? rightNeighbor!.x - rightNeighbor!.width * 0.5 - NOTE_3D_BLACK_KEY_SIDE_CLEARANCE
    : noteRight;

  const leftBlocked = hasLeftBlack && noteLeft < leftInnerX - 0.0005;
  const rightBlocked = hasRightBlack && noteRight > rightInnerX + 0.0005;

  if (clampedBottomY >= blackKeyStopY || (!leftBlocked && !rightBlocked)) {
    out.visible = true;
    out.x = keyGeo.x;
    out.width = noteWidth;
    out.bottomY = clampedBottomY;
    out.topY = topY;
    out.leftInset = 0;
    out.rightInset = 0;
    out.wingLift = 0;
    return out;
  }

  if (topY <= blackKeyStopY) {
    const effLeft = leftBlocked ? leftInnerX : noteLeft;
    const effRight = rightBlocked ? rightInnerX : noteRight;
    const stemWidth = effRight - effLeft;
    if (stemWidth <= 0.002) {
      out.visible = false;
      return out;
    }
    out.visible = true;
    out.x = (effLeft + effRight) * 0.5;
    out.width = stemWidth;
    out.bottomY = clampedBottomY;
    out.topY = topY;
    out.leftInset = 0;
    out.rightInset = 0;
    out.wingLift = 0;
    return out;
  }

  const leftInset = leftBlocked ? Math.min(0.495, Math.max(0, (leftInnerX - noteLeft) / noteWidth)) : 0;
  const rightInset = rightBlocked
    ? Math.min(0.495, Math.max(0, (noteRight - rightInnerX) / noteWidth))
    : 0;
  const wingLift = Math.min(1, Math.max(0, (blackKeyStopY - clampedBottomY) / visibleLen));

  out.visible = true;
  out.x = keyGeo.x;
  out.width = noteWidth;
  out.bottomY = clampedBottomY;
  out.topY = topY;
  out.leftInset = leftInset;
  out.rightInset = rightInset;
  out.wingLift = wingLift;
  return out;
}

export interface NoteRectCandidate {
  sourceIndex: number;
  midi: number;
  bottomY: number;
  topY: number;
  hitY: number;
  active: boolean;
}

/**
 * Reusable scratch pool that resolves non-overlapping vertical [bottomY, topY]
 * intervals per MIDI key (21..108) without per-frame allocations.
 */
export class NoteRectLayoutPool {
  readonly items: NoteRectCandidate[];
  private readonly lastIdxByKey = new Int32Array(88);
  private readonly sortedIndices: number[] = [];
  private readonly compareByBottomY: (a: number, b: number) => number;
  count = 0;

  constructor(capacity: number) {
    this.items = Array.from({ length: capacity }, () => ({
      sourceIndex: 0,
      midi: 60,
      bottomY: 0,
      topY: 0,
      hitY: Number.NaN,
      active: false,
    }));
    this.compareByBottomY = (a: number, b: number): number =>
      this.items[a]!.bottomY - this.items[b]!.bottomY;
  }

  reset(): void {
    this.count = 0;
    this.lastIdxByKey.fill(-1);
  }

  /**
   * Returns the most recently pushed bottomY for `midi`, or null if none.
   */
  peekLastBottomY(midi: number): number | null {
    const keyIdx = midi - 21;
    if (keyIdx < 0 || keyIdx >= 88) return null;
    const slot = this.lastIdxByKey[keyIdx]!;
    return slot !== -1 ? this.items[slot]!.bottomY : null;
  }

  /**
   * Appends a candidate in ascending bottomY order (time-sorted MIDI notes).
   * Coalesces simultaneous same-key strikes and clamps earlier rectangles so
   * consecutive presses never overlap.
   */
  pushOrdered(
    sourceIndex: number,
    midi: number,
    bottomY: number,
    topY: number,
    hitY: number,
    minGap: number,
    coalesceThreshold = 0.004,
  ): void {
    const keyIdx = midi - 21;
    if (keyIdx < 0 || keyIdx >= 88) return;

    const prevSlot = this.lastIdxByKey[keyIdx]!;
    if (prevSlot !== -1) {
      const prev = this.items[prevSlot]!;
      if (bottomY - prev.bottomY <= coalesceThreshold) {
        if (topY > prev.topY) {
          prev.topY = topY;
          prev.sourceIndex = sourceIndex;
        }
        return;
      }

      const maxPrevTop = bottomY - minGap;
      if (prev.topY > maxPrevTop) {
        prev.topY = maxPrevTop;
        const prevHitY = Number.isNaN(prev.hitY) ? hitY : prev.hitY;
        if (prev.topY - Math.max(prevHitY, prev.bottomY) <= 0.002) {
          prev.active = false;
        }
      }
    }

    if (this.count >= this.items.length) return;
    const item = this.items[this.count]!;
    item.sourceIndex = sourceIndex;
    item.midi = midi;
    item.bottomY = bottomY;
    item.topY = topY;
    item.hitY = hitY;
    item.active = true;
    this.lastIdxByKey[keyIdx] = this.count;
    this.count += 1;
  }

  /**
   * Appends an unordered candidate (e.g. circular-buffer live bars).
   * Call `resolveUnordered(hitY, minGap)` once all candidates are pushed.
   */
  pushUnordered(
    sourceIndex: number,
    midi: number,
    bottomY: number,
    topY: number,
    hitY?: number,
  ): void {
    const keyIdx = midi - 21;
    if (keyIdx < 0 || keyIdx >= 88 || this.count >= this.items.length) return;
    const item = this.items[this.count]!;
    item.sourceIndex = sourceIndex;
    item.midi = midi;
    item.bottomY = bottomY;
    item.topY = topY;
    item.hitY = hitY ?? Number.NaN;
    item.active = true;
    this.count += 1;
  }

  /**
   * Resolves per-key overlaps for unordered candidates in ascending bottomY order.
   */
  resolveUnordered(hitY: number, minGap: number): void {
    if (this.count <= 1) return;
    this.sortedIndices.length = this.count;
    for (let i = 0; i < this.count; i++) {
      this.sortedIndices[i] = i;
    }
    this.sortedIndices.sort(this.compareByBottomY);
    this.lastIdxByKey.fill(-1);

    for (let s = 0; s < this.count; s++) {
      const idx = this.sortedIndices[s]!;
      const item = this.items[idx]!;
      const keyIdx = item.midi - 21;
      const prevSlot = this.lastIdxByKey[keyIdx]!;
      if (prevSlot !== -1) {
        const prev = this.items[prevSlot]!;
        if (item.bottomY - prev.bottomY <= 0.002) {
          if (item.topY > prev.topY) {
            prev.topY = item.topY;
            prev.sourceIndex = item.sourceIndex;
          }
          item.active = false;
          continue;
        }
        const maxPrevTop = item.bottomY - minGap;
        if (prev.topY > maxPrevTop) {
          prev.topY = maxPrevTop;
          const prevHitY = Number.isNaN(prev.hitY) ? hitY : prev.hitY;
          if (prev.topY - Math.max(prevHitY, prev.bottomY) <= 0.002) {
            prev.active = false;
          }
        }
      }
      this.lastIdxByKey[keyIdx] = idx;
    }
  }
}

/**
 * Indexes each time-sorted MIDI note to the immediately following note on the
 * same key (21..108) so falling-note layout can clamp overlapping same-key tails
 * even after the subsequent strike passes below the piano hit line.
 */
export function buildNextSameKeyMap(
  notes: readonly MidiNote[],
  out: Map<MidiNote, MidiNote> = new Map(),
): Map<MidiNote, MidiNote> {
  out.clear();
  const lastByKey = new Array<MidiNote | undefined>(88);
  for (let i = 0; i < notes.length; i++) {
    const note = notes[i]!;
    const keyIdx = note.midi - 21;
    if (keyIdx < 0 || keyIdx >= 88) continue;
    const prev = lastByKey[keyIdx];
    if (prev) {
      out.set(prev, note);
    }
    lastByKey[keyIdx] = note;
  }
  return out;
}

/**
 * Computes the vertical gap between two consecutive strikes on the same key,
 * preserving at least 55% of ultra-fast double-note separation so rapid strikes
 * remain visually distinct instead of vanishing.
 */
export function computeConsecutiveNoteGap(
  verticalSeparation: number,
  targetMinGap: number,
): number {
  if (verticalSeparation <= 0) return 0;
  return Math.min(targetMinGap, verticalSeparation * 0.45);
}

/**
 * Resolves a falling note's upper Y edge, clamping against the next non-coalesced
 * strike on the same key so an earlier overlapping note never pops back up after
 * the subsequent strike finishes.
 */
export function resolveStudioFallingNoteTopY(
  note: MidiNote,
  bottomY: number,
  rawNoteLen: number,
  fallSpeed: number,
  minNoteGap: number,
  nextSameKeyByNote: ReadonlyMap<MidiNote, MidiNote>,
  coalesceThreshold = NOTE_COALESCE_THRESHOLD,
): number {
  let topY = bottomY + rawNoteLen;
  let next = nextSameKeyByNote.get(note);
  while (next && (next.time - note.time) * fallSpeed <= coalesceThreshold) {
    next = nextSameKeyByNote.get(next);
  }
  if (next) {
    const separation = (next.time - note.time) * fallSpeed;
    const gap = computeConsecutiveNoteGap(separation, minNoteGap);
    const maxTopY = bottomY + separation - gap;
    if (topY > maxTopY) {
      topY = maxTopY;
    }
  }
  return topY;
}
