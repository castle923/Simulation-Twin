// 지게차(B20X-7P 치수) + 작업자 + 지게차 루프 애니메이션.
// 지게차 로컬 좌표: 원점 = 포크면 아래 바닥, +x 전진, 차체는 -x로 2.125 m.
import * as THREE from 'three';
import { Batch, GEO, std, mesh, boxM, pipe, rbox, rng, mergeStatic } from './kit.js';
import { pose, RACK_SPOT, PAYLOAD_DX } from './path.js';
import { spotTexture } from './tex.js';
import { addLoad } from './racks.js';
import { WALK } from './plan.js';

const SPEC = { len: 2.125, width: 1.119, guardH: 2.01, mastH: 2.15, fork: 1.07, wheelbase: 1.495 };
const PAL = { body: 0xffb020, dark: 0x1c1e21, steel: 0x33373d, tire: 0x111214 };

// 둥근 타이어(선반 단면 회전체), 축 = z
function tireGeo(r, w) {
  const e = Math.min(0.05, w * 0.3);
  const pts = [new THREE.Vector2(r * 0.55, -w / 2)];
  for (let i = 0; i <= 6; i++) { const a = -Math.PI / 2 + (i / 6) * (Math.PI / 2); pts.push(new THREE.Vector2(r - e + Math.cos(a) * e, -w / 2 + e + Math.sin(a) * e)); }
  for (let i = 0; i <= 6; i++) { const a = (i / 6) * (Math.PI / 2); pts.push(new THREE.Vector2(r - e + Math.cos(a) * e, w / 2 - e + Math.sin(a) * e)); }
  pts.push(new THREE.Vector2(r * 0.55, w / 2));
  return new THREE.LatheGeometry(pts, 28).rotateX(Math.PI / 2);
}

function wheel(r, w, x, z) {
  const g = new THREE.Group();
  g.position.set(x, r, z);
  g.add(mesh(tireGeo(r, w), std(PAL.tire, 0.92)));
  const hub = mesh(GEO.cyl, std(0x8e949b, 0.4, 0.6));
  hub.scale.set(r * 1.12, w * 0.92, r * 1.12);
  hub.rotation.x = Math.PI / 2;
  g.add(hub);
  const cap = mesh(GEO.cyl, std(PAL.dark, 0.6, 0.4));
  cap.scale.set(r * 0.4, w * 1.02, r * 0.4);
  cap.rotation.x = Math.PI / 2;
  g.add(cap);
  return g;
}

export function buildForklift() {
  const root = new THREE.Group();
  root.name = 'forklift';
  const body = std(PAL.body, 0.72, 0.05);
  const dark = std(PAL.dark, 0.8, 0.1);
  const steel = std(PAL.steel, 0.45, 0.6);
  const add = (o) => { root.add(o); return o; };

  // 차체 하부 + 후드(배터리 커버)
  add(mesh(rbox(1.36, 0.6, 1.0, 0.06), body, -1.0, 0.52, 0));
  add(mesh(rbox(0.98, 0.16, 1.04, 0.05), body, -1.12, 0.88, 0));
  add(boxM(1.38, 0.07, 1.06, dark, -1.0, 0.24, 0)); // 하부 스텝 띠
  // 전면 펜더·대시
  for (const sz of [-1, 1]) add(mesh(rbox(0.68, 0.08, 0.26, 0.03), body, -0.42, 0.66, sz * 0.44));
  add(mesh(rbox(0.3, 0.42, 0.9, 0.05), body, -0.5, 0.98, 0));
  add(boxM(0.22, 0.04, 0.8, dark, -0.53, 1.2, 0));
  // 카운터웨이트: 평면상 둥근 뒤쪽(반원통) + 블록
  const cwGeo = new THREE.CylinderGeometry(0.55, 0.55, 0.95, 32, 1, false, Math.PI, Math.PI);
  const cw = add(mesh(cwGeo, body, -1.675, 0.62, 0));
  cw.scale.x = 0.82;
  add(mesh(rbox(0.34, 0.95, 1.1, 0.05), body, -1.55, 0.62, 0));
  const cwTop = add(mesh(new THREE.CylinderGeometry(0.53, 0.55, 0.06, 32, 1, false, Math.PI, Math.PI), dark, -1.675, 1.11, 0));
  cwTop.scale.x = 0.82;
  for (const sz of [-1, 1]) add(boxM(0.04, 0.08, 0.14, std(0x220606, 0.4, 0, { emissive: 0xff2a1a, emissiveIntensity: 1.4 }), -2.08, 0.95, sz * 0.36)); // 후미등
  // 좌석·핸들
  add(mesh(rbox(0.46, 0.1, 0.48, 0.04), dark, -1.18, 1.02, 0));
  const back = add(mesh(rbox(0.08, 0.5, 0.46, 0.035), dark, -1.42, 1.3, 0));
  back.rotation.z = -0.18;
  add(pipe([-0.6, 1.0, 0], [-0.74, 1.36, 0], 0.03, dark));
  const sw = add(mesh(new THREE.TorusGeometry(0.16, 0.018, 8, 28), dark, -0.76, 1.4, 0));
  sw.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), new THREE.Vector3(-0.8, 1, 0).normalize()); // 운전석 쪽으로 기운 핸들
  // 오버헤드 가드(파이프 4기둥 + 상부 격자), 높이 2.01 m
  const gm = std(0x1f2226, 0.5, 0.5);
  const gy = SPEC.guardH - 0.03;
  for (const sz of [-0.5, 0.5]) {
    add(pipe([-1.6, 1.08, sz], [-1.6, gy, sz], 0.035, gm));
    add(pipe([-0.36, 0.84, sz], [-0.52, gy, sz], 0.035, gm));
    add(pipe([-1.64, gy, sz], [-0.48, gy, sz], 0.035, gm));
  }
  for (const x of [-1.6, -0.52]) add(pipe([x, gy, -0.53], [x, gy, 0.53], 0.035, gm));
  for (let i = 0; i < 6; i++) add(boxM(1.04, 0.025, 0.045, gm, -1.06, gy + 0.005, -0.38 + i * 0.152));
  // 작업등
  for (const sz of [-1, 1]) add(boxM(0.06, 0.08, 0.1, std(0x111111, 0.4, 0, { emissive: 0xfff2d6, emissiveIntensity: 2 }), -0.38, 1.75, sz * 0.5));
  // 후방 경광등(주황, 점멸)
  add(pipe([-1.45, gy, 0.0], [-1.45, gy + 0.05, 0.0], 0.05, dark));
  const beacon = add(mesh(new THREE.SphereGeometry(0.06, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x7a3a10, emissive: 0xff7a1a, emissiveIntensity: 0, roughness: 0.3 }), -1.45, gy + 0.05, 0, { cast: false }));
  // 바퀴: 앞 r0.3, 뒤 r0.23, 축거 1.495
  const fx = -0.4, rx = fx - SPEC.wheelbase;
  for (const sz of [-1, 1]) { add(wheel(0.3, 0.22, fx, sz * 0.45)); add(wheel(0.23, 0.17, rx, sz * 0.475)); }

  // 마스트(2단): 바깥 채널 고정, 안쪽 채널 상승
  const chM = std(0x2a2d32, 0.5, 0.55);
  const mx = -0.16;
  const channel = (len, w, d) => { const g = new THREE.Group(); g.add(boxM(w, len, d, chM, 0, len / 2, 0)); g.add(boxM(w * 0.5, len, d * 0.45, std(0x15171a, 0.6, 0.4), w * 0.35, len / 2, 0)); return g; };
  for (const sz of [-1, 1]) { const c = add(channel(SPEC.mastH, 0.1, 0.12)); c.position.set(mx, 0.02, sz * 0.37); }
  add(boxM(0.1, 0.1, 0.86, chM, mx, SPEC.mastH - 0.03, 0));
  add(boxM(0.1, 0.1, 0.86, chM, mx, 0.32, 0));
  const inner = new THREE.Group();
  for (const sz of [-1, 1]) { const c = channel(2.05, 0.09, 0.1); c.position.set(mx + 0.06, 0.06, sz * 0.27); inner.add(c); }
  inner.add(boxM(0.1, 0.1, 0.64, chM, mx + 0.06, 2.06, 0));
  inner.add(pipe([mx - 0.07, 2.04, 0], [mx - 0.07, 0.9, 0], 0.03, std(0xc9ced4, 0.25, 0.9))); // 실린더 로드
  inner.add(boxM(0.08, 0.12, 0.3, chM, mx - 0.02, 2.12, 0)); // 체인 시브 헤드
  add(inner);
  add(pipe([mx - 0.07, 0.15, 0], [mx - 0.07, 1.6, 0], 0.06, std(0x24272b, 0.45, 0.6))); // 리프트 실린더
  for (const sz of [-1, 1]) add(pipe([-0.62, 0.9, sz * 0.36], [mx - 0.06, 1.12, sz * 0.36], 0.035, steel)); // 틸트 실린더
  // 체인(길이는 매 프레임 갱신)
  const chains = [-0.12, 0.12].map((z) => { const c = add(boxM(0.02, 1, 0.04, std(0x0e0f10, 0.5, 0.7), mx + 0.02, 1, z)); c.castShadow = false; return c; });

  // 캐리지·백레스트·포크
  const carriage = new THREE.Group();
  carriage.add(boxM(0.06, 0.42, 1.0, chM, -0.04, 0.3, 0));
  for (let i = 0; i < 6; i++) carriage.add(boxM(0.03, 0.75, 0.03, gm, -0.05, 0.86, -0.45 + i * 0.18));
  carriage.add(boxM(0.04, 0.04, 0.96, gm, -0.05, 1.22, 0));
  const tineM = std(0x2b2e33, 0.45, 0.6);
  for (const sz of [-0.3, 0.3]) {
    carriage.add(boxM(0.045, 0.5, 0.1, tineM, -0.0, 0.25, sz));
    carriage.add(boxM(SPEC.fork, 0.045, 0.1, tineM, SPEC.fork / 2, 0.022, sz));
    carriage.add(boxM(0.1, 0.03, 0.1, tineM, SPEC.fork - 0.02, 0.015, sz)); // 끝단 테이퍼 느낌
  }
  add(carriage);
  // 적재물(팔레트+박스) — 포크 위
  const payload = new THREE.Group();
  const pb = new Batch();
  addLoad(pb, 'wrapped', 0, 0, 0, rng(42), { face: 1 });
  pb.build(payload);
  payload.position.set(0.58, -0.01, 0);
  carriage.add(payload);

  // 청색 안전 스폿
  const spot = mesh(new THREE.PlaneGeometry(0.9, 0.9), new THREE.MeshBasicMaterial({ map: spotTexture(), color: 0x6aa8ff, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false }), 3.0, 0.015, 0, { cast: false, receive: false });
  spot.rotation.x = -Math.PI / 2;
  add(spot);

  mergeStatic(root, new Set([inner, carriage, beacon, spot, ...chains]));
  return { root, carriage, inner, chains, beacon, payload, spot, mx };
}

export function setFork(f, h) {
  f.carriage.position.y = h;
  const lift = Math.max(0, h - 0.15) * (2.2 / 3.15); // 3.3 m 포크일 때 마스트 4.35 m
  f.inner.position.y = lift;
  const top = 2.12 + lift, bottom = h + 0.45;
  for (const c of f.chains) { c.scale.y = Math.max(0.05, top - bottom); c.position.y = (top + bottom) / 2; }
}

export function createForkliftAnim(scene) {
  const f = buildForklift();
  scene.add(f.root);
  const rackSpot = new THREE.Vector3(RACK_SPOT.x, RACK_SPOT.y, RACK_SPOT.z);
  let onFork = true, lastDir = 1;
  return {
    f,
    update(time) {
      const s = pose(time); // 경로 추종(src/proto/path.js)
      f.root.position.set(s.x, 0, s.z);
      f.root.rotation.y = s.h;
      setFork(f, s.f);
      // 팔레트: 1바퀴째 랙에 내려놓고, 2바퀴째 다시 집는다
      if (!s.loaded && onFork) {
        scene.attach(f.payload);
        f.payload.position.copy(rackSpot);
        f.payload.rotation.set(0, Math.PI, 0);
        onFork = false;
      } else if (s.loaded && !onFork) {
        f.carriage.add(f.payload);
        f.payload.position.set(PAYLOAD_DX, -0.01, 0);
        f.payload.rotation.set(0, 0, 0);
        onFork = true;
      }
      // 진행 방향: 전진이면 앞 3 m, 후진이면 뒤쪽에 스폿
      if (s.v > 0.02) lastDir = s.dir;
      f.spot.position.x = lastDir > 0 ? 3.0 : -SPEC.len - 2.2;
      const moving = s.moving;
      f.beacon.material.emissiveIntensity = moving && Math.floor(time * 3) % 2 === 0 ? 4 : 0.15;
      f.spot.material.opacity = moving ? 1 : 0.55;
    },
  };
}

// 작업자: 단순 인체 비율 + 형광 조끼 + 헬멧, 정지 포즈
export function buildWorker(color = 0xd4f53c) {
  const g = new THREE.Group();
  const pants = std(0x232a36, 0.85), shirt = std(0x3a3f47, 0.85), skin = std(0xc49a7c, 0.7), boot = std(0x141414, 0.7);
  const vest = std(color, 0.6, 0, { emissive: color, emissiveIntensity: 0.18 });
  const refl = std(0xdfe3e6, 0.3, 0.2, { emissive: 0xffffff, emissiveIntensity: 0.25 });
  for (const sz of [-0.1, 0.1]) {
    g.add(mesh(rbox(0.15, 0.82, 0.17, 0.05), pants, 0, 0.47, sz));
    g.add(mesh(rbox(0.26, 0.09, 0.13, 0.03), boot, 0.04, 0.045, sz));
  }
  g.add(mesh(rbox(0.24, 0.14, 0.38, 0.05), pants, 0, 0.9, 0));
  g.add(mesh(rbox(0.24, 0.56, 0.4, 0.08), shirt, 0, 1.2, 0));
  g.add(mesh(rbox(0.265, 0.46, 0.42, 0.08), vest, 0, 1.2, 0));
  for (const y of [1.06, 1.24]) g.add(boxM(0.27, 0.035, 0.425, refl, 0, y, 0));
  for (const sz of [-1, 1]) {
    const arm = mesh(rbox(0.11, 0.6, 0.11, 0.045), shirt, 0, 1.17, sz * 0.26);
    arm.rotation.x = sz * 0.08;
    g.add(arm);
    g.add(mesh(rbox(0.09, 0.1, 0.08, 0.03), skin, 0.01, 0.84, sz * 0.285));
  }
  const neck = mesh(GEO.cyl, skin, 0, 1.52, 0);
  neck.scale.set(0.1, 0.08, 0.1);
  g.add(neck);
  g.add(mesh(new THREE.SphereGeometry(0.105, 16, 12), skin, 0, 1.63, 0));
  g.add(mesh(new THREE.SphereGeometry(0.125, 18, 10, 0, Math.PI * 2, 0, Math.PI / 2), std(0xf2f2f0, 0.45), 0, 1.66, 0));
  const brim = mesh(new THREE.CylinderGeometry(0.15, 0.15, 0.012, 20), std(0xf2f2f0, 0.45), 0.03, 1.665, 0);
  brim.scale.x = 1.1;
  g.add(brim);
  return mergeStatic(g);
}

export function placeWorkers(scene) {
  const a = buildWorker();
  a.position.set(10.2, 0, (WALK.z0 + WALK.z1) / 2);
  a.rotation.y = -Math.PI / 2; // 남쪽(랙)을 봄
  const b = buildWorker(0xff8a1f);
  b.position.set((WALK.wx0 + WALK.wx1) / 2, 0, 10.5);
  b.rotation.y = 0; // 동쪽을 봄
  scene.add(a, b);
  return [a, b];
}
