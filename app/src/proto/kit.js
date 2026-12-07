// 시안 공용 도구: 캐시 머티리얼, 공유 지오메트리, 인스턴스 배치, 파이프.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const matCache = new Map();
// 무광 기본(roughness 0.8). 같은 설정은 한 번만 만든다.
export function std(color, rough = 0.8, metal = 0, extra = {}) {
  const key = `${color}|${rough}|${metal}|${JSON.stringify(extra)}`;
  let m = matCache.get(key);
  if (!m) {
    m = new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal, ...extra });
    matCache.set(key, m);
  }
  return m;
}

export const GEO = {
  box: new THREE.BoxGeometry(1, 1, 1),
  rbox: new RoundedBoxGeometry(1, 1, 1, 1, 0.06), // 단위 박스(0.06 반경): 0.3~0.6 m 크기에서 2~3 cm 라운드
  cyl: new THREE.CylinderGeometry(0.5, 0.5, 1, 20),
  cyl8: new THREE.CylinderGeometry(0.5, 0.5, 1, 8),
};

const rbCache = new Map();
export function rbox(w, h, d, r = 0.025) {
  const k = `${w}|${h}|${d}|${r}`;
  if (!rbCache.has(k)) rbCache.set(k, new RoundedBoxGeometry(w, h, d, 2, r));
  return rbCache.get(k);
}

export function mesh(geo, mat, x = 0, y = 0, z = 0, { cast = true, receive = true } = {}) {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  m.castShadow = cast;
  m.receiveShadow = receive;
  return m;
}

// 크기 w×h×d 박스 메시(단위 지오메트리 스케일)
export function boxM(w, h, d, mat, x, y, z, opts) {
  const m = mesh(GEO.box, mat, x, y, z, opts);
  m.scale.set(w, h, d);
  return m;
}

const UP = new THREE.Vector3(0, 1, 0);
const _a = new THREE.Vector3(), _b = new THREE.Vector3();
// 두 점 사이 원통(반경 r)
export function pipe(a, b, r, mat, geo = GEO.cyl) {
  _a.set(...a); _b.set(...b);
  const m = mesh(geo, mat);
  m.scale.set(r * 2, _a.distanceTo(_b), r * 2);
  m.position.copy(_a).add(_b).multiplyScalar(0.5);
  m.quaternion.setFromUnitVectors(UP, _b.sub(_a).normalize());
  return m;
}

// 반복 요소 모음 → (지오메트리, 머티리얼)별 InstancedMesh 하나씩
const dummy = new THREE.Object3D();
const white = new THREE.Color(1, 1, 1);
export class Batch {
  constructor() { this.groups = new Map(); }
  _push(geo, mat, color) {
    const key = geo.uuid + mat.uuid;
    let g = this.groups.get(key);
    if (!g) { g = { geo, mat, list: [], colored: false }; this.groups.set(key, g); }
    if (color != null) g.colored = true;
    dummy.updateMatrix();
    g.list.push({ m: dummy.matrix.clone(), c: color != null ? new THREE.Color(color) : null });
  }
  // 중심 (x,y,z), 크기 (sx,sy,sz), y축 회전 ry
  add(geo, mat, x, y, z, sx = 1, sy = 1, sz = 1, ry = 0, color = null) {
    dummy.position.set(x, y, z);
    dummy.rotation.set(0, ry, 0);
    dummy.scale.set(sx, sy, sz);
    this._push(geo, mat, color);
  }
  // a→b 방향으로 길게 뻗은 부재(단면 w×d). 지오메트리 y축이 길이 방향.
  seg(geo, mat, a, b, w, d, color = null) {
    _a.set(...a); _b.set(...b);
    dummy.position.copy(_a).add(_b).multiplyScalar(0.5);
    dummy.scale.set(w, _a.distanceTo(_b), d);
    dummy.quaternion.setFromUnitVectors(UP, _b.sub(_a).normalize());
    this._push(geo, mat, color);
  }
  build(parent) {
    for (const g of this.groups.values()) {
      const im = new THREE.InstancedMesh(g.geo, g.mat, g.list.length);
      g.list.forEach((e, i) => {
        im.setMatrixAt(i, e.m);
        if (g.colored) im.setColorAt(i, e.c || white);
      });
      im.castShadow = !g.mat.userData.noCast;
      im.receiveShadow = !g.mat.userData.noReceive;
      im.computeBoundingSphere();
      parent.add(im);
    }
    return parent;
  }
}

// 결정적 난수(mulberry32)
export function rng(seed = 7) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const easeInOut = (t) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);

// 정적 메시를 머티리얼별로 하나로 합친다(draw call 절감). skip 안의 객체와 그 하위는 건드리지 않는다.
const KEEP = ['position', 'normal', 'uv'];
export function mergeStatic(root, skip = new Set()) {
  root.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(root.matrixWorld).invert();
  const byMat = new Map();
  const victims = [];
  const walk = (o) => {
    if (skip.has(o)) return;
    if (o.isMesh && !o.isInstancedMesh && !Array.isArray(o.material)) {
      let g = o.geometry.clone().applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, o.matrixWorld));
      if (g.index) g = g.toNonIndexed();
      for (const k of Object.keys(g.attributes)) if (!KEEP.includes(k)) g.deleteAttribute(k);
      if (!g.attributes.uv) return; // uv 없는 지오메트리는 그대로 둔다
      const e = byMat.get(o.material) || { list: [], cast: false, receive: false };
      e.list.push(g);
      e.cast ||= o.castShadow;
      e.receive ||= o.receiveShadow;
      byMat.set(o.material, e);
      victims.push(o);
    }
    for (const c of [...o.children]) walk(c);
  };
  walk(root);
  for (const v of victims) v.removeFromParent();
  for (const [m, e] of byMat) {
    const merged = new THREE.Mesh(mergeGeometries(e.list), m);
    merged.castShadow = e.cast;
    merged.receiveShadow = e.receive;
    root.add(merged);
  }
  return root;
}
