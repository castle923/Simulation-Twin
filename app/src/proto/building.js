// 건물(바닥·기둥·벽·트러스·조명), 도크 2칸, 야드, 트랙터+트레일러.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { Batch, GEO, std, mesh, boxM, pipe, rng, rbox, mergeStatic } from './kit.js';
import { floorTexture, yardTexture, panelTexture, shutterTexture, trailerTexture, hazardTexture, labelTexture } from './tex.js';
import { BLD, DOCK_H, DOOR, LEVELER, DOORS, COLUMNS_X, COLUMNS_Z, ROW_W, RACK_Z0, BAYS, BAY_W, AISLE_X, WALK } from './plan.js';
import { addLoad } from './racks.js';

export const PALETTE = {
  floor: '#45474B',
  slabSide: 0x3a3c40,
  yard: 0x1d1e21,
  ground: 0x111214,
  wall: '#737880',
  column: 0x6b727c,
  truss: 0x5f6670,
  rubber: 0x141516,
  steel: 0x5b6068,
  bollard: 0xf2b705,
};

// 박스 UV를 m 단위로(패널 이음선 1 m 간격 유지)
function panelBox(w, h, d, mat) {
  const g = new THREE.BoxGeometry(w, h, d);
  const uv = g.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * Math.max(w, d), uv.getY(i) * h);
  return new THREE.Mesh(g, mat);
}

function floor(scene, r) {
  const F = {
    x0: BLD.x0, x1: BLD.x1, z0: BLD.z0, z1: BLD.z1, base: PALETTE.floor, jx: -1.5, jz: 6,
    walk: [[BLD.x0 + 0.2, WALK.z0, BLD.x1 - 0.2, WALK.z1], [WALK.wx0, WALK.z1, WALK.wx1, BLD.z1 - 0.3]],
    cross: [[15.3, WALK.z0, 23.4, WALK.z1], [AISLE_X - 2.0 + 0.15, WALK.z0, AISLE_X + 2.0 - 0.15, WALK.z1]],
    yellow: [
      // 가로 동선(북·남 경계), 통로 입구에서 끊김
      [BLD.x0 + 1.4, 4.0, BLD.x1 - 0.3, 4.0],
      [BLD.x0 + 1.4, 5.9, ROW_W + 0.15, 5.9],
      [ROW_W + 4.0 - 0.15, 5.9, 14.6, 5.9],
      // 통로 가장자리
      [ROW_W + 0.15, 5.9, ROW_W + 0.15, RACK_Z0 + BAYS * BAY_W + 0.4],
      [ROW_W + 4.0 - 0.15, 5.9, ROW_W + 4.0 - 0.15, RACK_Z0 + BAYS * BAY_W + 0.4],
      // 도크 앞 스테이징 경계
      [14.6, 5.9, 14.6, 11.2],
    ],
    stop: [[ROW_W + 0.25, 6.05, ROW_W + 4.0 - 0.25, 6.3]],
    stage: [[15.4, 6.4, 18.2, 8.9], [18.6, 6.4, 21.4, 8.9], [15.4, 9.2, 18.2, 11.0]],
    text: [
      { text: 'C1', x: AISLE_X, z: 8.1, size: 1.3, rot: Math.PI }, // 통로로 들어오는 차량 쪽에서 읽힘
      { text: 'D-01', x: DOORS[0].x, z: 1.6, size: 0.55, color: 'rgba(232,234,236,0.55)' },
      { text: 'D-02', x: DOORS[1].x, z: 1.6, size: 0.55, color: 'rgba(232,234,236,0.55)' },
      { text: 'STAGE', x: 18.4, z: 12.0, size: 0.55, color: 'rgba(232,234,236,0.45)' },
    ],
  };
  const w = BLD.x1 - BLD.x0, d = BLD.z1 - BLD.z0;
  const tex = floorTexture(F, 64, r);
  const fm = mesh(new THREE.PlaneGeometry(w, d), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.82, metalness: 0 }), BLD.x0 + w / 2, 0, BLD.z0 + d / 2, { cast: false });
  fm.rotation.x = -Math.PI / 2;
  scene.add(fm);
  // 슬래브 옆면(야드보다 1.22 m 높음)
  const slab = boxM(w, DOCK_H, d, std(PALETTE.slabSide, 0.9), BLD.x0 + w / 2, -DOCK_H / 2 - 0.002, BLD.z0 + d / 2, { cast: false });
  scene.add(slab);
}

function yard(scene, r) {
  const Y = { x0: -10, x1: 36, z0: -28, z1: 0, guides: DOORS.flatMap((dd) => [[dd.x - 1.55, -17, -1.2], [dd.x + 1.55, -17, -1.2]]) };
  const w = Y.x1 - Y.x0, d = Y.z1 - Y.z0;
  const ym = mesh(new THREE.PlaneGeometry(w, d), new THREE.MeshStandardMaterial({ map: yardTexture(Y, 24, r), roughness: 0.95 }), Y.x0 + w / 2, -DOCK_H, Y.z0 + d / 2, { cast: false });
  ym.rotation.x = -Math.PI / 2;
  scene.add(ym);
  // 바깥 지면(어둡게, 안개 속으로)
  const gm = mesh(new THREE.PlaneGeometry(400, 400), std(PALETTE.ground, 1), 10, -DOCK_H - 0.01, 10, { cast: false });
  gm.rotation.x = -Math.PI / 2;
  scene.add(gm);
}

function hColumn(h) {
  const f1 = new THREE.BoxGeometry(0.4, h, 0.025).translate(0, h / 2, 0.1875);
  const f2 = new THREE.BoxGeometry(0.4, h, 0.025).translate(0, h / 2, -0.1875);
  const web = new THREE.BoxGeometry(0.015, h, 0.35).translate(0, h / 2, 0);
  return mergeGeometries([f1, f2, web]);
}

function structure(scene) {
  const colGeo = hColumn(BLD.colH);
  const colMat = std(PALETTE.column, 0.65, 0.3);
  const hz = new THREE.MeshStandardMaterial({ map: hazardTexture([2, 2]), roughness: 0.6 });
  for (const x of COLUMNS_X) for (const z of COLUMNS_Z) {
    scene.add(mesh(colGeo, colMat, x, 0, z));
    scene.add(boxM(0.6, 0.02, 0.6, std(0x2a2c30, 0.7, 0.3), x, 0.01, z));
    scene.add(boxM(0.5, 1.0, 0.5, hz, x, 0.5, z)); // 기둥 보호 커버
  }
  // 지붕 트러스(x 방향, 가는 부재) + 중도리
  const b = new Batch();
  const tm = std(PALETTE.truss, 0.7, 0.4);
  tm.userData.noCast = true;
  const y0 = BLD.colH - 1.2, y1 = BLD.colH;
  for (const z of [...COLUMNS_Z, 8.2, BLD.z1 - 0.2]) {
    b.seg(GEO.box, tm, [BLD.x0, y0, z], [BLD.x1, y0, z], 0.06, 0.08);
    b.seg(GEO.box, tm, [BLD.x0, y1, z], [BLD.x1, y1, z], 0.06, 0.1);
    let up = true;
    for (let x = BLD.x0; x < BLD.x1 - 0.1; x += 1.5) {
      const x2 = Math.min(BLD.x1, x + 1.5);
      b.seg(GEO.box, tm, [x, y0, z], [x, y1, z], 0.04, 0.04);
      b.seg(GEO.box, tm, [x, up ? y0 : y1, z], [x2, up ? y1 : y0, z], 0.035, 0.035);
      up = !up;
    }
  }
  for (let x = BLD.x0; x <= BLD.x1 + 0.01; x += 3) b.seg(GEO.box, tm, [x, y1 + 0.08, BLD.z0], [x, y1 + 0.08, BLD.z1], 0.05, 0.08);
  // 고천장 조명(발광 판) + 하우징
  const lamp = new THREE.MeshStandardMaterial({ color: 0x222222, emissive: 0xfff6ea, emissiveIntensity: 2.6, roughness: 0.6 });
  lamp.userData.noCast = true;
  const house = std(0x8c929a, 0.5, 0.5);
  house.userData.noCast = true;
  for (let x = -2; x <= 22; x += 4) for (let z = 3; z <= 23; z += 5) {
    b.add(GEO.box, house, x, 9.5, z, 0.34, 0.08, 1.24);
    b.add(GEO.box, lamp, x, 9.455, z, 0.28, 0.012, 1.16);
    b.seg(GEO.box, house, [x, 9.54, z - 0.5], [x, y0, z - 0.5], 0.008, 0.008);
    b.seg(GEO.box, house, [x, 9.54, z + 0.5], [x, y0, z + 0.5], 0.008, 0.008);
  }
  const g = new THREE.Group();
  g.name = 'structure';
  b.build(g);
  scene.add(g);
}

function walls(scene) {
  const tex = panelTexture(PALETTE.wall);
  const wm = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.7, metalness: 0.1 });
  const cap = std(0x2b2e33, 0.6, 0.3);
  const t = 0.15, h = BLD.wallCut;
  const add = (w, hh, d, x, y, z) => { const m = panelBox(w, hh, d, wm); m.position.set(x, y, z); m.castShadow = m.receiveShadow = true; scene.add(m); return m; };
  const W = BLD.x1 - BLD.x0, D = BLD.z1 - BLD.z0;
  // 잘린 벽 3면 + 상단 캡
  add(t, h, D, BLD.x0 - t / 2, h / 2, BLD.z0 + D / 2);
  add(t, h, D, BLD.x1 + t / 2, h / 2, BLD.z0 + D / 2);
  add(W + 2 * t, h, t, BLD.x0 + W / 2, h / 2, BLD.z1 + t / 2);
  scene.add(boxM(t + 0.04, 0.05, D, cap, BLD.x0 - t / 2, h + 0.025, BLD.z0 + D / 2));
  scene.add(boxM(t + 0.04, 0.05, D, cap, BLD.x1 + t / 2, h + 0.025, BLD.z0 + D / 2));
  scene.add(boxM(W + 2 * t, 0.05, t + 0.04, cap, BLD.x0 + W / 2, h + 0.025, BLD.z1 + t / 2));
  // 도크 벽(전체 높이) — 문 개구부를 피해서 조각으로
  const H = BLD.dockWallH, z = -t / 2;
  const d0 = DOORS[0].x - DOOR.w / 2, d1 = DOORS[0].x + DOOR.w / 2, e0 = DOORS[1].x - DOOR.w / 2, e1 = DOORS[1].x + DOOR.w / 2;
  const x0 = BLD.x0 - t, x1 = BLD.x1 + t;
  add(d0 - x0, H, t, (x0 + d0) / 2, H / 2, z);
  add(e0 - d1, H, t, (d1 + e0) / 2, H / 2, z);
  add(x1 - e1, H, t, (e1 + x1) / 2, H / 2, z);
  add(e1 - d0, H - DOOR.h, t, (d0 + e1) / 2, DOOR.h + (H - DOOR.h) / 2, z);
  scene.add(boxM(x1 - x0, 0.12, t + 0.06, cap, (x0 + x1) / 2, H + 0.06, z));
  // 도크 앞면(콘크리트, 야드 → 바닥)
  scene.add(boxM(x1 - x0, DOCK_H, 0.3, std(0x34363a, 0.9), (x0 + x1) / 2, -DOCK_H / 2, -0.15));
}

function dockBay(scene, dd, b) {
  const x = dd.x, hw = DOOR.w / 2;
  const rubber = std(PALETTE.rubber, 0.95);
  const steel = std(PALETTE.steel, 0.5, 0.5);
  const yel = std(PALETTE.bollard, 0.55, 0.1);
  // 문틀(강재) 안쪽
  for (const sx of [-1, 1]) scene.add(boxM(0.12, DOOR.h, 0.1, steel, x + sx * (hw + 0.06), DOOR.h / 2, 0.05));
  // 셔터: 위쪽 코일 하우징 + 가이드 레일 + 패널(열림 정도만큼)
  const coil = pipe([x - hw - 0.15, DOOR.h + 0.35, 0.32], [x + hw + 0.15, DOOR.h + 0.35, 0.32], 0.28, std(0x8d939a, 0.55, 0.4));
  scene.add(coil);
  scene.add(boxM(DOOR.w + 0.4, 0.06, 0.62, std(0x6c727a, 0.6, 0.3), x, DOOR.h + 0.66, 0.32));
  for (const sx of [-1, 1]) scene.add(boxM(0.08, DOOR.h + 0.1, 0.12, steel, x + sx * (hw - 0.02), DOOR.h / 2, 0.12));
  const closed = DOOR.h * (1 - dd.open);
  if (closed > 0.05) {
    const tex = shutterTexture();
    tex.repeat.set(1, closed / 0.1);
    const panel = boxM(DOOR.w - 0.04, closed, 0.04, new THREE.MeshStandardMaterial({ map: tex, roughness: 0.55, metalness: 0.35 }), x, DOOR.h - closed / 2, 0.1);
    scene.add(panel);
    scene.add(boxM(DOOR.w - 0.04, 0.06, 0.07, std(0x2a2c30, 0.6), x, DOOR.h - closed, 0.1)); // 하단 바
  }
  // 도크 실(검은 고무 차양) — 바깥
  for (const sx of [-1, 1]) scene.add(mesh(rbox(0.3, DOOR.h + 0.5, 0.4, 0.04), rubber, x + sx * (hw + 0.1), (DOOR.h + 0.5) / 2 - 0.1, -0.35));
  scene.add(mesh(rbox(DOOR.w + 0.5, 0.7, 0.45, 0.04), rubber, x, DOOR.h + 0.3, -0.37));
  // 범퍼 2개
  for (const sx of [-1, 1]) scene.add(mesh(rbox(0.25, 0.45, 0.13, 0.02), rubber, x + sx * 1.0, -0.3, -0.36));
  // 레벨러(2.13×2.44) + 측면 토가드 + 립
  const lv = new THREE.Group();
  lv.add(boxM(LEVELER.w, 0.03, LEVELER.d, std(0x575c63, 0.55, 0.55), x, 0.0, LEVELER.d / 2, { cast: false }));
  const hz = new THREE.MeshStandardMaterial({ map: hazardTexture([6, 1]), roughness: 0.6 });
  for (const sx of [-1, 1]) lv.add(boxM(0.06, 0.035, LEVELER.d, hz, x + sx * (LEVELER.w / 2 + 0.03), 0.0, LEVELER.d / 2, { cast: false }));
  const lip = boxM(LEVELER.w, 0.025, 0.42, std(0x50555c, 0.5, 0.55), x, 0, 0);
  if (dd.truck) { lip.position.set(x, -0.03, -0.2); lip.rotation.x = -0.12; }
  else { lip.position.set(x, -0.21, -0.17); lip.rotation.x = Math.PI / 2; }
  lv.add(lip);
  scene.add(lv);
  // 번호 표지 + 신호등(안·밖)
  for (const side of [1, -1]) {
    const zz = side > 0 ? 0.012 : -0.162;
    const sign = mesh(new THREE.PlaneGeometry(0.9, 0.34), new THREE.MeshStandardMaterial({ map: labelTexture(dd.id), roughness: 0.7 }), x - 0.35, DOOR.h + (side > 0 ? 1.0 : 0.9), zz, { cast: false });
    if (side < 0) { sign.rotation.y = Math.PI; sign.position.z = -0.62; }
    scene.add(sign);
    const lx = x + 0.55, ly = DOOR.h + (side > 0 ? 1.0 : 0.9), lz = side > 0 ? 0.08 : -0.66;
    scene.add(boxM(0.46, 0.24, 0.12, std(0x18191b, 0.7), lx, ly, lz));
    const red = dd.truck ? (side > 0 ? 0.25 : 3) : (side > 0 ? 3 : 0.25); // 안: 접안 중 녹(작업 가능), 밖: 접안 중 적(출발 금지)
    const grn = dd.truck ? (side > 0 ? 3 : 0.25) : (side > 0 ? 0.25 : 3);
    for (const [dx, col, k] of [[-0.11, 0xff3b30, red], [0.11, 0x31d158, grn]]) {
      const lamp = mesh(new THREE.CircleGeometry(0.075, 20), new THREE.MeshStandardMaterial({ color: 0x111111, emissive: col, emissiveIntensity: k }), lx + dx * side, ly, lz + side * 0.062, { cast: false });
      if (side < 0) lamp.rotation.y = Math.PI;
      scene.add(lamp);
    }
  }
  // 볼라드: 안쪽 문틀 보호 + 야드
  for (const sx of [-1, 1]) {
    b.add(GEO.cyl, yel, x + sx * (hw + 0.35), 0.6, 0.45, 0.2, 1.2, 0.2);
    b.add(GEO.cyl, std(0x161719, 0.8), x + sx * (hw + 0.35), 0.95, 0.45, 0.205, 0.08, 0.205);
  }
}

function trailerTruck(scene, x) {
  const g = new THREE.Group();
  g.name = 'truck';
  const L = 16, W = 2.5, H = 2.7, yb = -0.02; // 트레일러 바닥 ≈ 도크 높이
  const zr = -0.42; // 후면(범퍼 앞)
  const tex = trailerTexture();
  const side = (len) => { const t = tex.clone(); t.repeat.set(len / 0.6, 1); t.needsUpdate = true; return new THREE.MeshStandardMaterial({ map: t, roughness: 0.6, metalness: 0.15 }); };
  const inner = new THREE.MeshStandardMaterial({ color: 0x2a2b2e, roughness: 0.9 });
  const frame = std(0x2c3036, 0.6, 0.5);
  const zc = zr - L / 2;
  for (const sx of [-1, 1]) {
    const m = boxM(0.04, H, L, side(L), x + sx * (W / 2 - 0.02), yb + H / 2, zc);
    g.add(m);
  }
  g.add(boxM(W, 0.06, L, std(0xd3d7db, 0.6, 0.15), x, yb + H - 0.03, zc));
  g.add(boxM(W, 0.12, L, std(0x4a3d30, 0.85), x, yb + 0.06, zc)); // 목재 바닥
  g.add(boxM(W, H, 0.04, side(W), x, yb + H / 2, zr - L));
  inner.side = THREE.BackSide; // 안쪽 면만 보이는 어두운 화물칸
  g.add(boxM(W - 0.1, H - 0.15, L - 0.1, inner, x, yb + H / 2, zc));
  // 후면 문틀 + 열린 후문(측면에 붙음)
  for (const sx of [-1, 1]) {
    g.add(boxM(0.1, H, 0.1, frame, x + sx * (W / 2 - 0.03), yb + H / 2, zr - 0.03));
    const door = boxM(0.04, H - 0.1, W / 2 - 0.02, side(W / 2), x + sx * (W / 2 + 0.05), yb + H / 2, zr - 0.04 - (W / 4));
    g.add(door);
    for (const y of [0.4, 1.35, 2.3]) g.add(boxM(0.03, 0.06, 0.12, frame, x + sx * (W / 2 + 0.08), yb + y, zr - 0.1)); // 경첩
    g.add(pipe([x + sx * (W / 2 + 0.09), yb + 0.2, zr - 0.5], [x + sx * (W / 2 + 0.09), yb + H - 0.2, zr - 0.5], 0.018, std(0x9aa0a8, 0.4, 0.7)));
  }
  g.add(boxM(W, 0.14, 0.1, frame, x, yb + H - 0.05, zr - 0.03));
  g.add(boxM(W, 0.16, 0.12, frame, x, yb - 0.08, zr - 0.04));
  // 하부: 메인 레일, 후방 언더라이드 바, 탠덤 축, 랜딩기어
  const yg = -DOCK_H;
  for (const sx of [-1, 1]) g.add(boxM(0.14, 0.32, L - 0.4, frame, x + sx * 0.5, yb - 0.25, zc));
  g.add(boxM(2.3, 0.12, 0.12, std(0xd93a2b, 0.6, 0.3), x, yg + 0.55, zr - 0.15));
  for (const sx of [-0.9, 0.9]) g.add(boxM(0.1, 0.5, 0.1, frame, x + sx, yg + 0.85, zr - 0.2));
  const tire = std(0x121314, 0.92);
  const hub = std(0x8b9097, 0.4, 0.6);
  const wheel = (wx, wz, r = 0.5, w = 0.28) => {
    const t = pipe([wx - w / 2, yg + r, wz], [wx + w / 2, yg + r, wz], r, tire);
    const h = pipe([wx - w / 2 - 0.005, yg + r, wz], [wx + w / 2 + 0.005, yg + r, wz], r * 0.5, hub);
    g.add(t, h);
  };
  for (const az of [-2.4, -3.75, -5.1]) {
    for (const sx of [-1, 1]) { wheel(x + sx * 0.98, zr + az + 0.0); wheel(x + sx * 0.68, zr + az); }
    g.add(pipe([x - 0.9, yg + 0.5, zr + az], [x + 0.9, yg + 0.5, zr + az], 0.06, frame));
  }
  for (const sx of [-1, 1]) {
    g.add(boxM(0.12, 0.22, 2.3, std(0x24272c, 0.7), x + sx * 1.2, yg + 1.05, zr - 3.75)); // 흙받이 띠
    g.add(boxM(0.1, 1.0, 0.1, frame, x + sx * 0.6, yg + 0.6, zr - 12.0));
    g.add(boxM(0.3, 0.04, 0.3, frame, x + sx * 0.6, yg + 0.02, zr - 12.0));
  }
  // 트랙터(캡오버형)
  const zt = zr - L; // 트레일러 앞면
  const cab = std(0x34465a, 0.55, 0.25);
  g.add(mesh(rbox(2.45, 2.6, 2.2, 0.12), cab, x, yg + 1.15 + 1.3, zt - 1.0 - 1.1));
  g.add(boxM(2.2, 1.0, 0.03, std(0x0e1216, 0.15, 0.6), x, yg + 2.95, zt - 4.21)); // 앞유리
  g.add(boxM(2.4, 0.5, 0.2, std(0x22272d, 0.7, 0.3), x, yg + 0.85, zt - 4.15)); // 범퍼
  g.add(mesh(rbox(2.3, 0.5, 0.5, 0.1), cab, x, yg + 3.95, zt - 2.0)); // 루프 스포일러
  for (const sx of [-1, 1]) {
    g.add(boxM(0.18, 0.08, 0.5, std(0x1a1c1f, 0.6, 0.5), x + sx * 1.35, yg + 2.7, zt - 3.2)); // 미러
    g.add(pipe([x + sx * 0.85, yg + 0.75, zt - 1.6], [x + sx * 0.85, yg + 0.75, zt - 0.4], 0.28, std(0xb7bdc4, 0.3, 0.8))); // 연료탱크
  }
  for (const sx of [-1, 1]) g.add(boxM(0.14, 0.3, 4.5, frame, x + sx * 0.45, yg + 0.8, zt - 1.6));
  g.add(boxM(1.2, 0.08, 1.2, std(0x22262b, 0.6, 0.5), x, yg + 1.12, zt + 1.2)); // 5륜
  for (const sx of [-1, 1]) {
    wheel(x + sx * 1.0, zt - 3.3, 0.52, 0.32);
    for (const az of [0.4, 1.75]) { wheel(x + sx * 1.0, zt + az, 0.52, 0.28); wheel(x + sx * 0.7, zt + az, 0.52, 0.28); }
  }
  scene.add(g);
}

export function buildBuilding(world, seed = 3) {
  const r = rng(seed);
  const scene = new THREE.Group();
  scene.name = 'building';
  floor(scene, r);
  yard(scene, r);
  structure(scene);
  walls(scene);
  const b = new Batch();
  for (const dd of DOORS) dockBay(scene, dd, b);
  // 야드 볼라드(도어 사이·바깥)
  const yel = std(PALETTE.bollard, 0.55, 0.1);
  for (const bx of [DOORS[0].x - 2.1, (DOORS[0].x + DOORS[1].x) / 2, DOORS[1].x + 2.1]) {
    b.add(GEO.cyl, yel, bx, -DOCK_H + 0.6, -1.4, 0.22, 1.2, 0.22);
    b.add(GEO.cyl, std(0x161719, 0.8), bx, -DOCK_H + 0.9, -1.4, 0.225, 0.08, 0.225);
  }
  // 스테이징 팔레트
  for (const [x, z, k] of [[16.8, 7.65, 'wrapped'], [20.0, 7.65, 'cartons'], [16.8, 10.1, 'wrapped']]) addLoad(b, k, x, 0, z, r, { maxH: 1.1 });
  const g = new THREE.Group();
  g.name = 'dockBatch';
  b.build(g);
  scene.add(g);
  trailerTruck(scene, DOORS[0].x);
  mergeStatic(scene);
  world.add(scene);
  return scene;
}
