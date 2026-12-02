// DOM 헬퍼·라벨·포맷. 모든 DOM 접근은 함수 안에서만 한다(모듈 로드 시 DOM 불필요).
import { icons } from './icons.js';

const NS = 'http://www.w3.org/2000/svg';

function setProps(el, props) {
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v == null || v === false) continue;
    if (k === 'text') el.textContent = v;
    else if (k === 'html') el.innerHTML = v; // 아이콘 같은 고정 문자열 전용
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : v);
  }
}

export function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  setProps(el, props);
  el.append(...kids.flat().filter((k) => k != null));
  return el;
}

export function s(tag, props, ...kids) {
  const el = document.createElementNS(NS, tag);
  setProps(el, props);
  el.append(...kids.flat().filter((k) => k != null));
  return el;
}

export const icon = (name, cls = '') => h('span', { class: `icon ${cls}`, html: icons[name] ?? '' });

export function setText(el, v) {
  const t = String(v ?? '');
  if (el.textContent !== t) el.textContent = t;
}
export function setAttr(el, k, v) {
  const t = String(v);
  if (el.getAttribute(k) !== t) el.setAttribute(k, t);
}

export const reducedMotion = () => globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

// 숫자 변화 시 짧은 카운트업
export function countTo(el, to, fmt) {
  if (!Number.isFinite(to)) { setText(el, '–'); el._v = undefined; return; }
  if (el._target === to) return;
  const from = el._v;
  el._target = to;
  cancelAnimationFrame(el._raf);
  if (from === undefined || reducedMotion()) { el._v = to; setText(el, fmt(to)); return; }
  const t0 = performance.now();
  const stepFn = (now) => {
    const p = Math.min(1, (now - t0) / 500);
    el._v = from + (to - from) * (1 - (1 - p) ** 3);
    setText(el, fmt(el._v));
    if (p < 1) el._raf = requestAnimationFrame(stepFn);
  };
  el._raf = requestAnimationFrame(stepFn);
}

const pad = (n) => String(n).padStart(2, '0');
export function clock(t, withSec = true) {
  const sec = Math.floor(6 * 3600 + (Number(t) || 0));
  const hh = Math.floor(sec / 3600) % 24, mm = Math.floor(sec / 60) % 60, ss = sec % 60;
  return withSec ? `${pad(hh)}:${pad(mm)}:${pad(ss)}` : `${pad(hh)}:${pad(mm)}`;
}

export const num = (v, d = 0) => (Number.isFinite(v) ? v.toLocaleString('ko-KR', { minimumFractionDigits: d, maximumFractionDigits: d }) : '–');
export const pct = (v) => (Number.isFinite(v) ? (v <= 1.0001 ? v * 100 : v) : NaN); // 0..1 또는 0..100 둘 다 허용

// 공용 툴팁: 값을 한 번에 보여준다. 데이터는 textContent로만 넣는다.
let tipEl;
export const tip = {
  show(evt, title, lines) {
    if (!tipEl) { tipEl = h('div', { class: 'tooltip', role: 'tooltip' }); document.body.append(tipEl); }
    tipEl.replaceChildren(h('strong', { text: title }), ...lines.map(([k, v, color]) =>
      h('div', { class: 'tip-row' }, color ? h('i', { class: 'tip-swatch', style: `background:${color}` }) : null, h('span', { text: k }), h('b', { class: 'mono', text: v }))));
    tipEl.hidden = false;
    const r = tipEl.getBoundingClientRect();
    const x = Math.min(evt.clientX + 14, innerWidth - r.width - 8);
    const y = evt.clientY - r.height - 12 < 8 ? evt.clientY + 16 : evt.clientY - r.height - 12;
    tipEl.style.transform = `translate(${x}px, ${y}px)`;
  },
  hide() { if (tipEl) tipEl.hidden = true; },
};

export const TYPE_LABEL = { forklift: '지게차', agf: '무인지게차', amr: 'AMR', worker: '작업자', truck: '트럭' };
export const TYPE_COLOR = { forklift: 'var(--c-forklift)', agf: 'var(--c-agf)', amr: 'var(--c-amr)', worker: 'var(--c-worker)', truck: 'var(--c-truck)' };
export const STATUS = {
  idle: { label: '대기', tone: 'muted' },
  moving: { label: '이동 중', tone: 'ok' },
  loading: { label: '적재 중', tone: 'info' },
  unloading: { label: '하역 중', tone: 'info' },
  charging: { label: '충전 중', tone: 'info' },
  waiting: { label: '정지 대기', tone: 'warn' },
  fault: { label: '고장', tone: 'danger' },
};
export const LEVEL = {
  info: { label: '정보', icon: 'alertInfo' },
  warn: { label: '주의', icon: 'alertWarn' },
  danger: { label: '위험', icon: 'alertDanger' },
};
export const ALERT_TYPE = { proximity: '근접', overspeed: '과속', nogo: '금지구역', ttc: '충돌 예측', impact: '충격', battery: '배터리', deadlock: '교착', inventory: '재고 불일치' };
export const REC_STATUS = { pending: '대기', approved: '승인됨', rejected: '거절됨', expired: '만료' };
