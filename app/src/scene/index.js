// 3D 디지털 트윈 장면. bus 이벤트로만 제어받고, 클릭 시 select를 발행한다.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { CSS2DRenderer, CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import { SPECS } from '../sim/index.js';
import { COLORS, unitBox, easeInOut, ribbonGeometry, dashMaterial, injectStyle } from './util.js';
import { buildStatic, layoutHash, rackRect, stationRect } from './static.js';
import { createModel, poseModel } from './models.js';
import { createExplode } from './explode.js';

const RING_SCALE = { forklift: 1.7, agf: 1.7, amr: 1.0, worker: 0.6, truck: 7 };
const HEAD_Y = { forklift: 2.5, agf: 2.4, amr: 0.6, worker: 2.0, truck: 4.2 };
const FLOW_ORDER = ['inbound', 'receiving', 'rack', 'amr', 'pick', 'pack', 'sort', 'outbound'];
const PRESET_TYPES = { inbound: ['inbound', 'receiving'], racks: ['rack'], amr: ['amr', 'pick'], outbound: ['outbound', 'sort', 'pack'] };
const edgeGeo = new THREE.EdgesGeometry(unitBox);

export function createScene(container, { sim, bus }) {
  injectStyle();
  if (getComputedStyle(container).position === 'static') container.style.position = 'relative';

  // ── 렌더러·카메라·조명 ──
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.autoClear = false;
  renderer.domElement.style.display = 'block';
  container.appendChild(renderer.domElement);
  const css = new CSS2DRenderer();
  css.domElement.className = 'sc-css2d';
  container.appendChild(css.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(COLORS.bg);
  scene.fog = new THREE.Fog(COLORS.bg, 150, 400);
  const camera = new THREE.PerspectiveCamera(30, 1, 0.3, 3000);
  camera.position.set(0, 80, 70);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.maxPolarAngle = Math.PI / 2 - 0.05; // 바닥 아래로 못 내려감
  controls.minDistance = 2.5;

  const hemi = new THREE.HemisphereLight(0xe8e6e3, 0x0e0e10, 1.1);
  const sun = new THREE.DirectionalLight(0xffffff, 1.7);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  sun.shadow.bias = -0.0005;
  const focusLight = new THREE.PointLight(0xffffff, 0, 14, 1.2);
  scene.add(hemi, sun, sun.target, focusLight);

  const dyn = new THREE.Group();
  const fx = new THREE.Group();
  scene.add(dyn, fx);

  let reduced = false;
  const mq = window.matchMedia?.('(prefers-reduced-motion: reduce)');
  const onMq = () => { reduced = !!mq?.matches; };
  onMq();
  mq?.addEventListener?.('change', onMq);

  const explode = createExplode({ renderer, container, SPECS, isReduced: () => reduced });

  // ── 공용 임시 객체(프레임 할당 최소화) ──
  const ray = new THREE.Raycaster(), ndc = new THREE.Vector2();
  const floorPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  const v1 = new THREE.Vector3(), v2 = new THREE.Vector3(), m4 = new THREE.Matrix4(), q0 = new THREE.Quaternion(), s1 = new THREE.Vector3();
  const box3 = new THREE.Box3();

  // ── 상태 ──
  let stat = null, lastLayoutRef = null, lastHash = '', hashTimer = 0, W = 100, D = 60, ox = -50, oz = -30;
  let lastState = null, time = 0, firstBuild = true;
  const overlay = { heatmap: false, paths: false, zones: true, labels: true };
  const ents = new Map();
  const hitList = [];
  let frameNo = 0;
  let lastSimT = null, simRate = 1; // 화면 보간을 sim 배속에 맞추기 위한 추정 배속
  let selectedId = null, hoverId = null, followId = null, fly = null;
  let level = null, levelTarget = null;
  let partKey = null, partObj = null, partFor = null;
  let edit = false, drag = null, savedCam = null;
  let pointerDirty = false, ptrX = 0, ptrY = 0, down = null;
  const carried = new Set();

  const maxDim = () => Math.max(W, D);

  // ── 정적 지오메트리 재생성 ──
  let flowGroup = new THREE.Group(), flowMat = dashMaterial(0xf5b400, 2.5, 1.5);
  scene.add(flowGroup);
  function ensureStatic(layout, dt) {
    hashTimer -= dt;
    if (layout === lastLayoutRef && hashTimer > 0) return;
    hashTimer = 1;
    lastLayoutRef = layout;
    const h = layoutHash(layout);
    if (h === lastHash) return;
    lastHash = h;
    stat?.dispose();
    W = layout.W; D = layout.D; ox = -W / 2; oz = -D / 2;
    stat = buildStatic(layout);
    scene.add(stat.root);
    stat.zoneGroup.visible = overlay.zones;
    stat.labelGroup.visible = overlay.labels;
    const md = maxDim();
    sun.position.set(md * 0.3, md * 0.8, md * 0.45);
    Object.assign(sun.shadow.camera, { left: -md * 0.6, right: md * 0.6, top: md * 0.6, bottom: -md * 0.6, near: 1, far: md * 2.5 });
    sun.shadow.camera.updateProjectionMatrix();
    scene.fog.near = md * 1.3; scene.fog.far = md * 3.5;
    controls.maxDistance = md * 2.2;
    buildFlow(layout);
    buildHeatPlane();
    if (firstBuild) { firstBuild = false; const p = presetPose('overview'); camera.position.copy(p.pos); controls.target.copy(p.target); }
  }

  // 사이트 단계 흐름 화살표: 구역 유형 순서대로 중심을 잇는 흐르는 리본
  function buildFlow(layout) {
    flowGroup.children.forEach((c) => c.geometry.dispose());
    flowGroup.clear();
    const pts = [];
    for (const t of FLOW_ORDER) {
      const z = (layout.zones || []).find((zz) => zz.type === t);
      if (z) pts.push([z.x + z.w / 2 + ox, z.z + z.d / 2 + oz]);
    }
    if (pts.length > 1) {
      const m = new THREE.Mesh(ribbonGeometry(pts, 1.4, 0.12), flowMat);
      m.renderOrder = 3;
      flowGroup.add(m);
    }
    for (const cv of layout.conveyors || []) {
      const p = (cv.points || []).map(([x, z]) => [x + ox, z + oz]);
      if (p.length > 1) flowGroup.add(new THREE.Mesh(ribbonGeometry(p, 0.5, 1.0), flowMat));
    }
  }

  // ── 히트맵 오버레이 ──
  let heatMesh = null, heatTex = null, heatTimer = 0;
  function buildHeatPlane() {
    if (heatMesh) { heatMesh.geometry.dispose(); heatMesh.material.dispose(); heatTex?.dispose(); fx.remove(heatMesh); }
    heatMesh = null; heatTex = null;
  }
  function updateHeat(state) {
    const h = state.heat;
    if (!h?.data || !h.gw || !h.gd) return;
    if (!heatTex || heatTex.image.width !== h.gw || heatTex.image.height !== h.gd) {
      buildHeatPlane();
      heatTex = new THREE.DataTexture(new Uint8Array(h.gw * h.gd * 4), h.gw, h.gd);
      heatTex.magFilter = heatTex.minFilter = THREE.LinearFilter;
      heatTex.colorSpace = THREE.SRGBColorSpace;
      heatMesh = new THREE.Mesh(new THREE.PlaneGeometry(W, D), new THREE.MeshBasicMaterial({ map: heatTex, transparent: true, depthWrite: false }));
      heatMesh.rotation.x = -Math.PI / 2;
      heatMesh.position.y = 0.03;
      heatMesh.renderOrder = 2;
      fx.add(heatMesh);
    }
    let max = 1e-6;
    for (let i = 0; i < h.data.length; i++) if (h.data[i] > max) max = h.data[i];
    const out = heatTex.image.data;
    for (let gz = 0; gz < h.gd; gz++) for (let gx = 0; gx < h.gw; gx++) {
      const val = Math.sqrt((h.data[gz * h.gw + gx] || 0) / max);
      const o = ((h.gd - 1 - gz) * h.gw + gx) * 4; // 텍스처 행 0 = 남쪽(z 최대)
      let r, g, b;
      if (val < 0.5) { const t = val * 2; r = 47 + t * 198; g = 111 + t * 106; b = 179 - t * 169; } // 청 → 황
      else { const t = (val - 0.5) * 2; r = 245 + t * 10; g = 217 - t * 140; b = 10 + t * 69; } // 황 → 적
      out[o] = r; out[o + 1] = g; out[o + 2] = b;
      out[o + 3] = val < 0.03 ? 0 : 60 + val * 150;
    }
    heatTex.needsUpdate = true;
  }

  // ── 경로 오버레이(얇은 선) ──
  const PATH_CAP = 8192;
  const pathGeo = new THREE.BufferGeometry();
  pathGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(PATH_CAP * 6), 3));
  const pathLines = new THREE.LineSegments(pathGeo, new THREE.LineBasicMaterial({ color: 0x9fdcff, transparent: true, opacity: 0.55, depthWrite: false }));
  pathLines.frustumCulled = false;
  pathLines.visible = false;
  fx.add(pathLines);
  let pathTimer = 0;
  function updatePaths(state) {
    const arr = pathGeo.attributes.position.array;
    let n = 0;
    for (const e of state.entities) {
      const p = e.path;
      if (!p?.length) continue;
      const r = ents.get(e.id);
      let px = r ? r.x : e.x, pz = r ? r.z : e.z;
      for (const [x, z] of p) {
        if (n >= PATH_CAP) break;
        arr.set([px + ox, 0.06, pz + oz, x + ox, 0.06, z + oz], n * 6);
        n++; px = x; pz = z;
      }
    }
    pathGeo.setDrawRange(0, n * 2);
    pathGeo.attributes.position.needsUpdate = true;
  }

  // ── 무인지게차 ROS(Nav2) 전역 경로: 주황 점선, 오버레이와 무관하게 항상 표시 ──
  const rosPlanMat = new THREE.LineDashedMaterial({ color: 0xff8a3d, dashSize: 0.6, gapSize: 0.35, transparent: true, opacity: 0.95, depthWrite: false });
  const rosPlans = new Map(); // id → { line, ref }
  function updateRosPlans(state) {
    const seen = new Set();
    for (const e of state.entities) {
      if (e.type !== 'agf' || !e.rosPlan?.length) continue;
      seen.add(e.id);
      let p = rosPlans.get(e.id);
      if (!p) {
        const line = new THREE.Line(new THREE.BufferGeometry(), rosPlanMat);
        line.frustumCulled = false; line.renderOrder = 3; line.name = `rosPlan:${e.id}`;
        fx.add(line);
        p = { line, ref: null };
        rosPlans.set(e.id, p);
      }
      if (p.ref !== e.rosPlan) { // 새 Path 메시지가 오면 배열이 바뀐다
        p.ref = e.rosPlan;
        const pts = e.rosPlan.map(([x, z]) => new THREE.Vector3(x + ox, 0.09, z + oz));
        p.line.geometry.dispose();
        p.line.geometry = new THREE.BufferGeometry().setFromPoints(pts);
        p.line.computeLineDistances();
      }
      p.line.visible = true;
    }
    for (const [id, p] of rosPlans) if (!seen.has(id)) p.line.visible = false;
  }

  // ── 소포 ──
  let parcelIM = null;
  const parcelMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85 });
  const parcelCols = [0xc9a06c, 0xb98a55, 0xe6ebec, 0x9fb4c8].map((c) => new THREE.Color(c));
  function updateParcels(list) {
    if (!parcelIM || parcelIM.instanceMatrix.count < list.length) {
      const cap = Math.max(256, 2 ** Math.ceil(Math.log2(list.length + 1)));
      if (parcelIM) { fx.remove(parcelIM); parcelIM.dispose(); }
      parcelIM = new THREE.InstancedMesh(unitBox, parcelMat, cap);
      for (let i = 0; i < cap; i++) parcelIM.setColorAt(i, parcelCols[i % parcelCols.length]);
      parcelIM.castShadow = true;
      parcelIM.frustumCulled = false;
      fx.add(parcelIM);
    }
    for (let i = 0; i < list.length; i++) {
      const p = list[i];
      const y = p.y ?? 0.83;
      parcelIM.setMatrixAt(i, m4.compose(v1.set(p.x + ox, y + 0.13, p.z + oz), q0, s1.set(0.42, 0.26, 0.32)));
    }
    parcelIM.count = list.length;
    parcelIM.instanceMatrix.needsUpdate = true;
  }

  // ── 선택 표시 ──
  const ringMat = new THREE.MeshBasicMaterial({ color: COLORS.select, transparent: true, opacity: 0.85, depthWrite: false, side: THREE.DoubleSide });
  const selRing = new THREE.Mesh(new THREE.RingGeometry(0.85, 1.05, 48), ringMat);
  selRing.rotation.x = -Math.PI / 2;
  selRing.visible = false;
  fx.add(selRing);
  const headEl = document.createElement('div');
  headEl.className = 'sc-label sc-head';
  const head = new CSS2DObject(headEl);
  head.visible = false;
  fx.add(head);
  const selPathMat = dashMaterial(COLORS.select, 0.6, 0.4);
  const selPath = new THREE.Mesh(new THREE.BufferGeometry(), selPathMat);
  selPath.renderOrder = 4;
  fx.add(selPath);
  let selTimer = 0;
  const hoverBox = new THREE.LineSegments(edgeGeo, new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.85 }));
  hoverBox.name = 'hover';
  const partBox = new THREE.LineSegments(edgeGeo, new THREE.LineBasicMaterial({ color: 0x3dd6f5, depthTest: false, transparent: true }));
  partBox.renderOrder = 10;
  partBox.visible = false;
  fx.add(partBox);

  // ── 하이라이트(SKU 위치) ──
  const hl = new THREE.Group();
  fx.add(hl);
  const pinMat = new THREE.MeshStandardMaterial({ color: COLORS.pin, emissive: COLORS.pin, emissiveIntensity: 0.9 });
  const pin = new THREE.Group();
  const cone = new THREE.Mesh(new THREE.ConeGeometry(0.28, 0.7, 20), pinMat);
  cone.rotation.x = Math.PI;
  const ball = new THREE.Mesh(new THREE.SphereGeometry(0.3, 20, 12), pinMat);
  ball.position.y = 0.55;
  pin.add(cone, ball);
  const hlBox = new THREE.LineSegments(edgeGeo, new THREE.LineBasicMaterial({ color: COLORS.pin, depthTest: false, transparent: true }));
  hlBox.renderOrder = 9;
  const hlPathMat = dashMaterial(COLORS.highlight, 1.0, 0.6);
  const hlPath = new THREE.Mesh(new THREE.BufferGeometry(), hlPathMat);
  hlPath.renderOrder = 5;
  hl.add(pin, hlBox, hlPath);
  hl.visible = false;
  let pinBaseY = 0;
  function setHighlight(h) {
    hlPath.geometry.dispose();
    hlPath.geometry = new THREE.BufferGeometry();
    if (!h) { hl.visible = false; return; }
    hl.visible = true;
    const loc = typeof h.loc === 'object' && h.loc ? h.loc : lastState?.inventory?.find((i) => i.loc === h.loc);
    pin.visible = hlBox.visible = !!loc;
    if (loc) {
      const y = loc.y ?? 0;
      pinBaseY = y + 2.1;
      pin.position.set(loc.x + ox, pinBaseY, loc.z + oz);
      hlBox.position.set(loc.x + ox, y + 0.7, loc.z + oz);
      hlBox.scale.set(1.3, 1.4, 1.2);
    }
    const pts = (h.path || []).map(([x, z]) => [x + ox, z + oz]);
    if (pts.length > 1) hlPath.geometry = ribbonGeometry(pts, 0.45, 0.05);
  }

  // ── 경보 링 풀 ──
  const ALERT_POOL = 16;
  const ringGeo = new THREE.RingGeometry(0.8, 1.0, 48);
  const alertRings = Array.from({ length: ALERT_POOL }, () => {
    const m = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide }));
    m.rotation.x = -Math.PI / 2;
    m.visible = false;
    fx.add(m);
    return m;
  });
  const dangerC = new THREE.Color(COLORS.danger), warnC = new THREE.Color(COLORS.warn);
  function updateAlerts(state) {
    let n = 0;
    const list = state.alerts || [];
    for (let i = list.length - 1; i >= 0 && n < ALERT_POOL; i--) {
      const a = list[i];
      if (a.ack || a.x == null || state.t - a.t > 10 || (a.level !== 'danger' && a.level !== 'warn')) continue;
      const r = alertRings[n++];
      const ph = reduced ? 0.35 : (time * 0.7 + n * 0.17) % 1;
      r.visible = true;
      r.position.set(a.x + ox, 0.05, a.z + oz);
      r.scale.setScalar(1 + ph * 5);
      r.material.color.copy(a.level === 'danger' ? dangerC : warnC);
      r.material.opacity = (1 - ph) * 0.9;
    }
    for (let i = n; i < ALERT_POOL; i++) alertRings[i].visible = false;
  }

  // ── 재고 불일치 마커 ──
  let misIM = null, misTimer = 0;
  const misGeo = new THREE.OctahedronGeometry(0.2);
  const misMat = new THREE.MeshStandardMaterial({ color: COLORS.mismatch, emissive: COLORS.mismatch, emissiveIntensity: 0.8 });
  function updateMismatch(state) {
    const inv = state.inventory || [];
    let n = 0;
    for (const it of inv) if (it.qty !== it.systemQty) n++;
    if (!misIM || misIM.instanceMatrix.count < n) {
      if (misIM) { fx.remove(misIM); misIM.dispose(); }
      misIM = new THREE.InstancedMesh(misGeo, misMat, Math.max(64, n * 2));
      misIM.frustumCulled = false;
      fx.add(misIM);
    }
    let i = 0;
    for (const it of inv) {
      if (it.qty === it.systemQty) continue;
      misIM.setMatrixAt(i++, m4.makeTranslation(it.x + ox, (it.y ?? 0) + 1.5, it.z + oz));
    }
    misIM.count = i;
    misIM.instanceMatrix.needsUpdate = true;
  }

  // ── 카메라 ──
  function zonesBox(types) {
    const zs = (lastState?.layout?.zones || []).filter((z) => types.includes(z.type));
    if (!zs.length) return null;
    let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
    for (const z of zs) { x0 = Math.min(x0, z.x); z0 = Math.min(z0, z.z); x1 = Math.max(x1, z.x + z.w); z1 = Math.max(z1, z.z + z.d); }
    return { cx: (x0 + x1) / 2 + ox, cz: (z0 + z1) / 2 + oz, s: Math.max(x1 - x0, z1 - z0) };
  }
  // 등각에 가까운 대각선 시점(좁은 화각). 대상 크기와 화면비로 거리를 맞춰 창고가 잘리지 않게
  const ISO_DIR = new THREE.Vector3(0.62, 0.78, 0.82).normalize();
  function fitDist(radius) {
    const v = THREE.MathUtils.degToRad(camera.fov);
    const hz = 2 * Math.atan(Math.tan(v / 2) * camera.aspect);
    return (radius / Math.sin(Math.min(v, hz) / 2)) * 1.02;
  }
  function presetPose(name) {
    const b = name === 'overview' ? null : zonesBox(PRESET_TYPES[name] || []);
    if (!b) {
      const r = 0.5 * Math.hypot(W, D) * 0.92;
      return { pos: ISO_DIR.clone().multiplyScalar(fitDist(r)), target: new THREE.Vector3(0, 0, 0) };
    }
    const tgt = new THREE.Vector3(b.cx, 0, b.cz);
    return { pos: ISO_DIR.clone().multiplyScalar(fitDist(b.s * 0.62 + 3)).add(tgt), target: tgt };
  }
  function flyTo(pos, target, dur = 1.2) {
    followId = null;
    if (reduced) { camera.position.copy(pos); controls.target.copy(target); fly = null; return; }
    fly = { p0: camera.position.clone(), t0: controls.target.clone(), p1: pos.clone(), t1: target.clone(), t: 0, dur };
  }
  function flyToEntity(id) {
    const r = ents.get(id);
    if (!r) return;
    const tgt = new THREE.Vector3(r.x + ox, 0.8, r.z + oz);
    const dir = v1.copy(camera.position).sub(tgt).setY(0);
    if (dir.lengthSq() < 0.01) dir.set(0, 0, 1);
    dir.normalize().multiplyScalar(4.5);
    flyTo(tgt.clone().add(dir).setY(3.2), tgt);
  }
  controls.addEventListener('start', () => { fly = null; followId = null; });

  // ── LOD 단계 ──
  function zoneAt(x, z) {
    let best = null;
    for (const zn of lastState?.layout?.zones || []) {
      if (x < zn.x || z < zn.z || x > zn.x + zn.w || z > zn.z + zn.d) continue;
      if (!best || best.type === 'walkway') best = zn;
    }
    return best?.id ?? null;
  }
  function updateLevel() {
    const h = camera.position.y;
    let lv = level === 'site' ? (h > 43 ? 'site' : 'zone') : (h > 47 ? 'site' : 'zone');
    const r = selectedId && ents.get(selectedId);
    if (r) {
      const d = camera.position.distanceTo(v2.set(r.x + ox, 1, r.z + oz));
      if (d < 8 || followId === selectedId) lv = 'object';
    }
    const tid = lv === 'object' ? selectedId : null;
    if (lv === level && tid === levelTarget) return;
    level = lv; levelTarget = tid;
    applyLevel();
    bus.emit('zoomLevel', { level, targetId: tid, zoneId: zoneAt(controls.target.x - ox, controls.target.z - oz) });
  }
  function applyLevel() {
    flowGroup.visible = level === 'site';
    const showNames = level !== 'site' && overlay.labels;
    for (const r of ents.values()) r.label.visible = showNames && r.id !== selectedId;
    pathLines.visible = overlay.paths || level === 'zone';
    const dim = level === 'object' ? 0.5 : 1;
    hemi.intensity = 1.1 * dim;
    sun.intensity = 1.7 * dim;
    focusLight.intensity = level === 'object' ? 40 : 0;
  }

  // ── 엔티티 ──
  function addEntity(e) {
    const m = createModel(e);
    m.root.traverse((o) => { if (o.isMesh && o.name !== 'hit') o.castShadow = true; });
    const el = document.createElement('div');
    el.className = 'sc-label';
    el.style.fontSize = '10px';
    el.textContent = e.name ?? e.id;
    const label = new CSS2DObject(el);
    label.name = 'nameLabel';
    label.position.y = (HEAD_Y[e.type] ?? 2) - 0.2;
    label.visible = level !== 'site' && overlay.labels;
    m.root.add(label);
    dyn.add(m.root);
    hitList.push(m.hit);
    const r = { id: e.id, m, label, x: e.x, z: e.z, h: e.heading || 0, frame: 0 };
    ents.set(e.id, r);
    return r;
  }
  function removeEntity(r) {
    r.m.root.removeFromParent(); // CSS2DObject의 removed 리스너가 DOM도 지운다
    r.label.element.remove();
    hitList.splice(hitList.indexOf(r.m.hit), 1);
    ents.delete(r.id);
    if (hoverId === r.id) setHover(null);
  }
  function updateEntities(state, dt) {
    frameNo++;
    carried.clear();
    // 보간 시간상수를 sim 시간 0.1 s(1틱)로 고정한다. 실시간 고정이면 10배속에서 1 sim초(약 2.6 m) 뒤처져 모서리를 질러 랙을 파고든다.
    const st = state.t ?? 0, dts = lastSimT == null ? 0 : st - lastSimT;
    lastSimT = st;
    if (dt > 0 && dts >= 0 && dts < 120) simRate += (dts / dt - simRate) * 0.05;
    const k = 1 - Math.exp(-dt * 10 * Math.max(1, simRate));
    for (const e of state.entities || []) {
      let r = ents.get(e.id);
      if (!r) r = addEntity(e);
      r.frame = frameNo;
      const dx = e.x - r.x, dz = e.z - r.z;
      if (dx * dx + dz * dz > 36) { r.x = e.x; r.z = e.z; r.h = e.heading || 0; }
      else {
        r.x += dx * k; r.z += dz * k;
        const th = e.heading || 0;
        r.h += Math.atan2(Math.sin(th - r.h), Math.cos(th - r.h)) * k; // 최단 회전
      }
      r.m.root.position.set(r.x + ox, 0, r.z + oz);
      r.m.root.rotation.y = -r.h;
      poseModel(r.m, e, time, reduced);
      if (r.m.carried) {
        const on = !!(e.loaded && e.podId != null);
        r.m.carried.visible = on;
        if (on) carried.add(e.podId);
      }
      r.e = e;
    }
    for (const r of ents.values()) if (r.frame !== frameNo) removeEntity(r);
    stat?.syncPods(state.layout.pods || [], carried);
  }

  function setHover(id) {
    if (hoverId === id) return;
    hoverId = id;
    hoverBox.removeFromParent();
    const r = id && ents.get(id);
    if (r) {
      hoverBox.position.copy(r.m.hit.position);
      hoverBox.scale.copy(r.m.hit.scale).multiplyScalar(1.04);
      r.m.root.add(hoverBox);
    }
  }

  function updateSelection(dt) {
    const r = selectedId && ents.get(selectedId);
    selRing.visible = head.visible = !!r;
    if (!r) { selPath.visible = false; return; }
    const base = RING_SCALE[r.m.type] ?? 1;
    selRing.position.set(r.x + ox, 0.04, r.z + oz);
    selRing.scale.setScalar(base * (reduced ? 1 : 1 + 0.12 * Math.sin(time * 4)));
    ringMat.opacity = reduced ? 0.85 : 0.65 + 0.25 * Math.sin(time * 4);
    head.position.set(r.x + ox, HEAD_Y[r.m.type] ?? 2, r.z + oz);
    focusLight.position.set(r.x + ox, 4, r.z + oz);
    selTimer -= dt;
    if (selTimer <= 0) {
      selTimer = 0.25;
      const e = r.e;
      headEl.innerHTML = '';
      const b = document.createElement('b');
      b.textContent = e.name ?? e.id;
      const bat = e.battery != null ? `  배터리 ${Math.round(e.battery)}%` : '';
      headEl.append(b, document.createTextNode(`${(e.speed || 0).toFixed(1)} m/s${bat}`));
      selPath.geometry.dispose();
      const pts = e.path?.length ? [[r.x + ox, r.z + oz], ...e.path.map(([x, z]) => [x + ox, z + oz])] : [];
      selPath.geometry = pts.length > 1 ? ribbonGeometry(pts, 0.22, 0.07) : new THREE.BufferGeometry();
      selPath.visible = pts.length > 1;
    }
    // 부품 외곽 강조(anatomyPart)
    if (partKey && partFor !== selectedId) { partObj = r.m.root.getObjectByName(partKey) ?? null; partFor = selectedId; }
    partBox.visible = !!(partKey && partObj);
    if (partBox.visible) {
      box3.setFromObject(partObj);
      box3.getCenter(partBox.position);
      box3.getSize(partBox.scale).addScalar(0.06);
    }
  }

  // ── 편집 모드(랙·스테이션 드래그) ──
  const ghostMat = new THREE.MeshBasicMaterial({ color: 0x3dd6f5, transparent: true, opacity: 0.35, depthWrite: false });
  const ghost = new THREE.Mesh(unitBox, ghostMat);
  const ghostEdge = new THREE.LineSegments(edgeGeo, new THREE.LineBasicMaterial({ color: 0xffffff }));
  ghost.add(ghostEdge);
  ghost.visible = false;
  fx.add(ghost);
  const overlaps = (a, b) => a.x < b.x + b.w - 1e-6 && b.x < a.x + a.w - 1e-6 && a.z < b.z + b.d - 1e-6 && b.z < a.z + a.d - 1e-6;
  function dragRect(kind, x, z, item) { return kind === 'rack' ? rackRect({ ...item, x, z }) : stationRect({ x, z }); }
  function validRect(rect, kind, id) {
    if (rect.x < 0 || rect.z < 0 || rect.x + rect.w > W || rect.z + rect.d > D) return false;
    const L = lastState.layout;
    for (const r of L.racks || []) if (!(kind === 'rack' && r.id === id) && overlaps(rect, rackRect(r))) return false;
    for (const s of L.stations || []) if (!(kind === 'station' && s.id === id) && overlaps(rect, stationRect(s))) return false;
    return true;
  }
  function floorPoint(ev) {
    setNdc(ev);
    ray.setFromCamera(ndc, camera);
    return ray.ray.intersectPlane(floorPlane, v1) ? { x: v1.x - ox, z: v1.z - oz } : null;
  }
  function startDrag(ev) {
    setNdc(ev);
    ray.setFromCamera(ndc, camera);
    const hit = ray.intersectObjects([...stat.rackHits, ...stat.stationHits], false)[0];
    if (!hit) return false;
    const { kind, id, h } = hit.object.userData;
    const list = kind === 'rack' ? lastState.layout.racks : lastState.layout.stations;
    const item = list.find((o) => o.id === id);
    const p = floorPoint(ev);
    if (!item || !p) return false;
    drag = { kind, id, item, h, gx: p.x - item.x, gz: p.z - item.z, nx: item.x, nz: item.z, valid: true };
    controls.enabled = false;
    renderer.domElement.setPointerCapture?.(ev.pointerId);
    moveDrag(ev);
    return true;
  }
  function moveDrag(ev) {
    const p = floorPoint(ev);
    if (!p) return;
    const { item, kind } = drag;
    drag.nx = item.x + Math.round(p.x - drag.gx - item.x); // 1 m 스냅(원래 정렬 유지)
    drag.nz = item.z + Math.round(p.z - drag.gz - item.z);
    const rect = dragRect(kind, drag.nx, drag.nz, item);
    drag.valid = validRect(rect, kind, drag.id);
    ghostMat.color.set(drag.valid ? 0x3dd6f5 : COLORS.danger);
    ghost.visible = true;
    ghost.scale.set(rect.w, drag.h, rect.d);
    ghost.position.set(rect.x + rect.w / 2 + ox, drag.h / 2, rect.z + rect.d / 2 + oz);
  }
  function endDrag() {
    const d = drag;
    drag = null;
    ghost.visible = false;
    controls.enabled = !explode.active();
    if (!d || !d.valid || (d.nx === d.item.x && d.nz === d.item.z)) return;
    let copy;
    try { copy = structuredClone(lastState.layout); } catch { copy = JSON.parse(JSON.stringify(lastState.layout)); }
    const list = d.kind === 'rack' ? copy.racks : copy.stations;
    const it = list.find((o) => o.id === d.id);
    it.x = d.nx; it.z = d.nz;
    bus.emit('layoutChanged', { layout: copy });
  }

  // ── 포인터 ──
  const el = renderer.domElement;
  function setNdc(ev) {
    const rect = el.getBoundingClientRect();
    ndc.set(((ev.clientX - rect.left) / rect.width) * 2 - 1, -((ev.clientY - rect.top) / rect.height) * 2 + 1);
  }
  function pickEntity(ev) {
    setNdc(ev);
    ray.setFromCamera(ndc, camera);
    const h = ray.intersectObjects(hitList, false)[0];
    return h ? h.object.userData.entityId : null;
  }
  const onDown = (ev) => {
    if (explode.active()) { explode.pointer('down', ev, el.getBoundingClientRect()); return; }
    down = { x: ev.clientX, y: ev.clientY };
    if (edit && ev.button === 0 && stat && lastState) startDrag(ev);
  };
  const onMove = (ev) => {
    if (explode.active()) { explode.pointer('move', ev, el.getBoundingClientRect()); return; }
    if (drag) { moveDrag(ev); return; }
    ptrX = ev.clientX; ptrY = ev.clientY; pointerDirty = true;
  };
  const onUp = (ev) => {
    if (explode.active()) { explode.pointer('up', ev, el.getBoundingClientRect()); return; }
    if (drag) { endDrag(); down = null; return; }
    if (down && Math.hypot(ev.clientX - down.x, ev.clientY - down.y) < 5 && ev.button === 0) {
      bus.emit('select', { id: pickEntity(ev) });
    }
    down = null;
  };
  const onDbl = (ev) => {
    if (explode.active() || edit) return;
    const id = pickEntity(ev);
    if (!id) return;
    bus.emit('select', { id });
    flyToEntity(id);
  };
  const onLeave = () => { pointerDirty = false; setHover(null); el.style.cursor = ''; };
  el.addEventListener('pointerdown', onDown);
  el.addEventListener('pointermove', onMove);
  el.addEventListener('pointerup', onUp);
  el.addEventListener('dblclick', onDbl);
  el.addEventListener('pointerleave', onLeave);

  function updateHover() {
    if (!pointerDirty) return;
    pointerDirty = false;
    const fake = { clientX: ptrX, clientY: ptrY };
    if (edit && stat) {
      setNdc(fake);
      ray.setFromCamera(ndc, camera);
      el.style.cursor = ray.intersectObjects([...stat.rackHits, ...stat.stationHits], false).length ? 'grab' : '';
      setHover(null);
      return;
    }
    const id = pickEntity(fake);
    setHover(id);
    el.style.cursor = id ? 'pointer' : '';
  }

  // ── 버스 ──
  const handlers = {
    select: ({ id } = {}) => {
      selectedId = id ?? null;
      selTimer = 0;
      partFor = null;
      if (!selectedId && followId) followId = null;
      if (level) applyLevel();
    },
    explode: ({ id, on } = {}) => {
      if (on) {
        const r = ents.get(id);
        if (!r) return;
        setHover(null);
        explode.open(r.m, r.e);
        controls.enabled = false;
        css.domElement.style.visibility = 'hidden';
      } else {
        explode.close(() => { controls.enabled = !drag; css.domElement.style.visibility = ''; });
      }
    },
    camera: ({ preset } = {}) => {
      if (preset === 'follow') {
        if (selectedId && ents.has(selectedId)) { fly = null; followId = selectedId; }
        return;
      }
      const p = presetPose(preset);
      flyTo(p.pos, p.target);
    },
    overlay: ({ name, on } = {}) => {
      if (!(name in overlay)) return;
      overlay[name] = !!on;
      if (stat) { stat.zoneGroup.visible = overlay.zones; stat.labelGroup.visible = overlay.labels; }
      if (level) applyLevel();
      heatTimer = 0;
    },
    highlight: (h) => setHighlight(h),
    editMode: ({ on } = {}) => {
      edit = !!on;
      if (edit) {
        savedCam = { pos: camera.position.clone(), target: controls.target.clone() };
        flyTo(new THREE.Vector3(0, maxDim() * 1.05, 0.01), new THREE.Vector3(0, 0, 0));
      } else {
        if (drag) { drag = null; ghost.visible = false; controls.enabled = true; }
        if (savedCam) flyTo(savedCam.pos, savedCam.target);
        savedCam = null;
      }
    },
    anatomyPart: ({ key } = {}) => { partKey = key || null; partFor = null; partObj = null; },
  };
  for (const [n, fn] of Object.entries(handlers)) bus.on(n, fn);

  // ── 크기 ──
  function resize() {
    const w = Math.max(1, container.clientWidth), h = Math.max(1, container.clientHeight);
    renderer.setSize(w, h);
    css.setSize(w, h);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    explode.resize(w, h);
  }
  resize();
  const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(resize) : null;
  ro?.observe(container);

  // ── 프레임 ──
  let heavyTimer = 0;
  function update(state, dtReal = 0.016) {
    if (!state?.layout) return;
    const dt = Math.min(dtReal, 0.1);
    time += dt;
    lastState = state;
    ensureStatic(state.layout, dt);
    if (!stat) return;
    stat.update(state, reduced ? 0 : dt);
    updateEntities(state, dt);
    updateRosPlans(state);
    updateParcels(state.parcels || []);
    updateAlerts(state);

    heavyTimer -= dt;
    if (heavyTimer <= 0) { heavyTimer = 1; updateMismatch(state); }
    heatMesh && (heatMesh.visible = overlay.heatmap);
    heatTimer -= dt;
    if (overlay.heatmap && heatTimer <= 0) { heatTimer = 0.5; updateHeat(state); }
    pathTimer -= dt;
    if (pathLines.visible && pathTimer <= 0) { pathTimer = 0.25; updatePaths(state); }

    // 카메라 비행·추적
    if (fly) {
      fly.t = Math.min(1, fly.t + dt / fly.dur);
      const e = easeInOut(fly.t);
      camera.position.lerpVectors(fly.p0, fly.p1, e);
      controls.target.lerpVectors(fly.t0, fly.t1, e);
      if (fly.t >= 1) fly = null;
    } else if (followId) {
      const r = ents.get(followId);
      if (!r) followId = null;
      else {
        const kf = 1 - Math.exp(-dt * 3);
        const fwdX = Math.cos(r.h), fwdZ = Math.sin(r.h);
        v2.set(r.x + ox - fwdX * 7, 4.5, r.z + oz - fwdZ * 7);
        camera.position.lerp(v2, kf);
        controls.target.lerp(v2.set(r.x + ox, 1, r.z + oz), kf);
      }
    }
    if (controls.target.y < 0) controls.target.y = 0;

    updateSelection(dt);
    updateHover();
    updateLevel();

    // 대시 흐름·핀 바운스
    if (!reduced) {
      hlPathMat.uniforms.time.value = time * 2.5;
      flowMat.uniforms.time.value = time * 3;
      pin.position.y = pinBaseY + Math.sin(time * 3) * 0.25;
    }
    explode.update(dt);

    controls.update();
    renderer.clear();
    renderer.render(scene, camera);
    css.render(scene, camera);
    explode.render();
  }

  function dispose() {
    for (const [n, fn] of Object.entries(handlers)) bus.off(n, fn);
    el.removeEventListener('pointerdown', onDown);
    el.removeEventListener('pointermove', onMove);
    el.removeEventListener('pointerup', onUp);
    el.removeEventListener('dblclick', onDbl);
    el.removeEventListener('pointerleave', onLeave);
    mq?.removeEventListener?.('change', onMq);
    ro?.disconnect();
    for (const r of [...ents.values()]) removeEntity(r);
    stat?.dispose();
    explode.dispose();
    controls.dispose();
    renderer.dispose();
    renderer.domElement.remove();
    css.domElement.remove();
    headEl.remove();
  }

  return { update, resize, dispose };
}
