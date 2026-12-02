import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSim, SPECS } from '../src/sim/index.js';
import { bodyHits, forkHits, obbHits, AMR_FOOT } from '../src/sim/vehicle.js';

const run = (sim, seconds, each) => {
  for (let i = 0; i < seconds * 10; i++) { sim.step(0.1); each?.(sim); }
};

function blockedCell(sim, e) {
  const G = sim._grids();
  if (e.type === 'truck') return false;
  if (e.type === 'amr') {
    const a = G.ag;
    return e.x < a.x0 || e.z < a.z0 || e.x > a.x0 + a.cols * a.cell || e.z > a.z0 + a.rows * a.cell;
  }
  const cx = Math.floor(e.x), cz = Math.floor(e.z);
  if (cx < 0 || cz < 0 || cx >= G.W || cz >= G.D) return true;
  return G.occ[cz * G.W + cx] === 1;
}

// 차체 footprint(직사각형, 포크 포함)가 랙·벽 셀과 겹치는지. 포크는 랙·트럭 진입 동작(_stack) 중에만 랙 칸 안 허용.
function footprintHit(sim, e) {
  const G = sim._grids();
  const blk = (cx, cz) => cx < 0 || cz < 0 || cx >= G.W || cz >= G.D || G.occ[cz * G.W + cx] === 1;
  if (e.type === 'forklift' || e.type === 'agf') {
    if (bodyHits(blk, e.x, e.z, e.heading)) return 'body';
    if (!e._stack && forkHits(blk, e.x, e.z, e.heading)) return 'fork';
    return null;
  }
  if (e.type === 'amr') return obbHits(blk, e.x, e.z, e.heading, AMR_FOOT.rear, AMR_FOOT.front, -AMR_FOOT.half, AMR_FOOT.half) ? 'amr' : null;
  return null;
}

test('같은 seed → 같은 결과 (600초)', () => {
  const a = createSim({ seed: 7 }), b = createSim({ seed: 7 });
  run(a, 600); run(b, 600);
  assert.equal(a.state.orders.done, b.state.orders.done);
  assert.equal(a.state.entities.length, b.state.entities.length);
  a.state.entities.forEach((e, i) => {
    const f = b.state.entities[i];
    assert.equal(e.id, f.id);
    assert.equal(e.x, f.x);
    assert.equal(e.z, f.z);
  });
  const c = createSim({ seed: 8 });
  run(c, 600);
  assert.notDeepEqual(c.state.entities.map((e) => e.x), a.state.entities.map((e) => e.x));
});

test('속도 ≤ SPECS 최고속도, 랙·벽 셀 침범 없음, 600초 동안 주문·하역 발생', () => {
  const sim = createSim({ seed: 42 });
  let maxRatio = 0, bad = null;
  run(sim, 600, (s) => {
    for (const e of s.state.entities) {
      const r = e.speed / SPECS[e.model].maxSpeed;
      if (r > maxRatio) maxRatio = r;
      assert.ok(e.speed <= SPECS[e.model].maxSpeed + 1e-9, `${e.id} ${e.speed}`);
      if (!bad && blockedCell(s, e)) bad = `${e.id} @ ${e.x.toFixed(2)},${e.z.toFixed(2)} t=${s.state.t}`;
    }
  });
  assert.equal(bad, null);
  assert.ok(sim.state.orders.done > 0, `done=${sim.state.orders.done}`);
  assert.ok(sim.stats.trucksUnloaded >= 1, `trucksUnloaded=${sim.stats.trucksUnloaded}`);
  assert.ok(sim.stats.putaways > 0);
  assert.ok(sim.state.kpi.series.t.length >= 19);
  assert.ok(sim.history.times.length > 500);
  structuredClone(sim.state.layout); // 레이아웃은 직렬화 가능해야 한다 (편집기 복제용)
  JSON.stringify(sim.snapshot());
  const h = sim.history.get(300);
  assert.equal(h.t, 300);
  assert.ok(Array.isArray(h.entities) && h.layout === sim.state.layout);
});

test('approve 전에는 제안이 상태를 바꾸지 않는다', () => {
  const ignore = createSim({ seed: 7 }), rej = createSim({ seed: 7 }), appr = createSim({ seed: 7 });
  let seen = 0, approved = 0;
  const kinds = new Set();
  for (let i = 0; i < 1800 * 10; i++) {
    ignore.step(0.1); rej.step(0.1); appr.step(0.1);
    for (const r of rej.state.recommendations) if (r.status === 'pending') { rej.reject(r.id); seen++; }
    for (const r of appr.state.recommendations) if (r.status === 'pending') { assert.ok(appr.approve(r.id)); approved++; kinds.add(r.kind); }
  }
  assert.ok(seen > 0, '제안이 하나도 생기지 않음');
  assert.deepEqual(rej.state.entities.map((e) => [e.id, e.x, e.z]), ignore.state.entities.map((e) => [e.id, e.x, e.z]));
  assert.equal(rej.state.orders.done, ignore.state.orders.done);
  assert.ok(ignore.state.recommendations.some((r) => r.status === 'expired' || r.status === 'pending'));
  // 승인하면 실제로 달라진다
  assert.ok(approved > 0);
  console.log('승인된 제안 종류', [...kinds].join(','));
  assert.ok(kinds.has('oneway') && kinds.has('walkban'), [...kinds].join(','));
  assert.ok(appr.state.layout.zones.some((z) => z.oneWay));
  assert.notDeepEqual(appr.state.entities.map((e) => [e.x, e.z]), ignore.state.entities.map((e) => [e.x, e.z]));
});

test('setLayout 후 경로 재계산, 계속 진행', () => {
  const sim = createSim({ seed: 42 });
  run(sim, 200);
  const doneBefore = sim.state.orders.done, putBefore = sim.stats.putaways + sim.stats.replenish;
  const L = structuredClone({ ...sim.state.layout, zones: sim.state.layout.zones });
  const r = L.racks.find((k) => k.id === 'R16');
  r.z += 2; // C5 통로 안으로 밀어 넣는다
  const r2 = L.racks.find((k) => k.id === 'R01');
  r2.x += 1;
  sim.setLayout(L);
  assert.equal(sim.state.layout.racks.find((k) => k.id === 'R16').z, r.z);
  const loc = sim.state.inventory.find((l) => l.rackId === 'R16');
  assert.ok(Math.abs(loc.z - (r.z + 0.5)) < 1e-9);
  let bad = null;
  run(sim, 400, (s) => { for (const e of s.state.entities) if (!bad && (blockedCell(s, e) || footprintHit(s, e))) bad = `${e.id} ${e.x},${e.z}`; });
  assert.equal(bad, null);
  assert.ok(sim.state.orders.done > doneBefore);
  assert.ok(sim.stats.putaways + sim.stats.replenish > putBefore);
});

test('findSku 부분 일치와 경로', () => {
  const sim = createSim({ seed: 42 });
  const any = sim.state.inventory.find((l) => l.sku);
  const r = sim.findSku(any.sku.slice(4));
  assert.ok(r && r.loc.sku.includes(any.sku.slice(4)));
  assert.ok(r.path.length >= 2);
  assert.ok(sim.findSku('생수'));
  assert.equal(sim.findSku('없는상품XYZ'), null);
  const mism = sim.state.inventory.filter((l) => l.sku && l.qty !== l.systemQty).length / sim.state.inventory.filter((l) => l.sku).length;
  assert.ok(mism > 0.005 && mism < 0.08, `mismatch ${mism}`);
});

test('성능: 0.1 s 스텝 평균 2 ms 미만', () => {
  const sim = createSim({ seed: 42 });
  run(sim, 120);
  const t0 = performance.now();
  run(sim, 300);
  const per = (performance.now() - t0) / 3000;
  console.log(`step 평균 ${per.toFixed(3)} ms, 엔티티 ${sim.state.entities.length}`);
  assert.ok(per < 2, `${per} ms`);
});

// 1시간: 지게차·무인지게차·AMR footprint가 랙·벽과 겹치지 않고, 경보는 60건 이하
for (const seed of [42, 7]) {
  test(`1시간 footprint 겹침 0, 경보 ≤ 60건 (seed ${seed})`, () => {
    const sim = createSim({ seed });
    const hits = {};
    let first = null;
    run(sim, 3600, (s) => {
      for (const e of s.state.entities) {
        const h = footprintHit(s, e);
        if (h) { hits[h] = (hits[h] || 0) + 1; first ??= `${e.id} ${h} @${e.x.toFixed(2)},${e.z.toFixed(2)} h=${e.heading.toFixed(2)} t=${s.state.t}`; }
      }
    });
    const byType = {};
    for (const a of sim.state.alerts) byType[a.type] = (byType[a.type] || 0) + 1;
    console.log(`seed ${seed}: 경보 ${sim.stats.alertsCreated}건/1h`, JSON.stringify(byType), 'done', sim.state.orders.done, 'pallets', sim.stats.palletsUnloaded, 'putaway', sim.stats.putaways, 'deadlocks', sim.stats.deadlocks);
    assert.deepEqual(hits, {}, first);
    assert.ok(sim.stats.alertsCreated <= 60, `alerts ${sim.stats.alertsCreated}`);
    assert.ok(sim.stats.trucksUnloaded >= 3 && sim.stats.putaways >= 30, 'throughput');
    for (const k of ['uph', 'utilization', 'leadTimeAvg', 'nearMiss', 'overspeed', 'emptyTravelRatio', 'dockTurnAvg']) assert.equal(typeof sim.state.kpi[k], 'number', k);
    assert.ok(sim.state.alerts.every((a) => a.count >= 1));
    if (seed === 42) { assert.ok(byType.proximity, 'proximity'); assert.ok(byType.overspeed, 'overspeed'); }
  });
}
