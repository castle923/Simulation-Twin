// FC-01 환경 시안(정밀 스타일라이즈드): 렌더러·조명·후처리·카메라 프리셋.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { buildBuilding } from './building.js';
import { buildRacks } from './racks.js';
import { createForkliftAnim, placeWorkers } from './actors.js';

const BG = 0x0a0a0b;
const host = document.getElementById('view');
const renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap; // r187에서 PCFSoftShadowMap은 제거됨 → PCF + radius
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
host.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(BG);
scene.fog = new THREE.Fog(BG, 45, 120);

const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 400);
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.maxPolarAngle = Math.PI * 0.49;
controls.minDistance = 2;
controls.maxDistance = 120;

// 조명: 하늘·바닥 반구광 + 그림자 내는 주광
scene.add(new THREE.HemisphereLight(0xdfe6ef, 0x3a3530, 1.15));
const sun = new THREE.DirectionalLight(0xfff3e4, 2.2);
sun.position.set(-8, 34, 22);
sun.target.position.set(10, 0, 2);
sun.castShadow = true;
sun.shadow.mapSize.set(4096, 4096);
Object.assign(sun.shadow.camera, { left: -30, right: 30, top: 30, bottom: -30, near: 5, far: 90 });
sun.shadow.bias = -0.0004;
sun.shadow.normalBias = 0.025;
sun.shadow.radius = 3;
scene.add(sun, sun.target);
// 야드 쪽(북) 보조광: 그림자 없음. 도크 바깥면이 완전히 묻히지 않게
const fill = new THREE.DirectionalLight(0xcfdcff, 0.9);
fill.position.set(26, 14, -30);
fill.target.position.set(16, 0, 0);
scene.add(fill, fill.target);

buildBuilding(scene);
buildRacks(scene);
placeWorkers(scene);
const fork = createForkliftAnim(scene);

// 후처리: MSAA 렌더 타깃 → GTAO → 출력(ACES·sRGB)
const rt = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 });
const composer = new EffectComposer(renderer, rt);
composer.addPass(new RenderPass(scene, camera));
const gtao = new GTAOPass(scene, camera, 1, 1);
gtao.updateGtaoMaterial({ radius: 0.6, distanceExponent: 1.4, thickness: 1.5, scale: 1.2, samples: 12 });
gtao.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 6, rings: 2, samples: 12 });
gtao.blendIntensity = 0.9;
composer.addPass(gtao);
composer.addPass(new OutputPass());

function resize() {
  const w = host.clientWidth, h = host.clientHeight;
  renderer.setSize(w, h);
  composer.setSize(w, h);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
addEventListener('resize', resize);
resize();

// 카메라 프리셋. follow = 지게차 따라가기(오프셋 유지)
const VIEWS = {
  all: { label: '전체', pos: [37, 27, 38], target: [9.5, 0, 6.5], fov: 30 },
  aisle: { label: '랙 통로', pos: [5.6, 3.4, 0.9], target: [3.6, 1.2, 17], fov: 42 },
  dock: { label: '도크', pos: [31, 4.2, -15], target: [18.6, 0.6, -0.8], fov: 34 },
  fork: { label: '지게차 근접', pos: [0.8, 5.2, -5.0], target: [0, 0.9, 0], fov: 34, follow: true }, // 위·북쪽 고정 오프셋: 통로 안에서도 랙 위로 지나감
};
let mode = 'all', anim = null;
const tmp = new THREE.Vector3();
function go(key, instant = false) {
  mode = key;
  const v = VIEWS[key];
  const base = v.follow ? fork.f.root.position : tmp.set(0, 0, 0);
  const to = { pos: new THREE.Vector3(...v.pos).add(base), target: new THREE.Vector3(...v.target).add(base), fov: v.fov };
  if (instant) { camera.position.copy(to.pos); controls.target.copy(to.target); camera.fov = v.fov; camera.updateProjectionMatrix(); anim = null; }
  else anim = { from: { pos: camera.position.clone(), target: controls.target.clone(), fov: camera.fov }, to, t: 0 };
  document.querySelectorAll('#views button').forEach((b) => b.classList.toggle('on', b.dataset.k === key));
}
const nav = document.getElementById('views');
for (const [k, v] of Object.entries(VIEWS)) {
  const b = document.createElement('button');
  b.textContent = v.label;
  b.dataset.k = k;
  b.addEventListener('click', () => go(k));
  nav.appendChild(b);
}
go('all', true);
// 사용자가 끌면 따라가기·전환 중단
controls.addEventListener('start', () => { anim = null; });

const stats = document.getElementById('stats');
const timer = new THREE.Timer();
timer.connect(document);
let frames = 0, acc = 0, fps = 0;
const lastFork = new THREE.Vector3();
function tick(now) {
  timer.update(now);
  const dt = Math.min(0.1, timer.getDelta());
  const t = timer.getElapsed();
  lastFork.copy(fork.f.root.position);
  fork.update(t);
  if (anim) {
    anim.t = Math.min(1, anim.t + dt / 1.1);
    const u = anim.t < 0.5 ? 2 * anim.t * anim.t : 1 - (-2 * anim.t + 2) ** 2 / 2;
    if (VIEWS[mode].follow) { // 목표가 움직이므로 목표를 다시 계산
      const v = VIEWS[mode], p = fork.f.root.position;
      anim.to.pos.set(...v.pos).add(p); anim.to.target.set(...v.target).add(p);
    }
    camera.position.lerpVectors(anim.from.pos, anim.to.pos, u);
    controls.target.lerpVectors(anim.from.target, anim.to.target, u);
    camera.fov = anim.from.fov + (anim.to.fov - anim.from.fov) * u;
    camera.updateProjectionMatrix();
    if (anim.t >= 1) anim = null;
  } else if (VIEWS[mode].follow) {
    tmp.copy(fork.f.root.position).sub(lastFork);
    if (tmp.lengthSq() < 4) { camera.position.add(tmp); controls.target.add(tmp); } // 루프 순간이동은 따라가지 않음
  }
  controls.update();
  renderer.info.autoReset = false;
  renderer.info.reset();
  composer.render(dt);
  frames++; acc += dt;
  if (acc >= 0.5) {
    fps = Math.round(frames / acc); frames = 0; acc = 0;
    stats.textContent = `${fps} fps · ${renderer.info.render.calls} draw · ${(renderer.info.render.triangles / 1000).toFixed(0)}k tri`;
  }
  requestAnimationFrame(tick);
}
tick();

// 검증용 핸들(콘솔에서 시점 전환·성능 확인)
window.__proto = { go, renderer, scene, camera, controls, fork };
