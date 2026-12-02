// 지게차·무인지게차의 차체 footprint, 통로 중앙선 격자, 모서리 원호 경로.
// footprint는 3D 모델(src/scene/models.js buildLift) 치수와 맞춘다. 원점 = 엔티티 x,z, 로컬 +u = heading.
export const FOOT = {
  rear: -1.28, // 카운터웨이트·후방 스캐너 끝
  front: 0.67, // 마스트 앞면
  half: 0.6, // 차체 반폭 (바퀴 포함)
  forkEnd: 1.9, // 포크(팔레트) 끝
  forkHalf: 0.55,
};
export const AMR_FOOT = { rear: -0.55, front: 0.55, half: 0.42 };
export const CLEAR = 2.0; // 노드 여유 거리: 어떤 방향으로 서 있어도 차체·포크가 닿지 않는 반경 (max 1.98 m)
export const ARC_R = [2.0, 1.5, 1.1]; // 모서리 원호 반경 후보 (m). 1.1 m 미만은 최후 수단
export const STACK_R = 1.1; // 랙·트럭 앞 90° 진입 원호 반경 (가정)
export const MAST_GAP = 0.77; // 진입 완료 시 원점 ~ 랙 정면 거리 (마스트 앞 0.1 m 여유)

// 방향 h로 놓인 직사각형(로컬 u0..u1, v0..v1)이 막힌 1 m 셀과 겹치는지 (분리축 검사, 접촉은 허용)
export function obbHits(blocked, x, z, h, u0, u1, v0, v1, eps = 1e-3) {
  const c = Math.cos(h), s = Math.sin(h);
  const px = [], pz = [];
  for (const [u, v] of [[u0, v0], [u1, v0], [u1, v1], [u0, v1]]) { px.push(x + c * u - s * v); pz.push(z + s * u + c * v); }
  const minx = Math.min(...px), maxx = Math.max(...px), minz = Math.min(...pz), maxz = Math.max(...pz);
  const cu = x * c + z * s, cv = -x * s + z * c;
  for (let cz = Math.floor(minz); cz <= Math.floor(maxz); cz++) {
    for (let cx = Math.floor(minx); cx <= Math.floor(maxx); cx++) {
      if (!blocked(cx, cz)) continue;
      if (Math.min(maxx, cx + 1) - Math.max(minx, cx) <= eps) continue;
      if (Math.min(maxz, cz + 1) - Math.max(minz, cz) <= eps) continue;
      let pu0 = Infinity, pu1 = -Infinity, pv0 = Infinity, pv1 = -Infinity;
      for (const [qx, qz] of [[cx, cz], [cx + 1, cz], [cx + 1, cz + 1], [cx, cz + 1]]) {
        const pu = qx * c + qz * s - cu, pv = -qx * s + qz * c - cv;
        if (pu < pu0) pu0 = pu; if (pu > pu1) pu1 = pu; if (pv < pv0) pv0 = pv; if (pv > pv1) pv1 = pv;
      }
      if (Math.min(pu1, u1) - Math.max(pu0, u0) <= eps) continue;
      if (Math.min(pv1, v1) - Math.max(pv0, v0) <= eps) continue;
      return true;
    }
  }
  return false;
}
export const bodyHits = (blocked, x, z, h) => obbHits(blocked, x, z, h, FOOT.rear, FOOT.front, -FOOT.half, FOOT.half);
export const forkHits = (blocked, x, z, h) => obbHits(blocked, x, z, h, FOOT.front, FOOT.forkEnd, -FOOT.forkHalf, FOOT.forkHalf);
export const liftHits = (blocked, x, z, h) => bodyHits(blocked, x, z, h) || forkHits(blocked, x, z, h);

// 노드(정수 좌표 격자점)마다 가장 가까운 막힌 셀·벽까지 거리
export function buildClearance(blocked, W, D) {
  const w = W + 1, out = new Float32Array(w * (D + 1));
  for (let j = 0; j <= D; j++) {
    for (let i = 0; i <= W; i++) {
      let best = Math.min(i, W - i, j, D - j, 3);
      for (let cz = j - 3; cz < j + 3; cz++) {
        for (let cx = i - 3; cx < i + 3; cx++) {
          if (!blocked(cx, cz)) continue;
          const dx = Math.max(cx - i, 0, i - (cx + 1)), dz = Math.max(cz - j, 0, j - (cz + 1));
          const d = Math.hypot(dx, dz);
          if (d < best) best = d;
        }
      }
      out[j * w + i] = best;
    }
  }
  return out;
}

// ---- 경로 원소: 직선(t:0) / 원호(t:1). rev = 후진(heading = 진행방향 + π)
export function linePrim(ax, az, bx, bz, rev) {
  const len = Math.hypot(bx - ax, bz - az);
  return { t: 0, ax, az, bx, bz, dx: len ? (bx - ax) / len : 1, dz: len ? (bz - az) / len : 0, len, rev };
}
// 모서리 C에서 방향 d1 → d2(직교)로 도는 반경 r 원호
export function arcPrim(C, d1, d2, r, rev) {
  const ox = C[0] - r * d1[0] + r * d2[0], oz = C[1] - r * d1[1] + r * d2[1];
  const sg = d1[0] * d2[1] - d1[1] * d2[0] > 0 ? 1 : -1;
  const a0 = Math.atan2(-d2[1], -d2[0]);
  return { t: 1, ox, oz, r, a0, sg, len: (r * Math.PI) / 2, rev };
}
// 같은 원호를 거꾸로(끝 → 시작) 후진으로
export function reverseArc(p) {
  return { ...p, a0: p.a0 + (p.sg * p.len) / p.r, sg: -p.sg, rev: !p.rev };
}
// 기록된 두 자세 사이 보간 (후퇴 때 지나온 자취를 그대로 되짚는다)
export function posePrim(a, b) {
  return { t: 2, ax: a[0], az: a[1], ah: a[2], bx: b[0], bz: b[1], bh: b[2], len: Math.hypot(b[0] - a[0], b[1] - a[1]), rev: false };
}
export function primPose(p, s) {
  if (p.t === 2) {
    const u = p.len ? s / p.len : 1;
    let dh = (p.bh - p.ah) % (2 * Math.PI); if (dh > Math.PI) dh -= 2 * Math.PI; else if (dh < -Math.PI) dh += 2 * Math.PI;
    return [p.ax + (p.bx - p.ax) * u, p.az + (p.bz - p.az) * u, p.ah + dh * u];
  }
  if (p.t === 0) return [p.ax + p.dx * s, p.az + p.dz * s, Math.atan2(p.dz, p.dx) + (p.rev ? Math.PI : 0)];
  const th = p.a0 + (p.sg * s) / p.r;
  return [p.ox + p.r * Math.cos(th), p.oz + p.r * Math.sin(th), th + (p.sg * Math.PI) / 2 + (p.rev ? Math.PI : 0)];
}
export const primEnd = (p) => { const [x, z] = primPose(p, p.len); return [x, z]; };

function arcHits(blocked, C, d1, d2, r, rev) {
  const p = arcPrim(C, d1, d2, r, rev);
  for (let k = 0; k <= 12; k++) {
    const [x, z, h] = primPose(p, (p.len * k) / 12);
    if (liftHits(blocked, x, z, h)) return true;
  }
  return false;
}

// 꺾은선 pts → 직선 + 모서리 원호. 원호 반경은 충돌 없는 가장 큰 값.
// 180° 되돌아가는 꺾임은 원호 없이 그 자리에서 전진/후진을 바꾼다.
export function buildPrims(blocked, pts, rev) {
  const n = pts.length - 1;
  const prims = [];
  if (n < 1) return prims;
  const dir = [], len = [];
  for (let k = 0; k < n; k++) {
    const dx = pts[k + 1][0] - pts[k][0], dz = pts[k + 1][1] - pts[k][1], l = Math.hypot(dx, dz);
    len.push(l); dir.push(l ? [dx / l, dz / l] : [1, 0]);
  }
  let cur = pts[0], used = 0;
  for (let k = 0; k < n; k++) {
    if (k === n - 1) { if (Math.hypot(pts[n][0] - cur[0], pts[n][1] - cur[1]) > 1e-6) prims.push(linePrim(cur[0], cur[1], pts[n][0], pts[n][1], rev)); break; }
    const C = pts[k + 1], d1 = dir[k], d2 = dir[k + 1];
    const dot = d1[0] * d2[0] + d1[1] * d2[1];
    if (dot < -0.99) { // 되돌아감: 원호 없이 방향 전환
      prims.push(linePrim(cur[0], cur[1], C[0], C[1], rev));
      rev = !rev; cur = C; used = 0; continue;
    }
    if (dot > 0.99) continue;
    const rmax = Math.min(len[k] - used, k + 1 === n - 1 ? len[k + 1] : len[k + 1] / 2);
    let r = 0;
    for (const c of [...ARC_R, 0.8, 0.5, 0.3]) if (c <= rmax + 1e-9 && !arcHits(blocked, C, d1, d2, c, rev)) { r = c; break; }
    if (!r) r = Math.min(0.15, rmax);
    const sx = C[0] - r * d1[0], sz = C[1] - r * d1[1];
    if (Math.hypot(sx - cur[0], sz - cur[1]) > 1e-6) prims.push(linePrim(cur[0], cur[1], sx, sz, rev));
    prims.push(arcPrim(C, d1, d2, r, rev));
    cur = [C[0] + r * d2[0], C[1] + r * d2[1]];
    used = r;
  }
  return prims;
}

// 통로 중앙선 위 점 P(랙 베이 정면)에서 normal n 방향(랙·트럭 쪽)으로 90° 돌아 진입하는 경로.
// 현재 위치(x,z,h)는 같은 중앙선 위라고 본다. faceDist = 중앙선 ~ 정면 거리.
export function stackPrims(x, z, h, P, n, faceDist) {
  const t = Math.abs(n[0]) > 0.5 ? [0, 1] : [1, 0];
  const along = Math.cos(h) * t[0] + Math.sin(h) * t[1];
  if (Math.abs(along) < 0.7 && Math.cos(h) * n[0] + Math.sin(h) * n[1] > 0.7) {
    // 이미 정면을 보고 있으면 곧장 전진
    const dist = (P[0] - x) * n[0] + (P[1] - z) * n[1] + faceDist - MAST_GAP;
    return dist > 1e-6 ? [linePrim(x, z, x + n[0] * dist, z + n[1] * dist, false)] : [];
  }
  const sgn = along >= 0 ? 1 : -1;
  const d1 = [t[0] * sgn, t[1] * sgn];
  const r = STACK_R;
  const S = [P[0] - r * d1[0], P[1] - r * d1[1]];
  const prims = [];
  const lx = S[0] - x, lz = S[1] - z;
  if (Math.hypot(lx, lz) > 1e-6) prims.push({ ...linePrim(x, z, S[0], S[1], lx * d1[0] + lz * d1[1] < 0), approach: true });
  prims.push(arcPrim(P, d1, n, r, false));
  const E = [P[0] + r * n[0], P[1] + r * n[1]];
  const ins = Math.max(0, faceDist - r - MAST_GAP);
  if (ins > 1e-6) prims.push(linePrim(E[0], E[1], E[0] + n[0] * ins, E[1] + n[1] * ins, false));
  return prims;
}
// 진입 경로를 되짚어 중앙선으로 후진 복귀
export function retreatPrims(stack) {
  const out = [];
  for (let k = stack.length - 1; k >= 0; k--) {
    const p = stack[k];
    if (p.approach) continue;
    out.push(p.t === 1 ? reverseArc(p) : linePrim(p.bx, p.bz, p.ax, p.az, !p.rev));
  }
  return out;
}
