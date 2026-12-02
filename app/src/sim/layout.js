// 기본 레이아웃 'fc01'. 근거: research/01 4절(치수), 7.2절(쿠팡형 기본값).
// 좌표: x 0..W(동), z 0..D(남), 단위 m. 북쪽 = z 작은 쪽.

export const FORKLIFT_LIMIT = 2.78; // 10 km/h (01 문서 7.2: 유인 지게차 제한속도 가정)
export const MIXED_LIMIT = 1.4; // 보행 혼재 구역 (가정)
export const LEVEL_H = [0.15, 1.2, 2.25, 3.3]; // 랙 단 빔 높이 (B20X 최대 포크 3.3 m에 맞춤, 가정)
export const BAY_W = 2.6; // T-11 랙 베이 (01 문서 4.2 추정)
export const RACK_D = 1.0; // 랙 깊이 (950 mm를 1 m 격자에 맞춤)

export function buildLayout(preset = 'fc01') {
  if (preset !== 'fc01') throw new Error(`알 수 없는 레이아웃: ${preset}`);
  const W = 96, D = 64;
  const Z = (id, type, name, x, z, w, d, speedLimit) => ({ id, type, name, x, z, w, d, speedLimit });
  const FL = FORKLIFT_LIMIT, MIX = MIXED_LIMIT, AMRV = 2.3;

  // 겹치는 구역은 뒤에 오는 것이 우선한다.
  const zones = [
    Z('RK', 'rack', '팔레트 랙 구역', 2, 2, 38, 34, FL),
    ...[1, 2, 3, 4, 5].map((k) => Z(`C${k}`, 'rack', `C${k} 통로`, 6, 4 + 6 * (k - 1), 30, 4, FL)),
    Z('X1', 'walkway', 'X1 횡단 통로', 19, 2, 4, 34, MIX),
    Z('RCV', 'receiving', '입고 대기 구역', 2, 38, 38, 20, FL),
    Z('IN', 'inbound', '입고 도크', 2, 58, 38, 6, FL),
    Z('CHF', 'charge', '지게차 충전·대기', 42, 42, 12, 12, MIX),
    Z('PK', 'pack', '포장 구역', 42, 8, 10, 8, MIX),
    Z('PI', 'pick', '집품 스테이션', 52, 16, 5, 26, MIX),
    Z('SO', 'sort', '분류 구역', 42, 4, 38, 4, MIX),
    Z('OUT', 'outbound', '출고 도크', 42, 0, 38, 4, MIX),
    Z('WH', 'walkway', '보행 통로(가로)', 2, 36, 55, 2, MIX),
    Z('WV', 'walkway', '보행 통로(세로)', 40, 2, 2, 56, MIX),
    Z('NG', 'nogo', 'AMR 필드 (사람 금지)', 57, 10, 35, 34, AMRV),
    Z('AMR', 'amr', 'AMR 선반 구역', 57, 10, 35, 34, AMRV),
    Z('CHA', 'charge', 'AMR 충전', 83.25, 10, 7.5, 1.25, AMRV),
  ];

  // 랙: 등을 맞댄 2열 x 4쌍, 열마다 횡단 통로(X1)로 나뉜 두 토막 = 16개. 5베이(13 m), 4단.
  const racks = [];
  let rn = 1;
  for (let p = 0; p < 4; p++) {
    for (const [dz, face] of [[0, 'N'], [1, 'S']]) {
      for (const x of [6, 23]) {
        racks.push({ id: `R${String(rn++).padStart(2, '0')}`, x, z: 8 + 6 * p + dz, w: 5 * BAY_W, d: RACK_D, bays: 5, levels: 4, rot: 0, face });
      }
    }
  }

  // AMR 격자 (1.25 m 셀)
  const amrGrid = { x0: 57, z0: 10, cell: 1.25, cols: 28, rows: 27 };
  const ac = (c, r) => [amrGrid.x0 + (c + 0.5) * amrGrid.cell, amrGrid.z0 + (r + 0.5) * amrGrid.cell];
  const pods = [];
  for (const r of [4, 5, 10, 11, 16, 17, 22, 23]) {
    for (const c of [5, 6, 10, 11, 15, 16, 20, 21, 25, 26]) {
      const [x, z] = ac(c, r);
      pods.push({ id: `POD-${String(pods.length + 1).padStart(3, '0')}`, x, z });
    }
  }

  const stations = [
    ...[8, 12, 16, 20].map((r, i) => { const [x, z] = ac(0, r); return { id: `P${i + 1}`, type: 'pick', x, z }; }),
    { id: 'PA1', type: 'pack', x: 46.5, z: 12.5 },
    { id: 'PA2', type: 'pack', x: 49.5, z: 12.5 },
    { id: 'ST1', type: 'stow', x: 37.5, z: 42.5 },
  ];

  const docks = [
    ...[6.5, 12.5, 18.5, 24.5, 30.5, 36.5].map((x, i) => ({ id: `IN-${i + 1}`, side: 'in', x, z: D, occupied: false })),
    ...[44.5, 50.5, 56.5, 62.5, 68.5, 74.5].map((x, i) => ({ id: `OUT-${i + 1}`, side: 'out', x, z: 0, occupied: false })),
  ];

  const chargers = [
    { id: 'CF-1', x: 43.5, z: 44.5, kind: 'forklift' },
    { id: 'CF-2', x: 46.5, z: 44.5, kind: 'forklift' },
    ...[21, 22, 23, 24, 25, 26].map((c, i) => { const [x, z] = ac(c, 0); return { id: `CA-${i + 1}`, x, z, kind: 'amr' }; }),
  ];

  const conveyors = [
    { id: 'CV-01', points: [[53.5, 38], [53.5, 16.5], [48, 16.5], [48, 5.5]], speed: 0.6 },
    { id: 'CV-02', points: [[42, 5.5], [78, 5.5]], speed: 1.5 },
    ...docks.filter((d) => d.side === 'out').map((d, i) => ({ id: `CV-S${i + 1}`, points: [[d.x, 5.5], [d.x, 0.5]], speed: 1.5 })),
  ];

  // 입고 대기 팔레트 자리, 차량 대기 자리 (계약 외 보조 필드)
  const staging = [];
  for (const z of [44.5, 47.5, 50.5, 53.5]) for (let x = 5.5; x <= 35.5; x += 3) staging.push([x, z]);
  const parking = [0, 1, 2, 3, 4, 5].map((i) => [43 + 3 * i, 51]); // 차량 노드(정수 좌표), 3 m 간격
  const places = { office: [10.5, 56.5], material: [21.5, 2.5] };

  return { W, D, cell: 1, zones, racks, pods, stations, docks, chargers, conveyors, amrGrid, staging, parking, places };
}

// 랙 앞 접근점(통로 쪽 2번째 셀 중심)과 지게차가 랙을 바라보는 heading
export function rackAccess(rack, bay) {
  const len = rack.bays * BAY_W;
  if (rack.rot === 90) {
    const z = rack.z + (bay + 0.5) * (rack.d / rack.bays || BAY_W);
    const face = rack.face === 'E' ? 'E' : 'W';
    const x = face === 'W' ? rack.x - 1.5 : rack.x + rack.w + 1.5;
    return { x: Math.floor(x) + 0.5, z: Math.floor(z) + 0.5, heading: face === 'W' ? 0 : Math.PI, bx: rack.x + rack.w / 2, bz: z };
  }
  const x = rack.x + (bay + 0.5) * ((rack.w || len) / rack.bays);
  const face = rack.face === 'S' ? 'S' : 'N';
  const z = face === 'N' ? rack.z - 1.5 : rack.z + rack.d + 1.5;
  return { x: Math.floor(x) + 0.5, z: Math.floor(z) + 0.5, heading: face === 'N' ? Math.PI / 2 : -Math.PI / 2, bx: x, bz: rack.z + rack.d / 2 };
}

// 차량(지게차·무인지게차)용 접근: 통로 중앙선(정면에서 2 m) 위 베이 정면 점 P, 랙 쪽 normal n, 중앙선 노드
export function rackApproach(rack, bay) {
  if (rack.rot === 90) {
    const z = rack.z + (bay + 0.5) * (rack.d / rack.bays || BAY_W);
    const west = rack.face !== 'E';
    const cx = west ? rack.x - 2 : rack.x + rack.w + 2;
    return { P: [cx, z], n: [west ? 1 : -1, 0], faceDist: 2, node: [Math.round(cx), Math.round(z)] };
  }
  const x = rack.x + (bay + 0.5) * (rack.w / rack.bays);
  const north = rack.face !== 'S';
  const cz = north ? rack.z - 2 : rack.z + rack.d + 2;
  return { P: [x, cz], n: [0, north ? 1 : -1], faceDist: 2, node: [Math.round(x), Math.round(cz)] };
}

const inRect = (r, x, z) => x >= r.x && x < r.x + r.w && z >= r.z && z < r.z + r.d;

// 1 m 점유 격자. occ: 0 빈칸, 1 랙(막힘), 2 AMR 필드. zone: 셀 중심이 속한 구역 인덱스(-1 없음)
export function buildOccupancy(layout) {
  const { W, D } = layout;
  const occ = new Uint8Array(W * D);
  const zone = new Int16Array(W * D).fill(-1);
  for (let z = 0; z < D; z++) {
    for (let x = 0; x < W; x++) {
      const cx = x + 0.5, cz = z + 0.5, i = z * W + x;
      for (let k = 0; k < layout.zones.length; k++) if (inRect(layout.zones[k], cx, cz)) zone[i] = k;
      for (const zn of layout.zones) if (zn.type === 'amr' && inRect(zn, cx, cz)) occ[i] = 2;
    }
  }
  for (const r of layout.racks) {
    const x0 = Math.max(0, Math.floor(r.x)), x1 = Math.min(W, Math.ceil(r.x + r.w - 1e-6));
    const z0 = Math.max(0, Math.floor(r.z)), z1 = Math.min(D, Math.ceil(r.z + r.d - 1e-6));
    for (let z = z0; z < z1; z++) for (let x = x0; x < x1; x++) occ[z * W + x] = 1;
  }
  return { occ, zone };
}
