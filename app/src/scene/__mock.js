// scene 단독 검증용 가짜 State(CONTRACT 모양). sim 없이 scene을 띄워 볼 때만 쓴다.
export function makeMockState() {
  const W = 60, D = 40;
  const zones = [
    { id: 'RK', type: 'rack', name: '팔레트 랙 구역', x: 2, z: 2, w: 26, d: 20, speedLimit: 2.78 },
    { id: 'IN', type: 'inbound', name: '입고 도크', x: 2, z: 34, w: 26, d: 6, speedLimit: 2.78 },
    { id: 'RCV', type: 'receiving', name: '입고 대기', x: 2, z: 24, w: 26, d: 10, speedLimit: 2.78 },
    { id: 'AMR', type: 'amr', name: 'AMR 선반 구역', x: 34, z: 8, w: 22, d: 20, speedLimit: 2.3 },
    { id: 'PK', type: 'pack', name: '포장', x: 30, z: 4, w: 6, d: 4, speedLimit: 1.4 },
    { id: 'OUT', type: 'outbound', name: '출고 도크', x: 30, z: 0, w: 28, d: 4, speedLimit: 1.4 },
    { id: 'WV', type: 'walkway', name: '보행 통로', x: 30, z: 8, w: 2, d: 30, speedLimit: 1.4 },
  ];
  const racks = [];
  for (let p = 0; p < 3; p++) for (const dz of [0, 1]) racks.push({ id: `R${p}${dz}`, x: 4, z: 6 + 6 * p + dz, w: 13, d: 1, bays: 5, levels: 4, rot: 0, face: dz ? 'S' : 'N' });
  const pods = [];
  for (let r = 0; r < 4; r++) for (let c = 0; c < 6; c++) pods.push({ id: `POD-${r}${c}`, x: 38.5 + c * 2.5, z: 12.5 + r * 3 });
  const layout = {
    W, D, cell: 1, zones, racks, pods,
    stations: [{ id: 'P1', type: 'pick', x: 35.5, z: 26.5 }, { id: 'PA1', type: 'pack', x: 32.5, z: 5.5 }],
    docks: [{ id: 'IN-1', side: 'in', x: 8.5, z: D, occupied: true }, { id: 'OUT-1', side: 'out', x: 40.5, z: 0, occupied: false }],
    chargers: [{ id: 'CF-1', x: 20.5, z: 30.5, kind: 'forklift' }, { id: 'CA-1', x: 50.5, z: 9, kind: 'amr' }],
    conveyors: [{ id: 'CV-1', points: [[33, 20], [33, 5.5], [50, 5.5]], speed: 0.8 }],
  };
  const ent = (id, type, model, name, x, z, extra = {}) => ({
    id, type, model, name, x, z, heading: 0, speed: 0, forkH: 0, loaded: false, podId: null, battery: 80,
    status: 'idle', task: null, path: [], odometer: 0, hours: 0, impacts: 0, nearMiss: 0, zone: null, ...extra,
  });
  const entities = [
    ent('FL-01', 'forklift', 'B20X', 'FL-01', 10, 4, { speed: 1.2, status: 'moving', path: [[16, 4], [16, 10]], loaded: true, forkH: 1.2 }),
    ent('AGF-01', 'agf', 'EKS215a', 'AGF-01', 20, 26, { speed: 1.0, status: 'moving', heading: Math.PI / 2 }),
    ent('AMR-01', 'amr', 'P800R', 'AMR-01', 41, 15.5, { loaded: true, podId: 'POD-01', speed: 1.5, status: 'moving' }),
    ent('W-01', 'worker', null, '작업자 1', 31, 14),
    ent('TR-01', 'truck', null, '트럭 1', 8.5, 46, { heading: -Math.PI / 2 }),
  ];
  const gw = W, gd = D;
  const heat = { gw, gd, data: new Float32Array(gw * gd).map((_, i) => ((i * 7919) % 97) / 97) };
  return {
    t: 0, layout, entities,
    parcels: [{ id: 'p1', x: 33, z: 12, y: 0.83 }, { id: 'p2', x: 40, z: 5.5, y: 0.83 }],
    orders: { open: 0, done: 0, created: 0 },
    kpi: { uph: 0, utilization: 0, leadTimeAvg: 0, nearMiss: 0, overspeed: 0, emptyTravelRatio: 0, dockTurnAvg: 0, series: { t: [], uph: [], util: [], inbound: [], outbound: [], picking: [] }, statusCounts: {}, zoneHourHeat: [] },
    alerts: [{ id: 'a1', t: 0, level: 'danger', type: 'proximity', msg: '근접', entityIds: ['FL-01', 'W-01'], x: 16, z: 6, ack: false }],
    recommendations: [],
    heat,
    inventory: [{ loc: 'R00-01-02', rackId: 'R00', bay: 1, level: 2, sku: 'SKU-1', name: '상품', qty: 3, systemQty: 4, x: 7.9, y: 2.25, z: 6.5 }],
    events: [],
  };
}

// 매 호출마다 엔티티를 조금씩 움직인다
export function stepMock(s, dt) {
  s.t += dt;
  for (const e of s.entities) {
    if (!e.speed) continue;
    e.heading += dt * 0.3;
    e.x += Math.cos(e.heading) * e.speed * dt;
    e.z += Math.sin(e.heading) * e.speed * dt;
    if (e.forkH != null && e.type !== 'amr') e.forkH = 1 + Math.sin(s.t) * 1;
  }
}
