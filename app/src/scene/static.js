// 레이아웃 → 정적 장면(바닥, 구역, 랙, pod, 스테이션, 컨베이어, 도크, 충전기, 벽).
// 반복되는 박스는 InstancedMesh로 묶는다.
import * as THREE from 'three';
import { CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { COLORS, ZONE_COLORS, mat, box, cyl, unitBox, stripeTexture, rollerTexture } from './util.js';

// 랙 단 빔 높이: sim/layout.js LEVEL_H [0.15, 1.2, 2.25, 3.3]과 같은 규칙(0.15 + k × 1.05)
export const LEVEL_H = 1.05, LEVEL_Y0 = 0.15;
const STATION_SIZE = 2; // 스테이션 점유 한 변(m), 중심 좌표 기준

// 결정적 난수(랙 박스 배치가 매번 같게)
function hash(a, b, c) {
  let h = (a * 374761393 + b * 668265263 + c * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

export function layoutHash(L) {
  const p = [L.W, L.D];
  for (const z of L.zones || []) p.push(z.id, z.type, z.x, z.z, z.w, z.d);
  for (const r of L.racks || []) p.push(r.id, r.x, r.z, r.w, r.d, r.bays, r.levels, r.rot);
  for (const s of L.stations || []) p.push(s.id, s.type, s.x, s.z);
  for (const d of L.docks || []) p.push(d.id, d.side, d.x, d.z);
  for (const c of L.chargers || []) p.push(c.id, c.x, c.z, c.kind);
  for (const c of L.conveyors || []) p.push(c.id, (c.points || []).join(';'));
  p.push((L.pods || []).length);
  return p.join(',');
}

// 랙 직사각형(평면 좌표, 좌상단 x,z)
export function rackRect(r) { return { x: r.x, z: r.z, w: r.w, d: r.d }; }
export function stationRect(s) { return { x: s.x - STATION_SIZE / 2, z: s.z - STATION_SIZE / 2, w: STATION_SIZE, d: STATION_SIZE }; }

// pod 하나의 병합 지오메트리(프레임, 박스). AMR이 들 때도 같은 지오메트리를 쓴다.
let podGeo = null;
export function getPodGeometry() {
  if (podGeo) return podGeo;
  const parts = [];
  const add = (w, h, d, x, y, z) => { const g = unitBox.clone(); g.scale(w, h, d); g.translate(x, y, z); parts.push(g); };
  for (const sx of [-0.42, 0.42]) for (const sz of [-0.42, 0.42]) add(0.05, 1.9, 0.05, sx, 0.95, sz);
  for (const y of [0.35, 0.85, 1.35, 1.85]) add(0.9, 0.03, 0.9, 0, y, 0);
  const frame = mergeGeometries(parts);
  const bparts = [];
  const addB = (w, h, d, x, y, z) => { const g = unitBox.clone(); g.scale(w, h, d); g.translate(x, y, z); bparts.push(g); };
  for (const [i, y] of [0.37, 0.87, 1.37, 1.87].entries()) {
    addB(0.35, 0.25 + (i % 2) * 0.1, 0.4, -0.2, y + 0.15, -0.18);
    addB(0.3, 0.3, 0.35, 0.22, y + 0.16, 0.2);
  }
  podGeo = { frame, boxes: mergeGeometries(bparts) };
  return podGeo;
}
export const podFrameMat = () => mat(0x5b6b78, { metalness: 0.5, roughness: 0.5 });
export const podBoxMat = () => mat(0xb98a55, { roughness: 0.9, metalness: 0 });

export function buildStatic(layout) {
  const W = layout.W, D = layout.D;
  const ox = -W / 2, oz = -D / 2;
  const root = new THREE.Group();
  root.name = 'static';
  const disposables = [];
  const track = (o) => { disposables.push(o); return o; };
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), v = new THREE.Vector3(), s = new THREE.Vector3();

  // 바닥 + 1 m 격자
  const floor = new THREE.Mesh(track(new THREE.PlaneGeometry(W, D)), mat(COLORS.floor, { roughness: 0.95, metalness: 0 }));
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  floor.name = 'floor';
  root.add(floor);
  const gp = [];
  for (let x = 0; x <= W; x++) gp.push(x + ox, 0.002, oz, x + ox, 0.002, D + oz);
  for (let z = 0; z <= D; z++) gp.push(ox, 0.002, z + oz, W + ox, 0.002, z + oz);
  const gg = track(new THREE.BufferGeometry());
  gg.setAttribute('position', new THREE.Float32BufferAttribute(gp, 3));
  root.add(new THREE.LineSegments(gg, track(new THREE.LineBasicMaterial({ color: COLORS.grid, transparent: true, opacity: 0.13, depthWrite: false }))));

  // 구역 칠 + 경계선 + 라벨
  const zoneGroup = new THREE.Group();
  zoneGroup.name = 'zones';
  const labelGroup = new THREE.Group();
  labelGroup.name = 'zoneLabels';
  const stripeTex = {};
  for (const zn of layout.zones || []) {
    const color = ZONE_COLORS[zn.type] ?? 0x9ba8ab;
    const striped = zn.type === 'walkway' || zn.type === 'nogo';
    let material;
    if (striped) {
      const t = (stripeTex[zn.type] ||= track(stripeTexture(color))).clone();
      t.repeat.set(zn.w / 2, zn.d / 2);
      t.needsUpdate = true;
      track(t);
      material = track(new THREE.MeshBasicMaterial({ map: t, transparent: true, depthWrite: false }));
    } else {
      material = track(new THREE.MeshBasicMaterial({ color, transparent: true, opacity: zn.type === 'rack' ? 0.08 : 0.16, depthWrite: false }));
    }
    const plane = new THREE.Mesh(track(new THREE.PlaneGeometry(zn.w, zn.d)), material);
    plane.rotation.x = -Math.PI / 2;
    plane.position.set(zn.x + zn.w / 2 + ox, 0.006, zn.z + zn.d / 2 + oz);
    plane.renderOrder = 1;
    zoneGroup.add(plane);
    const x0 = zn.x + ox, z0 = zn.z + oz, x1 = x0 + zn.w, z1 = z0 + zn.d;
    const eg = track(new THREE.BufferGeometry());
    eg.setAttribute('position', new THREE.Float32BufferAttribute([x0, 0.01, z0, x1, 0.01, z0, x1, 0.01, z1, x0, 0.01, z1], 3));
    zoneGroup.add(new THREE.LineLoop(eg, track(new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.75 }))));
    if (zn.name && zn.type !== 'walkway') {
      const el = document.createElement('div');
      el.className = 'sc-label sc-zone';
      el.textContent = zn.name;
      const lab = new CSS2DObject(el);
      lab.position.set(zn.x + zn.w / 2 + ox, 0.3, zn.z + zn.d / 2 + oz);
      labelGroup.add(lab);
    }
  }
  root.add(zoneGroup, labelGroup);

  // 랙: 기둥(파랑)·빔(주황)·팔레트·박스를 각각 InstancedMesh 하나로
  const up = [], beams = [], pallets = [], boxes = [], boxCols = [], aisle = [];
  const rackHits = [];
  const cardboard = [0xb98a55, 0xa7794a, 0xc9a06c, 0x8f6a43, 0xd7dde0, 0x9fb4c8].map((c) => new THREE.Color(c));
  for (const [ri, r] of (layout.racks || []).entries()) {
    const alongX = r.w >= r.d; // 긴 변이 베이 방향(rot는 footprint에 이미 반영됐다고 본다)
    const L = alongX ? r.w : r.d, Dp = alongX ? r.d : r.w;
    const bays = Math.max(1, r.bays | 0), levels = Math.max(1, r.levels | 0);
    const bayLen = L / bays;
    const H = LEVEL_Y0 + (levels - 1) * LEVEL_H + 1.2;
    // 랙 로컬(u=길이축, v=깊이축, y) → 월드
    const put = (arr, u, y, vv, su, sy, sv) => {
      const wx = r.x + ox + (alongX ? u : vv), wz = r.z + oz + (alongX ? vv : u);
      arr.push(m4.compose(v.set(wx, y, wz), q, s.set(alongX ? su : sv, sy, alongX ? sv : su)).clone());
    };
    for (let i = 0; i <= bays; i++) for (const vv of [0.05, Dp - 0.05]) put(up, i * bayLen, H / 2, vv, 0.09, H, 0.09);
    for (let j = 0; j < bays; j++) {
      for (let k = 0; k < levels; k++) for (const vv of [0.05, Dp - 0.05]) put(beams, (j + 0.5) * bayLen, LEVEL_Y0 + k * LEVEL_H - 0.06, vv, bayLen - 0.09, 0.12, 0.06);
      for (const vv of [0.05, Dp - 0.05]) put(beams, (j + 0.5) * bayLen, H - 0.05, vv, bayLen - 0.09, 0.08, 0.05);
      const per = Math.max(1, Math.floor(bayLen / 1.25));
      const deep = Dp >= 2.2 ? 2 : 1;
      const pl = Math.min(1.2, bayLen / per - 0.15), pd = Math.min(1.0, Dp / deep - 0.15);
      for (let k = 0; k < levels; k++) {
        const y0 = LEVEL_Y0 + k * LEVEL_H;
        for (let a = 0; a < per; a++) for (let b = 0; b < deep; b++) {
          const u = j * bayLen + (a + 0.5) * (bayLen / per), vv = (b + 0.5) * (Dp / deep);
          const h0 = hash(ri, j * 31 + a, k * 7 + b);
          if (h0 > 0.9) continue; // 빈 칸
          put(pallets, u, y0 + 0.07, vv, pl, 0.14, pd);
          const bh = 0.45 + hash(ri + 9, j, k * 3 + a) * (LEVEL_H - 0.75);
          put(boxes, u, y0 + 0.14 + bh / 2, vv, pl * 0.94, bh, pd * 0.94);
          boxCols.push(cardboard[Math.floor(hash(j, ri, a + k) * cardboard.length)]);
        }
      }
    }
    // 랙 양 옆 노란 통로 라인
    // 랙 앞면(face) 쪽 노란 통로 라인. face가 없으면 양쪽
    const sides = r.face === 'N' || r.face === 'W' ? [-0.45] : r.face === 'S' || r.face === 'E' ? [Dp + 0.45] : [-0.45, Dp + 0.45];
    for (const vv of sides) put(aisle, L / 2, 0.012, vv, L + 0.6, 0.004, 0.1);
    // 편집·강조용 투명 히트박스
    const hit = new THREE.Mesh(unitBox, hitMat);
    hit.scale.set(r.w, H, r.d);
    hit.position.set(r.x + ox + r.w / 2, H / 2, r.z + oz + r.d / 2);
    hit.userData = { kind: 'rack', id: r.id, h: H };
    rackHits.push(hit);
    root.add(hit);
  }
  const inst = (arr, material, cast = true) => {
    if (!arr.length) return null;
    const im = new THREE.InstancedMesh(unitBox, material, arr.length);
    arr.forEach((mm, i) => im.setMatrixAt(i, mm));
    im.castShadow = cast;
    im.receiveShadow = true;
    im.computeBoundingSphere();
    root.add(im);
    track({ dispose: () => im.dispose() });
    return im;
  };
  inst(up, mat(COLORS.rackUpright, { metalness: 0.5, roughness: 0.45 }));
  inst(beams, mat(COLORS.rackBeam, { metalness: 0.4, roughness: 0.5 }));
  inst(pallets, mat(COLORS.pallet, { roughness: 0.95, metalness: 0 }), false);
  const boxIM = inst(boxes, mat(0xffffff, { roughness: 0.9, metalness: 0 }));
  if (boxIM) boxCols.forEach((c, i) => boxIM.setColorAt(i, c));
  inst(aisle, aisleMat, false);

  // AMR pod: InstancedMesh 2개(프레임, 박스). 들려 간 pod는 행렬 0으로 숨김.
  const pg = getPodGeometry();
  const pods = layout.pods || [];
  const podFrame = new THREE.InstancedMesh(pg.frame, podFrameMat(), Math.max(1, pods.length));
  const podBoxes = new THREE.InstancedMesh(pg.boxes, podBoxMat(), Math.max(1, pods.length));
  podFrame.count = podBoxes.count = pods.length;
  podFrame.castShadow = podBoxes.castShadow = true;
  podFrame.frustumCulled = podBoxes.frustumCulled = false;
  root.add(podFrame, podBoxes);
  track({ dispose: () => { podFrame.dispose(); podBoxes.dispose(); } });
  const podIndex = new Map(pods.map((p, i) => [p.id, i]));
  const podCache = new Float32Array(pods.length * 3).fill(NaN); // x, z, hidden
  const zero = new THREE.Matrix4().makeScale(0, 0, 0);
  function syncPods(curPods, carried) {
    let dirty = false;
    for (let i = 0; i < curPods.length && i < podCache.length / 3; i++) {
      const p = curPods[i];
      const hid = carried.has(p.id) ? 1 : 0;
      if (podCache[i * 3] === p.x && podCache[i * 3 + 1] === p.z && podCache[i * 3 + 2] === hid) continue;
      podCache[i * 3] = p.x; podCache[i * 3 + 1] = p.z; podCache[i * 3 + 2] = hid;
      const mm = hid ? zero : m4.makeTranslation(p.x + ox, 0, p.z + oz);
      podFrame.setMatrixAt(i, mm);
      podBoxes.setMatrixAt(i, mm);
      dirty = true;
    }
    if (dirty) { podFrame.instanceMatrix.needsUpdate = true; podBoxes.instanceMatrix.needsUpdate = true; }
  }

  // 스테이션(pick/pack/stow): 작업대 + 모니터 + 신호등
  const stationHits = [];
  const stColor = { pick: 0x8e7cf0, pack: 0xc07cf0, stow: 0x2f9fbf };
  for (const st of layout.stations || []) {
    const g = new THREE.Group();
    g.position.set(st.x + ox, 0, st.z + oz);
    const c = stColor[st.type] ?? 0x9ba8ab;
    g.add(box(1.7, 0.08, 0.9, mat(0x9ba8ab, { metalness: 0.4 }), 0, 0.92, 0));
    for (const sx of [-0.78, 0.78]) for (const sz of [-0.38, 0.38]) g.add(box(0.06, 0.9, 0.06, mat(0x4a5c6a), sx, 0.45, sz));
    g.add(box(1.7, 0.06, 0.9, mat(c, { roughness: 0.5 }), 0, 0.3, 0));
    g.add(box(0.05, 0.5, 0.05, mat(0x253745), -0.5, 1.2, -0.35));
    g.add(box(0.5, 0.32, 0.04, mat(0x11212d, { emissive: c, emissiveIntensity: 0.35 }), -0.5, 1.5, -0.33));
    g.add(cyl(0.06, 0.6, mat(c, { emissive: c, emissiveIntensity: 0.8 }), 'y', 0.75, 1.25, -0.38));
    const fl = new THREE.Mesh(unitBox, new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity: 0.18, depthWrite: false }));
    fl.scale.set(STATION_SIZE, 0.01, STATION_SIZE);
    fl.position.y = 0.01;
    g.add(fl);
    track(fl.material);
    root.add(g);
    const hit = new THREE.Mesh(unitBox, hitMat);
    hit.scale.set(STATION_SIZE, 1.6, STATION_SIZE);
    hit.position.set(st.x + ox, 0.8, st.z + oz);
    hit.userData = { kind: 'station', id: st.id, h: 1.6 };
    stationHits.push(hit);
    root.add(hit);
  }

  // 컨베이어: 벨트(롤러 줄무늬, 속도만큼 흐름) + 측면 프레임 + 다리
  const belts = [];
  const legM = mat(0x4a5c6a, { metalness: 0.5 });
  const frameM = mat(0x9ba8ab, { metalness: 0.6, roughness: 0.4 });
  const rollTex = track(rollerTexture());
  for (const cv of layout.conveyors || []) {
    const pts = cv.points || [];
    for (let i = 0; i < pts.length - 1; i++) {
      const [x0, z0] = pts[i], [x1, z1] = pts[i + 1];
      const len = Math.hypot(x1 - x0, z1 - z0);
      if (len < 0.01) continue;
      const g = new THREE.Group();
      g.position.set((x0 + x1) / 2 + ox, 0, (z0 + z1) / 2 + oz);
      g.rotation.y = -Math.atan2(z1 - z0, x1 - x0);
      const t = track(rollTex.clone());
      t.repeat.set(len / 0.5, 1);
      t.needsUpdate = true;
      const belt = box(len + 0.05, 0.06, 0.8, track(new THREE.MeshStandardMaterial({ map: t, roughness: 0.5, metalness: 0.5 })), 0, 0.8, 0);
      belt.receiveShadow = true;
      g.add(belt);
      for (const sz of [-0.44, 0.44]) g.add(box(len + 0.05, 0.16, 0.06, frameM, 0, 0.82, sz));
      for (let a = 0; a <= Math.floor(len / 2); a++) {
        const lx = -len / 2 + Math.min(len, a * 2 + 0.1);
        for (const sz of [-0.38, 0.38]) g.add(box(0.06, 0.76, 0.06, legM, lx, 0.38, sz));
      }
      belts.push({ tex: t, speed: cv.speed ?? 0.5 });
      root.add(g);
    }
  }

  // 도크: 문 개구(프레임), 레벨러, 점유 시 트레일러
  const dockTrailers = new Map();
  for (const dk of layout.docks || []) {
    // 가장 가까운 외벽 쪽으로 바깥 방향 결정
    const dists = [[dk.x, -1, 0], [W - dk.x, 1, 0], [dk.z, 0, -1], [D - dk.z, 0, 1]];
    dists.sort((a, b) => a[0] - b[0]);
    const [, nx, nz] = dists[0];
    const g = new THREE.Group();
    // 문은 벽 위에 둔다
    const wx = nx ? (nx < 0 ? 0 : W) : dk.x, wz = nz ? (nz < 0 ? 0 : D) : dk.z;
    g.position.set(wx + ox, 0, wz + oz);
    g.rotation.y = -Math.atan2(nz, nx); // 로컬 +x = 바깥
    const fm = mat(0x9ba8ab, { metalness: 0.5 });
    const doorCol = dk.side === 'in' ? 0x3a7bd5 : 0x34d399;
    for (const sz of [-1.7, 1.7]) g.add(box(0.25, 3.8, 0.25, fm, 0, 1.9, sz));
    g.add(box(0.25, 0.35, 3.65, fm, 0, 3.75, 0));
    g.add(box(0.04, 0.4, 3.2, mat(doorCol, { emissive: doorCol, emissiveIntensity: 0.4 }), 0, 3.4, 0));
    g.add(box(2.4, 0.08, 2.4, mat(0x6b7b86, { metalness: 0.6, roughness: 0.4 }), -1.2, 0.04, 0));
    g.add(box(2.4, 0.02, 0.12, aisleMat, -1.2, 0.09, 1.25));
    g.add(box(2.4, 0.02, 0.12, aisleMat, -1.2, 0.09, -1.25));
    const trailer = new THREE.Group();
    trailer.add(box(9, 2.7, 2.5, mat(0xe6ebec, { roughness: 0.7 }), 4.7, 1.25 + 1.35, 0));
    trailer.add(box(9, 0.3, 2.3, mat(0x253745), 4.7, 1.05, 0));
    for (const tx of [7.2, 8.4]) for (const sz of [-1.0, 1.0]) trailer.add(cyl(0.5, 0.3, mat(0x11212d), 'z', tx, 0.5, sz));
    trailer.visible = !!dk.occupied;
    g.add(trailer);
    dockTrailers.set(dk.id, trailer);
    root.add(g);
  }

  // 충전기
  for (const ch of layout.chargers || []) {
    const g = new THREE.Group();
    g.position.set(ch.x + ox, 0, ch.z + oz);
    const big = ch.kind === 'forklift';
    g.add(box(big ? 0.6 : 0.4, big ? 1.5 : 0.8, 0.35, mat(0x253745, { metalness: 0.4 }), 0, big ? 0.75 : 0.4, 0));
    g.add(box(big ? 0.4 : 0.26, 0.12, 0.02, mat(COLORS.ok, { emissive: COLORS.ok, emissiveIntensity: 1.2 }), 0, big ? 1.2 : 0.62, 0.18));
    const pad = new THREE.Mesh(unitBox, mat(0xa3e635, { transparent: true, opacity: 0.25, depthWrite: false }));
    pad.scale.set(big ? 2.4 : 1.3, 0.01, big ? 2.4 : 1.3);
    pad.position.set(0, 0.008, big ? 1.4 : 0.9);
    g.add(pad);
    root.add(g);
  }

  // 외벽: 낮은 반투명 벽 + 기둥 격자 + 지붕선
  const wallM = mat(0x4a5c6a, { transparent: true, opacity: 0.28, depthWrite: false });
  const colM = mat(0x9ba8ab, { transparent: true, opacity: 0.35, depthWrite: false, metalness: 0.3 });
  const wallH = 1.2, colH = 10;
  root.add(box(W, wallH, 0.2, wallM, 0, wallH / 2, oz));
  root.add(box(W, wallH, 0.2, wallM, 0, wallH / 2, -oz));
  root.add(box(0.2, wallH, D, wallM, ox, wallH / 2, 0));
  root.add(box(0.2, wallH, D, wallM, -ox, wallH / 2, 0));
  const cols = [];
  const step = 12;
  const ncx = Math.max(1, Math.round(W / step)), ncz = Math.max(1, Math.round(D / step));
  for (let i = 0; i <= ncx; i++) for (const z of [0, D]) cols.push([(i * W) / ncx, z]);
  for (let j = 1; j < ncz; j++) for (const x of [0, W]) cols.push([x, (j * D) / ncz]);
  const colIM = new THREE.InstancedMesh(unitBox, colM, cols.length);
  cols.forEach(([x, z], i) => colIM.setMatrixAt(i, m4.compose(v.set(x + ox, colH / 2, z + oz), q, s.set(0.35, colH, 0.35))));
  colIM.castShadow = false;
  root.add(colIM);
  track({ dispose: () => colIM.dispose() });
  const rg = track(new THREE.BufferGeometry());
  rg.setAttribute('position', new THREE.Float32BufferAttribute([ox, colH, oz, -ox, colH, oz, -ox, colH, -oz, ox, colH, -oz], 3));
  root.add(new THREE.LineLoop(rg, track(new THREE.LineBasicMaterial({ color: 0x9ba8ab, transparent: true, opacity: 0.3 }))));
  root.traverse((o) => { if (o.isMesh && o.material?.transparent && o !== floor) o.castShadow = false; });

  return {
    root, zoneGroup, labelGroup, rackHits, stationHits, podIndex, syncPods,
    update(state, dt) {
      for (const b of belts) b.tex.offset.x -= (b.speed * dt) / 0.5;
      for (const dk of state.layout.docks || []) { const t = dockTrailers.get(dk.id); if (t) t.visible = !!dk.occupied; }
    },
    dispose() {
      root.removeFromParent();
      root.traverse((o) => { if (o.isCSS2DObject) o.element.remove(); });
      for (const d of disposables) d.dispose?.();
    },
  };
}

// 히트박스는 그리지 않지만 레이캐스트는 된다
export const hitMat = new THREE.MeshBasicMaterial({ visible: false });
const aisleMat = new THREE.MeshBasicMaterial({ color: COLORS.aisle });
