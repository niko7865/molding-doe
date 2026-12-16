/** Dense row-major matrix. Designs here are small (tens of runs, tens of terms), so clarity beats speed. */
export type Matrix = number[][]

export function transpose(a: Matrix): Matrix {
  if (a.length === 0) return []
  return a[0].map((_, j) => a.map((row) => row[j]))
}

export function matMul(a: Matrix, b: Matrix): Matrix {
  const n = b[0]?.length ?? 0
  return a.map((row) =>
    Array.from({ length: n }, (_, j) => {
      let s = 0
      for (let k = 0; k < row.length; k++) s += row[k] * b[k][j]
      return s
    }),
  )
}

export function matVec(a: Matrix, x: number[]): number[] {
  return a.map((row) => dot(row, x))
}

export function dot(a: number[], b: number[]): number {
  let s = 0
  for (let i = 0; i < a.length; i++) s += a[i] * b[i]
  return s
}

/** X'X for a model matrix X. */
export function crossProduct(x: Matrix): Matrix {
  const p = x[0]?.length ?? 0
  const out: Matrix = Array.from({ length: p }, () => new Array(p).fill(0))
  for (const row of x) {
    for (let i = 0; i < p; i++) {
      if (row[i] === 0) continue
      for (let j = i; j < p; j++) out[i][j] += row[i] * row[j]
    }
  }
  for (let i = 0; i < p; i++) for (let j = 0; j < i; j++) out[i][j] = out[j][i]
  return out
}

/**
 * Inverse of a square matrix by Gauss–Jordan elimination with partial pivoting.
 * Returns null when the matrix is singular to working precision (e.g. aliased model terms).
 */
export function inverse(a: Matrix): Matrix | null {
  const n = a.length
  const m = a.map((row, i) => [...row, ...Array.from({ length: n }, (_, j) => (i === j ? 1 : 0))])
  const scale = Math.max(1e-300, ...a.map((row, i) => Math.abs(row[i])))
  const tol = 1e-10 * scale
  for (let col = 0; col < n; col++) {
    let pivot = col
    for (let r = col + 1; r < n; r++) if (Math.abs(m[r][col]) > Math.abs(m[pivot][col])) pivot = r
    if (Math.abs(m[pivot][col]) <= tol) return null
    ;[m[col], m[pivot]] = [m[pivot], m[col]]
    const p = m[col][col]
    for (let j = 0; j < 2 * n; j++) m[col][j] /= p
    for (let r = 0; r < n; r++) {
      if (r === col || m[r][col] === 0) continue
      const f = m[r][col]
      for (let j = 0; j < 2 * n; j++) m[r][j] -= f * m[col][j]
    }
  }
  return m.map((row) => row.slice(n))
}

/**
 * Indices of a maximal set of linearly independent columns, chosen left to right.
 * Used to tell which model terms a design can estimate and which are aliased with earlier ones.
 */
export function independentColumns(x: Matrix, tol = 1e-9): number[] {
  const p = x[0]?.length ?? 0
  const basis: number[][] = [] // orthonormal vectors so far (Gram–Schmidt)
  const keep: number[] = []
  for (let j = 0; j < p; j++) {
    let v = x.map((row) => row[j])
    const norm0 = Math.sqrt(dot(v, v))
    if (norm0 === 0) continue
    for (let pass = 0; pass < 2; pass++) {
      for (const q of basis) {
        const c = dot(v, q)
        v = v.map((vi, i) => vi - c * q[i])
      }
    }
    const norm = Math.sqrt(dot(v, v))
    if (norm > tol * norm0 * Math.sqrt(x.length)) {
      basis.push(v.map((vi) => vi / norm))
      keep.push(j)
    }
  }
  return keep
}

/**
 * Lower-triangular Cholesky factor L of a symmetric positive-definite matrix A = L·L'.
 * Returns null if A is not positive definite to working precision.
 */
export function cholesky(a: Matrix): Matrix | null {
  const n = a.length
  if (n === 0) return []
  const l: Matrix = Array.from({ length: n }, () => new Array(n).fill(0))
  const scale = Math.max(1e-300, ...a.map((row, i) => Math.abs(row[i])))
  const tol = 1e-12 * scale
  for (let i = 0; i < n; i++) {
    for (let j = 0; j <= i; j++) {
      let s = a[i][j]
      for (let k = 0; k < j; k++) s -= l[i][k] * l[j][k]
      if (i === j) {
        if (!(s > tol) || !Number.isFinite(s)) return null
        l[i][j] = Math.sqrt(s)
      } else {
        l[i][j] = s / l[j][j]
      }
    }
  }
  return l
}

/** Log-determinant of a symmetric positive-definite matrix, or null if not SPD. */
export function logDet(a: Matrix): number | null {
  if (a.length === 0) return 0
  const l = cholesky(a)
  if (!l) return null
  let sum = 0
  for (let i = 0; i < l.length; i++) sum += Math.log(l[i][i])
  return 2 * sum
}

/** Inverse of a symmetric positive-definite matrix via Cholesky factorization, or null if not SPD. */
export function choleskyInverse(a: Matrix): Matrix | null {
  const n = a.length
  if (n === 0) return []
  const l = cholesky(a)
  if (!l) return null
  const linv: Matrix = Array.from({ length: n }, () => new Array(n).fill(0))
  for (let i = 0; i < n; i++) {
    linv[i][i] = 1 / l[i][i]
    for (let j = 0; j < i; j++) {
      let s = 0
      for (let k = j; k < i; k++) s -= l[i][k] * linv[k][j]
      linv[i][j] = s / l[i][i]
    }
  }
  const inv: Matrix = Array.from({ length: n }, () => new Array(n).fill(0))
  for (let i = 0; i < n; i++) {
    for (let j = i; j < n; j++) {
      let s = 0
      for (let k = j; k < n; k++) s += linv[k][i] * linv[k][j]
      inv[i][j] = s
      inv[j][i] = s
    }
  }
  return inv
}
