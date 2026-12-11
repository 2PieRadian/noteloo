export interface NoteRectCandidate {
  sourceIndex: number;
  midi: number;
  bottomY: number;
  topY: number;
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
  count = 0;

  constructor(capacity: number) {
    this.items = Array.from({ length: capacity }, () => ({
      sourceIndex: 0,
      midi: 60,
      bottomY: 0,
      topY: 0,
      active: false,
    }));
  }

  reset(): void {
    this.count = 0;
    this.lastIdxByKey.fill(-1);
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
        if (prev.topY - Math.max(hitY, prev.bottomY) <= 0.002) {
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
    item.active = true;
    this.lastIdxByKey[keyIdx] = this.count;
    this.count += 1;
  }

  /**
   * Appends an unordered candidate (e.g. circular-buffer live bars).
   * Call `resolveUnordered(hitY, minGap)` once all candidates are pushed.
   */
  pushUnordered(sourceIndex: number, midi: number, bottomY: number, topY: number): void {
    const keyIdx = midi - 21;
    if (keyIdx < 0 || keyIdx >= 88 || this.count >= this.items.length) return;
    const item = this.items[this.count]!;
    item.sourceIndex = sourceIndex;
    item.midi = midi;
    item.bottomY = bottomY;
    item.topY = topY;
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
    this.sortedIndices.sort((a, b) => this.items[a]!.bottomY - this.items[b]!.bottomY);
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
          if (prev.topY - Math.max(hitY, prev.bottomY) <= 0.002) {
            prev.active = false;
          }
        }
      }
      this.lastIdxByKey[keyIdx] = idx;
    }
  }
}
