/** The k-th smallest of `a[0..n)` (0-based) by quickselect. Reorders `a` so everything before index k is no larger. */
export function selectNth(a: Float32Array, n: number, k: number): number {
  let lo = 0, hi = n - 1;
  while (lo < hi) {
    const pivot = a[(lo + hi) >> 1];
    let i = lo, j = hi;
    while (i <= j) {
      while (a[i] < pivot) i++;
      while (a[j] > pivot) j--;
      if (i <= j) { const t = a[i]; a[i] = a[j]; a[j] = t; i++; j--; }
    }
    if (k <= j) hi = j;
    else if (k >= i) lo = i;
    else return a[k];
  }
  return a[k];
}

/** The upper median of `a[0..n)`, 0 for none. Reorders `a`. */
export function medianOf(a: Float32Array, n: number): number {
  return n > 0 ? selectNth(a, n, n >> 1) : 0;
}
