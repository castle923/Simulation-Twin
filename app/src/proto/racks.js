// 선택형 팔레트 랙 2열 + 팔레트·적재물(전부 InstancedMesh).
import * as THREE from 'three';
import { Batch, GEO, std, mesh, rng, mergeStatic } from './kit.js';
import { uprightTexture, deckTexture, hazardTexture, labelTexture } from './tex.js';
import { LEVEL_H, TOP_BEAM, UPRIGHT_H, BAY_W, RACK_D, BAYS, ROWS, RACK_Z0, ROW_W, TARGET, slotZ, lineX0 } from './plan.js';

const M = {
  upright: new THREE.MeshStandardMaterial({ color: 0xffffff, map: uprightTexture(), roughness: 0.6, metalness: 0.25 }),
  brace: std(0x2a62b0, 0.6, 0.25),
  plate: std(0x22262b, 0.7, 0.3),
  beam: std(0xff7a1a, 0.62, 0.15),
  beamLip: std(0xcc5c10, 0.7, 0.15),
  deck: new THREE.MeshStandardMaterial({ color: 0xffffff, map: deckTexture(), roughness: 0.55, metalness: 0.4 }),
  wood: std(0xffffff, 0.92, 0),
  carton: std(0xffffff, 0.88, 0),
  tape: std(0xd9b77e, 0.45, 0),
  label: std(0xf1f1ee, 0.7, 0),
  wrap: new THREE.MeshStandardMaterial({ color: 0xe8edf2, roughness: 0.3, metalness: 0, transparent: true, opacity: 0.52, depthWrite: false }),
  tote: std(0xffffff, 0.55, 0),
  drum: std(0xffffff, 0.5, 0.35),
  guard: std(0xf2b705, 0.55, 0.1),
  guardBase: std(0x161719, 0.8, 0.2),
  hazard: new THREE.MeshStandardMaterial({ color: 0xffffff, map: hazardTexture([1, 2]), roughness: 0.6 }),
};
M.wrap.userData.noCast = true;

// 박스 갈색 5톤
const CARTON = [0xa77b4f, 0xb88c5c, 0x9a6e45, 0xc39d6e, 0x8c6844];
const WOOD = [0x9c8466, 0xa89070, 0x8e7658];
const TOTE = [0x3f5f80, 0x5d6670, 0x2f4a68];
const DRUM = [0x2a5d9f, 0x2f3236, 0x1f4f8a];
const CARTON_SIZES = [[0.55, 0.36, 0.36], [0.36, 0.27, 0.36], [0.53, 0.33, 0.27], [0.45, 0.3, 0.36], [0.27, 0.22, 0.36]];

const tint = (hex, r, amt = 0.06) => new THREE.Color(hex).offsetHSL(0, 0, (r() - 0.5) * amt);

// T-11 팔레트 1.1×1.1×0.144: 상판 7장, 하판 3장, 블록 9개
export function addPallet(b, cx, y, cz, r) {
  const c = tint(WOOD[Math.floor(r() * WOOD.length)], r, 0.08);
  for (let i = 0; i < 7; i++) b.add(GEO.box, M.wood, cx, y + 0.132, cz - 0.49 + i * (0.98 / 6), 1.1, 0.024, 0.12, 0, c);
  for (const dx of [-0.49, 0, 0.49]) {
    b.add(GEO.box, M.wood, cx + dx, y + 0.108, cz, 0.12, 0.024, 1.1, 0, c);
    for (const dz of [-0.49, 0, 0.49]) b.add(GEO.box, M.wood, cx + dx, y + 0.06, cz + dz, 0.12, 0.072, 0.14, 0, c.clone().offsetHSL(0, 0, -0.04));
  }
  for (const dz of [-0.49, 0, 0.49]) b.add(GEO.box, M.wood, cx, y + 0.012, cz + dz, 1.1, 0.024, 0.12, 0, c);
}

// 박스 묶음. face = 라벨을 붙일 x 방향(±1).
function cartons(b, cx, y, cz, r, maxH, face) {
  const [w, h, d] = CARTON_SIZES[Math.floor(r() * CARTON_SIZES.length)];
  const nx = Math.floor(1.08 / w), nz = Math.floor(1.08 / d);
  const layers = Math.max(1, Math.min(Math.floor(maxH / h), 1 + Math.floor(r() * 3)));
  const base = CARTON[Math.floor(r() * CARTON.length)];
  let top = y;
  for (let L = 0; L < layers; L++) {
    for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) {
      if (L === layers - 1 && layers > 1 && r() < 0.18) continue; // 윗단 일부 비움
      const x = cx - (nx * w) / 2 + w * (i + 0.5), z = cz - (nz * d) / 2 + d * (j + 0.5), yy = y + h * (L + 0.5);
      b.add(GEO.rbox, M.carton, x, yy, z, w - 0.006, h - 0.006, d - 0.006, 0, tint(base, r, 0.07));
      b.add(GEO.box, M.tape, x, yy + 0.002, z, w + 0.003, h - 0.004, 0.06); // 테이프 띠(윗면 중앙, x 방향)
      if ((face > 0 ? i === nx - 1 : i === 0) && r() < 0.6) b.add(GEO.box, M.label, x + face * (w / 2 + 0.001), yy + h * 0.1, z, 0.004, h * 0.32, d * 0.42);
    }
    top = y + h * (L + 1);
  }
  return top - y;
}

// 팔레트 하나 + 적재물. kind: cartons | wrapped | totes | drums
export function addLoad(b, kind, cx, y, cz, r, { maxH = 0.68, face = 1 } = {}) {
  addPallet(b, cx, y, cz, r);
  const y0 = y + 0.144;
  if (kind === 'cartons') cartons(b, cx, y0, cz, r, maxH, face);
  else if (kind === 'wrapped') {
    const h = cartons(b, cx, y0, cz, r, maxH, face);
    b.add(GEO.rbox, M.wrap, cx, y0 + h / 2 + 0.005, cz, 1.12, h + 0.02, 1.12);
  } else if (kind === 'totes') {
    const c = TOTE[Math.floor(r() * TOTE.length)];
    const layers = maxH > 0.6 ? 2 : 1;
    for (let L = 0; L < layers; L++) for (let i = 0; i < 2; i++) for (let j = 0; j < 3; j++) {
      const x = cx - 0.275 + i * 0.55, z = cz - 0.36 + j * 0.36, yy = y0 + 0.14 + L * 0.29;
      b.add(GEO.rbox, M.tote, x, yy, z, 0.53, 0.27, 0.34, 0, tint(c, r, 0.04));
      b.add(GEO.box, M.tote, x, yy + 0.13, z, 0.545, 0.03, 0.355, 0, new THREE.Color(c).offsetHSL(0, 0, -0.07));
    }
  } else if (kind === 'drums') {
    const c = DRUM[Math.floor(r() * DRUM.length)];
    for (const dx of [-0.28, 0.28]) for (const dz of [-0.28, 0.28]) {
      b.add(GEO.cyl, M.drum, cx + dx, y0 + 0.33, cz + dz, 0.54, 0.66, 0.54, 0, c);
      for (const yy of [0.22, 0.44]) b.add(GEO.cyl, M.drum, cx + dx, y0 + yy, cz + dz, 0.555, 0.02, 0.555, 0, new THREE.Color(c).offsetHSL(0, 0, -0.06));
    }
  }
}

export function pickKind(r) {
  const p = r();
  return p < 0.2 ? null : p < 0.55 ? 'cartons' : p < 0.8 ? 'wrapped' : p < 0.92 ? 'totes' : 'drums';
}

function buildLine(b, xl, face) {
  const xs = [xl + 0.045, xl + RACK_D - 0.045];
  for (let f = 0; f <= BAYS; f++) {
    const z = RACK_Z0 + f * BAY_W;
    for (const x of xs) {
      b.add(GEO.box, M.upright, x, UPRIGHT_H / 2, z, 0.09, UPRIGHT_H, 0.075);
      b.add(GEO.box, M.plate, x, 0.006, z, 0.16, 0.012, 0.14);
    }
    // 프레임 브레이싱: 수평 2 + 지그재그 대각
    const xa = xs[0] + 0.045, xb = xs[1] - 0.045;
    for (const y of [0.12, UPRIGHT_H - 0.12]) b.seg(GEO.box, M.brace, [xa, y, z], [xb, y, z], 0.03, 0.04);
    let y = 0.12, left = true;
    while (y < UPRIGHT_H - 0.7) {
      const y2 = y + 0.62;
      b.seg(GEO.box, M.brace, [left ? xa : xb, y, z], [left ? xb : xa, y2, z], 0.025, 0.035);
      y = y2; left = !left;
    }
  }
  // 빔(단면 50×110 mm, 앞뒤 2개) + 와이어 데크
  for (let k = 0; k < BAYS; k++) {
    const zc = RACK_Z0 + k * BAY_W + BAY_W / 2, len = BAY_W - 0.075;
    for (const L of [...LEVEL_H, TOP_BEAM]) {
      for (const x of xs) {
        const out = x < xl + 0.5 ? -1 : 1;
        b.add(GEO.box, M.beam, x + out * 0.07, L - 0.055, zc, 0.05, 0.11, len);
        b.add(GEO.box, M.beamLip, x + out * 0.05, L - 0.005, zc, 0.03, 0.012, len); // 단차 립
      }
      if (L === TOP_BEAM) continue;
      for (const dz of [-0.62, 0.62]) b.add(GEO.box, M.deck, xl + RACK_D / 2, L + 0.004, zc + dz, RACK_D - 0.02, 0.008, 1.22);
    }
  }
  return face;
}

export function buildRacks(scene, seed = 11) {
  const r = rng(seed);
  const b = new Batch();
  const group = new THREE.Group();
  group.name = 'racks';
  ROWS.forEach((row, ri) => {
    for (let line = 0; line < 2; line++) {
      const xl = lineX0(ri, line);
      const face = line === 0 ? -1 : 1;
      buildLine(b, xl, face);
      // 등을 맞댄 두 줄 사이 플루 연결재
      if (line === 0) for (let f = 0; f <= BAYS; f++) for (const y of [1.6, 3.4]) {
        b.add(GEO.box, M.brace, xl + RACK_D + 0.075, y, RACK_Z0 + f * BAY_W, 0.17, 0.05, 0.04);
      }
      for (let k = 0; k < BAYS; k++) for (let lv = 0; lv < LEVEL_H.length; lv++) for (let s = 0; s < 2; s++) {
        const isTarget = ri === TARGET.row && line === TARGET.line && k === TARGET.bay && lv === TARGET.level && s === TARGET.slot;
        const kind = isTarget ? null : pickKind(r);
        if (!kind) continue;
        addLoad(b, kind, xl + RACK_D / 2, LEVEL_H[lv] + 0.008, slotZ(k, s), r, { face });
      }
    }
    // 통로 끝 기둥 보호대(통로 쪽 기둥, 양 끝 프레임)
    const aisleSide = ri === 0 ? row.x0 + ROW_W - 0.045 : row.x0 + 0.045;
    for (const z of [RACK_Z0, RACK_Z0 + BAYS * BAY_W]) {
      b.add(GEO.box, M.hazard, aisleSide, 0.22, z, 0.17, 0.44, 0.16);
    }
    // 열 끝 보호 레일
    for (const [z, dz] of [[RACK_Z0 - 0.35, -1], [RACK_Z0 + BAYS * BAY_W + 0.35, 1]]) {
      for (const x of [row.x0 + 0.08, row.x0 + ROW_W - 0.08]) {
        b.add(GEO.box, M.guard, x, 0.25, z, 0.1, 0.5, 0.1);
        b.add(GEO.box, M.guardBase, x, 0.006, z, 0.2, 0.012, 0.2);
      }
      for (const y of [0.18, 0.42]) b.add(GEO.box, M.guard, row.x0 + ROW_W / 2, y, z, ROW_W - 0.04, 0.12, 0.06);
      // 열 번호 표지(기둥 위 매달림)
      const sign = mesh(new THREE.PlaneGeometry(1.0, 0.38), new THREE.MeshStandardMaterial({ map: labelTexture(row.label), roughness: 0.7 }), row.x0 + ROW_W / 2, UPRIGHT_H + 0.25, z - dz * 0.33, { cast: false });
      if (dz < 0) sign.rotation.y = Math.PI;
      const back = mesh(GEO.box, M.guardBase, row.x0 + ROW_W / 2, UPRIGHT_H + 0.25, z - dz * 0.34, { cast: false });
      back.scale.set(1.04, 0.42, 0.015);
      for (const sx of [-0.4, 0.4]) {
        const rod = mesh(GEO.box, M.plate, row.x0 + ROW_W / 2 + sx, UPRIGHT_H + 0.05, z - dz * 0.34, { cast: false });
        rod.scale.set(0.015, 0.35, 0.015);
        group.add(rod);
      }
      group.add(sign, back);
    }
  });
  b.build(group);
  mergeStatic(group);
  scene.add(group);
  return group;
}

export { M as RACK_MAT };
