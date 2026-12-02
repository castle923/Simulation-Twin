// scene 모듈 공용 도구: 색, 공유 머티리얼·지오메트리, 리본 라인, 스타일 주입.
import * as THREE from 'three';

// 무채색 블랙 + 주황 강조 (src/tokens.css와 같은 계열)
export const COLORS = {
  bg: 0x0a0a0b,
  floor: 0x1a1b1e,
  grid: 0x2e3034,
  forklift: 0xffb020,
  agf: 0xff7a1a,
  amr: 0x9db4c8,
  worker: 0xe6e6e6,
  vest: 0xff7a1a,
  rackUpright: 0x4b5058,
  rackBeam: 0xff7a1a,
  pallet: 0x7a6650,
  aisle: 0xd4d6da,
  select: 0xff7a1a,
  highlight: 0xff7a1a,
  pin: 0xff7a1a,
  danger: 0xff4d4f,
  warn: 0xffb020,
  mismatch: 0xb59cff,
  ok: 0xe6e6e6,
};

// 구역 칠은 무채색 위주, 흐름 시작·끝(입고·출고)과 금지 구역만 색을 둔다
export const ZONE_COLORS = {
  inbound: 0x9db4c8,
  receiving: 0x6e737c,
  rack: 0x3a3d42,
  amr: 0x7f95a8,
  pick: 0xd4d6da,
  pack: 0xd4d6da,
  sort: 0xff7a1a,
  outbound: 0xff7a1a,
  charge: 0x6e737c,
  walkway: 0xd4d6da,
  nogo: 0xff4d4f,
};

// 같은 색·설정의 머티리얼은 한 번만 만든다(엔티티 수십 대가 공유).
const matCache = new Map();
export function mat(color, opts = {}) {
  const key = color + JSON.stringify(opts);
  let m = matCache.get(key);
  if (!m) {
    m = new THREE.MeshStandardMaterial({ color, roughness: 0.6, metalness: 0.15, ...opts });
    matCache.set(key, m);
  }
  return m;
}

export const unitBox = new THREE.BoxGeometry(1, 1, 1);
export const unitCyl = new THREE.CylinderGeometry(0.5, 0.5, 1, 16);

// 크기 w(x)×h(y)×d(z), 중심 (x,y,z)인 박스 메시
export function box(w, h, d, material, x = 0, y = 0, z = 0) {
  const m = new THREE.Mesh(unitBox, material);
  m.scale.set(w, h, d);
  m.position.set(x, y, z);
  m.castShadow = true;
  return m;
}

// 축이 axis('x'|'y'|'z')인 원통
export function cyl(r, len, material, axis = 'y', x = 0, y = 0, z = 0) {
  const m = new THREE.Mesh(unitCyl, material);
  m.scale.set(r * 2, len, r * 2);
  if (axis === 'x') m.rotation.z = Math.PI / 2;
  if (axis === 'z') m.rotation.x = Math.PI / 2;
  m.position.set(x, y, z);
  m.castShadow = true;
  return m;
}

export const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

// 바닥 위 리본(폭 width) 지오메트리. attribute dist = 시작점부터 누적 거리(대시용).
export function ribbonGeometry(points, width, y = 0.03) {
  const n = points.length;
  const geo = new THREE.BufferGeometry();
  if (n < 2) return geo;
  const pos = new Float32Array(n * 2 * 3);
  const dist = new Float32Array(n * 2);
  const idx = [];
  let acc = 0;
  for (let i = 0; i < n; i++) {
    const [x, z] = points[i];
    const [px, pz] = points[Math.max(0, i - 1)];
    const [nx, nz] = points[Math.min(n - 1, i + 1)];
    let dx = nx - px, dz = nz - pz;
    const l = Math.hypot(dx, dz) || 1;
    dx /= l; dz /= l;
    const ox = -dz * width / 2, oz = dx * width / 2;
    if (i > 0) acc += Math.hypot(x - points[i - 1][0], z - points[i - 1][1]);
    pos.set([x + ox, y, z + oz, x - ox, y, z - oz], i * 6);
    dist[i * 2] = dist[i * 2 + 1] = acc;
    if (i < n - 1) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
  }
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('dist', new THREE.BufferAttribute(dist, 1));
  geo.setIndex(idx);
  return geo;
}

// 흐르는(또는 정지) 발광 대시 머티리얼. uniforms.time을 올리면 대시가 앞으로 흐른다.
export function dashMaterial(color, dash = 1.2, gap = 0.6) {
  return new THREE.ShaderMaterial({
    uniforms: { time: { value: 0 }, color: { value: new THREE.Color(color) }, dash: { value: dash }, gap: { value: gap }, opacity: { value: 0.95 } },
    vertexShader: `attribute float dist; varying float vD;
      void main(){ vD = dist; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
    fragmentShader: `uniform float time; uniform vec3 color; uniform float dash; uniform float gap; uniform float opacity; varying float vD;
      void main(){ float p = mod(vD - time, dash + gap); if (p > dash) discard; gl_FragColor = vec4(color * 1.6, opacity); }`,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
}

// 대각 줄무늬 텍스처(보행 통로·금지 구역)
export function stripeTexture(color, alphaA = 0.55, alphaB = 0.08) {
  const s = 32;
  const data = new Uint8Array(s * s * 4);
  const c = new THREE.Color(color);
  for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) {
    const on = ((x + y) % 16) < 8;
    const i = (y * s + x) * 4;
    data[i] = c.r * 255; data[i + 1] = c.g * 255; data[i + 2] = c.b * 255;
    data[i + 3] = (on ? alphaA : alphaB) * 255;
  }
  const t = new THREE.DataTexture(data, s, s);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
}

// 컨베이어 롤러 줄무늬
export function rollerTexture() {
  const w = 16, h = 4; // 길이축(u)으로 줄무늬
  const data = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const v = x % 16 < 10 ? 150 : 55;
    const i = (y * w + x) * 4;
    data[i] = v; data[i + 1] = v + 6; data[i + 2] = v + 12; data[i + 3] = 255;
  }
  const t = new THREE.DataTexture(data, w, h);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.colorSpace = THREE.SRGBColorSpace;
  t.needsUpdate = true;
  return t;
}

let styled = false;
export function injectStyle() {
  if (styled || typeof document === 'undefined') return;
  styled = true;
  const s = document.createElement('style');
  s.id = 'scene3d-style';
  s.textContent = `
.sc-label{font:600 12px var(--font,system-ui);color:#f2f2f3;background:rgba(18,18,20,.82);border:1px solid rgba(255,255,255,.10);padding:3px 9px;border-radius:999px;white-space:nowrap;pointer-events:none;letter-spacing:.01em;backdrop-filter:blur(4px)}
.sc-zone{font-size:11px;color:#8a8f98;background:rgba(10,10,11,.6)}
.sc-head{font:500 11px var(--mono,ui-monospace);border-color:rgba(255,122,26,.55);transform:translateY(-6px)}
.sc-head b{font-family:var(--font,system-ui);color:#fff;margin-right:6px}
.sc-part{font-size:11px;border-color:rgba(255,122,26,.45);background:rgba(10,10,11,.88)}
.sc-title{font-size:14px;border-color:rgba(255,122,26,.6)}
.sc-tip{position:absolute;max-width:260px;font:12px/1.45 var(--font,system-ui);color:#f2f2f3;background:rgba(18,18,20,.96);border:1px solid #2e3034;border-radius:10px;padding:8px 10px;pointer-events:none;display:none;z-index:5}
.sc-tip b{display:block;margin-bottom:2px}
.sc-css2d{position:absolute;top:0;left:0;pointer-events:none}
`;
  document.head.appendChild(s);
}

export const reducedMotion = () =>
  typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;
