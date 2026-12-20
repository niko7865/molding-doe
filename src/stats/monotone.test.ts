import { describe, expect, it } from 'vitest'
import { isotonicAuto, isotonicDecreasing, isotonicIncreasing } from './monotone'

describe('isotonic smoothing', () => {
  it('pools adjacent violators into their mean', () => {
    expect(isotonicIncreasing([1, 3, 2, 4])).toEqual([1, 2.5, 2.5, 4])
    expect(isotonicIncreasing([5, 4, 3])).toEqual([4, 4, 4])
    expect(isotonicIncreasing([1, 2, 3])).toEqual([1, 2, 3])
  })

  it('cascades pooling backward', () => {
    expect(isotonicIncreasing([1, 4, 5, 0])).toEqual([1, 3, 3, 3])
  })

  it('fits non-increasing data and picks the better direction', () => {
    expect(isotonicDecreasing([10, 6, 7, 3])).toEqual([10, 6.5, 6.5, 3])
    expect(isotonicAuto([52.31, 52.36, 52.4, 52.43, 52.44, 52.46, 52.45]).direction).toBe('up')
    expect(isotonicAuto([9, 7, 8, 5]).direction).toBe('down')
  })

  it('respects weights', () => {
    expect(isotonicIncreasing([2, 1], [3, 1])).toEqual([1.75, 1.75])
  })

  it('avoids negative zero when decreasing blocks average to zero', () => {
    expect(Object.is(isotonicDecreasing([-1, 1])[0], 0)).toBe(true)
  })
})
