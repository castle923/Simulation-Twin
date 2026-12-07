// 시안 지게차 경로(src/proto/path.js) 검사: 랙·벽·장애물 관통, 회전율, 위치 연속성.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pose, LOOP_T, FL, STEPS, outerRadius } from '../src/proto/path.js';
import { ROWS, ROW_W, RACK_Z0, BAYS, BAY_W, BLD, COLUMNS_X, COLUMNS_Z, DOORS, DOOR } from '../src/proto/plan.js';

const DT = 0.02;
const box = (x0, z0, x1, z1, name) => ({ name, poly: [[x0, z0], [x1, z0], [x1, z1], [x0, z1]] });
// 랙(열 끝 보호 레일 포함), 기둥 보호 커버, 스테이징 팔레트, 문틀 볼라드, 작업자
const RACKS = ROWS.map((r) => box(r.x0, RACK_Z0 - 0.4, r.x0 + ROW_W, RACK_Z0 + BAYS * BAY_W + 0.4, `rack ${r.label}`));
const OTHERS = [
  ...COLUMNS_X.flatMap((x) => COLUMNS_Z.map((z) => box(x - 0.3, z - 0.3, x + 0.3, z + 0.3, `column ${x},${z}`))),
  ...[[16.8, 7.65], [20.0, 7.65], [16.8, 10.1]].map(([x, z]) => box(x - 0.56, z - 0.56, x + 0.56, z + 0.56, `stage ${x},${z}`)),
  ...DOORS.flatMap((d) => [-1, 1].map((s) => { const x = d.x + s * (DOOR.w / 2 + 0.35); return box(x - 0.1, 0.35, x + 0.1, 0.55, `bollard ${x}`); })),
  box(10.2 - 0.3, 3.2 - 0.3, 10.2 + 0.3, 3.2 + 0.3, 'worker A'),
  box(-3.8 - 0.3, 10.5 - 0.3, -3.8 + 0.3, 10.5 + 0.3, 'worker B'),
];

// 앞축 기준 전방 a~b, 좌우 ±half 사각형
function rect(p, a, b) {
  const sx = -p.fz, sz = p.fx; // 측방
  return [[a, -1], [b, -1], [b, 1], [a, 1]].map(([l, w]) => [p.ax + p.fx * l + sx * w * FL.half, p.az + p.fz * l + sz * w * FL.half]);
}
const body = (p) => rect(p, -FL.back, FL.axleToFace);
const fork = (p) => rect(p, FL.axleToFace, FL.axleToFace + FL.fork);

function overlap(P, Q, eps = 1e-6) {
  for (const poly of [P, Q]) for (let i = 0; i < poly.length; i++) {
    const [x0, z0] = poly[i], [x1, z1] = poly[(i + 1) % poly.length];
    const nx = z1 - z0, nz = x0 - x1;
    const proj = (pp) => pp.map(([x, z]) => x * nx + z * nz);
    const a = proj(P), b = proj(Q);
    if (Math.max(...a) <= Math.min(...b) + eps || Math.max(...b) <= Math.min(...a) + eps) return false;
  }
  return true;
}
const insideBuilding = (poly) => poly.every(([x, z]) => x > BLD.x0 && x < BLD.x1 && z > BLD.z0 && z < BLD.z1);

const samples = [];
for (let t = 0; t < LOOP_T; t += DT) samples.push([t, pose(t)]);

test('루프 길이와 적재 상태 전환(닫힌 루프 2바퀴, 내려놓기 1·들어올리기 1)', () => {
  assert.ok(LOOP_T > 60 && LOOP_T < 200, `LOOP_T=${LOOP_T}`);
  let flips = 0;
  for (let i = 1; i < samples.length; i++) if (samples[i][1].loaded !== samples[i - 1][1].loaded) flips++;
  if (samples[0][1].loaded !== samples[samples.length - 1][1].loaded) flips++;
  assert.equal(flips, 2);
});

test('차체는 랙·벽·장애물과 겹치지 않고, 포크·팔레트는 삽입 구간에서만 랙 안', () => {
  const hits = [];
  let insertedOnce = false;
  for (const [t, p] of samples) {
    const B = body(p), F = fork(p);
    if (!insideBuilding(B) || !insideBuilding(F)) hits.push(`t=${t.toFixed(2)} 건물 밖`);
    for (const o of [...RACKS, ...OTHERS]) if (overlap(B, o.poly)) hits.push(`t=${t.toFixed(2)} 차체-${o.name}`);
    for (const o of OTHERS) if (overlap(F, o.poly)) hits.push(`t=${t.toFixed(2)} 포크-${o.name}`);
    for (const o of RACKS) if (overlap(F, o.poly)) { if (p.insert) insertedOnce = true; else hits.push(`t=${t.toFixed(2)} 포크-${o.name}`); }
  }
  assert.deepEqual(hits.slice(0, 5), [], `겹침 ${hits.length}건`);
  assert.ok(insertedOnce, '삽입 구간에 포크가 랙 칸에 들어가야 함');
});

test('heading 변화율 ≤ v/1.886 (v = 외측 후단 모서리 속도)', () => {
  assert.ok(outerRadius(FL.rPivot) >= FL.outerR && outerRadius(FL.rLane) >= FL.outerR);
  let worst = 0;
  const all = [...samples, [LOOP_T, pose(LOOP_T)]];
  for (let i = 1; i < all.length; i++) {
    const [, a] = all[i - 1], [, b] = all[i];
    let dh = Math.abs(b.h - a.h) % (2 * Math.PI);
    if (dh > Math.PI) dh = 2 * Math.PI - dh;
    if (dh < 1e-9) continue;
    const ra = body(a), rb = body(b);
    const vOut = Math.max(...[0, 3].map((k) => Math.hypot(rb[k][0] - ra[k][0], rb[k][1] - ra[k][1]))); // 후단 두 모서리
    worst = Math.max(worst, (dh * FL.outerR) / vOut);
  }
  assert.ok(worst <= 1.0005, `최악 비율 ${worst.toFixed(4)}`);
});

test('위치·방향 연속(프레임 간 점프 < 0.2 m, 반복 경계 포함)', () => {
  const all = [...samples, [LOOP_T, pose(LOOP_T)]];
  let maxJump = 0, maxTurn = 0;
  for (let i = 1; i < all.length; i++) {
    const a = all[i - 1][1], b = all[i][1];
    maxJump = Math.max(maxJump, Math.hypot(b.x - a.x, b.z - a.z), Math.abs(b.f - a.f));
    let dh = Math.abs(b.h - a.h) % (2 * Math.PI);
    if (dh > Math.PI) dh = 2 * Math.PI - dh;
    maxTurn = Math.max(maxTurn, dh);
  }
  assert.ok(maxJump < 0.2, `최대 점프 ${maxJump.toFixed(3)} m`);
  assert.ok(maxTurn < 0.2, `최대 회전 ${maxTurn.toFixed(3)} rad`);
  const p0 = pose(0), pT = pose(LOOP_T - 1e-6);
  assert.ok(Math.hypot(p0.x - pT.x, p0.z - pT.z) < 1e-3, '루프 시작=끝');
  assert.ok(STEPS.every((s) => s.dur > 0));
});
