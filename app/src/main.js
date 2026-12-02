import './tokens.css';
import './styles.css';
import { bus } from './bus.js';
import { createSim, SPECS } from './sim/index.js';
import { createScene } from './scene/index.js';
import { createUI } from './ui/index.js';

const sim = createSim({ seed: 42 });
const ui = createUI(document.getElementById('app'), { sim, bus, SPECS });
const scene = createScene(document.getElementById('scene'), { sim, bus });

let speed = 1;
let live = true;
let viewState = sim.state;

bus.on('speed', ({ x }) => { speed = x; });
bus.on('timeMode', (m) => {
  live = m.live;
  viewState = live ? sim.state : (sim.history.get(m.t) ?? sim.state);
});
bus.on('layoutChanged', ({ layout }) => sim.setLayout(layout));
bus.on('locate', ({ sku }) => bus.emit('highlight', sim.findSku(sku)));
bus.on('approve', ({ id }) => sim.approve(id));
bus.on('reject', ({ id }) => sim.reject(id));
bus.on('ackAlert', ({ id }) => sim.ackAlert(id));

addEventListener('resize', () => scene.resize());

// Anatomy 도면(sandbox iframe, origin "null")의 부품 호버를 3D 강조로 중계. 우리 iframe에서 온 것만 받는다.
addEventListener('message', (ev) => {
  const fromOurFrame = [...document.querySelectorAll('#app iframe')].some((f) => f.contentWindow === ev.source);
  if (!fromOurFrame || ev.data?.type !== 'anatomy:part') return;
  const key = typeof ev.data.key === 'string' ? ev.data.key : null;
  bus.emit('anatomyPart', { key });
});

let last = performance.now();
function frame(now) {
  const dt = Math.min((now - last) / 1000, 0.1);
  last = now;
  if (speed > 0) sim.step(dt * speed);
  if (live) viewState = sim.state;
  scene.update(viewState, dt);
  ui.update(viewState);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// 디버그·검증용
window.__twin = { sim, bus };
