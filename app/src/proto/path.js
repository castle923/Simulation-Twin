// 시안 지게차 경로 추종(DOM·three 없음, node 테스트에서 import).
// 기준점 = 앞축 중심(후륜 조향 차량은 앞축 중심이 접선 방향으로 움직임). 모델 원점(포크면)은 앞축 + 0.4 m 전방.
// 닫힌 루프 2바퀴: 1바퀴째 팔레트를 A-03 2단에 넣고, 2바퀴째 다시 꺼내 싣는다 → 반복 끝 순간이동 없음.
import { LEVEL_H, TARGET, slotZ, lineX0, RACK_D, AISLE_X, LANE_Z } from './plan.js';

export const FL = {
  axleToFace: 0.4, // 앞축 → 포크면
  back: 2.125 - 0.4, // 앞축 → 차체 후단(카운터웨이트)
  half: 0.56, // 차폭 1.12 / 2
  fork: 1.1, // 포크·팔레트 전방 길이
  outerR: 1.886, // B20X 외측 최소 회전반경(카운터웨이트 바깥 모서리 기준)
  rLane: 2.0, // 동선 코너: 앞축 중심 회전반경
  rPivot: 0.21, // 랙 앞 90° 진입: 외측(후단 바깥 모서리) 반경 √(1.725²+(0.21+0.56)²) = 1.891 ≥ 1.886
};
export const outerRadius = (r) => Math.hypot(FL.back, r + FL.half);

const L2 = LEVEL_H[TARGET.level];
const PZ = slotZ(TARGET.bay, TARGET.slot); // 넣을 팔레트 중심 z
const PX = lineX0(TARGET.row, TARGET.line) + RACK_D / 2; // 넣을 팔레트 중심 x
export const PAYLOAD_DX = 0.58; // 포크면 → 팔레트 중심
export const RACK_SPOT = { x: PX, y: L2 + 0.008, z: PZ };

const R = FL.rLane, RP = FL.rPivot;
const AX = AISLE_X; // 통로 중앙선
const ZS = 21.7; // 남쪽 가로 동선(랙 남단 레일 19.9와 벽 24 사이)
const XE = 22.8; // 동쪽 세로 동선(벽 24 안쪽)
const Z0 = PZ - RP; // 통로에서 우회전 시작점
const PIV = { x: AX - RP, z: Z0 }; // 회전 중심
const A1 = { x: PIV.x, z: PZ }; // 회전 끝(서쪽을 봄)
const AIN = PX + PAYLOAD_DX + FL.axleToFace; // 삽입 끝 앞축 x(팔레트 중심 = 랙 칸 중심)

// 세그먼트: 직선 L(p→q) / 원호 A(중심 c, 반경 r, 각 a0→a1; 점 = c + r(cos a, sin a), (x,z) 평면)
const L = (p, q) => ({ k: 'L', p, q, len: Math.hypot(q[0] - p[0], q[1] - p[1]) });
const A = (c, r, a0, a1) => ({ k: 'A', c, r, a0, a1, len: r * Math.abs(a1 - a0) });
const PI = Math.PI;

// 루프: 통로 회전점 → 남쪽 출구 → 남측 동선 동쪽 → 동측 북쪽 → 북측 동선(도크 앞) 서쪽 → 통로 진입 → 회전점
const LOOP_PATH = [
  L([AX, Z0], [AX, 19.7]),
  A([AX + R, 19.7], R, PI, PI / 2),
  L([AX + R, ZS], [XE - R, ZS]),
  A([XE - R, ZS - R], R, PI / 2, 0),
  L([XE, ZS - R], [XE, LANE_Z + R]),
  A([XE - R, LANE_Z + R], R, 0, -PI / 2),
  L([XE - R, LANE_Z], [AX + R, LANE_Z]),
  A([AX + R, LANE_Z + R], R, -PI / 2, -PI),
  L([AX, LANE_Z + R], [AX, Z0]),
];
const PIVOT = [A([PIV.x, PIV.z], RP, 0, PI / 2)];
const PIVOT_BACK = [A([PIV.x, PIV.z], RP, PI / 2, 0)];
const INSERT = [L([A1.x, A1.z], [AIN, A1.z])];
const RETRACT = [L([AIN, A1.z], [A1.x, A1.z])];

function at(seg, s) {
  if (seg.k === 'L') {
    const u = s / seg.len, dx = seg.q[0] - seg.p[0], dz = seg.q[1] - seg.p[1];
    return [seg.p[0] + dx * u, seg.p[1] + dz * u, dx / seg.len, dz / seg.len];
  }
  const sg = Math.sign(seg.a1 - seg.a0), a = seg.a0 + sg * (s / seg.r);
  return [seg.c[0] + seg.r * Math.cos(a), seg.c[1] + seg.r * Math.sin(a), -sg * Math.sin(a), sg * Math.cos(a)];
}

const ACC = 0.7; // m/s²
// 주행 단계: 호 길이 격자에 속도 상한 → 전후 가감속 패스 → 시간표
function drive(segs, dir, vLine, vArc, f, flags = {}) {
  const ds = 0.02, pts = [];
  for (const seg of segs) {
    const n = Math.max(1, Math.ceil(seg.len / ds));
    for (let i = 0; i < n; i++) pts.push({ seg, s: (seg.len * i) / n, step: seg.len / n, vmax: seg.k === 'A' ? vArc : vLine });
  }
  const last = segs[segs.length - 1];
  pts.push({ seg: last, s: last.len, step: 0, vmax: 0 });
  const v = pts.map((p) => p.vmax);
  v[0] = 0;
  for (let i = 1; i < v.length; i++) v[i] = Math.min(v[i], Math.sqrt(v[i - 1] ** 2 + 2 * ACC * pts[i - 1].step));
  for (let i = v.length - 2; i >= 0; i--) v[i] = Math.min(v[i], Math.sqrt(v[i + 1] ** 2 + 2 * ACC * pts[i].step));
  const t = [0];
  for (let i = 1; i < pts.length; i++) t.push(t[i - 1] + pts[i - 1].step / Math.max(1e-3, (v[i - 1] + v[i]) / 2));
  return { kind: 'drive', dir, pts, v, tt: t, dur: t[t.length - 1], f, ...flags };
}
const lift = (from, to, flags = {}) => ({ kind: 'lift', from, to, dur: Math.abs(to - from) / 0.32 + 0.3, ...flags });

const TRAVEL = 0.2;
function lap(loaded) {
  const s = [drive(LOOP_PATH, 1, 2.0, 1.1, TRAVEL, { loaded }), drive(PIVOT, 1, 0.45, 0.45, TRAVEL, { loaded })];
  if (loaded) {
    s.push(lift(TRAVEL, L2 + 0.12, { loaded }));
    s.push(drive(INSERT, 1, 0.35, 0.35, L2 + 0.12, { loaded, insert: true }));
    s.push(lift(L2 + 0.12, L2, { loaded, insert: true })); // 끝에서 내려놓음
    s.push(drive(RETRACT, -1, 0.35, 0.35, L2, { loaded: false, insert: true }));
    s.push(lift(L2, TRAVEL, { loaded: false }));
  } else {
    s.push(lift(TRAVEL, L2 + 0.02, { loaded: false }));
    s.push(drive(INSERT, 1, 0.35, 0.35, L2 + 0.02, { loaded: false, insert: true }));
    s.push(lift(L2 + 0.02, L2 + 0.12, { loaded: true, insert: true })); // 들어 올림
    s.push(drive(RETRACT, -1, 0.35, 0.35, L2 + 0.12, { loaded: true, insert: true }));
    s.push(lift(L2 + 0.12, TRAVEL, { loaded: true }));
  }
  s.push(drive(PIVOT_BACK, -1, 0.45, 0.45, TRAVEL, { loaded: !loaded }));
  return s;
}

export const STEPS = [...lap(true), ...lap(false)];
let acc = 0;
for (const st of STEPS) { st.t0 = acc; acc += st.dur; }
export const LOOP_T = acc;

const ease = (u) => (u < 0.5 ? 2 * u * u : 1 - (-2 * u + 2) ** 2 / 2);
// t초의 자세. x,z = 포크면(모델 원점), ax,az = 앞축, h = rotation.y, f = 포크 높이
export function pose(t) {
  t = ((t % LOOP_T) + LOOP_T) % LOOP_T;
  let lo = 0, hi = STEPS.length - 1;
  while (lo < hi) { const m = (lo + hi + 1) >> 1; if (STEPS[m].t0 <= t) lo = m; else hi = m - 1; }
  const st = STEPS[lo], u = t - st.t0;
  let x, z, tx, tz, dir, f, v = 0;
  if (st.kind === 'drive') {
    let a = 0, b = st.tt.length - 1;
    while (a < b - 1) { const m = (a + b) >> 1; if (st.tt[m] <= u) a = m; else b = m; }
    const k = Math.min(1, Math.max(0, (u - st.tt[a]) / Math.max(1e-9, st.tt[b] - st.tt[a])));
    const p = st.pts[a];
    [x, z, tx, tz] = at(p.seg, Math.min(p.s + p.step * k, p.seg.len));
    v = st.v[a] + (st.v[b] - st.v[a]) * k;
    dir = st.dir;
    f = st.f;
  } else {
    // 정지 중: 직전 주행 단계의 끝 자세
    const prev = STEPS[lo - 1] || STEPS[STEPS.length - 1];
    const e = prev.pts[prev.pts.length - 1];
    [x, z, tx, tz] = at(e.seg, e.seg.len);
    dir = prev.dir;
    f = st.from + (st.to - st.from) * ease(Math.min(1, u / st.dur));
  }
  const fx = dir * tx, fz = dir * tz; // 차체 전방(후진이면 진행 접선의 반대)
  return {
    ax: x, az: z, x: x + fx * FL.axleToFace, z: z + fz * FL.axleToFace,
    fx, fz, h: Math.atan2(-fz, fx), f, v, dir, moving: v > 0.02 || st.kind === 'lift',
    loaded: st.loaded, insert: !!st.insert,
  };
}
