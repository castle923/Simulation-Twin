// 공용 rAF 루프·트윈·시뮬 시계. 데이터는 4Hz로 오지만 그리기는 매 프레임 보간한다.
// 탭이 숨겨지면 rAF가 멈추고, 화면 밖 차트는 IntersectionObserver로 건너뛴다.
import { reducedMotion } from './dom.js';

export const DUR = 500;
export const easeOutCubic = (p) => 1 - (1 - p) ** 3;
export const lerp = (a, b, p) => a + (b - a) * p;

const ticks = new Set();
let raf = 0;
function loop(now) {
  raf = 0;
  for (const fn of ticks) fn(now);
  if (ticks.size && !document.hidden) raf = requestAnimationFrame(loop);
}
function kick() { if (!raf && ticks.size && !document.hidden) raf = requestAnimationFrame(loop); }
globalThis.document?.addEventListener('visibilitychange', kick);

// 차트 하나를 루프에 붙인다. el이 화면 밖이면 그 프레임을 건너뛴다.
export function onFrame(el, fn) {
  let visible = true;
  if (globalThis.IntersectionObserver) new IntersectionObserver(([e]) => { visible = e.isIntersecting; if (visible) kick(); }).observe(el);
  const tick = (now) => { if (visible) fn(now); };
  ticks.add(tick);
  kick();
  return () => ticks.delete(tick);
}

// 0→1 진행도. start()로 다시 시작, value(now)로 이징된 값. 모션 줄이기면 즉시 1.
export function progress(dur = DUR) {
  let t0 = -Infinity;
  return {
    start(now = performance.now()) { t0 = now; },
    value(now) { return reducedMotion() ? 1 : easeOutCubic(Math.min(1, Math.max(0, (now - t0) / dur))); },
    active(now) { return !reducedMotion() && now - t0 < dur; },
  };
}

// 시뮬 시각 보간: 최근 두 표본 사이를 선형 보간(한 표본 지연)해 앞질러 갔다가 되돌아가지 않는다.
export const simClock = {
  a: { t: 0, w: 0 }, b: { t: 0, w: 0 },
  sync(t, wall = performance.now()) {
    if (!Number.isFinite(t)) return;
    if (t < this.b.t) { this.a = { t, w: wall }; this.b = { t, w: wall }; return; } // 되감기
    this.a = { t: this.now(wall), w: wall };
    this.b = { t, w: wall + 250 };
  },
  now(wall = performance.now()) {
    if (reducedMotion()) return this.b.t;
    const span = this.b.w - this.a.w;
    const p = span > 0 ? Math.min(1, Math.max(0, (wall - this.a.w) / span)) : 1;
    return lerp(this.a.t, this.b.t, p);
  },
};
