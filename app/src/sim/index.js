// 가상 풀필먼트센터 FC-01 시뮬레이션 엔진. 계약: CONTRACT.md "sim 모듈".
// 브라우저·node 공용 순수 ES 모듈. 무작위는 rng.js만 쓴다.
import { SPECS } from './specs.js';
import { createRng } from './rng.js';
import { buildLayout, buildOccupancy, rackAccess, rackApproach, LEVEL_H, FORKLIFT_LIMIT } from './layout.js';
import { astar, simplify, DX, DZ } from './path.js';
import { CLEAR, buildClearance, buildPrims, primPose, primEnd, stackPrims, retreatPrims, bodyHits, forkHits, posePrim, MAST_GAP } from './vehicle.js';

export { SPECS };

const DT = 0.1; // 고정 스텝 (s)
const SUPPRESS = 60; // 같은 쌍·유형 재발 억제 (s)
const GROUP_WIN = 30; // 같은 구역·유형 경보 묶음 창 (s)
const V_ARC = 1.0; // 원호(모서리·랙 진입) 주행 속도 상한 (m/s, 가정)
const MAX_ALERTS = 200;
const HIST = 600;
const BATT_LOW = 20; // %
const AMR_BATT_GO = 25;
const CHARGE_TO = 90;
const PICK_TRI = [5, 8, 15]; // 집품 시간 삼각분포 (s, 가정)
const OUT_TRUCK_CAP = 20; // 출고 트럭 1대당 소포 수 (가정)
const ORDER_BASE = 480; // 시간당 기본 주문 강도 (가정)
// 06:00 시작 기준 시각별 주문 강도 배수 (index = 0..23시, 가정)
const HOUR_PROFILE = [0.3, 0.2, 0.15, 0.15, 0.2, 0.35, 0.7, 0.9, 1.0, 1.1, 1.2, 1.1, 1.0, 1.05, 1.1, 1.2, 1.3, 1.25, 1.15, 1.0, 0.9, 0.8, 0.6, 0.45];
const PROFILE_MAX = 1.3;
const IMPACT_P = 5e-6; // 주행 중 스텝당 충격 확률 (가정)
const PRODUCTS = [
  '생수 2L 6입', '즉석밥 210g 12입', '라면 5입', '키친타월 6롤', '화장지 30롤', '세탁세제 3L', '섬유유연제 2.5L',
  '주방세제 1L', '샴푸 1L', '치약 120g 3입', '칫솔 10입', '물티슈 100매 10팩', '기저귀 대형 60매', '분유 800g',
  '커피믹스 100T', '녹차 티백 50T', '탄산수 500ml 20입', '두유 190ml 24입', '시리얼 600g', '견과류 25봉',
  '참치캔 150g 10입', '햄 통조림 200g 6입', '식용유 1.8L', '올리브유 500ml', '설탕 3kg', '밀가루 2.5kg', '쌀 10kg',
  '고무장갑 5켤레', '지퍼백 대형 50매', '종이컵 1000개', '복사용지 A4 2500매', '건전지 AA 20입', '멀티탭 4구',
  'LED 전구 10W', '수건 10장', '고양이 모래 10L', '강아지 사료 6kg', '접이식 의자', '텀블러 500ml', '프라이팬 28cm',
];
const N_SKU = 2000;
const VEH = { forklift: 1, agf: 1 };

const ang = (a) => { a %= 2 * Math.PI; if (a > Math.PI) a -= 2 * Math.PI; else if (a < -Math.PI) a += 2 * Math.PI; return a; };
const pad = (n, k) => String(n).padStart(k, '0');
const skuId = (i) => `SKU-${10000 + i}`;
const skuName = (i) => PRODUCTS[i % PRODUCTS.length];

// 행동 단위
const go = (x, z, o = {}) => ({ a: 'go', x, z, ...o });
const goTo = (to, o = {}) => ({ a: 'go', to, ...o });
const fork = (h, status) => ({ a: 'fork', h, status });
const wait = (s, status) => ({ a: 'wait', s, status });
const face = (h) => ({ a: 'face', h });
const run = (fn) => ({ a: 'do', fn });

// 히트맵 행: 공정 그룹 [표시명, 포함 구역 type]
const ZONE_GROUPS = [
  ['입고', ['inbound', 'receiving']],
  ['랙 적치', ['rack']],
  ['집품', ['pick', 'amr', 'nogo']],
  ['포장', ['pack']],
  ['분류·출고', ['sort', 'outbound']],
];
const ZONE_GROUP_OF = Object.fromEntries(ZONE_GROUPS.flatMap(([, types], i) => types.map((t) => [t, i])));

export function createSim({ seed = 42, preset = 'fc01' } = {}) {
  const rng = createRng(seed);
  const layout = buildLayout(preset);
  const state = {
    t: 0,
    layout,
    entities: [],
    parcels: [],
    orders: { open: 0, done: 0, created: 0 },
    kpi: {
      uph: 0, utilization: 0, leadTimeAvg: 0, nearMiss: 0, overspeed: 0, emptyTravelRatio: 0, dockTurnAvg: 0,
      series: { t: [], uph: [], util: [], inbound: [], outbound: [], picking: [] },
      statusCounts: { moving: 0, idle: 0, charging: 0, waiting: 0, fault: 0, loading: 0 },
      zoneHourHeat: layout.zones.map(() => new Array(24).fill(0)),
      zoneBins: { binSec: 300, groups: ZONE_GROUPS.map((g) => g[0]), bins: [] }, // 공정 그룹 × 5분 구간, 최근 24개
    },
    alerts: [],
    recommendations: [],
    heat: { gw: layout.W, gd: layout.D, data: new Float32Array(layout.W * layout.D) },
    inventory: [],
    events: [],
  };
  // 내부 집계 (계약 밖)
  const stats = {
    palletsUnloaded: 0, trucksUnloaded: 0, putaways: 0, replenish: 0, picks: 0, shipped: 0,
    emptyDist: 0, totalDist: 0, dockTurns: [], leadTimes: [], doneTimes: [], deadlocks: 0, alertsCreated: 0,
    win: { inbound: 0, outbound: 0, picking: 0 },
  };
  const suppress = new Map();
  let G = null; // 격자 묶음
  let owner = []; // 예약 id → 엔티티 (스텝마다 갱신)
  let zoneWait = [], zoneHeadOn = [];
  let alertSeq = 0, recSeq = 0, orderSeq = 0, parcelSeq = 0;
  let nextTruckT = 8, nextOrderT = 0, outRR = 0;
  const orderQueue = [];
  const podMeta = new Map(); // podId → { home:[x,z], trip }
  const skuPod = new Int16Array(N_SKU);
  const staging = [];
  const outArrivals = []; // { t, dock }
  const snaps = [], times = [];

  // ---------- 격자 ----------
  const mainCell = (x, z) => {
    const cx = Math.floor(x), cz = Math.floor(z);
    return cx < 0 || cz < 0 || cx >= G.W || cz >= G.D ? -1 : cz * G.W + cx;
  };
  const amrCell = (x, z) => {
    const a = G.ag, c = Math.floor((x - a.x0) / a.cell), r = Math.floor((z - a.z0) / a.cell);
    return c < 0 || r < 0 || c >= a.cols || r >= a.rows ? -1 : r * a.cols + c;
  };
  const amrCenter = (i) => [G.ag.x0 + ((i % G.ag.cols) + 0.5) * G.ag.cell, G.ag.z0 + (Math.floor(i / G.ag.cols) + 0.5) * G.ag.cell];
  const amrSnap = (x, z) => {
    const a = G.ag;
    const c = Math.min(a.cols - 1, Math.max(0, Math.floor((x - a.x0) / a.cell)));
    const r = Math.min(a.rows - 1, Math.max(0, Math.floor((z - a.z0) / a.cell)));
    return amrCenter(r * a.cols + c);
  };
  const zoneIdx = (x, z) => { const c = mainCell(x, z); return c < 0 ? -1 : G.zone[c]; };
  const limitAt = (x, z) => { const k = zoneIdx(x, z); return k < 0 ? FORKLIFT_LIMIT : state.layout.zones[k].speedLimit; };

  function buildCosts() {
    const L = state.layout, n = G.W * G.D;
    const vc = G.main.cost, wc = G.walk.cost, mask = G.main.mask;
    const banned = new Set(L.zones.map((z, i) => (z.walkBan && z.walkBan > state.t ? i : -1)).filter((i) => i >= 0));
    for (let i = 0; i < n; i++) {
      const zi = G.zone[i], zt = zi >= 0 ? L.zones[zi].type : null;
      if (G.occ[i]) { vc[i] = 0; wc[i] = 0; }
      else {
        vc[i] = zt === 'walkway' ? 2 : zt === 'pick' || zt === 'pack' || zt === 'sort' || zt === 'outbound' ? 0 : 1;
        wc[i] = zt === 'walkway' ? 1 : zt === 'pick' || zt === 'pack' || zt === 'sort' || zt === 'outbound' ? 1.2 : 2.5;
        if (banned.has(zi)) wc[i] = 60; // 통제 구역: 빠져나갈 때만 지나간다
      }
      mask[i] = 15;
      if (zi >= 0 && L.zones[zi].oneWay) mask[i] = 15 & ~(1 << (L.zones[zi].oneWay === '+x' ? 2 : 3));
    }
    // 차량 노드(정수 격자점): 랙·벽에서 CLEAR 이상 떨어져야 하고, 둘러싼 4셀 모두 차량 통행 가능해야 한다
    const V = G.veh, w = G.W + 1;
    for (let j = 0; j <= G.D; j++) {
      for (let i = 0; i <= G.W; i++) {
        const k = j * w + i;
        let c = G.clear[k] >= CLEAR - 1e-6 ? 1 : 0, m = 15;
        for (const [cx, cz] of [[i - 1, j - 1], [i, j - 1], [i - 1, j], [i, j]]) {
          if (!c) break;
          if (cx < 0 || cz < 0 || cx >= G.W || cz >= G.D) { c = 0; break; }
          const vcc = vc[cz * G.W + cx];
          if (!vcc) c = 0; else if (vcc > c) c = vcc;
          m &= mask[cz * G.W + cx];
        }
        V.cost[k] = c; V.mask[k] = m;
      }
    }
    for (const [px, pz] of state.layout.parking || []) { const k = vnode(px, pz); if (k >= 0 && V.cost[k]) V.cost[k] = 20; } // 주차 자리는 지나가지 않는다
  }
  const blockedCell = (cx, cz) => cx < 0 || cz < 0 || cx >= G.W || cz >= G.D || G.occ[cz * G.W + cx] === 1;
  const vnode = (x, z) => {
    const i = Math.round(x), j = Math.round(z);
    return i < 0 || j < 0 || i > G.W || j > G.D ? -1 : j * (G.W + 1) + i;
  };
  // 막힌 노드면 가장 가까운 통행 가능 노드
  function freeNode(k) {
    const V = G.veh;
    if (k < 0 || V.cost[k] > 0) return k;
    const i0 = k % V.w, j0 = Math.floor(k / V.w);
    for (let r = 1; r <= 6; r++) {
      let best = -1, bd = Infinity;
      for (let j = j0 - r; j <= j0 + r; j++) for (let i = i0 - r; i <= i0 + r; i++) {
        if (i < 0 || j < 0 || i >= V.w || j >= V.h) continue;
        const kk = j * V.w + i, d = (i - i0) ** 2 + (j - j0) ** 2;
        if (V.cost[kk] > 0 && d < bd) { bd = d; best = kk; }
      }
      if (best >= 0) return best;
    }
    return k;
  }

  function rebuildGrids() {
    const L = state.layout, W = L.W, D = L.D, n = W * D;
    const { occ, zone } = buildOccupancy(L);
    const ag = L.amrGrid, n2 = ag.cols * ag.rows;
    G = {
      W, D, occ, zone, ag,
      main: { w: W, h: D, cost: new Float32Array(n), mask: new Uint8Array(n), turn: 0.6, minCost: 1 },
      walk: { w: W, h: D, cost: new Float32Array(n), turn: 0.3, minCost: 1 },
      amrFree: { w: ag.cols, h: ag.rows, cost: new Float32Array(n2).fill(1), turn: 2, minCost: 1, lattice: true },
      amrLoaded: { w: ag.cols, h: ag.rows, cost: new Float32Array(n2).fill(1), turn: 2, minCost: 1, lattice: true },
      resMain: new Int16Array(n),
      resAmr: new Int16Array(n2),
      veh: { w: W + 1, h: D + 1, cost: new Float32Array((W + 1) * (D + 1)), mask: new Uint8Array((W + 1) * (D + 1)), turn: 3, minCost: 1, nodes: true },
    };
    G.clear = buildClearance(blockedCell, W, D);
    buildCosts();
    // 스테이션 쪽 0~3열은 대기·진입 전용: 지나가는 AMR은 피하게 비용을 높인다
    for (let r = 0; r < ag.rows; r++) for (let c = 0; c < 4; c++) { G.amrFree.cost[r * ag.cols + c] = 10; G.amrLoaded.cost[r * ag.cols + c] = 10; }
    for (const p of L.pods) {
      const m = podMeta.get(p.id);
      const c = amrCell(...(m ? m.home : [p.x, p.z]));
      if (c >= 0) G.amrLoaded.cost[c] = 0;
    }
    if (state.heat.data.length !== n) state.heat = { gw: W, gd: D, data: new Float32Array(n) };
    while (zoneWait.length < L.zones.length) { zoneWait.push(0); zoneHeadOn.push(0); }
    zoneWait.length = zoneHeadOn.length = L.zones.length;
    const zh = state.kpi.zoneHourHeat;
    while (zh.length < L.zones.length) zh.push(new Array(24).fill(0));
    zh.length = L.zones.length;
  }

  const gridFor = (e) => (e.type === 'truck' ? null : e.type === 'amr' ? (e.loaded ? G.amrLoaded : G.amrFree) : e.type === 'worker' ? G.walk : G.veh);
  const cellFn = (g) => (g.nodes ? vnode : g.lattice ? amrCell : mainCell);
  const centerOf = (g, c) => (g.nodes ? [c % g.w, Math.floor(c / g.w)] : g.lattice ? amrCenter(c) : [(c % g.w) + 0.5, Math.floor(c / g.w) + 0.5]);
  const vehPath = (e) => { e.path = e._prims ? e._prims.slice(e._pi).map(primEnd) : []; };

  // 지게차·무인지게차: 중앙선 노드 A* → 꺾은선 → 모서리 원호(차체 충돌 검사). 원호 주행 중이면 그 원호는 끝까지 간다.
  function planVeh(e, x, z, avoid = null) {
    const V = G.veh;
    let keep = null, sx = e.x, sz = e.z, sh = e.heading;
    const cur = e._prims && e._prims[e._pi];
    if (cur && cur.t === 1 && e._ps > 1e-6 && e._ps < cur.len - 1e-6) { keep = cur; [sx, sz, sh] = primPose(cur, cur.len); }
    const s = vnode(sx, sz), goal = freeNode(vnode(x, z));
    if (s < 0 || goal < 0) return false;
    const axis = Math.abs(Math.cos(sh)) >= Math.abs(Math.sin(sh)) ? 5 : 10; // 첫 이동은 차체 축 방향(전진·후진)
    const cells = astar(V, s, goal, avoid, axis) || astar(V, s, goal, avoid);
    if (!cells) return false;
    const pts = [[sx, sz], ...simplify(cells, V.w).map((k) => [k % V.w, Math.floor(k / V.w)])];
    if (pts.length > 1 && Math.hypot(pts[1][0] - sx, pts[1][1] - sz) < 1e-6) pts.splice(1, 1);
    if (pts.length > 2) {
      const [a, b, c] = pts;
      if (Math.abs((b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0])) < 1e-6) pts.splice(1, 1);
    }
    let prims = [];
    if (pts.length > 1) prims = buildPrims(blockedCell, pts, Math.abs(ang(Math.atan2(pts[1][1] - sz, pts[1][0] - sx) - sh)) > Math.PI / 2);
    if (keep) { e._prims = [keep, ...prims]; e._pi = 0; } else { e._prims = prims; e._pi = 0; e._ps = 0; }
    vehPath(e);
    return true;
  }

  function pathPoints(g, cells, sx, sz, x, z) {
    const pts = simplify(cells, g.w).map((c) => centerOf(g, c));
    pts[pts.length - 1] = [x, z];
    if (pts.length > 1) {
      const [a, b] = pts;
      if ((Math.abs(sx - a[0]) < 0.05 && Math.abs(b[0] - a[0]) < 1e-6) || (Math.abs(sz - a[1]) < 0.05 && Math.abs(b[1] - a[1]) < 1e-6)) pts.shift();
    }
    return pts;
  }

  function plan(e, x, z, avoid = null, free = false) {
    if (VEH[e.type]) return planVeh(e, x, z, avoid);
    const g = free ? null : gridFor(e);
    if (!g) { e.path = [[x, z]]; return true; }
    const cf = cellFn(g), s = cf(e.x, e.z), goal = cf(x, z);
    if (s < 0 || goal < 0) { e.path = [[x, z]]; return true; }
    const cells = astar(g, s, goal, avoid);
    if (!cells) return false;
    e.path = pathPoints(g, cells, e.x, e.z, x, z);
    return true;
  }

  // ---------- 레이아웃 파생 ----------
  // 레이아웃 객체(스테이션·도크·충전기)의 내부 상태는 id로 따로 둔다. layout은 직렬화 가능해야 한다.
  const metaMap = new Map();
  const M = (o) => { let m = metaMap.get(o.id); if (!m) metaMap.set(o.id, (m = {})); return m; };
  function stationGeom(st) {
    const [px, pz] = amrSnap(st.x, st.z);
    const c = amrCell(px, pz), a = G.ag, col = c % a.cols, row = Math.floor(c / a.cols);
    const at = (cc, rr) => amrCenter(Math.max(0, Math.min(a.rows - 1, rr)) * a.cols + Math.max(0, Math.min(a.cols - 1, cc)));
    M(st).P = [px, pz];
    M(st).Q = [at(col + 2, row), at(col + 3, row)];
    M(st).X = at(col, row - 1);
    M(st).stand = [Math.floor(px - 2.1) + 0.5, Math.floor(pz) + 0.5];
    M(st).trips ??= [];
  }
  const stationsOf = (type) => state.layout.stations.filter((s) => s.type === type);
  const locAccess = (loc) => {
    const r = state.layout.racks.find((k) => k.id === loc.rackId);
    return rackAccess(r, loc.bay);
  };

  function syncInventory() {
    const inv = state.inventory, have = new Map(inv.map((e) => [e.loc, e]));
    const out = [];
    for (const r of state.layout.racks) {
      for (let b = 0; b < r.bays; b++) {
        for (let l = 0; l < r.levels; l++) {
          const loc = `${r.id}-${pad(b + 1, 2)}-${l + 1}`;
          const acc = rackAccess(r, b);
          let e = have.get(loc);
          if (!e) e = { loc, rackId: r.id, bay: b, level: l, sku: null, name: null, qty: 0, systemQty: 0, x: 0, y: 0, z: 0 };
          e.x = acc.bx; e.z = acc.bz; e.y = LEVEL_H[Math.min(l, LEVEL_H.length - 1)];
          out.push(e);
        }
      }
    }
    inv.length = 0;
    inv.push(...out);
  }

  // 막힌 셀 안의 엔티티를 가장 가까운 빈 셀로 옮긴다
  function unstick(e) {
    if (e.type === 'truck' || e.type === 'amr') return;
    if (VEH[e.type]) {
      if (!bodyHits(blockedCell, e.x, e.z, e.heading)) return;
      const k = freeNode(vnode(e.x, e.z));
      if (k < 0) return;
      e.x = k % G.veh.w; e.z = Math.floor(k / G.veh.w);
      e.heading = Math.round(e.heading / (Math.PI / 2)) * (Math.PI / 2);
      e._prims = null; e.path = [];
      return;
    }
    const g = gridFor(e), c = mainCell(e.x, e.z);
    if (c < 0 || g.cost[c] > 0) return;
    const seen = new Set([c]), q = [c];
    while (q.length) {
      const k = q.shift();
      if (g.cost[k] > 0) { e.x = (k % G.W) + 0.5; e.z = Math.floor(k / G.W) + 0.5; return; }
      const kx = k % G.W, kz = Math.floor(k / G.W);
      for (let d = 0; d < 4; d++) {
        const nx = kx + DX[d], nz = kz + DZ[d];
        if (nx < 0 || nz < 0 || nx >= G.W || nz >= G.D) continue;
        const nb = nz * G.W + nx;
        if (!seen.has(nb)) { seen.add(nb); q.push(nb); }
      }
    }
  }

  function replanAll(filter) {
    for (const e of state.entities) {
      if (filter && !filter(e)) continue;
      const act = e._q[0];
      if (act && (act.a === 'go' || act.a === 'station') && !act.free) act.ok = false;
    }
  }

  // ---------- 경보 ----------
  function alert(level, type, key, msg, ents, x, z) {
    const k = `${type}:${key}`, last = suppress.get(k);
    if (last !== undefined && state.t - last < SUPPRESS) return null;
    suppress.set(k, state.t);
    // 최근 30초 안 같은 구역·같은 유형이면 새로 만들지 않고 기존 경보에 합친다
    const zi = zoneIdx(x, z);
    for (let i = state.alerts.length - 1; i >= 0; i--) {
      const b = state.alerts[i];
      if (state.t - b.lastT > GROUP_WIN) { if (state.t - b.t > 600) break; continue; }
      if (b.type === type && b._zi === zi && !b.ack) {
        b.count++; b.lastT = +state.t.toFixed(1); b.msg = msg;
        for (const e of ents) if (!b.entityIds.includes(e.id)) b.entityIds.push(e.id);
        return b;
      }
    }
    stats.alertsCreated++;
    const a = { id: `AL-${pad(++alertSeq, 5)}`, t: +state.t.toFixed(1), level, type, msg, entityIds: ents.map((e) => e.id), x, z, ack: false, count: 1, lastT: +state.t.toFixed(1), _zi: zi };
    state.alerts.push(a);
    if (state.alerts.length > MAX_ALERTS) state.alerts.splice(0, state.alerts.length - MAX_ALERTS);
    state.events.push({ t: a.t, kind: 'alert' });
    return a;
  }

  // ---------- 엔티티 ----------
  function addEntity(id, type, model, name, x, z, extra = {}) {
    const e = {
      id, type, model, name, x, z, heading: 0, speed: 0, forkH: 0, loaded: false, podId: null, battery: 100,
      status: 'idle', task: null, path: [], odometer: 0, hours: 0, impacts: 0, nearMiss: 0, zone: null,
      _q: [], _think: 0, _blk: null, _waitT: 0, _replanAt: 0, _sideAt: 0, _factor: 0.95, _res: type !== 'worker' && type !== 'truck', _ri: 0,
      ...extra,
    };
    state.entities.push(e);
    return e;
  }

  function init() {
    rebuildGrids();
    const L = state.layout;
    for (const p of L.pods) podMeta.set(p.id, { home: [p.x, p.z], trip: null });
    for (const st of L.stations) if (st.type === 'pick') stationGeom(st);
    for (let i = 0; i < N_SKU; i++) skuPod[i] = rng.int(L.pods.length);
    for (const [x, z] of L.staging) staging.push({ x, z, pallet: null, _claim: false });

    syncInventory();
    for (const e of state.inventory) {
      if (!rng.chance(0.85)) continue;
      const si = rng.int(400);
      e.sku = skuId(si); e.name = skuName(si);
      e.qty = e.systemQty = 10 + rng.int(60);
      if (rng.chance(0.03)) e.systemQty = Math.max(0, e.qty + (rng.chance(0.5) ? 1 : -1) * (1 + rng.int(5)));
    }

    const park = L.parking.map(([x, z]) => [Math.round(x), Math.round(z)]); // 차량은 노드 위에 선다
    const fb = [rng.range(55, 90), rng.range(40, 80), rng.range(24, 28), rng.range(27, 33)];
    for (let i = 0; i < 4; i++) {
      addEntity(`FL-0${i + 1}`, 'forklift', 'B20X', `FL-0${i + 1}`, park[i][0], park[i][1], { battery: fb[i], heading: -Math.PI / 2, _park: i, _overspeeder: i === 1 });
    }
    for (let i = 0; i < 2; i++) {
      addEntity(`AGF-0${i + 1}`, 'agf', 'EKS215a', `AGF-0${i + 1}`, park[4 + i][0], park[4 + i][1], { battery: rng.range(35, 85), heading: -Math.PI / 2, _park: 4 + i, control: 'internal', rosPlan: null, rosState: null });
    }
    for (let i = 0; i < 16; i++) {
      const p = L.pods[(i * 5 + 2) % L.pods.length];
      addEntity(`AMR-${pad(i + 1, 2)}`, 'amr', 'P800R', `AMR-${pad(i + 1, 2)}`, p.x, p.z, { battery: rng.range(30, 100), heading: 0 });
    }
    const picks = stationsOf('pick');
    const aliases = ['가람', '나래', '다온', '라온', '마루', '바다'];
    for (let i = 0; i < 6; i++) {
      let x, z, extra = { _role: i < 4 ? 'picker' : i === 4 ? 'runner' : 'checker', alias: `가명 ${aliases[i]}` };
      if (i < 4) { const st = picks[i % picks.length]; [x, z] = M(st).stand; extra._station = st; extra.heading = 0; }
      else if (i === 4) { const pa = stationsOf('pack')[0]; x = pa.x - 1; z = pa.z; }
      else [x, z] = L.places.office;
      addEntity(`W-0${i + 1}`, 'worker', 'worker', `W-0${i + 1}`, x, z, extra);
    }
    for (const d of L.docks) if (d.side === 'out') spawnOutTruck(d, true);
  }

  // ---------- 트럭 ----------
  function spawnOutTruck(dock, atDock) {
    const tr = addEntity(`TR-O${pad(++truckSeq, 3)}`, 'truck', 'truck', `출고 ${dock.id}`, dock.x, atDock ? dock.z - 6 : -30, { heading: -Math.PI / 2, _fixed: true, _dock: dock, _count: 0, _side: 'out' });
    const arrive = () => { dock.occupied = true; M(dock).truck = tr; tr._idleStatus = 'loading'; tr.task = `출고 적재 0/${OUT_TRUCK_CAP}`; tr._arr = state.t; };
    if (atDock) arrive();
    else { tr.task = `${dock.id} 접안`; tr._q.push(go(dock.x, dock.z - 6, { free: true }), run(arrive)); state.events.push({ t: state.t, kind: 'dock' }); }
  }
  let truckSeq = 0;

  function departTruck(tr) {
    const dock = state.layout.docks.find((d) => d.id === tr._dock.id) || tr._dock;
    tr._idleStatus = null;
    tr.task = `${dock.id} 출발`;
    const away = tr._side === 'in' ? dock.z + 30 : dock.z - 30;
    tr._q.push(wait(4, tr._side === 'in' ? 'unloading' : 'loading'), run(() => {
      dock.occupied = false; M(dock).truck = null;
      if (tr._side === 'in') {
        stats.trucksUnloaded++;
        stats.dockTurns.push(state.t - tr._arr); // 도크 회전 시간은 입고 트럭 기준
        if (stats.dockTurns.length > 100) stats.dockTurns.shift();
      }
      else outArrivals.push({ t: state.t + 90, dock });
      state.events.push({ t: state.t, kind: 'dock' });
    }), go(dock.x, away, { free: true }), run(() => { tr._remove = true; }));
  }

  function spawnInTruck() {
    const free = state.layout.docks.filter((d) => d.side === 'in' && !d.occupied && !M(d).incoming);
    if (!free.length) return false;
    const dock = rng.pick(free);
    M(dock).incoming = true;
    const n = 8 + rng.int(SPECS.truck.palletCapacity - 7);
    const tr = addEntity(`TR-I${pad(++truckSeq, 3)}`, 'truck', 'truck', `입고 ${dock.id}`, dock.x, dock.z + 30, { heading: Math.PI / 2, _fixed: true, _dock: dock, _side: 'in' });
    tr.task = `${dock.id} 접안 (팔레트 ${n})`;
    tr._q.push(go(dock.x, dock.z + 6, { free: true }), run(() => {
      dock.occupied = true; M(dock).incoming = false; M(dock).truck = tr;
      tr._pallets = n; tr._claimed = 0; tr._taken = 0; tr._arr = state.t;
      tr._idleStatus = 'unloading'; tr.task = `하역 대기 0/${n}`;
      state.events.push({ t: state.t, kind: 'dock' });
    }));
    return true;
  }

  // ---------- 작업 배정 ----------
  const dist2 = (a, x, z) => (a.x - x) ** 2 + (a.z - z) ** 2;
  const nearest = (list, x, z) => { let b = null, bd = Infinity; for (const o of list) { const d = dist2(o, x, z); if (d < bd) { bd = d; b = o; } } return b; };

  function chargeJob(e) {
    const kind = e.type === 'amr' ? 'amr' : 'forklift';
    const ch = nearest(state.layout.chargers.filter((c) => c.kind === kind && !M(c).by), e.x, e.z);
    if (!ch) {
      if (e.type !== 'amr') parkJob(e, '충전 대기');
      else e.task = '충전 대기';
      return;
    }
    M(ch).by = e;
    e.task = `충전 ${ch.id}`;
    const to = e.type === 'amr' ? () => amrSnap(ch.x, ch.z) : () => [Math.round(ch.x), Math.round(ch.z)];
    e._q.push(goTo(to), { a: 'charge', ch }, run(() => { e.task = null; }));
  }

  function parkJob(e, task = null) {
    const q = state.layout.parking[e._park % state.layout.parking.length], p = [Math.round(q[0]), Math.round(q[1])];
    e.task = task;
    if (dist2(e, p[0], p[1]) > 0.04) e._q.push(go(p[0], p[1]));
  }

  const freeSlot = () => staging.find((s) => !s.pallet && !s._claim);
  function unloadJob(e) {
    const docks = state.layout.docks.filter((d) => d.side === 'in' && M(d).truck && M(d).truck._pallets && M(d).truck._claimed < M(d).truck._pallets && !M(d).busy); // 트럭 한 대엔 지게차 한 대씩
    const dock = nearest(docks, e.x, e.z);
    if (!dock) return false;
    const slot = freeSlot();
    if (!slot) return false;
    const tr = M(dock).truck;
    const off = 0;
    M(dock).busy = e;
    const appr = () => { const x = Math.round(dock.x + off), cz = Math.round(dock.z - 5); return { P: [x, cz], n: [0, 1], faceDist: dock.z - cz, node: [x, cz] }; };
    tr._claimed++; slot._claim = true;
    e.task = `하역 ${dock.id}`;
    e._factor = e._overspeeder && rng.chance(0.1) ? 1.3 : 0.95;
    e._q.push(
      goTo(() => appr().node),
      fork(1.2, 'loading'),
      stackAct(appr, 'loading'),
      wait(3, 'loading'),
      run(() => {
        e.loaded = true; tr._taken++;
        const si = rng.int(400);
        e._pallet = { sku: skuId(si), name: skuName(si), qty: 10 + rng.int(60) };
        stats.palletsUnloaded++; stats.win.inbound++; zoneCount(e.x, e.z);
        tr.task = `하역 ${tr._taken}/${tr._pallets}`;
        if (tr._taken === tr._pallets) departTruck(tr);
      }),
      retreatAct('loading'),
      run(() => { if (M(dock).busy === e) M(dock).busy = null; }),
      fork(0.3, 'loading'),
      go(Math.round(slot.x), Math.round(slot.z)),
      fork(0.15, 'unloading'),
      wait(2, 'unloading'),
      run(() => { e.loaded = false; slot.pallet = e._pallet; e._pallet = null; slot._claim = false; e.task = null; }),
    );
    return true;
  }

  const canReach = (e, loc) => LEVEL_H[loc.level] <= SPECS[e.model].liftHeight + 1e-6;
  const locApproach = (loc) => rackApproach(state.layout.racks.find((k) => k.id === loc.rackId), loc.bay);
  const accessible = (loc) => {
    if (!state.layout.racks.some((k) => k.id === loc.rackId)) return false;
    const [i, j] = locApproach(loc).node, k = vnode(i, j);
    return k >= 0 && G.veh.cost[k] > 0;
  };
  function pickEmpty(e, slot) {
    let loc = null, bd = Infinity;
    for (const l of state.inventory) {
      if (l.sku || l._claim || !canReach(e, l) || !accessible(l)) continue;
      const d = (l.x - slot.x) ** 2 + (l.z - slot.z) ** 2 + l.level * 4;
      if (d < bd) { bd = d; loc = l; }
    }
    return loc;
  }
  // 랙·트럭 정면 90° 진입 / 되짚어 후진 복귀. 이 동안은 포크가 랙 칸 안에 들어가도 된다(_stack).
  const stackAct = (apprFn, status) => ({ a: 'prims', status, stack: true, build: (e) => {
    const a = apprFn();
    e._lastStack = stackPrims(e.x, e.z, e.heading, a.P, a.n, a.faceDist);
    return e._lastStack;
  } });
  const retreatAct = (status) => ({ a: 'prims', status, stack: true, retreat: true, build: (e) => retreatPrims(e._lastStack || []) });
  function putawayJob(e) {
    const slot = staging.find((s) => s.pallet && !s._claim);
    if (!slot) return false;
    let loc = pickEmpty(e, slot);
    if (!loc) return false;
    slot._claim = true; loc._claim = true;
    e.task = `적치 → ${loc.loc}`;
    e._factor = e._overspeeder && rng.chance(0.1) ? 1.3 : 0.95;
    e._q.push(
      go(Math.round(slot.x), Math.round(slot.z)),
      fork(0.15, 'loading'),
      wait(2, 'loading'),
      run(() => { e.loaded = true; e._pallet = slot.pallet; slot.pallet = null; slot._claim = false; }),
      fork(0.3, 'loading'),
      goTo(() => {
        // 랙이 옮겨져 접근할 수 없게 됐으면 다른 빈 칸으로 바꾼다
        if (!accessible(loc)) { const alt = pickEmpty(e, slot); if (alt) { loc._claim = false; loc = alt; loc._claim = true; e.task = `적치 → ${loc.loc}`; } }
        return locApproach(loc).node;
      }),
      { a: 'fork', h: 0, status: 'unloading', hf: () => LEVEL_H[loc.level] },
      stackAct(() => locApproach(loc), 'unloading'),
      wait(3, 'unloading'),
      run(() => {
        const p = e._pallet;
        loc.sku = p.sku; loc.name = p.name; loc.qty = loc.systemQty = p.qty; loc._claim = false;
        e.loaded = false; e._pallet = null; stats.putaways++; zoneCount(e.x, e.z);
      }),
      retreatAct('unloading'),
      fork(0.15, 'unloading'),
      run(() => { e.task = null; }),
    );
    return true;
  }

  function replenishJob(e) {
    let empty = 0;
    for (const l of state.inventory) if (!l.sku) empty++;
    if (empty > 40) return false;
    const cands = state.inventory.filter((l) => l.sku && !l._claim && canReach(e, l) && accessible(l));
    if (!cands.length) return false;
    const loc = rng.pick(cands);
    const stow = stationsOf('stow')[0];
    if (!stow) return false;
    loc._claim = true;
    e.task = `보충 출고 ${loc.loc} → ${stow.id}`;
    e._q.push(
      goTo(() => locApproach(loc).node),
      fork(LEVEL_H[loc.level], 'loading'),
      stackAct(() => locApproach(loc), 'loading'),
      wait(3, 'loading'),
      run(() => {
        if (loc.qty !== loc.systemQty) inventoryAlert(loc, e);
        e.loaded = true; e._pallet = { sku: loc.sku, name: loc.name, qty: loc.qty };
        loc.sku = loc.name = null; loc.qty = loc.systemQty = 0; loc._claim = false; loc._flagged = false;
      }),
      retreatAct('loading'),
      fork(0.3, 'loading'),
      goTo(() => [Math.round(stow.x), Math.round(stow.z)]),
      fork(0.15, 'unloading'),
      wait(2, 'unloading'),
      run(() => { e.loaded = false; e._pallet = null; stats.replenish++; e.task = null; }),
    );
    return true;
  }

  function inventoryAlert(loc, e) {
    if (loc._flagged) return;
    loc._flagged = true;
    alert('info', 'inventory', loc.loc, `재고 불일치 ${loc.loc} ${loc.name}: 실물 ${loc.qty} / 시스템 ${loc.systemQty}`, [e], loc.x, loc.z);
  }

  function thinkVehicle(e) {
    if (e._wantRos) return; // ROS로 넘어갈 차량엔 새 내부 작업을 주지 않는다
    if (e.battery < BATT_LOW || e._force) return chargeJob(e);
    if (e.type === 'forklift' && unloadJob(e)) return;
    if (putawayJob(e)) return;
    if (replenishJob(e)) return;
    parkJob(e);
  }

  function thinkAmr(e) {
    if (e.battery < AMR_BATT_GO || e._force) return chargeJob(e);
    e.task = null;
  }

  function thinkWorker(e) {
    const L = state.layout;
    if (e._role === 'picker') {
      const st = e._station, trip = M(st).trips[0];
      if (trip && trip.ready && !trip.done) { e._q.push(run(() => pickNext(e, trip))); return; }
      if (dist2(e, M(st).stand[0], M(st).stand[1]) > 0.04) { e._q.push(go(M(st).stand[0], M(st).stand[1]), face(0)); return; }
      if (rng.chance(0.00015)) {
        // 떨어진 상품을 주우러 AMR 필드에 잠깐 들어간다 (의도된 금지구역 진입)
        const [sx, sz] = M(st).stand;
        e.task = '떨어진 상품 회수';
        e._q.push(go(sx + 3.2, sz + 0.6, { free: true }), wait(4, 'loading'), go(sx, sz, { free: true }), face(0), run(() => { e.task = null; }));
        return;
      }
      e.task = `${st.id} 집품 대기`;
      e.heading = 0;
      return;
    }
    if (e._role === 'runner') {
      const pa = stationsOf('pack')[0], stow = stationsOf('stow')[0];
      const dests = [['포장 지원', pa ? [pa.x - 1, pa.z] : L.places.office], ['진열 보조', stow ? [stow.x + 2, stow.z - 3] : L.places.office], ['자재 확인', L.places.material]];
      const [name, [x, z]] = dests[e._k = ((e._k ?? -1) + 1 + rng.int(2)) % dests.length];
      e.task = `이동: ${name}`;
      e._q.push(go(Math.floor(x) + 0.5, Math.floor(z) + 0.5, { soft: true }), wait(rng.range(8, 20), 'loading'), run(() => { e.task = null; }));
      return;
    }
    // checker: 재고 실사
    const cands = state.inventory.filter((l) => l.sku);
    if (!cands.length) return;
    const loc = rng.pick(cands);
    e.task = `재고 실사 ${loc.loc}`;
    e._q.push(
      goTo(() => { const a = locAccess(loc); return [a.x, a.z]; }, { soft: true }),
      face(() => locAccess(loc).heading),
      wait(25, 'loading'),
      run(() => { if (loc.sku && loc.qty !== loc.systemQty) inventoryAlert(loc, e); e.task = null; }),
    );
  }

  function pickNext(e, trip) {
    const order = trip.orders.find((o) => !o.picked);
    if (!order) { trip.done = trip.closed = true; e.task = null; return; }
    order.picked = true;
    e.task = `집품 ${order.id} (${order.name})`;
    e._q.push(wait(rng.tri(...PICK_TRI), 'loading'), run(() => { finishPick(order, trip.station); pickNext(e, trip); }));
  }

  // ---------- 주문·AMR ----------
  const hourOf = (t) => Math.floor((6 * 3600 + t) / 3600) % 24;
  function orderArrivals() {
    const lmax = (ORDER_BASE * PROFILE_MAX) / 3600;
    while (nextOrderT <= state.t) {
      if (rng.next() < HOUR_PROFILE[hourOf(nextOrderT)] / PROFILE_MAX) {
        const si = zipf();
        const pod = state.layout.pods[skuPod[si] % state.layout.pods.length];
        orderQueue.push({ id: `ORD-${pad(++orderSeq, 6)}`, sku: skuId(si), name: skuName(si), podId: pod.id, t0: nextOrderT, picked: false });
        state.orders.created++;
      }
      nextOrderT += rng.exp(1 / lmax);
    }
  }
  const zipf = rng.zipf(N_SKU, 0.9);

  function dispatchOrders() {
    const picks = stationsOf('pick');
    let idle = state.entities.filter((e) => e.type === 'amr' && !e._q.length && !e._force && e.battery >= AMR_BATT_GO);
    for (let i = 0; i < orderQueue.length; i++) {
      const o = orderQueue[i];
      const meta = podMeta.get(o.podId);
      if (!meta) { orderQueue.splice(i--, 1); continue; }
      if (meta.trip) {
        if (!meta.trip.closed) { meta.trip.orders.push(o); orderQueue.splice(i--, 1); }
        continue;
      }
      if (!idle.length) continue;
      let st = null;
      for (const s of picks) if (M(s).trips.length < 3 && (!st || M(s).trips.length < M(st).trips.length)) st = s;
      if (!st) continue;
      const pod = state.layout.pods.find((p) => p.id === o.podId);
      const amr = nearest(idle, pod.x, pod.z);
      idle = idle.filter((a) => a !== amr);
      const trip = { pod, station: st, orders: [o], amr, ready: false, done: false, closed: false };
      meta.trip = trip;
      M(st).trips.push(trip);
      orderQueue.splice(i--, 1);
      startTrip(amr, trip, meta);
    }
  }

  function startTrip(e, trip, meta) {
    const { pod, station: st } = trip;
    e.task = `${pod.id} 가지러 이동`;
    e._q.push(
      goTo(() => meta.home),
      run(() => { e.task = `${pod.id} 들어 올림`; }),
      wait(SPECS.P800R.liftTime, 'loading'),
      run(() => { e.loaded = true; e.podId = pod.id; e.task = `${pod.id} → ${st.id}`; }),
      { a: 'station', trip },
      run(() => { e.task = `${pod.id} 반납`; }),
      goTo(() => M(st).X),
      goTo(() => meta.home),
      wait(SPECS.P800R.liftTime, 'unloading'),
      run(() => { e.loaded = false; e.podId = null; meta.trip = null; [pod.x, pod.z] = meta.home; e.task = null; }),
    );
  }

  function finishPick(order, st) {
    stats.picks++; stats.win.picking++;
    zoneCount(M(st).stand[0], M(st).stand[1]);
    const conv = state.layout.conveyors;
    const main = conv[0], sorter = conv[1] ?? conv[0];
    // 메인 컨베이어 위 스테이션 투영점
    const [sx, sz] = M(st).stand;
    let best = null, bd = Infinity, seg = 0;
    for (let i = 0; i < main.points.length - 1; i++) {
      const [ax, az] = main.points[i], [bx, bz] = main.points[i + 1];
      const vx = bx - ax, vz = bz - az, l2 = vx * vx + vz * vz || 1;
      const u = Math.max(0, Math.min(1, ((sx - ax) * vx + (sz - az) * vz) / l2));
      const px = ax + vx * u, pz = az + vz * u, d = (px - sx) ** 2 + (pz - sz) ** 2;
      if (d < bd) { bd = d; best = [px, pz]; seg = i; }
    }
    const pts = [best, ...main.points.slice(seg + 1).map((p) => [...p])];
    const mainEnd = pts.length - 1;
    const outs = state.layout.docks.filter((d) => d.side === 'out');
    const withTruck = outs.filter((d) => M(d).truck && M(d).truck._idleStatus === 'loading');
    const pool = withTruck.length ? withTruck : outs;
    const dock = pool[outRR++ % pool.length];
    const last = pts[pts.length - 1];
    if (dock) pts.push([dock.x, last[1]], [dock.x, dock.z + 0.5]);
    state.parcels.push({ id: `PCL-${pad(++parcelSeq, 6)}`, x: best[0], z: best[1], y: 0.8, _pts: pts, _k: 1, _mainEnd: mainEnd, _v1: main.speed, _v2: sorter.speed, _order: order, _dock: dock });
    addBin(ZONE_GROUP_OF.pack); // 집품 완료 → 포장 후 컨베이어 투입 1건
  }

  function stepParcels() {
    const P = state.parcels;
    for (let i = 0; i < P.length; i++) {
      const p = P[i];
      let s = (p._k <= p._mainEnd ? p._v1 : p._v2) * DT;
      while (s > 0 && p._k < p._pts.length) {
        const [tx, tz] = p._pts[p._k], dx = tx - p.x, dz = tz - p.z, d = Math.hypot(dx, dz);
        if (d > s) { p.x += (dx / d) * s; p.z += (dz / d) * s; s = 0; }
        else { p.x = tx; p.z = tz; s -= d; p._k++; }
      }
      if (p._k >= p._pts.length) {
        P.splice(i--, 1);
        shipParcel(p);
      }
    }
  }

  function shipParcel(p) {
    const o = p._order;
    state.orders.done++;
    stats.shipped++; stats.win.outbound++;
    stats.doneTimes.push(state.t);
    stats.leadTimes.push(state.t - o.t0);
    if (stats.leadTimes.length > 200) stats.leadTimes.shift();
    zoneCount(p.x, p.z);
    state.events.push({ t: +state.t.toFixed(1), kind: 'order' });
    const tr = (p._dock && M(p._dock).truck);
    if (tr && tr._idleStatus === 'loading') {
      tr._count++;
      tr.task = `출고 적재 ${tr._count}/${OUT_TRUCK_CAP}`;
      if (tr._count >= OUT_TRUCK_CAP) departTruck(tr);
    }
  }

  function zoneCount(x, z) {
    const k = zoneIdx(x, z);
    if (k < 0) return;
    state.kpi.zoneHourHeat[k][hourOf(state.t)]++;
    const gi = ZONE_GROUP_OF[state.layout.zones[k].type];
    if (gi != null) addBin(gi);
  }

  function addBin(gi) {
    const zb = state.kpi.zoneBins, t0 = Math.floor(state.t / zb.binSec) * zb.binSec;
    let last = zb.bins[zb.bins.length - 1];
    if (!last || last.t0 !== t0) {
      // 처리 건수가 없던 구간도 빈 열로 채워 시간축이 끊기지 않게
      for (let t = last ? last.t0 + zb.binSec : t0; t <= t0; t += zb.binSec) zb.bins.push({ t0: t, counts: new Array(ZONE_GROUPS.length).fill(0) });
      if (zb.bins.length > 24) zb.bins.splice(0, zb.bins.length - 24);
      last = zb.bins[zb.bins.length - 1];
    }
    last.counts[gi]++;
  }

  // ---------- 이동 ----------
  const tmpCells = [];
  function reserve(e) {
    const amr = e.type === 'amr';
    const res = amr ? G.resAmr : G.resMain, cf = amr ? amrCell : mainCell, me = e._ri;
    let left = (amr ? 0.8 : 3.5) + (e.speed * e.speed) / (2 * SPECS[e.model].decel); // 차량: 차체 앞(포크 1.9 m) + 여유
    tmpCells.length = 0;
    let px = e.x, pz = e.z;
    for (let k = 0; k < e.path.length && left > 0; k++) {
      const [qx, qz] = e.path[k], dd = Math.hypot(qx - px, qz - pz);
      if (dd < 1e-9) continue;
      const lim = Math.min(dd, left);
      for (let s = 0.4; s <= lim + 1e-6; s += 0.4) tmpCells.push(cf(px + ((qx - px) / dd) * s, pz + ((qz - pz) / dd) * s));
      if (dd <= left) tmpCells.push(cf(qx, qz));
      left -= dd; px = qx; pz = qz;
    }
    for (const c of tmpCells) { if (c < 0) continue; const o = res[c]; if (o && o !== me) return owner[o]; }
    for (const c of tmpCells) if (c >= 0) res[c] = me;
    return null;
  }

  function currentGoal(e) {
    const act = e._q[0];
    if (!act || (act.a !== 'go' && act.a !== 'station') || act.free) return null;
    return act;
  }

  function avoidSetFor(e, o) {
    const amr = e.type === 'amr', cf = amr ? amrCell : mainCell, s = new Set();
    if (VEH[e.type]) { // 상대 차량 둘레 2.5 m 안의 노드를 피한다
      for (let j = Math.ceil(o.z - 2.5); j <= o.z + 2.5; j++) for (let i = Math.ceil(o.x - 2.5); i <= o.x + 2.5; i++) {
        if ((i - o.x) ** 2 + (j - o.z) ** 2 <= 6.25) { const k = vnode(i, j); if (k >= 0) s.add(k); }
      }
      return s;
    }
    const add = (x, z) => { const c = cf(x, z); if (c >= 0) s.add(c); };
    add(o.x, o.z);
    add(o.x + Math.cos(o.heading), o.z + Math.sin(o.heading));
    add(o.x - Math.cos(o.heading), o.z - Math.sin(o.heading));
    return s;
  }

  function tryReplan(e, o) {
    const act = currentGoal(e);
    if (!act) return false;
    const avoid = avoidSetFor(e, o);
    const g = gridFor(e), goal = cellFn(g)(act.x, act.z);
    if (avoid.has(goal)) return false;
    const keep = e.path;
    if (plan(e, act.x, act.z, avoid)) return true;
    e.path = keep;
    return false;
  }

  function sideStep(e, o) {
    const g = gridFor(e);
    if (!g || (e._q[0] && e._q[0].side)) return false; // 이미 비키는 중
    if (VEH[e.type]) {
      // 차량은 차체 축을 따라 앞뒤로만 비킨다 (옆으로 미끄러지지 않게)
      const cx = Math.cos(e.heading), cz = Math.sin(e.heading);
      const ax = Math.abs(cx) >= Math.abs(cz) ? [Math.sign(cx), 0] : [0, Math.sign(cz)];
      const cand = [];
      for (const sgn of [1, -1]) for (const d of [2, 3, 4]) {
        const x = Math.round(e.x + ax[0] * sgn * d), z = Math.round(e.z + ax[1] * sgn * d), k = vnode(x, z);
        if (k < 0 || !g.cost[k] || (o.x - x) ** 2 + (o.z - z) ** 2 < 6.25 || dist2(o, x, z) < dist2(o, e.x, e.z)) continue;
        const c = mainCell(x, z);
        if (c >= 0 && G.resMain[c] && G.resMain[c] !== e._ri) continue;
        cand.push([x, z]);
      }
      if (!cand.length) return false;
      const act = currentGoal(e);
      if (act) act.ok = false;
      e._q.unshift(go(...rng.pick(cand), { side: true }), holdAct(e, o));
      return true;
    }
    const cf = cellFn(g), c = cf(e.x, e.z);
    if (c < 0) return false;
    const res = g.lattice ? G.resAmr : G.resMain;
    const avoid = avoidSetFor(e, o);
    const cx = c % g.w, cz = Math.floor(c / g.w);
    const cand = [];
    for (let r = 1; r <= 2; r++) {
      for (let d = 0; d < 4; d++) {
        const nx = cx + DX[d] * r, nz = cz + DZ[d] * r;
        if (nx < 0 || nz < 0 || nx >= g.w || nz >= g.h) continue;
        const nb = nz * g.w + nx;
        if (g.cost[nb] === 0 || avoid.has(nb) || (res[nb] && res[nb] !== e._ri)) continue;
        cand.push(nb);
      }
    }
    if (!cand.length) return false;
    const [x, z] = centerOf(g, rng.pick(cand));
    const act = currentGoal(e);
    if (act) act.ok = false;
    e._q.unshift(go(x, z, { side: true }));
    return true;
  }

  // 양보 뒤에는 상대가 진입 동작을 끝내거나 6 m 이상 멀어질 때까지(최대 15초) 기다린다
  function holdAct(e, o) {
    const until = state.t + 15;
    return { a: 'hold', status: 'waiting', fn: () => {
      const h = o._q[0];
      return state.t > until || dist2(o, e.x, e.z) > 36 || (!(h && h.a === 'prims' && !h.side) && o._blk !== e && o.speed > 0.2);
    } };
  }
  // 차량 교착 해소: 지나온 자취를 그대로 되짚어 약 4 m 후퇴한다 (왔던 길이라 차체가 랙에 닿지 않는다)
  function backoff(e, o) {
    const tr = e._trail || [];
    // 자취를 되짚는 방향이 막은 차량 쪽이면 후퇴하지 않는다
    const back = tr.length && tr[tr.length - 1];
    const first = back && Math.hypot(back[0] - e.x, back[1] - e.z) < 0.3 ? tr[tr.length - 2] : back;
    if (!first || dist2(o, first[0], first[1]) <= dist2(o, e.x, e.z)) return false;
    const prims = [];
    let cur = [e.x, e.z, e.heading], dist = 0;
    while (tr.length && dist < 4) {
      const p = tr.pop();
      const l = Math.hypot(p[0] - cur[0], p[1] - cur[1]);
      if (l < 1e-6) continue;
      prims.push(posePrim(cur, p));
      cur = p; dist += l;
    }
    if (!prims.length) return false;
    const act = currentGoal(e);
    if (act) act.ok = false;
    e._prims = null;
    e._q.unshift({ a: 'prims', status: 'moving', side: true, build: () => prims }, holdAct(e, o));
    return true;
  }

  // 길을 막고 서 있는 놀고 있는 차량을 비킨다
  function nudge(o, e) {
    if (o._q.length || o.type === 'truck' || o.type === 'worker' || o.control === 'ros') return;
    sideStep(o, e);
  }

  function onBlocked(e, o) {
    e.status = 'waiting';
    if (e._blk !== o) { e._blk = o; e._waitT = 0; }
    e._waitT += DT;
    if (e.type !== 'amr') {
      const zi = zoneIdx(e.x, e.z);
      if (zi >= 0) {
        zoneWait[zi] += DT;
        if (Math.cos(o.heading - e.heading) < -0.5) zoneHeadOn[zi] += DT;
      }
    }
    if (e._waitT > 2 && !o._q.length) nudge(o, e);
    const mutual = o._blk === e;
    if (VEH[e.type]) {
      // 차량끼리: 3초 뒤 상대를 피해 재경로, 그래도 서로 막히면 한쪽이 자취를 되짚어 후퇴.
      // 랙·트럭 진입 중(busy)인 쪽은 움직이지 않고, 아니면 목록 뒤쪽이 양보한다.
      const head = e._q[0];
      if (head && head.side && e._waitT > 3) { // 후퇴도 막혔다: 포기하고 상대에게 양보를 넘긴다
        e._q.shift(); e._prims = null; const g = currentGoal(e); if (g) g.ok = false;
        e._cantYield = true; e._waitT = 0;
        return;
      }
      const busy = !!(head && head.a === 'prims');
      const oHead = o._q[0], oBusy = !!(oHead && oHead.a === 'prims' && !oHead.side);
      if (!busy && e._waitT > 3 && state.t >= e._replanAt) { e._replanAt = state.t + 5; e._replanFail = !tryReplan(e, o); }
      const yieldMe = !busy && (mutual ? oBusy || o._cantYield || (e._ri > o._ri && !e._cantYield) : e._waitT > 15);
      if (yieldMe && e._waitT > 4 && state.t >= e._sideAt) {
        e._sideAt = state.t + 6;
        if (!backoff(e, o) && !sideStep(e, o)) e._cantYield = true;
      }
    } else if (e._waitT > 3 && state.t >= e._replanAt) {
      e._replanAt = state.t + 5;
      if (!(mutual && e._ri < o._ri)) {
        e._replanFail = !tryReplan(e, o);
        if (e._replanFail && mutual && !VEH[e.type]) { e._sideAt = state.t + 8; sideStep(e, o); }
      }
    }
    // 교착 경보: 서로 10초 이상 막혀 있고 재경로도 실패했을 때만
    if (mutual && e._waitT >= 10 && o._waitT >= 10 && (e._replanFail || o._replanFail)) {
      const ids = [e.id, o.id].sort();
      if (alert('warn', 'deadlock', ids.join(':'), `교착 감지: ${ids[0]} ↔ ${ids[1]} 서로 10초 이상 대기, 재경로 실패 → 한쪽 후퇴`, [e, o], (e.x + o.x) / 2, (e.z + o.z) / 2)) stats.deadlocks++;
    }
    if (!VEH[e.type] && e._waitT > 10 && state.t >= e._sideAt) { e._sideAt = state.t + 8; sideStep(e, o); }
  }

  function pointAhead(e, d) {
    let px = e.x, pz = e.z;
    for (const [qx, qz] of e.path) {
      const dd = Math.hypot(qx - px, qz - pz);
      if (dd >= d) return [px + ((qx - px) / dd) * d, pz + ((qz - pz) / dd) * d];
      d -= dd; px = qx; pz = qz;
    }
    return [px, pz];
  }

  // 지게차·무인지게차: 직선·원호 경로 원소를 따라간다. heading = 진행 접선(후진이면 +π)이라 차체가 경로에서 벗어나지 않는다.
  function moveVeh(e) {
    const P = e._prims, sp = SPECS[e.model];
    if (!P) { e.speed = 0; return true; }
    while (e._pi < P.length && e._ps >= P[e._pi].len - 1e-9) { e._pi++; e._ps = 0; vehPath(e); }
    if (e._pi >= P.length) { e.speed = 0; e._vx = e._vz = 0; return true; }
    const cur = P[e._pi];
    let vmax = (e.loaded && sp.maxSpeedLoaded) || sp.maxSpeed;
    const [ax, az] = pointAhead(e, (e.speed * e.speed) / (2 * sp.decel) + 1.5);
    vmax = Math.min(vmax, Math.min(limitAt(e.x, e.z), limitAt(ax, az)) * e._factor);
    if (cur.t === 1) vmax = Math.min(vmax, V_ARC);
    // 다음 원호(감속) 또는 전후진 전환·끝(정지)까지 거리
    let d = cur.len - e._ps, vEnd = 0;
    for (let k = e._pi + 1; k < P.length; k++) {
      if (P[k].rev !== P[k - 1].rev) { vEnd = 0; break; }
      if (P[k].t === 1) { vEnd = V_ARC; break; }
      d += P[k].len;
      if (d > 30) { vEnd = vmax; break; }
    }
    let vT = Math.min(vmax, Math.sqrt(vEnd * vEnd + 2 * sp.decel * d));
    const blocked = reserve(e);
    if (blocked) { vT = 0; onBlocked(e, blocked); }
    else {
      e._blk = null; e._waitT = 0; e._replanFail = false; e._cantYield = false;
      e.status = 'moving';
      // 진행 방향 앞 보행자: 무인지게차는 보호 필드(2.5 m)에서 정지, 유인 지게차는 4 m 안이면 0.7 m/s로 서행(과속 운전 중이면 안 함)
      const [, , hh] = primPose(cur, e._ps), mh = hh + (cur.rev ? Math.PI : 0);
      const brake = (e.speed * e.speed) / (2 * sp.decel); // 속도 연동 보호 필드
      const cx = Math.cos(mh), cz = Math.sin(mh), f = (e.type === 'agf' ? sp.protectiveField : 4) + brake;
      if (e.type === 'agf' || e._factor < 1) {
        for (const w of state.entities) {
          if (w.type !== 'worker') continue;
          const rx = w.x - e.x, rz = w.z - e.z;
          if (rx * rx + rz * rz < f * f && rx * cx + rz * cz > 0) {
            if (e.type === 'agf') { vT = 0; e.status = 'waiting'; } else vT = Math.min(vT, 0.7);
            break;
          }
        }
      }
    }
    if (vT > e.speed) e.speed = Math.min(vT, e.speed + sp.accel * DT);
    else e.speed = Math.max(vT, e.speed - sp.decel * DT);
    let s = e.speed * DT, moved = 0;
    const x0 = e.x, z0 = e.z;
    while (s > 1e-9 && e._pi < P.length) {
      const p = P[e._pi], rem = p.len - e._ps;
      if (s < rem) { e._ps += s; moved += s; s = 0; break; }
      s -= rem; moved += rem;
      const flip = e._pi + 1 < P.length && P[e._pi + 1].rev !== p.rev;
      e._pi++; e._ps = 0; vehPath(e);
      if (flip) { e.speed = 0; break; } // 전진↔후진 전환은 멈춘 뒤
    }
    const p = P[Math.min(e._pi, P.length - 1)];
    const [nx, nz, nh] = primPose(p, e._pi >= P.length ? p.len : e._ps);
    e.x = nx; e.z = nz; e.heading = ang(nh);
    e._vx = (e.x - x0) / DT; e._vz = (e.z - z0) / DT;
    // 지나온 자취 (후퇴용, 최근 약 20 m)
    const tr = (e._trail ||= []), lt = tr[tr.length - 1];
    if (!lt || Math.hypot(lt[0] - e.x, lt[1] - e.z) >= 0.5) { tr.push([e.x, e.z, e.heading]); if (tr.length > 40) tr.shift(); }
    e.odometer += moved;
    stats.totalDist += moved;
    if (!e.loaded) stats.emptyDist += moved;
    e.battery = Math.max(0, e.battery - moved * sp.drainPerM);
    if (e._pi >= P.length) { e.speed = 0; return true; }
    return false;
  }

  function move(e) {
    if (VEH[e.type]) return moveVeh(e);
    const P = e.path, sp = SPECS[e.model], amr = e.type === 'amr';
    while (P.length && Math.abs(P[0][0] - e.x) + Math.abs(P[0][1] - e.z) < 1e-6) P.shift();
    if (!P.length) { e.speed = 0; return true; }
    const [tx, tz] = P[0], dx = tx - e.x, dz = tz - e.z, dist = Math.hypot(dx, dz);
    const segH = Math.atan2(dz, dx);
    if (amr) {
      const d = ang(segH - e.heading);
      if (Math.abs(d) > 0.01) {
        e.speed = 0;
        const r = sp.rotRate * DT;
        e.heading = Math.abs(d) <= r ? segH : ang(e.heading + Math.sign(d) * r);
        e.status = 'moving';
        return false;
      }
    }
    let vmax = e.type === 'worker' ? sp.walkSpeed : e.type === 'truck' ? sp.yardSpeed : (e.loaded && sp.maxSpeedLoaded) || sp.maxSpeed;
    if (VEH[e.type] || amr) {
      const look = (e.speed * e.speed) / (2 * sp.decel) + 1.5;
      const [ax, az] = pointAhead(e, look);
      vmax = Math.min(vmax, Math.min(limitAt(e.x, e.z), limitAt(ax, az)) * (amr ? 1 : e._factor));
    }
    let vEnd = 0;
    if (P.length > 1) {
      const h2 = Math.atan2(P[1][1] - tz, P[1][0] - tx);
      vEnd = Math.abs(ang(h2 - segH)) < 0.05 ? vmax : amr ? 0 : 1.0;
    }
    let vT = Math.min(vmax, Math.sqrt(vEnd * vEnd + 2 * sp.decel * dist));
    let blocked = e._res ? reserve(e) : null;
    if (blocked) { vT = 0; onBlocked(e, blocked); }
    else {
      e._blk = null; e._waitT = 0;
      e.status = 'moving';
      if (e.type === 'agf') {
        // 인원 보호 스캐너: 전방 보호 필드 안에 사람이 있으면 정지
        const cx = Math.cos(e.heading), cz = Math.sin(e.heading), f = sp.protectiveField;
        for (const w of state.entities) {
          if (w.type !== 'worker') continue;
          const rx = w.x - e.x, rz = w.z - e.z;
          if (rx * rx + rz * rz < f * f && rx * cx + rz * cz > 0) { vT = 0; e.status = 'waiting'; break; }
        }
      }
    }
    if (vT > e.speed) e.speed = Math.min(vT, e.speed + sp.accel * DT);
    else e.speed = Math.max(vT, e.speed - sp.decel * DT);

    let s = e.speed * DT, moved = 0;
    const x0 = e.x, z0 = e.z;
    while (s > 1e-9 && P.length) {
      const [px, pz] = P[0], ddx = px - e.x, ddz = pz - e.z, dd = Math.hypot(ddx, ddz);
      if (s < dd) { e.x += (ddx / dd) * s; e.z += (ddz / dd) * s; moved += s; s = 0; }
      else {
        e.x = px; e.z = pz; moved += dd; s -= dd; P.shift();
        if (amr && P.length && Math.abs(ang(Math.atan2(P[0][1] - pz, P[0][0] - px) - segH)) > 0.01) { e.speed = 0; break; }
      }
    }
    if (moved > 0 && !e._fixed && !amr) {
      const want = P.length ? Math.atan2(P[0][1] - e.z, P[0][0] - e.x) : segH;
      if (e.type === 'worker') {
        const d = ang(want - e.heading), r = 6 * DT;
        e.heading = Math.abs(d) <= r ? want : ang(e.heading + Math.sign(d) * r);
      } else {
        // 후륜 조향: 최대 요레이트 = v / 최소회전반경. 반대 방향이면 후진으로 본다.
        let tgt = want;
        if (Math.abs(ang(want - e.heading)) > 2.0) tgt = ang(want + Math.PI);
        const d = ang(tgt - e.heading), r = (Math.max(e.speed, 0.6) / sp.turnRadius) * DT;
        e.heading = Math.abs(d) <= r ? tgt : ang(e.heading + Math.sign(d) * r);
      }
    }
    e._vx = (e.x - x0) / DT; e._vz = (e.z - z0) / DT;
    e.odometer += moved;
    if (VEH[e.type] || amr) {
      stats.totalDist += moved;
      if (!e.loaded) stats.emptyDist += moved;
      e.battery = Math.max(0, e.battery - moved * sp.drainPerM);
    }
    if (!P.length) { e.speed = 0; return true; }
    return false;
  }

  function stationAct(e, act) {
    const trip = act.trip, st = trip.station;
    const idx = M(st).trips.indexOf(trip);
    const slot = idx <= 0 ? M(st).P : M(st).Q[Math.min(idx - 1, M(st).Q.length - 1)];
    if (act.slot !== slot) { act.slot = slot; act.x = slot[0]; act.z = slot[1]; act.ok = false; }
    if (!act.ok) {
      if (state.t < (act.retry || 0) || !plan(e, act.x, act.z)) { act.retry = Math.max(act.retry || 0, state.t + 1); e.speed = 0; e.status = 'waiting'; return 0; }
      act.ok = true;
    }
    if (e.path.length) { move(e); return 0; }
    e.speed = 0;
    e.status = 'waiting';
    if (idx === 0) {
      trip.ready = true;
      e.task = `${st.id} 집품 대기 (${trip.orders.length}건)`;
      if (trip.done) { M(st).trips.shift(); return 2; }
    }
    return 0;
  }

  // 반환: 0 진행 중, 1 끝(이번 스텝 소모), 2 즉시 끝(다음 행동 계속)
  function exec(e, act) {
    switch (act.a) {
      case 'go': {
        if (!act.ok && act.to) [act.x, act.z] = act.to();
        if (!act.ok) {
          if (state.t < (act.retry || 0)) { e.speed = 0; e.status = 'waiting'; return 0; }
          if (!plan(e, act.x, act.z, null, act.free)) {
            act.retry = state.t + 1; act.fails = (act.fails || 0) + 1; e.speed = 0; e.status = 'waiting';
            return (act.side && act.fails > 2) || (act.soft && act.fails > 8) ? 2 : 0;
          }
          act.ok = true; // to()가 있으면 setLayout 뒤 다시 계산된다
        }
        return move(e) ? 1 : 0;
      }
      case 'fork': {
        e.speed = 0; e.status = act.status || 'loading';
        if (act.hf) act.h = act.hf();
        const sp = SPECS[e.model], up = act.h > e.forkH;
        const rate = up ? (e.loaded ? sp.liftSpeed.loaded : sp.liftSpeed.empty) : e.loaded ? sp.lowerSpeed.loaded : sp.lowerSpeed.empty;
        const d = act.h - e.forkH, st = Math.min(Math.abs(d), rate * DT);
        e.forkH += Math.sign(d) * st;
        if (up) e.battery = Math.max(0, e.battery - st * sp.drainLiftPerM * (e.loaded ? 1 : 0.4));
        return Math.abs(act.h - e.forkH) < 1e-6 ? 1 : 0;
      }
      case 'wait': {
        e.speed = 0; e.status = act.status || 'idle';
        act.left = (act.left ?? act.s) - DT;
        return act.left <= 1e-9 ? 1 : 0;
      }
      case 'face': {
        e.speed = 0;
        const h = typeof act.h === 'function' ? act.h() : act.h;
        const d = ang(h - e.heading), r = (e.type === 'amr' ? SPECS.P800R.rotRate : e.type === 'worker' ? 6 : 0.8) * DT;
        if (Math.abs(d) <= r) { e.heading = h; return 1; }
        e.heading = ang(e.heading + Math.sign(d) * r);
        return 0;
      }
      case 'do': act.fn(e); return 2;
      case 'hold': e.speed = 0; e.status = act.status || 'waiting'; return act.fn(e) ? 2 : 0;
      case 'charge': {
        e.speed = 0; e.status = 'charging';
        e.battery = Math.min(100, e.battery + SPECS[e.model].chargeRate * DT);
        if (e.battery >= CHARGE_TO) { M(act.ch).by = null; e._force = false; e._lowFlag = false; return 1; }
        return 0;
      }
      case 'station': return stationAct(e, act);
      case 'prims': {
        if (!act.ok) { e._prims = act.build(e); e._pi = 0; e._ps = 0; vehPath(e); act.ok = true; if (act.stack) e._stack = true; }
        const done = moveVeh(e);
        if (e.status !== 'waiting') e.status = act.status || 'moving';
        if (done && act.retreat) e._stack = false; // 진입~후진 복귀까지 포크가 랙 칸 안에 있을 수 있다
        if (done && act.stack) e._trail = []; // 진입·복귀 경로는 후퇴용 자취에서 뺀다
        return done ? 1 : 0;
      }
      default: return 2;
    }
  }

  function stepEntity(e) {
    if (e.type === 'agf') {
      // 내부 작업을 마친 뒤에 ROS 제어로 넘긴다 (진행 중 작업의 점유·적재를 깨지 않게)
      if (e._wantRos && !e._q.length) {
        e._wantRos = false; e.control = 'ros';
        e._cmd = null; e._v = 0; e._w = 0; e._prims = null; e.path = []; e._forkCmd = null; e.task = 'ROS 대기';
      }
      if (e.control === 'ros') {
        rosStep(e);
        if (state.t >= e._think) { e._think = state.t + 1; rosThink(e); }
        return;
      }
    }
    for (let guard = 0; guard < 6; guard++) {
      let act = e._q[0];
      if (!act) {
        if (state.t >= e._think) {
          e._think = state.t + (e.type === 'worker' ? 0.5 : 1);
          if (e.type === 'worker') thinkWorker(e);
          else if (e.type === 'amr') thinkAmr(e);
          else if (VEH[e.type]) thinkVehicle(e);
          act = e._q[0];
        }
        if (!act) {
          e.speed = 0; e.path.length = 0;
          e.status = e._idleStatus || 'idle';
          return;
        }
      }
      const r = exec(e, act);
      if (r === 0) return;
      const k = e._q.indexOf(act);
      if (k >= 0) e._q.splice(k, 1);
      if (act.a === 'go') { e.path.length = 0; }
      if (r === 1) return;
    }
  }

  // ---------- 안전 감시 ----------
  function safety() {
    const E = state.entities, L = state.layout;
    const veh = [], workers = [];
    for (const e of E) { if (VEH[e.type]) veh.push(e); else if (e.type === 'worker') workers.push(e); }
    for (const w of workers) {
      for (const v of veh) {
        const rx = w.x - v.x, rz = w.z - v.z, d2 = rx * rx + rz * rz;
        // 실제 위험만: 2.5 m 이내, 0.8 m/s 초과, 작업자 쪽으로 다가가는 중
        if (d2 < 6.25 && v.speed > 0.8 && rx * (v._vx || 0) + rz * (v._vz || 0) > 0) {
          const a = alert('danger', 'proximity', `${v.id}:${w.id}`, `보행자 근접: ${v.name} ↔ ${w.name} ${Math.sqrt(d2).toFixed(1)} m, ${v.speed.toFixed(1)} m/s`, [v, w], w.x, w.z);
          if (a) { v.nearMiss++; w.nearMiss++; state.kpi.nearMiss++; a.zone = zoneIdx(w.x, w.z); }
        }
      }
      for (const zn of L.zones) {
        if (zn.type !== 'nogo') continue;
        if (w.x >= zn.x && w.x < zn.x + zn.w && w.z >= zn.z && w.z < zn.z + zn.d) {
          alert('danger', 'nogo', w.id, `금지구역 진입: ${w.name} → ${zn.name}`, [w], w.x, w.z);
        }
      }
    }
    for (const v of veh) {
      const lim = limitAt(v.x, v.z);
      if (v.speed > lim + 0.15) v._osT = (v._osT || 0) + DT; else v._osT = 0;
      if (v._osT > 0.5 && alert('warn', 'overspeed', v.id, `구역 제한속도 초과: ${v.name} ${(v.speed * 3.6).toFixed(1)} km/h (제한 ${(lim * 3.6).toFixed(0)} km/h)`, [v], v.x, v.z)) state.kpi.overspeed++;
      if (v.speed > 0.3 && rng.next() < IMPACT_P) {
        v.impacts++;
        alert('warn', 'impact', `${v.id}:${state.t.toFixed(1)}`, `충격 감지: ${v.name} (점검 10초 정지)`, [v], v.x, v.z);
        const act = currentGoal(v);
        if (act) act.ok = false;
        v._q.unshift(wait(10, 'fault'));
      }
    }
    for (let i = 0; i < veh.length; i++) {
      const a = veh[i];
      for (let j = i + 1; j < veh.length; j++) {
        const b = veh[j];
        const px = b.x - a.x, pz = b.z - a.z;
        const p2 = px * px + pz * pz;
        if (p2 > 100 || a.status === 'waiting' || b.status === 'waiting' || a._blk || b._blk) continue; // 셀 예약으로 이미 대기 중이면 제외
        if (a.speed < 0.5 || b.speed < 0.5) continue; // 서행·출발 중인 차량은 TTC 의미 없음
        // 두 차량 모두 상대 쪽으로 다가가는 중일 때만 (후진 주행이 있어 heading 대신 실제 변위 사용)
        if (px * (a._vx || 0) + pz * (a._vz || 0) <= 0 || px * (b._vx || 0) + pz * (b._vz || 0) >= 0) continue;
        const vx = (b._vx || 0) - (a._vx || 0), vz = (b._vz || 0) - (a._vz || 0);
        const vv = vx * vx + vz * vz;
        if (vv < 1e-6) continue;
        const tc = -(px * vx + pz * vz) / vv;
        if (tc <= 0 || tc >= 1.5 || -(px * vx + pz * vz) / Math.sqrt(p2) < 0.5) continue; // 서로 접근 중(0.5 m/s 초과)이고 TTC < 1.5 s
        const mx = px + vx * tc, mz = pz + vz * tc;
        if (mx * mx + mz * mz < 1.0) alert('warn', 'ttc', [a.id, b.id].sort().join(':'), `충돌 위험: ${a.name} ↔ ${b.name} TTC ${tc.toFixed(1)} s`, [a, b], (a.x + b.x) / 2, (a.z + b.z) / 2);
      }
    }
    for (const e of E) {
      if (e.type === 'worker' || e.type === 'truck') continue;
      if (e.battery < BATT_LOW && !e._lowFlag) {
        e._lowFlag = true;
        alert('info', 'battery', e.id, `배터리 부족: ${e.name} ${e.battery.toFixed(0)}%`, [e], e.x, e.z);
      }
    }
  }

  // ---------- AI 관제 제안 (규칙 기반) ----------
  function recommend() {
    const R = state.recommendations, L = state.layout;
    for (const r of R) if (r.status === 'pending' && state.t - r.t >= 300) r.status = 'expired';
    const active = (kind, target) => R.some((r) => r.kind === kind && r.target === target && (r.status === 'pending' || (r.status === 'approved' && state.t - r.t < 600)));
    const add = (kind, target, title, detail, impact) => {
      R.push({ id: `RC-${pad(++recSeq, 3)}`, t: +state.t.toFixed(1), title, detail, impact, status: 'pending', kind, target });
      if (R.length > 50) R.splice(0, R.length - 50);
    };
    // (a) 통로 대기 누적 → 일방통행
    let bi = -1;
    for (let i = 0; i < L.zones.length; i++) {
      const z = L.zones[i];
      if (z.oneWay || !/^[CX]\d/.test(z.id)) continue;
      if (zoneWait[i] > 12 && (bi < 0 || zoneWait[i] > zoneWait[bi])) bi = i;
    }
    if (bi >= 0 && !active('oneway', L.zones[bi].id)) {
      const z = L.zones[bi], w = zoneWait[bi], h = zoneHeadOn[bi];
      const pct = Math.max(10, Math.min(60, Math.round((100 * h) / w * 0.7) || 10));
      add('oneway', z.id, `${z.name} 일방통행 지정 제안 — 예상 대기 -${pct}%`,
        `최근 약 2분 동안 ${z.name}에서 차량 대기 누적 ${w.toFixed(0)}초, 그중 마주 오는 차량 때문에 멈춘 시간 ${h.toFixed(0)}초. 일방통행이면 대면 대기의 70%가 사라진다고 본 추정치이며(가정), 우회 거리 증가는 반영하지 않았다. 승인하면 ${z.w >= z.d ? '동쪽(+x)' : '남쪽(+z)'} 방향으로만 진행하게 경로를 다시 계산한다.`,
        `대기 -${pct}%`);
    }
    // (b) 배터리 낮은 지게차 다수 → 교대 충전 앞당기기
    const low = state.entities.filter((e) => VEH[e.type] && e.battery < 30 && !e._force && !(e.task && e.task.startsWith('충전')));
    if (low.length >= 2) {
      low.sort((a, b) => a.battery - b.battery);
      const e = low[0];
      if (!active('charge', e.id)) {
        add('charge', e.id, `${e.name} 교대 충전 앞당기기`,
          `배터리 30% 미만 지게차 ${low.length}대 (${low.map((x) => `${x.name} ${x.battery.toFixed(0)}%`).join(', ')}). 충전기는 ${L.chargers.filter((c) => c.kind === 'forklift').length}기뿐이라 동시에 20%에 닿으면 충전 대기가 생긴다. 승인하면 ${e.name}이 지금 작업을 마친 뒤 바로 충전하러 간다.`,
          '충전 대기 분산');
      }
    }
    // (c) 근접 경보가 몰린 구역 → 보행 통제
    const cnt = new Map();
    for (const a of state.alerts) if (a.type === 'proximity' && state.t - a.lastT < 600 && a.zone >= 0) cnt.set(a.zone, (cnt.get(a.zone) || 0) + a.count);
    for (const [zi, n] of cnt) {
      const z = L.zones[zi];
      if (n < 2 || !z || z.type === 'pick' || z.type === 'pack' || active('walkban', z.id)) continue;
      add('walkban', z.id, `${z.name} 보행 통제 10분`,
        `최근 10분 ${z.name}에서 보행자 근접 경보 ${n}건. 승인하면 10분 동안 작업자 경로에서 이 구역을 빼고(빠져나오는 이동만 허용) 우회시킨다. 효과는 직전 10분 경보 수 기준 추정.`,
        `근접 경보 -${n}건 예상`);
      break;
    }
  }

  function applyRec(r) {
    const L = state.layout;
    if (r.kind === 'oneway') {
      const z = L.zones.find((k) => k.id === r.target);
      if (!z) return;
      z.oneWay = z.w >= z.d ? '+x' : '+z';
      buildCosts();
      replanAll((e) => VEH[e.type]);
    } else if (r.kind === 'charge') {
      const e = state.entities.find((k) => k.id === r.target);
      if (!e) return;
      e._force = true;
      if (!e._q.length) e._think = 0;
    } else if (r.kind === 'walkban') {
      const z = L.zones.find((k) => k.id === r.target);
      if (!z) return;
      z.walkBan = state.t + 600;
      buildCosts();
      replanAll((e) => e.type === 'worker');
    }
  }

  // ---------- KPI·이력 ----------
  function kpiTick() {
    const k = state.kpi, E = state.entities;
    const dt = stats.doneTimes;
    while (dt.length && dt[0] < state.t - 3600) dt.shift();
    k.uph = state.t < 60 ? 0 : Math.round((dt.length * 3600) / Math.min(state.t, 3600));
    let veh = 0, busy = 0;
    const sc = k.statusCounts;
    sc.moving = sc.idle = sc.charging = sc.waiting = sc.fault = sc.loading = 0;
    for (const e of E) {
      if (e.type === 'truck') continue;
      const s = e.status === 'unloading' ? 'loading' : e.status;
      if (s in sc) sc[s]++;
      if (VEH[e.type] || e.type === 'amr') {
        veh++;
        if ((e._q.length || e._rosOrder) && e.status !== 'charging' && e.status !== 'idle') busy++;
      }
    }
    k.utilization = veh ? +(busy / veh).toFixed(3) : 0;
    const lt = stats.leadTimes;
    k.leadTimeAvg = lt.length ? +(lt.reduce((a, b) => a + b, 0) / lt.length).toFixed(1) : 0;
    k.emptyTravelRatio = stats.totalDist ? +(stats.emptyDist / stats.totalDist).toFixed(3) : 0;
    const dtt = stats.dockTurns;
    k.dockTurnAvg = dtt.length ? +(dtt.reduce((a, b) => a + b, 0) / dtt.length).toFixed(1) : 0;
    state.orders.open = state.orders.created - state.orders.done;
  }

  function seriesTick() {
    const s = state.kpi.series, w = stats.win;
    s.t.push(+state.t.toFixed(0)); s.uph.push(state.kpi.uph); s.util.push(state.kpi.utilization);
    s.inbound.push(w.inbound); s.outbound.push(w.outbound); s.picking.push(w.picking);
    w.inbound = w.outbound = w.picking = 0;
    for (const key in s) if (s[key].length > 240) s[key].shift();
  }

  const ENT_FIELDS = ['id', 'type', 'model', 'name', 'x', 'z', 'heading', 'speed', 'forkH', 'loaded', 'podId', 'battery', 'status', 'task', 'odometer', 'hours', 'impacts', 'nearMiss', 'zone', 'control'];
  function snapshot() {
    const k = state.kpi;
    return {
      t: state.t,
      entities: state.entities.map((e) => { const o = { path: [] }; for (const f of ENT_FIELDS) o[f] = e[f]; return o; }),
      parcels: state.parcels.map((p) => ({ id: p.id, x: p.x, z: p.z, y: p.y })),
      orders: { ...state.orders },
      kpi: {
        uph: k.uph, utilization: k.utilization, leadTimeAvg: k.leadTimeAvg, nearMiss: k.nearMiss, overspeed: k.overspeed,
        emptyTravelRatio: k.emptyTravelRatio, dockTurnAvg: k.dockTurnAvg, statusCounts: { ...k.statusCounts },
      },
      alertCount: state.alerts.length,
    };
  }

  const history = {
    times,
    get(t) {
      if (!snaps.length) return null;
      let lo = 0, hi = times.length - 1;
      while (lo < hi) { const m = (lo + hi) >> 1; if (times[m] < t) lo = m + 1; else hi = m; }
      if (lo > 0 && Math.abs(times[lo - 1] - t) <= Math.abs(times[lo] - t)) lo--;
      const s = snaps[lo];
      return {
        t: s.t, layout: state.layout, entities: s.entities, parcels: s.parcels, orders: s.orders,
        kpi: { ...s.kpi, series: state.kpi.series, zoneHourHeat: state.kpi.zoneHourHeat, zoneBins: state.kpi.zoneBins },
        alerts: state.alerts.filter((a) => a.t <= s.t), recommendations: state.recommendations,
        heat: state.heat, inventory: state.inventory, events: state.events, replay: true,
      };
    },
  };

  // ---------- 스텝 ----------
  function tick() {
    state.t = Math.round((state.t + DT) * 10) / 10;
    const t = state.t, E = state.entities, L = state.layout;
    const sec = Math.abs(t - Math.round(t)) < 1e-6;

    if (t >= nextTruckT) nextTruckT = t + (spawnInTruck() ? 60 + rng.exp(240) : 30);
    for (let i = 0; i < outArrivals.length; i++) if (outArrivals[i].t <= t) { spawnOutTruck(outArrivals[i].dock, false); outArrivals.splice(i--, 1); }
    orderArrivals();
    if (sec) dispatchOrders();

    // 1차: 현재 셀 예약
    G.resMain.fill(0); G.resAmr.fill(0);
    owner.length = E.length + 1;
    for (let i = 0; i < E.length; i++) {
      const e = E[i];
      e._ri = i + 1; owner[i + 1] = e;
      if (!e._res) continue;
      if (e.type === 'amr') { const c = amrCell(e.x, e.z); if (c >= 0) G.resAmr[c] = i + 1; }
      else {
        const c = mainCell(e.x, e.z); if (c >= 0) G.resMain[c] = i + 1;
        const b = mainCell(e.x - Math.cos(e.heading), e.z - Math.sin(e.heading)); if (b >= 0 && !G.resMain[b]) G.resMain[b] = i + 1;
      }
    }
    for (let i = 0; i < E.length; i++) {
      const e = E[i];
      stepEntity(e);
      if (e.type === 'amr' && e.podId) { const p = L.pods.find((k) => k.id === e.podId); if (p) { p.x = e.x; p.z = e.z; } }
      if (e.type !== 'truck') {
        const zi = zoneIdx(e.x, e.z);
        e.zone = zi >= 0 ? L.zones[zi].id : null;
        const c = mainCell(e.x, e.z);
        if (c >= 0) state.heat.data[c] += DT;
        if (e.status !== 'idle' && e.status !== 'charging') e.hours += DT / 3600;
        if (e.type !== 'worker' && e.status !== 'charging') e.battery = Math.max(0, e.battery - 0.0005 * DT);
      }
    }
    for (let i = E.length - 1; i >= 0; i--) if (E[i]._remove) E.splice(i, 1);
    stepParcels();
    safety();

    if (sec) {
      const decay = Math.exp(-1 / 120);
      for (let i = 0; i < zoneWait.length; i++) { zoneWait[i] *= decay; zoneHeadOn[i] *= decay; }
      let rebuild = false;
      for (const z of L.zones) if (z.walkBan && z.walkBan <= t) { delete z.walkBan; rebuild = true; }
      if (rebuild) { buildCosts(); replanAll((e) => e.type === 'worker'); }
      kpiTick();
      if (Math.round(t) % 5 === 0) recommend();
      if (Math.round(t) % 30 === 0) seriesTick();
      snaps.push(snapshot()); times.push(t);
      if (snaps.length > HIST) { snaps.shift(); times.shift(); }
      if (state.events.length > 5000) state.events.splice(0, state.events.length - 5000);
    }
  }

  let acc = 0;
  function step(dt) {
    acc += Math.max(0, dt);
    let n = Math.floor(acc / DT + 1e-9);
    acc -= n * DT;
    if (n > 600) n = 600; // 한 프레임 최대 60 sim초
    for (let i = 0; i < n; i++) tick();
  }

  function setLayout(newLayout) {
    if (newLayout && newLayout !== state.layout) Object.assign(state.layout, newLayout);
    const L = state.layout;
    // 운반 중이 아닌 pod은 격자에 맞춰 새 자리를 집으로 삼는다 (amrSnap용 임시 G)
    G = { ...G, ag: L.amrGrid, W: L.W, D: L.D };
    for (const p of L.pods) {
      const m = podMeta.get(p.id);
      const carried = state.entities.some((e) => e.podId === p.id);
      const home = amrSnap(p.x, p.z);
      if (!m) podMeta.set(p.id, { home, trip: null });
      else if (!carried && !m.trip) { m.home = home; [p.x, p.z] = home; }
    }
    rebuildGrids();
    for (const st of L.stations) if (st.type === 'pick') stationGeom(st);
    for (const e of state.entities) if (e.type === 'worker' && e._station) e._station = L.stations.find((s) => s.id === e._station.id) || stationsOf('pick')[0];
    syncInventory();
    if (L.staging && L.staging.length === staging.length) L.staging.forEach(([x, z], i) => { staging[i].x = x; staging[i].z = z; });
    for (const e of state.entities) {
      unstick(e);
      for (const act of e._q) if (act.a === 'go' || act.a === 'station') { if (!act.free) act.ok = false; }
    }
  }

  function findSku(q) {
    const s = String(q ?? '').trim().toLowerCase();
    if (!s) return null;
    const inv = state.inventory.filter((l) => l.sku);
    const loc = inv.find((l) => l.sku.toLowerCase() === s) || inv.find((l) => l.sku.toLowerCase().includes(s) || l.name.toLowerCase().includes(s));
    if (!loc) return null;
    const acc = locAccess(loc);
    const workers = state.entities.filter((e) => e.type === 'worker');
    const w = nearest(workers, acc.x, acc.z);
    let path = [[acc.x, acc.z]];
    if (w) {
      const cells = astar(G.walk, mainCell(w.x, w.z), mainCell(acc.x, acc.z));
      if (cells) path = [[w.x, w.z], ...pathPoints(G.walk, cells, w.x, w.z, acc.x, acc.z)];
    }
    return { loc, path, from: w ? w.id : null };
  }

  function approve(id) {
    const r = state.recommendations.find((k) => k.id === id);
    if (!r || r.status !== 'pending') return false;
    r.status = 'approved';
    r.approvedAt = state.t;
    applyRec(r);
    return true;
  }
  function reject(id) {
    const r = state.recommendations.find((k) => k.id === id);
    if (!r || r.status !== 'pending') return false;
    r.status = 'rejected';
    return true;
  }
  function ackAlert(id) {
    const a = state.alerts.find((k) => k.id === id);
    if (a) a.ack = true;
    return !!a;
  }

  init();
  kpiTick();
  snaps.push(snapshot()); times.push(0);

  // ---------- ROS 2 제어 (무인지게차, ROS_CONTRACT.md) ----------
  // control: 'internal' = sim 내부 경로계획, 'ros' = 마지막 cmd_vel을 삼륜 후륜조향 운동으로 적분.
  // 여기 좌표는 모두 sim 기준(x, z, heading). ROS map 변환은 src/ros/frames.js 한 곳에서만 한다.
  // cmd 의 w 는 ROS 각속도(yaw rate, 반시계 +). sim heading 은 yaw 의 부호 반대라 heading 변화 = -w.
  state.ros = { connected: false, url: null };
  const rosOut = [];
  let rosOrderSeq = 0;
  const KIN = { vmax: SPECS.EKS215a.maxSpeed, rmin: SPECS.EKS215a.turnRadius, acc: SPECS.EKS215a.accel, dec: SPECS.EKS215a.decel };
  const CMD_TIMEOUT = 0.5; // s: cmd_vel 이 이보다 오래 없으면 감속 정지
  const FORK_SLOW = 0.35; // m/s 이하 저속 접근 중에만 포크가 랙 칸에 들어가도 된다
  const LOAD_AHEAD = 1.35; // 원점 ~ 팔레트 중심 (모델 포크 위 팔레트)
  const nsOf = (e) => e.id.toLowerCase().replace('-', '_');
  const agfByNs = (ns) => state.entities.find((e) => e.type === 'agf' && nsOf(e) === ns);
  const clampAbs = (v, m) => Math.max(-m, Math.min(m, v));

  function setConnected(on, url = null) {
    state.ros.connected = !!on;
    if (url) state.ros.url = url;
    for (const e of state.entities) {
      if (e.type !== 'agf') continue;
      if (on) { if (e.control !== 'ros') e._wantRos = true; }
      else { e._wantRos = false; if (e.control === 'ros') toInternal(e); }
    }
  }

  // ROS 연결이 끊기면 내부 경로계획으로 돌아간다. 진행 중 주문은 내부 작업으로 이어 받는다.
  function toInternal(e) {
    e.control = 'internal'; e.rosPlan = null; e.rosState = null; e._cmd = null; e._v = 0; e._w = 0; e.speed = 0; e._stack = false;
    const o = e._rosOrder;
    e._rosOrder = null;
    if (o) releaseOrder(o);
    // 내부 경로계획은 축 방향 자세에서 출발한다: 가장 가까운 통행 노드·축 방향으로 정렬
    const k = freeNode(vnode(e.x, e.z));
    if (k >= 0) { e.x = k % G.veh.w; e.z = Math.floor(k / G.veh.w); }
    e.heading = Math.round(e.heading / (Math.PI / 2)) * (Math.PI / 2);
    e.path = []; e._prims = null; e._trail = [];
    if (e.forkH > 0.3) e._q.push(fork(0.3, e.loaded ? 'unloading' : 'loading'));
    if (e.loaded && o) {
      const drop = o.steps.find((s) => s.type === 'drop');
      if (drop && drop.loc) {
        const loc = drop.loc;
        loc._claim = true;
        e.task = `적치 → ${loc.loc} (내부 경로로 이어서)`;
        e._q.push(
          goTo(() => locApproach(loc).node),
          { a: 'fork', h: 0, status: 'unloading', hf: () => LEVEL_H[loc.level] },
          stackAct(() => locApproach(loc), 'unloading'),
          wait(3, 'unloading'),
          run(() => { placeOnLoc(e, loc); }),
          retreatAct('unloading'),
          fork(0.15, 'unloading'),
          run(() => { e.task = null; }),
        );
      }
    }
    if (!e._q.length) e.task = null;
    e._think = 0;
  }

  function placeOnLoc(e, loc) {
    const p = e._pallet || { sku: loc.sku, name: loc.name, qty: 0 };
    loc.sku = p.sku; loc.name = p.name; loc.qty = loc.systemQty = p.qty; loc._claim = false;
    e.loaded = false; e._pallet = null; stats.putaways++; zoneCount(e.x, e.z);
  }

  function releaseOrder(o) {
    for (let i = o.done; i < o.steps.length; i++) {
      const s = o.steps[i];
      if (s.slot) s.slot._claim = false;
      if (s.loc) s.loc._claim = false;
    }
  }

  // 주문 단계의 차량 자세(포크가 화물에 들어간 상태). 접근(앞 1.5 m)·후진 이탈은 ROS task_manager 가 한다.
  function stepPose(s) {
    if (s.loc) {
      const a = locApproach(s.loc), d = a.faceDist - MAST_GAP;
      return { x: a.P[0] + a.n[0] * d, z: a.P[1] + a.n[1] * d, heading: Math.atan2(a.n[1], a.n[0]), forkH: LEVEL_H[s.loc.level], label: s.loc.loc };
    }
    if (s.slot) return { x: s.slot.x, z: s.slot.z - LOAD_AHEAD, heading: Math.PI / 2, forkH: 0.15, label: '입고 대기 팔레트' };
    if (s.stow) return { x: s.stow.x, z: s.stow.z - LOAD_AHEAD, heading: Math.PI / 2, forkH: 0.15, label: s.stow.id };
    return { x: s.park[0], z: s.park[1], heading: -Math.PI / 2, forkH: 0, label: '주차' };
  }

  // ROS 모드 작업 배정: 내부 배정(입고 → 랙 셔틀)과 같은 규칙으로 주문을 만들어 /fc01/orders 로 내보낸다
  function rosThink(e) {
    if (e._rosOrder || !state.ros.connected) return;
    let steps = null, kind = null;
    if (e.loaded && e._pallet) { // 실패 등으로 화물을 든 채 남았으면 적치만
      const loc = pickEmpty(e, e);
      if (loc) { steps = [{ type: 'drop', loc }]; kind = '적치'; }
    }
    if (!steps) {
      const slot = staging.find((s) => s.pallet && !s._claim);
      const loc = slot && pickEmpty(e, slot);
      if (slot && loc) { steps = [{ type: 'pick', slot }, { type: 'drop', loc }]; kind = '적치'; }
    }
    if (!steps) {
      let empty = 0;
      for (const l of state.inventory) if (!l.sku) empty++;
      const stow = stationsOf('stow')[0];
      const cands = empty <= 40 && stow ? state.inventory.filter((l) => l.sku && !l._claim && canReach(e, l) && accessible(l)) : [];
      if (cands.length) { steps = [{ type: 'pick', loc: rng.pick(cands) }, { type: 'drop', stow }]; kind = '보충 출고'; }
    }
    if (!steps && !e._parked) {
      const q = state.layout.parking[e._park % state.layout.parking.length];
      steps = [{ type: 'park', park: [Math.round(q[0]), Math.round(q[1])] }]; kind = '주차';
    }
    if (!steps) return;
    for (const s of steps) { if (s.slot) s.slot._claim = true; if (s.loc) s.loc._claim = true; }
    const orderId = `ORD-${e.id}-${pad(++rosOrderSeq, 4)}`;
    e._rosOrder = { orderId, kind, steps, done: 0, t: state.t };
    e._parked = kind === '주차';
    e.task = `ROS ${kind} 주문 ${orderId}`;
    rosOut.push({ orderId, agf: nsOf(e), steps: steps.map((s) => ({ type: s.type, ...stepPose(s) })) });
  }

  function applyStep(e, s) {
    if (s.type === 'pick' && s.slot) {
      e.loaded = true; e._pallet = s.slot.pallet; s.slot.pallet = null; s.slot._claim = false;
    } else if (s.type === 'pick' && s.loc) {
      const loc = s.loc;
      if (loc.qty !== loc.systemQty) inventoryAlert(loc, e);
      e.loaded = true; e._pallet = { sku: loc.sku, name: loc.name, qty: loc.qty };
      loc.sku = loc.name = null; loc.qty = loc.systemQty = 0; loc._claim = false; loc._flagged = false;
    } else if (s.type === 'drop' && s.loc) placeOnLoc(e, s.loc);
    else if (s.type === 'drop' && s.stow) { e.loaded = false; e._pallet = null; stats.replenish++; }
  }

  // /fc01/agf_state: step 은 0부터 센 "지금 하는 단계". step 이 넘어가면 앞 단계 완료, DONE 이면 전부 완료.
  function setRosState(ns, st) {
    const e = agfByNs(ns);
    if (!e || !st) return;
    e.rosState = { status: st.status ?? null, orderId: st.orderId ?? null, step: st.step ?? null, message: st.message ?? '', t: st.t ?? null };
    const o = e._rosOrder;
    if (!o || st.orderId !== o.orderId) return;
    const upto = st.status === 'DONE' ? o.steps.length : Math.max(0, Math.min(Number(st.step) || 0, o.steps.length));
    while (o.done < upto) applyStep(e, o.steps[o.done++]);
    if (st.status === 'DONE') { e._rosOrder = null; e.task = null; e.rosPlan = null; }
    else if (st.status === 'FAILED') {
      releaseOrder(o);
      e._rosOrder = null; e.rosPlan = null;
      e.task = `ROS 주문 실패: ${st.message || o.orderId}`; // 실패는 AGF 상세의 ROS 상태로 보인다
    } else e.task = `ROS ${o.kind} ${o.orderId} · ${st.status} · 단계 ${(Number(st.step) || 0) + 1}/${o.steps.length}`;
  }

  // cmd_vel 적분: 속도 ≤ 1.94 m/s, 곡률 ≤ 1/2.033 m⁻¹(제자리 회전 불가), 가감속 한계, 0.5 s 무명령 시 감속 정지.
  // 차체가 랙·벽과 겹치게 되는 이동은 거부하고 정지 + 경보.
  function rosStep(e) {
    const c = e._cmd;
    const fresh = c && state.t - c.t <= CMD_TIMEOUT + 1e-9;
    const vT = fresh ? clampAbs(c.v, KIN.vmax) : 0;
    const v0 = e._v || 0;
    const braking = Math.abs(vT) < Math.abs(v0) || vT * v0 < 0;
    const lim = (braking ? KIN.dec : KIN.acc) * DT;
    const v = v0 + clampAbs(vT - v0, lim);
    const w = fresh ? clampAbs(c.w, Math.abs(v) / KIN.rmin) : 0;
    const dh = -w * DT, hm = e.heading + dh / 2;
    const nx = e.x + v * Math.cos(hm) * DT, nz = e.z + v * Math.sin(hm) * DT, nh = ang(e.heading + dh);
    const slow = Math.abs(v) <= FORK_SLOW && !!e._rosOrder;
    if (v !== 0 && (bodyHits(blockedCell, nx, nz, nh) || (!slow && forkHits(blockedCell, nx, nz, nh)))) {
      e._v = 0; e._w = 0; e.speed = 0; e._vx = e._vz = 0;
      e.status = 'fault';
      alert('warn', 'impact', `${e.id}:ros-reject`, `ROS 명령 거부: ${e.name} 이동하면 차체가 랙·벽과 겹침 → 정지`, [e], nx, nz);
      stats.rosRejects = (stats.rosRejects || 0) + 1;
    } else {
      const moved = Math.hypot(nx - e.x, nz - e.z);
      e._vx = (nx - e.x) / DT; e._vz = (nz - e.z) / DT;
      e.x = nx; e.z = nz; e.heading = nh;
      e._v = v; e._w = w; e.speed = Math.abs(v);
      e._stack = slow && forkHits(blockedCell, e.x, e.z, e.heading);
      e.odometer += moved; stats.totalDist += moved;
      if (!e.loaded) stats.emptyDist += moved;
      e.battery = Math.max(0, e.battery - moved * SPECS[e.model].drainPerM);
      const st = e.rosState && e.rosState.status;
      e.status = e.speed > 0.05 ? 'moving' : st === 'FORK' ? 'loading' : st === 'FAILED' ? 'fault' : st === 'NAVIGATING' ? 'waiting' : 'idle';
    }
    if (e._forkCmd != null) {
      const sp = SPECS[e.model], h = Math.max(0, Math.min(sp.liftHeight, e._forkCmd)), up = h > e.forkH;
      const rate = up ? (e.loaded ? sp.liftSpeed.loaded : sp.liftSpeed.empty) : e.loaded ? sp.lowerSpeed.loaded : sp.lowerSpeed.empty;
      const d = h - e.forkH, s = Math.min(Math.abs(d), rate * DT);
      e.forkH += Math.sign(d) * s;
      if (up) e.battery = Math.max(0, e.battery - s * sp.drainLiftPerM * (e.loaded ? 1 : 0.4));
      if (s > 0 && e.speed <= 0.05) e.status = 'loading';
    }
  }

  const ros = {
    setConnected,
    nsOf,
    agfs: () => state.entities.filter((e) => e.type === 'agf'),
    cmd(ns, v, w) { const e = agfByNs(ns); if (e) e._cmd = { v: +v || 0, w: +w || 0, t: state.t }; },
    forkCmd(ns, h) { const e = agfByNs(ns); if (e && Number.isFinite(+h)) e._forkCmd = +h; },
    setPlan(ns, pts) { const e = agfByNs(ns); if (e) e.rosPlan = pts && pts.length ? pts : null; },
    setState: setRosState,
    takeOrders: () => rosOut.splice(0, rosOut.length),
  };

  return { state, step, setLayout, findSku, approve, reject, ackAlert, snapshot, history, stats, ros, _grids: () => G };
}
