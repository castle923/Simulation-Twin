// LaserScan 레이캐스트 (sim 좌표). 랙 셀(occ === 1)·바닥 밖(벽)은 1 m 격자 DDA로, 다른 엔티티는 방향 있는 직사각형으로 맞춘다.
// 각도는 ROS 규약(레이저 x축 기준 반시계 +). sim heading 은 yaw 의 부호 반대라 광선 방향 heading = 레이저 heading - angle.

function gridHit(occ, W, D, ox, oz, dx, dz, maxR) {
  let cx = Math.floor(ox), cz = Math.floor(oz);
  const blocked = (x, z) => x < 0 || z < 0 || x >= W || z >= D || occ[z * W + x] === 1;
  if (blocked(cx, cz)) return 0;
  const sx = dx > 0 ? 1 : -1, sz = dz > 0 ? 1 : -1;
  const tdx = dx !== 0 ? Math.abs(1 / dx) : Infinity, tdz = dz !== 0 ? Math.abs(1 / dz) : Infinity;
  let tx = dx !== 0 ? (dx > 0 ? cx + 1 - ox : ox - cx) * tdx : Infinity;
  let tz = dz !== 0 ? (dz > 0 ? cz + 1 - oz : oz - cz) * tdz : Infinity;
  for (;;) {
    let t;
    if (tx < tz) { t = tx; tx += tdx; cx += sx; } else { t = tz; tz += tdz; cz += sz; }
    if (t > maxR) return Infinity;
    if (blocked(cx, cz)) return t;
  }
}

function boxHit(b, ox, oz, dx, dz) {
  const c = Math.cos(b.h), s = Math.sin(b.h);
  const px = ox - b.x, pz = oz - b.z;
  const u = px * c + pz * s, v = -px * s + pz * c, du = dx * c + dz * s, dv = -dx * s + dz * c;
  let t0 = -Infinity, t1 = Infinity;
  for (const [p, d, lo, hi] of [[u, du, b.u0, b.u1], [v, dv, b.v0, b.v1]]) {
    if (Math.abs(d) < 1e-12) { if (p < lo || p > hi) return Infinity; continue; }
    let a = (lo - p) / d, bb = (hi - p) / d;
    if (a > bb) [a, bb] = [bb, a];
    if (a > t0) t0 = a;
    if (bb < t1) t1 = bb;
    if (t0 > t1) return Infinity;
  }
  if (t1 < 0) return Infinity;
  return t0 >= 0 ? t0 : 0;
}

export function laserScan({ occ, W, D, x, z, heading, obstacles = [], angleMin, angleMax, inc, rangeMin, rangeMax }) {
  const n = Math.round((angleMax - angleMin) / inc) + 1;
  const out = new Array(n);
  const near = obstacles.filter((b) => (b.x - x) ** 2 + (b.z - z) ** 2 < (rangeMax + 3) ** 2);
  for (let i = 0; i < n; i++) {
    const rh = heading - (angleMin + i * inc);
    const dx = Math.cos(rh), dz = Math.sin(rh);
    let r = gridHit(occ, W, D, x, z, dx, dz, rangeMax);
    for (const b of near) { const t = boxHit(b, x, z, dx, dz); if (t < r) r = t; }
    out[i] = r < rangeMin || r > rangeMax ? Infinity : r;
  }
  return out;
}
