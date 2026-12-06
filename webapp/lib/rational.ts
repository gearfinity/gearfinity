// Exact rational numbers over BigInt, and Gaussian elimination with them. Used by lib/kin.ts so
// gear rates come out as exact fractions (36/7, 1296/49 ...), which keeps gears that start in
// mesh in mesh for any number of turns. Pure and free of non-erasable TypeScript so Node can
// test it directly. (BigInt() calls, not 0n literals: the app targets ES2017.)

export interface Q {
  /** numerator; the sign lives here */
  n: bigint;
  /** denominator, always > 0, coprime with n */
  d: bigint;
}

const Z = BigInt(0);
const ONE = BigInt(1);

function gcd(a: bigint, b: bigint): bigint {
  if (a < Z) a = -a;
  if (b < Z) b = -b;
  while (b !== Z) {
    const t = a % b;
    a = b;
    b = t;
  }
  return a;
}

/** n/d in lowest terms. Accepts integers (number or bigint). */
export function q(n: number | bigint, d: number | bigint = 1): Q {
  let N = typeof n === "bigint" ? n : BigInt(n);
  let D = typeof d === "bigint" ? d : BigInt(d);
  if (D === Z) throw new RangeError("rational with zero denominator");
  if (D < Z) {
    N = -N;
    D = -D;
  }
  const g = gcd(N, D);
  return g > ONE ? { n: N / g, d: D / g } : { n: N, d: D };
}

export const ZERO: Q = { n: Z, d: ONE };
export const UNIT: Q = { n: ONE, d: ONE };

export const add = (a: Q, b: Q): Q => q(a.n * b.d + b.n * a.d, a.d * b.d);
export const sub = (a: Q, b: Q): Q => q(a.n * b.d - b.n * a.d, a.d * b.d);
export const mul = (a: Q, b: Q): Q => q(a.n * b.n, a.d * b.d);
export const div = (a: Q, b: Q): Q => q(a.n * b.d, a.d * b.n);
export const neg = (a: Q): Q => ({ n: -a.n, d: a.d });
export const isZero = (a: Q): boolean => a.n === Z;
export const eq = (a: Q, b: Q): boolean => a.n === b.n && a.d === b.d;
export const abs = (a: Q): Q => (a.n < Z ? neg(a) : a);
export const sign = (a: Q): number => (a.n > Z ? 1 : a.n < Z ? -1 : 0);
export const toNumber = (a: Q): number => Number(a.n) / Number(a.d);
/** "36/7", or "5" for an integer. */
export const toString = (a: Q): string => (a.d === ONE ? a.n.toString() : `${a.n}/${a.d}`);
/** { n, d } as strings (JSON has no BigInt). */
export const toPlain = (a: Q): { n: string; d: string } => ({ n: a.n.toString(), d: a.d.toString() });
/** |a| < |b| */
export const lessAbs = (a: Q, b: Q): boolean => {
  const x = abs(a), y = abs(b);
  return x.n * y.d < y.n * x.d;
};

/**
 * Reduced row echelon form of a matrix of rationals (rows x cols), in place on a copy.
 * Returns the matrix, the pivot column of each nonzero row, and the rank.
 */
export function rref(rows: Q[][], cols: number): { R: Q[][]; pivots: number[]; rank: number } {
  const R = rows.map((r) => r.slice());
  const pivots: number[] = [];
  let row = 0;
  for (let c = 0; c < cols && row < R.length; c++) {
    let p = -1;
    for (let i = row; i < R.length; i++) if (!isZero(R[i][c])) { p = i; break; }
    if (p < 0) continue;
    [R[row], R[p]] = [R[p], R[row]];
    const inv = div(UNIT, R[row][c]);
    R[row] = R[row].map((x) => mul(x, inv));
    for (let i = 0; i < R.length; i++) {
      if (i === row || isZero(R[i][c])) continue;
      const f = R[i][c];
      R[i] = R[i].map((x, k) => sub(x, mul(f, R[row][k])));
    }
    pivots.push(c);
    row++;
  }
  return { R, pivots, rank: row };
}

/** A basis of the null space of the matrix (vectors x with A x = 0), one per free column. */
export function nullSpace(rows: Q[][], cols: number): { basis: Q[][]; free: number[]; R: Q[][]; pivots: number[] } {
  const { R, pivots } = rref(rows, cols);
  const isPivot = new Set(pivots);
  const free: number[] = [];
  for (let c = 0; c < cols; c++) if (!isPivot.has(c)) free.push(c);
  const basis = free.map((f) => {
    const v: Q[] = new Array(cols).fill(ZERO);
    v[f] = UNIT;
    pivots.forEach((pc, r) => {
      v[pc] = neg(R[r][f]);
    });
    return v;
  });
  return { basis, free, R, pivots };
}
