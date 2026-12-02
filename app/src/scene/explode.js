// 분해도 스테이지: 원래 장면 위에 어두운 반투명 막을 덮고, 별도 씬에서 엔티티 복제본을 부품별로 벌린다.
import * as THREE from 'three';
import { CSS2DRenderer, CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import { easeInOut } from './util.js';
import { FORKLIFT_PARTS, AGF_PARTS, AMR_PARTS } from './models.js';

// 부품별 벌어지는 방향(모델 로컬, +x 전방)
const DIRS = {
  mast: [1, 0.7, 0], fork: [1.6, -0.2, 0], counterweight: [-1, 0, 0], battery: [0, 0.6, 1],
  driveAxle: [0.4, -0.4, -1], steerAxle: [-0.6, -0.4, -1], guard: [0, 1, 0], telematics: [-0.5, 1.2, 0.6],
  scanner: [0.3, -0.3, 1], navLaser: [-0.4, 1.4, -0.4], driveWheel: [-0.8, -0.6, -0.6], controller: [-0.6, 1, 0.6], estop: [-0.3, 0.4, -1],
  drive: [0, -1, 0.4], turntable: [0, 1.2, 0], qrCam: [1, 0.2, 0], lidar: [0.6, 0.9, -0.8], bumper: [-1, -0.2, -0.6], comm: [-0.5, 0.8, 1],
};
const ANIM = 0.8, FADE = 0.25;

// SPECS[model].parts가 객체({key:{name,desc}})든 배열([{key,name,desc}])이든 읽는다
export function partInfo(SPECS, model, key) {
  const parts = SPECS?.[model]?.parts;
  if (!parts) return null;
  if (Array.isArray(parts)) return parts.find((p) => p.key === key || p.id === key) ?? null;
  return parts[key] ?? null;
}
function partKeys(SPECS, model) {
  const parts = SPECS?.[model]?.parts;
  if (!parts) return null;
  return Array.isArray(parts) ? parts.map((p) => p.key ?? p.id) : Object.keys(parts);
}

export function createExplode({ renderer, container, SPECS, isReduced }) {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(35, 1, 0.1, 100);
  camera.position.set(5.2, 3.4, 6.2);
  camera.lookAt(0, 0.9, 0);
  scene.add(new THREE.HemisphereLight(0xcfe3ee, 0x11212d, 1.4));
  const key = new THREE.DirectionalLight(0xffffff, 2);
  key.position.set(4, 8, 5);
  scene.add(key);

  // 화면 전체 어두운 막
  const veil = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
    uniforms: { a: { value: 0 } },
    vertexShader: 'void main(){ gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: 'uniform float a; void main(){ gl_FragColor = vec4(0.024, 0.078, 0.106, a); }',
    transparent: true, depthTest: false, depthWrite: false,
  }));
  veil.frustumCulled = false;
  veil.renderOrder = -1;
  scene.add(veil);

  const pivot = new THREE.Group();
  pivot.position.y = 0.2;
  scene.add(pivot);
  const lineMat = new THREE.LineBasicMaterial({ color: 0x3dd6f5, transparent: true, opacity: 0.7 });

  const css = new CSS2DRenderer();
  css.domElement.className = 'sc-css2d';
  css.domElement.style.display = 'none';
  container.appendChild(css.domElement);
  const tip = document.createElement('div');
  tip.className = 'sc-tip';
  container.appendChild(tip);

  let clone = null, parts = [], phase = 'off', k = 0, f = 0, onClosed = null, model = '';
  let dragX = null, idle = 0;
  const ray = new THREE.Raycaster(), ndc = new THREE.Vector2(), box3 = new THREE.Box3(), c3 = new THREE.Vector3();

  function open(m, e) {
    clear();
    model = e.model;
    clone = m.root.clone(true);
    clone.position.set(0, 0, 0);
    clone.rotation.set(0, 0, 0);
    for (const n of ['hit', 'carriedPod', 'hover', 'nameLabel']) clone.getObjectByName(n)?.removeFromParent();
    clone.traverse((o) => { if (o.isCSS2DObject || o.isLineSegments) o.visible = false; });
    clone.children.filter((o) => o.isMesh && o.geometry?.type === 'PlaneGeometry').forEach((o) => o.removeFromParent()); // 안전 필드
    box3.setFromObject(clone);
    const size = box3.getSize(new THREE.Vector3());
    const ctr = box3.getCenter(new THREE.Vector3());
    const s = 3.2 / Math.max(size.x, size.y, size.z, 0.01);
    pivot.scale.setScalar(s);
    clone.position.set(-ctr.x, -box3.min.y, -ctr.z);
    pivot.rotation.y = -0.6;
    pivot.add(clone);

    const keys = partKeys(SPECS, model) ?? (e.type === 'amr' ? AMR_PARTS : e.type === 'agf' ? AGF_PARTS : FORKLIFT_PARTS);
    const dist = Math.max(size.x, size.y, size.z) * 0.38;
    parts = [];
    for (const kk of keys) {
      const obj = clone.getObjectByName(kk);
      if (!obj) continue;
      box3.setFromObject(obj); // clone은 원점·무회전이라 clone 로컬 = 월드 - clone.position
      const centre = box3.getCenter(new THREE.Vector3()).sub(clone.position).sub(obj.position);
      const d = DIRS[kk] ? new THREE.Vector3(...DIRS[kk]) : centre.clone().setY(centre.y * 0.3);
      if (d.lengthSq() < 1e-6) d.set(0, 1, 0);
      d.normalize();
      const info = partInfo(SPECS, model, kk);
      // 연결선 + 라벨은 부품의 자식이라 부품과 함께 움직인다
      const tipPt = centre.clone().addScaledVector(d, dist * 0.55);
      const lg = new THREE.BufferGeometry().setFromPoints([centre, tipPt]);
      const line = new THREE.Line(lg, lineMat);
      const el = document.createElement('div');
      el.className = 'sc-label sc-part';
      el.textContent = info?.name ?? kk;
      const lab = new CSS2DObject(el);
      lab.position.copy(tipPt);
      obj.add(line, lab);
      parts.push({ key: kk, obj, base: obj.position.clone(), dir: d, dist, line, lab, info });
    }
    const t = document.createElement('div');
    t.className = 'sc-label sc-title';
    t.textContent = `${e.name ?? e.id} · ${SPECS?.[model]?.label ?? SPECS?.[model]?.name ?? model ?? ''} 분해도`;
    const title = new CSS2DObject(t);
    title.position.set(0, (size.y + 0.6), 0);
    clone.add(title);

    fitCamera();
    phase = 'opening';
    css.domElement.style.display = '';
    return true;
  }

  function close(cb) {
    if (phase === 'off') { cb?.(); return; }
    onClosed = cb;
    phase = 'closing';
    tip.style.display = 'none';
  }

  function clear() {
    if (clone) {
      for (const p of parts) { p.lab.element.remove(); p.line.geometry.dispose(); p.line.removeFromParent(); p.lab.removeFromParent(); }
      clone.traverse((o) => { if (o.isCSS2DObject) o.element.remove(); });
      clone.removeFromParent();
    }
    clone = null; parts = []; k = 0; f = 0;
  }

  function update(dt) {
    if (phase === 'off') return;
    const reduced = isReduced();
    if (phase === 'opening') {
      f = reduced ? 1 : Math.min(1, f + dt / FADE);
      k = reduced ? 1 : Math.min(1, k + dt / ANIM);
      if (k >= 1 && f >= 1) phase = 'open';
    } else if (phase === 'closing') {
      if (k > 0) k = reduced ? 0 : Math.max(0, k - dt / ANIM);
      else f = reduced ? 0 : Math.max(0, f - dt / FADE);
      if (k <= 0 && f <= 0) {
        clear();
        phase = 'off';
        css.domElement.style.display = 'none';
        const cb = onClosed; onClosed = null; cb?.();
        return;
      }
    }
    const e = easeInOut(k);
    for (const p of parts) {
      p.obj.position.copy(p.base).addScaledVector(p.dir, p.dist * e);
      p.line.visible = p.lab.visible = e > 0.6;
    }
    veil.material.uniforms.a.value = 0.8 * f;
    if (dragX === null && !reduced && phase !== 'closing') {
      idle += dt;
      if (idle > 1.5) pivot.rotation.y += dt * 0.18;
    }
  }

  function render() {
    if (phase === 'off') return;
    renderer.clearDepth();
    renderer.render(scene, camera);
    css.render(scene, camera);
  }

  function resize(w, h) {
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    css.setSize(w, h);
    fitCamera();
  }

  // 분해된 모델(정규화 3.2 + 양쪽 분해 거리 1.2 + 라벨 여유)이 좁은 쪽 시야각 안에 들어오게 거리 조정
  function fitCamera() {
    const R = 3.4;
    const vfov = THREE.MathUtils.degToRad(camera.fov);
    const hfov = 2 * Math.atan(Math.tan(vfov / 2) * camera.aspect);
    const d = (R / Math.sin(Math.min(vfov, hfov) / 2)) * 1.05;
    const dir = new THREE.Vector3(5.2, 2.6, 6.2).normalize();
    camera.position.copy(dir.multiplyScalar(d)).add(new THREE.Vector3(0, 1.3, 0));
    camera.lookAt(0, 1.3, 0);
  }

  // 포인터: 드래그 회전, 호버 툴팁(desc)
  function pointer(type, ev, rect) {
    if (phase === 'off') return;
    if (type === 'down') { dragX = ev.clientX; idle = 0; return; }
    if (type === 'up') { dragX = null; return; }
    if (dragX !== null) {
      pivot.rotation.y += (ev.clientX - dragX) * 0.01;
      dragX = ev.clientX;
      idle = 0;
      tip.style.display = 'none';
      return;
    }
    ndc.set(((ev.clientX - rect.left) / rect.width) * 2 - 1, -((ev.clientY - rect.top) / rect.height) * 2 + 1);
    ray.setFromCamera(ndc, camera);
    const hits = clone ? ray.intersectObject(clone, true) : [];
    let found = null;
    for (const h of hits) {
      if (!h.object.isMesh) continue;
      for (let o = h.object; o && o !== clone; o = o.parent) { found = parts.find((p) => p.obj === o); if (found) break; }
      if (found) break;
    }
    if (found && k > 0.6) {
      tip.innerHTML = '';
      const b = document.createElement('b');
      b.textContent = found.info?.name ?? found.key;
      tip.append(b, document.createTextNode(found.info?.desc ?? ''));
      tip.style.display = 'block';
      tip.style.left = `${ev.clientX - rect.left + 14}px`;
      tip.style.top = `${ev.clientY - rect.top + 14}px`;
      container.style.cursor = 'help';
    } else {
      tip.style.display = 'none';
      container.style.cursor = '';
    }
  }

  return {
    open, close, update, render, resize, pointer,
    active: () => phase !== 'off',
    dispose() { clear(); css.domElement.remove(); tip.remove(); veil.geometry.dispose(); veil.material.dispose(); },
  };
}
