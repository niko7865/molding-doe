/**
 * Monotone (isotonic) smoothing by pool-adjacent-violators. It assumes nothing about the curve's
 * shape, only its direction, so a noisy reading that goes the wrong way is averaged with its
 * neighbours instead of being fitted to a model that can fail to level off. It never extrapolates.
 */

/** Least-squares non-decreasing fit to `ys` (taken in order), with optional weights. */
export function isotonicIncreasing(ys: number[], weights?: number[]): number[] {
  const blocks: { sum: number; w: number; n: number }[] = []
  ys.forEach((y, i) => {
    const w = weights?.[i] ?? 1
    blocks.push({ sum: y * w, w, n: 1 })
    while (blocks.length > 1) {
      const b = blocks[blocks.length - 1]
      const a = blocks[blocks.length - 2]
      if (a.sum / a.w <= b.sum / b.w) break
      blocks.splice(blocks.length - 2, 2, { sum: a.sum + b.sum, w: a.w + b.w, n: a.n + b.n })
    }
  })
  return blocks.flatMap((b) => new Array<number>(b.n).fill(b.sum / b.w))
}

/** Non-increasing counterpart of isotonicIncreasing. */
export function isotonicDecreasing(ys: number[], weights?: number[]): number[] {
  return isotonicIncreasing(ys.map((y) => -y), weights).map((y) => (y === 0 ? 0 : -y))
}

/**
 * Monotone fit in whichever direction fits better (smaller sum of squared residuals). Points must
 * already be in x order. Ties go to `prefer`.
 */
export function isotonicAuto(ys: number[], prefer: 'up' | 'down' = 'up'): { values: number[]; direction: 'up' | 'down' } {
  const up = isotonicIncreasing(ys)
  const down = isotonicDecreasing(ys)
  const sse = (fit: number[]) => fit.reduce((s, f, i) => s + (ys[i] - f) ** 2, 0)
  const su = sse(up)
  const sd = sse(down)
  if (su < sd || (su === sd && prefer === 'up')) return { values: up, direction: 'up' }
  return { values: down, direction: 'down' }
}
