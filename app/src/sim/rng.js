// 시드 고정 난수 (mulberry32). sim 안의 모든 무작위는 이것만 쓴다.
export function createRng(seed = 42) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    range: (lo, hi) => lo + (hi - lo) * next(),
    int: (n) => Math.floor(next() * n),
    pick: (arr) => arr[Math.floor(next() * arr.length)],
    chance: (p) => next() < p,
    exp: (mean) => -Math.log(1 - next()) * mean,
    // 삼각분포 (최소, 최빈, 최대)
    tri(lo, mode, hi) {
      const u = next(), f = (mode - lo) / (hi - lo);
      return u < f ? lo + Math.sqrt(u * (hi - lo) * (mode - lo)) : hi - Math.sqrt((1 - u) * (hi - lo) * (hi - mode));
    },
    // Zipf(n, s) 표본기: 0..n-1, 0이 가장 인기
    zipf(n, s = 1) {
      const cdf = new Float64Array(n);
      let sum = 0;
      for (let i = 0; i < n; i++) cdf[i] = sum += 1 / Math.pow(i + 1, s);
      return () => {
        const u = next() * sum;
        let lo = 0, hi = n - 1;
        while (lo < hi) { const m = (lo + hi) >> 1; if (cdf[m] < u) lo = m + 1; else hi = m; }
        return lo;
      };
    },
  };
}
