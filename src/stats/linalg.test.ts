import { describe, expect, it } from 'vitest'
import { cholesky, choleskyInverse, crossProduct, independentColumns, inverse, logDet, matMul, transpose } from './linalg'

describe('linalg', () => {
  it('inverts a well-conditioned matrix', () => {
    const a = [
      [4, 7, 2],
      [3, 6, 1],
      [2, 5, 3],
    ]
    const inv = inverse(a)!
    const id = matMul(a, inv)
    id.forEach((row, i) => row.forEach((v, j) => expect(v).toBeCloseTo(i === j ? 1 : 0, 12)))
  })

  it('returns null for a singular matrix', () => {
    expect(
      inverse([
        [1, 2],
        [2, 4],
      ]),
    ).toBeNull()
  })

  it('computes X\'X', () => {
    const x = [
      [1, 2],
      [3, 4],
      [5, 6],
    ]
    expect(crossProduct(x)).toEqual(matMul(transpose(x), x))
  })

  it('finds aliased columns', () => {
    // Column 2 = column 0 * column 1 is independent; column 3 duplicates column 2.
    const x = [
      [1, -1, -1, -1],
      [1, 1, -1, -1],
      [1, -1, 1, 1],
      [1, 1, 1, 1],
    ]
    expect(independentColumns(x)).toEqual([0, 1, 2])
  })

  it('computes Cholesky factor and log-determinant for SPD matrices', () => {
    const a = [
      [4, 2, 1],
      [2, 5, 2],
      [1, 2, 6],
    ]
    const l = cholesky(a)!
    expect(l).not.toBeNull()
    const recon = matMul(l, transpose(l))
    recon.forEach((row, i) => row.forEach((v, j) => expect(v).toBeCloseTo(a[i][j], 12)))
    // det([[4, 2, 1], [2, 5, 2], [1, 2, 6]]) = 4*(30-4) - 2*(12-2) + 1*(4-5) = 104 - 20 - 1 = 83
    expect(logDet(a)).toBeCloseTo(Math.log(83), 12)
    expect(logDet([])).toBe(0)
  })

  it('returns null from cholesky and logDet for singular or indefinite matrices', () => {
    expect(
      cholesky([
        [1, 2],
        [2, 4],
      ]),
    ).toBeNull()
    expect(
      logDet([
        [1, 3],
        [3, 1],
      ]),
    ).toBeNull()
  })

  it('computes Cholesky inverse matching inverse for SPD matrices and null otherwise', () => {
    const a = [
      [4, 2, 1],
      [2, 5, 2],
      [1, 2, 6],
    ]
    const cInv = choleskyInverse(a)!
    const gInv = inverse(a)!
    expect(cInv).not.toBeNull()
    cInv.forEach((row, i) => row.forEach((v, j) => expect(v).toBeCloseTo(gInv[i][j], 12)))
    expect(choleskyInverse([])).toEqual([])
    expect(
      choleskyInverse([
        [1, 2],
        [2, 4],
      ]),
    ).toBeNull()
    expect(
      choleskyInverse([
        [1, 3],
        [3, 1],
      ]),
    ).toBeNull()
  })
})
