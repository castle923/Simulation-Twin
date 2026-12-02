// 엔티티 절차 모델. 로컬 +x가 전진 방향, 원점은 바닥 위 차체 중심.
// 부품 Group 이름은 SPECS[model].parts 키와 맞춘다(분해도에서 사용).
import * as THREE from 'three';
import { COLORS, mat, box, cyl, unitBox } from './util.js';
import { getPodGeometry, podFrameMat, podBoxMat, hitMat } from './static.js';

// src/sim/specs.js의 parts 키와 같은 이름
export const FORKLIFT_PARTS = ['mast', 'fork', 'counterweight', 'battery', 'driveAxle', 'steerAxle', 'guard', 'telematics'];
export const AGF_PARTS = ['mast', 'fork', 'scanner', 'navLaser', 'battery', 'driveWheel', 'controller', 'estop'];
export const AMR_PARTS = ['drive', 'turntable', 'battery', 'qrCam', 'lidar', 'bumper', 'comm'];

const beaconOn = new THREE.MeshStandardMaterial({ color: 0xff8a3d, emissive: 0xff7a1a, emissiveIntensity: 3 });
const beaconOff = new THREE.MeshStandardMaterial({ color: 0x6b3a1a, emissive: 0x000000 });
const safetyMat = new THREE.MeshBasicMaterial({ color: 0xff4d4f, transparent: true, opacity: 0.22, depthWrite: false, side: THREE.DoubleSide });
const dark = () => mat(0x1d262c, { roughness: 0.8 });
const steel = () => mat(0x6b7b86, { metalness: 0.7, roughness: 0.35 });
const tire = () => mat(0x111417, { roughness: 0.9, metalness: 0 });

function group(name, ...children) {
  const g = new THREE.Group();
  g.name = name;
  children.forEach((c) => g.add(c));
  return g;
}

function wheel(r, w, x, z, y = r) { return cyl(r, w, tire(), 'z', x, y, z); }

function palletLoad() {
  return group('load',
    box(1.1, 0.14, 1.0, mat(COLORS.pallet, { roughness: 0.95, metalness: 0 }), 0, 0.07, 0),
    box(1.0, 0.9, 0.95, mat(0xb98a55, { roughness: 0.9, metalness: 0 }), 0, 0.6, 0));
}

// 지게차(B20X) / 무인지게차(EKS215a) 공용 골격
function buildLift(kind) {
  const auto = kind === 'agf';
  const bodyC = auto ? COLORS.agf : COLORS.forklift;
  const body = mat(bodyC, { roughness: 0.45, metalness: 0.2 });
  const root = new THREE.Group();
  const parts = {};
  const add = (g) => { parts[g.name] = g; root.add(g); return g; };

  // 차체 2.1 × 1.12 × 2.0 m (운전석 포함 오버헤드 가드 상단까지)
  root.add(group('chassis',
    box(1.75, 0.55, 1.12, body, -0.3, 0.45, 0),
    box(0.9, 0.08, 1.0, dark(), -0.1, 0.76, 0)));
  add(group('counterweight', box(0.4, 0.95, 1.12, mat(auto ? 0x3a4650 : 0x2b3238, { roughness: 0.6 }), -1.0, 0.62, 0)));
  add(group('battery', box(0.6, 0.45, 0.85, mat(0x2f6fb3, { roughness: 0.5 }), -0.35, 0.75, 0)));
  add(group(auto ? 'loadWheels' : 'driveAxle', cyl(0.05, 1.0, steel(), 'z', 0.25, 0.27, 0), wheel(0.27, 0.22, 0.25, 0.48), wheel(0.27, 0.22, 0.25, -0.48)));
  if (auto) add(group('driveWheel', wheel(0.2, 0.2, -0.85, 0), box(0.25, 0.25, 0.3, steel(), -0.85, 0.35, 0)));
  else add(group('steerAxle', cyl(0.05, 0.9, steel(), 'z', -0.85, 0.2, 0), wheel(0.2, 0.18, -0.85, 0.42), wheel(0.2, 0.18, -0.85, -0.42)));

  if (!auto) {
    root.add(group('seat', box(0.4, 0.12, 0.5, dark(), -0.4, 1.04, 0), box(0.1, 0.45, 0.5, dark(), -0.62, 1.3, 0)));
    root.add(group('steer', cyl(0.03, 0.45, dark(), 'y', 0.12, 1.0, 0), cyl(0.15, 0.04, dark(), 'y', 0.12, 1.22, 0)));
    const g = mat(0x2b3238, { metalness: 0.5, roughness: 0.4 });
    const guard = group('guard');
    for (const x of [-0.75, 0.35]) for (const z of [-0.5, 0.5]) guard.add(box(0.07, 1.25, 0.07, g, x, 1.38, z));
    guard.add(box(1.17, 0.06, 1.07, g, -0.2, 2.0, 0));
    for (const z of [-0.25, 0, 0.25]) guard.add(box(1.1, 0.04, 0.05, g, -0.2, 1.96, z));
    add(guard);
    add(group('telematics', box(0.18, 0.08, 0.14, mat(0x11212d), -0.55, 2.07, 0.3), cyl(0.012, 0.25, dark(), 'y', -0.55, 2.22, 0.3)));
  } else {
    // 무인: 운전석 대신 제어 타워 + 상단 LiDAR
    root.add(group('tower', box(0.55, 1.1, 1.0, body, -0.55, 1.25, 0)));
    add(group('controller', box(0.3, 0.06, 0.4, mat(0x11212d), -0.55, 1.83, 0)));
    add(group('scanner', box(0.12, 0.12, 0.3, mat(0x11212d), 0.6, 0.3, 0.42), box(0.12, 0.12, 0.3, mat(0x11212d), -1.22, 0.3, -0.42)));
    const red = mat(0xff4d4f, { emissive: 0xff4d4f, emissiveIntensity: 0.6 });
    add(group('estop', cyl(0.04, 0.04, red, 'z', -0.7, 1.4, 0.52), cyl(0.04, 0.04, red, 'z', -0.7, 1.4, -0.52)));
    add(group('navLaser', cyl(0.1, 0.14, mat(0x11212d, { metalness: 0.6 }), 'y', -0.55, 1.94, 0), cyl(0.105, 0.03, mat(0x3dd6f5, { emissive: 0x3dd6f5, emissiveIntensity: 1.5 }), 'y', -0.55, 1.95, 0)));
  }

  // 마스트 2단: 바깥 레일 고정, 안쪽 레일이 forkH에 따라 상승
  const railM = mat(0x2b3238, { metalness: 0.6, roughness: 0.35 });
  const inner = group('innerMast', box(0.08, 2.2, 0.08, railM, 0.06, 1.2, 0.27), box(0.08, 2.2, 0.08, railM, 0.06, 1.2, -0.27), box(0.08, 0.08, 0.62, railM, 0.06, 2.26, 0));
  const mast = group('mast', box(0.1, 2.2, 0.1, railM, 0, 1.2, 0.36), box(0.1, 2.2, 0.1, railM, 0, 1.2, -0.36), box(0.1, 0.1, 0.82, railM, 0, 2.27, 0), inner);
  mast.position.x = 0.62;
  add(mast);

  const tineM = mat(0x3a4148, { metalness: 0.7, roughness: 0.35 });
  const load = palletLoad();
  load.position.set(0.6, 0.05, 0);
  const forks = group('fork',
    box(0.08, 0.6, 1.0, tineM, 0, 0.3, 0),
    box(1.1, 0.05, 0.12, tineM, 0.58, 0.025, 0.3),
    box(1.1, 0.05, 0.12, tineM, 0.58, 0.025, -0.3),
    load);
  forks.position.x = 0.75;
  add(forks);

  const beacon = cyl(0.06, 0.08, beaconOff, 'y', auto ? -0.85 : -0.75, auto ? 1.84 : 2.08, auto ? 0.35 : -0.45);
  beacon.castShadow = false;
  root.add(beacon);

  let safety = null;
  if (auto) {
    const geo = new THREE.PlaneGeometry(1, 1.4);
    geo.translate(0.5, 0, 0);
    safety = new THREE.Mesh(geo, safetyMat);
    safety.rotation.x = -Math.PI / 2;
    safety.position.set(1.75, 0.02, 0);
    safety.castShadow = false;
    root.add(safety);
  }

  return { root, parts, forks, inner, load, beacon, safety, proxy: [2.9, 2.2, 1.2, 0.3, 1.1, 0] };
}

function buildAmr() {
  const root = new THREE.Group();
  const parts = {};
  const add = (g) => { parts[g.name] = g; root.add(g); return g; };
  const shell = mat(COLORS.amr, { roughness: 0.4, metalness: 0.2 });
  // P800R 1.1 × 0.83 × 0.2 m
  root.add(group('chassis', box(1.0, 0.13, 0.8, shell, 0, 0.105, 0), box(0.9, 0.02, 0.72, mat(0x11212d), 0, 0.18, 0)));
  add(group('drive', wheel(0.06, 0.04, 0, 0.36, 0.06), wheel(0.06, 0.04, 0, -0.36, 0.06), box(0.18, 0.08, 0.14, steel(), 0, 0.08, 0.24), box(0.18, 0.08, 0.14, steel(), 0, 0.08, -0.24)));
  add(group('turntable', cyl(0.3, 0.03, mat(0x253745, { metalness: 0.6 }), 'y', 0, 0.2, 0)));
  add(group('battery', box(0.42, 0.07, 0.5, mat(0x2f6fb3), -0.25, 0.1, 0)));
  add(group('qrCam', box(0.04, 0.05, 0.12, mat(0x11212d, { metalness: 0.5 }), 0.51, 0.12, 0), box(0.01, 0.025, 0.025, mat(0x5aa9ff, { emissive: 0x5aa9ff, emissiveIntensity: 1 }), 0.53, 0.12, 0)));
  add(group('lidar', cyl(0.035, 0.05, mat(0x11212d), 'y', 0.45, 0.2, 0.33), cyl(0.035, 0.05, mat(0x11212d), 'y', -0.45, 0.2, -0.33)));
  add(group('bumper', box(0.04, 0.06, 0.83, dark(), 0.53, 0.08, 0), box(0.04, 0.06, 0.83, dark(), -0.53, 0.08, 0)));
  add(group('comm', box(0.08, 0.03, 0.08, mat(0x11212d), -0.4, 0.2, 0.3), cyl(0.008, 0.12, dark(), 'y', -0.4, 0.27, 0.3)));
  const pg = getPodGeometry();
  const carried = group('carriedPod', new THREE.Mesh(pg.frame, podFrameMat()), new THREE.Mesh(pg.boxes, podBoxMat()));
  carried.children.forEach((c) => { c.castShadow = true; });
  carried.position.y = 0.06;
  carried.visible = false;
  root.add(carried);
  return { root, parts, carried, proxy: [1.1, 0.4, 0.85, 0, 0.2, 0] };
}

function buildWorker() {
  const root = new THREE.Group();
  const capsule = new THREE.Mesh(workerGeo(), mat(COLORS.worker, { roughness: 0.7 }));
  capsule.position.y = 0.82;
  capsule.castShadow = true;
  root.add(capsule);
  root.add(cyl(0.235, 0.3, mat(COLORS.vest, { emissive: COLORS.vest, emissiveIntensity: 0.35 }), 'y', 0, 1.05, 0));
  root.add(cyl(0.237, 0.05, mat(0xd7dde0, { emissive: 0xd7dde0, emissiveIntensity: 0.6 }), 'y', 0, 1.0, 0));
  const helmet = new THREE.Mesh(new THREE.SphereGeometry(0.17, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2), mat(COLORS.forklift));
  helmet.position.y = 1.6;
  root.add(helmet);
  return { root, parts: {}, proxy: [0.6, 1.8, 0.6, 0, 0.9, 0] };
}
let _wg = null;
const workerGeo = () => (_wg ||= new THREE.CapsuleGeometry(0.22, 1.2, 4, 12));

function buildTruck() {
  const root = new THREE.Group();
  root.add(box(10, 2.7, 2.5, mat(0xe6ebec, { roughness: 0.7 }), -1, 2.6, 0));
  root.add(box(10, 0.3, 2.3, mat(0x253745), -1, 1.05, 0));
  root.add(box(2.2, 2.6, 2.4, mat(0x253745, { roughness: 0.5 }), 5.3, 1.65, 0));
  root.add(box(0.05, 0.9, 2.1, mat(0x5aa9ff, { metalness: 0.8, roughness: 0.1 }), 6.42, 2.3, 0));
  for (const x of [-4.5, -3.4, 5.4]) for (const z of [-1.05, 1.05]) root.add(wheel(0.5, 0.3, x, z));
  return { root, parts: {}, proxy: [14, 3.6, 2.6, 0, 1.8, 0] };
}

export function createModel(e) {
  const t = e.type;
  const m = t === 'forklift' || t === 'agf' ? buildLift(t) : t === 'amr' ? buildAmr() : t === 'truck' ? buildTruck() : buildWorker();
  m.type = t;
  m.root.name = `entity:${e.id}`;
  m.root.userData.entityId = e.id;
  // 클릭·호버용 보이지 않는 히트박스
  const [sx, sy, sz, cx, cy, cz] = m.proxy;
  const hit = new THREE.Mesh(unitBox, hitMat);
  hit.scale.set(sx, sy, sz);
  hit.position.set(cx, cy, cz);
  hit.userData.entityId = e.id;
  hit.name = 'hit';
  m.root.add(hit);
  m.hit = hit;
  return m;
}

// 매 프레임 상태 반영(할당 없음)
export function poseModel(m, e, time, reduced) {
  if (m.forks) {
    const h = Math.max(0, e.forkH || 0);
    m.forks.position.y = 0.06 + h;
    m.inner.position.y = Math.min(2.0, Math.max(0, h + 0.7 - 2.2));
    m.load.visible = !!e.loaded;
    const moving = (e.speed || 0) > 0.05 || e.status === 'moving';
    const on = moving && (reduced || Math.floor(time * 2.5) % 2 === 0);
    m.beacon.material = on ? beaconOn : beaconOff;
    if (m.safety) {
      const len = 0.6 + Math.abs(e.speed || 0) * 1.5;
      m.safety.scale.x = len;
      m.safety.visible = e.status !== 'charging';
    }
  }
}
