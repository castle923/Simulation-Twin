import { h, icon, setText, setAttr, clock, TYPE_LABEL, TYPE_COLOR } from './dom.js';
import { createKpis } from './kpis.js';
import { simClock } from './anim.js';
import { createLeft } from './left.js';
import { createRight } from './right.js';
import { createBottom } from './bottom.js';
import { createAnatomy } from './anatomy.js';

const ZOOM_LABEL = { site: '사이트', zone: '구역', object: '객체' };

const OVERLAYS = [
  { name: 'heatmap', label: '히트맵', on: false },
  { name: 'paths', label: '경로', on: false },
  { name: 'zones', label: '구역', on: true },
  { name: 'labels', label: '라벨', on: true },
];
const CAMERAS = [
  ['overview', '전체'], ['inbound', '입고'], ['racks', '랙'], ['amr', 'AMR'], ['outbound', '출고'], ['follow', '추적'],
];

// 화면 모드(관제/레이아웃 편집): 레일 아이콘과 헤더 세그먼트가 같은 상태를 공유한다
function createMode(bus) {
  const views = new Set();
  let on = false;
  return {
    get on() { return on; },
    bind(fn) { views.add(fn); fn(on); },
    set(next) {
      on = next;
      document.body.classList.toggle('edit-mode', on);
      views.forEach((fn) => fn(on));
      bus.emit('editMode', { on });
    },
  };
}

function createRail(el, ctx) {
  const { mode } = ctx;
  const btn = (ic, label, onclick) => h('button', { type: 'button', class: 'rail-btn', 'aria-label': label, title: label, onclick }, icon(ic));
  const watch = btn('monitor', '관제', () => mode.set(false));
  const edit = btn('move', '레이아웃 편집', () => mode.set(true));
  const charts = btn('chart', '분석 차트로 이동', () => document.querySelector('#bottom .chart')?.focus());
  const alerts = btn('bell', '경보로 이동', () => {
    const right = document.getElementById('right');
    if (matchMedia('(max-width: 1279px)').matches) {
      right.classList.add('open');
      document.querySelector('.drawer-toggle')?.setAttribute('aria-expanded', 'true');
    }
    right.querySelector('.alert-feed, .alerts-sec')?.closest('section')?.scrollIntoView({ block: 'start' });
  });
  mode.bind((on) => { watch.setAttribute('aria-pressed', String(!on)); edit.setAttribute('aria-pressed', String(on)); });
  el.append(h('div', { class: 'rail-logo' }, icon('logo', 'logo')), watch, edit, charts, alerts);
  return {};
}

function createTopbar(el, ctx) {
  const { bus, mode } = ctx;
  const clockEl = h('time', { class: 'mono', 'aria-label': '시뮬레이션 시각' }, '06:00:00');
  const pillText = h('span', { text: '시뮬레이션 실행 중' });
  const pill = h('span', { class: 'status-chip run' }, h('i', { class: 'pulse-dot', 'aria-hidden': 'true' }), pillText);
  // 무인지게차 ROS 2 연결 배지 (상태는 재생 중에도 실시간 sim 기준)
  const rosText = h('span', { text: 'ROS 미연결(내부 경로)' });
  const rosBadge = h('span', { class: 'badge tone-muted', title: '무인지게차 제어 방식', role: 'status' }, h('i', { class: 'dot', 'aria-hidden': 'true' }), rosText);
  const zoomText = h('b', { text: ZOOM_LABEL.site });
  const zoom = h('span', { class: 'zoom-level', title: '현재 확대 단계' }, '확대 ', zoomText);
  bus.on('zoomLevel', ({ level } = {}) => setText(zoomText, ZOOM_LABEL[level] ?? level ?? '–'));
  let speed = 1;
  bus.on('speed', ({ x }) => { speed = x; });

  const modeBtns = [['관제', false], ['레이아웃 편집', true]].map(([label, on]) =>
    h('button', { type: 'button', class: 'seg-btn', 'aria-pressed': String(!on), text: label, onclick: () => mode.set(on) }));
  mode.bind((on) => modeBtns.forEach((b, i) => b.setAttribute('aria-pressed', String((i === 1) === on))));
  const kpiBox = h('div', { class: 'kpis' });
  const kpis = createKpis(kpiBox);

  // SKU 검색
  const input = h('input', { type: 'search', class: 'search-input', placeholder: 'SKU 검색', 'aria-label': 'SKU 검색', autocomplete: 'off', spellcheck: 'false' });
  const result = h('div', { class: 'search-result', hidden: true, role: 'status' });
  let lastSku = '';
  const form = h('form', { class: 'search', role: 'search', onsubmit: (e) => {
    e.preventDefault();
    lastSku = input.value.trim();
    if (!lastSku) { result.hidden = true; bus.emit('highlight', null); return; }
    bus.emit('locate', { sku: lastSku });
  } }, icon('search', 'search-icon'), input, result);

  bus.on('highlight', (hl) => {
    if (!lastSku) return;
    result.hidden = false;
    const inv = findInventory(ctx.state, hl, lastSku);
    if (!hl || !inv) {
      result.replaceChildren(h('span', { class: 'muted', text: hl ? `${lastSku}: 위치 정보 확인 불가` : `${lastSku}: 찾을 수 없음` }));
      return;
    }
    const mismatch = Number.isFinite(inv.qty) && Number.isFinite(inv.systemQty) && inv.qty !== inv.systemQty;
    result.replaceChildren(
      h('div', { class: 'sr-head' }, h('b', { text: inv.sku ?? lastSku }), h('span', { class: 'muted', text: inv.name ?? '' }),
        mismatch ? h('span', { class: 'badge tone-danger' }, icon('alertWarn'), '재고 불일치') : h('span', { class: 'badge tone-ok', text: '일치' })),
      h('dl', { class: 'sr-grid' },
        h('dt', { text: '위치' }), h('dd', { class: 'mono', text: inv.loc ?? '–' }),
        h('dt', { text: '실물 수량' }), h('dd', { class: 'mono', text: inv.qty ?? '–' }),
        h('dt', { text: '시스템 수량' }), h('dd', { class: 'mono', text: inv.systemQty ?? '–' })),
      h('button', { type: 'button', class: 'link-btn', text: '닫기', onclick: () => { result.hidden = true; lastSku = ''; bus.emit('highlight', null); } }));
  });

  const drawerBtn = h('button', { type: 'button', class: 'icon-btn drawer-toggle', 'aria-label': '우측 패널 열기', 'aria-expanded': 'false', 'aria-controls': 'right',
    onclick: () => {
      const open = document.getElementById('right').classList.toggle('open');
      drawerBtn.setAttribute('aria-expanded', String(open));
    } }, icon('panel'));

  el.append(
    h('div', { class: 'title-block' },
      h('h1', { class: 'page-title', text: 'FC-01 관제' }),
      h('p', { class: 'page-sub' }, '가상 풀필먼트센터 · ', clockEl, ' · ', zoom)),
    kpiBox,
    h('div', { class: 'tb-right' },
      pill,
      rosBadge,
      h('div', { class: 'seg', role: 'group', 'aria-label': '화면 모드' }, ...modeBtns),
      form,
      drawerBtn),
  );

  bus.on('timeMode', (m) => { ctx.live = !!m.live; });
  return {
    update(state) {
      setText(clockEl, clock(state.t));
      kpis.update(state);
      const st = !ctx.live ? 'replay' : speed === 0 ? 'paused' : 'run';
      setAttr(pill, 'class', `status-chip ${st}`);
      setText(pillText, st === 'replay' ? '재생 중' : st === 'paused' ? '일시정지' : '시뮬레이션 실행 중');
      const ros = ctx.sim?.state?.ros ?? state.ros;
      const on = !!ros?.connected, trying = !on && (ros?.status === 'connecting' || ros?.status === 'waiting');
      setAttr(rosBadge, 'class', `badge ${on ? 'tone-ok' : trying ? 'tone-warn' : 'tone-muted'}`);
      setText(rosText, on ? 'ROS 연결됨' : 'ROS 미연결(내부 경로)');
      setAttr(rosBadge, 'title', on ? `무인지게차를 ROS 2 Nav2가 제어 (${ros.url ?? ''})` : `무인지게차는 내부 경로계획으로 주행${trying ? ' · 재연결 시도 중' : ''}`);
    },
  };
}

function findInventory(state, hl, sku) {
  const loc = hl?.loc;
  if (loc && typeof loc === 'object' && ('qty' in loc || 'sku' in loc)) return loc;
  const inv = state?.inventory ?? [];
  const key = typeof loc === 'object' ? loc?.loc ?? loc?.id : loc;
  return inv.find((i) => key != null && i.loc === key) ?? inv.find((i) => i.sku === sku) ?? null;
}

function createOverlay(el, ctx) {
  const btns = CAMERAS.map(([preset, label]) => h('button', { type: 'button', class: 'chip', 'aria-pressed': String(preset === 'overview'), text: label,
    onclick: () => select(preset) }));
  function select(preset) {
    btns.forEach((b, i) => b.setAttribute('aria-pressed', String(CAMERAS[i][0] === preset)));
    ctx.bus.emit('camera', { preset });
  }
  ctx.bus.on('camera', ({ preset }) => btns.forEach((b, i) => b.setAttribute('aria-pressed', String(CAMERAS[i][0] === preset))));

  const legend = h('div', { class: 'legend' },
    ...['forklift', 'agf', 'amr', 'worker'].map((t) => h('span', { class: 'lg-item' }, h('i', { class: 'lg-sw', style: `background:${TYPE_COLOR[t]}` }), TYPE_LABEL[t])),
    h('span', { class: 'lg-sep', 'aria-hidden': 'true' }),
    ...[['info', '정보', 'alertInfo'], ['warn', '주의', 'alertWarn'], ['danger', '위험', 'alertDanger']].map(([lv, label, ic]) =>
      h('span', { class: `lg-item lv-${lv}` }, icon(ic), label)));

  const chips = OVERLAYS.map((o) => {
    const b = h('button', { type: 'button', class: 'chip', 'aria-pressed': String(o.on), text: o.label, onclick: () => {
      o.on = !o.on; b.setAttribute('aria-pressed', String(o.on)); ctx.bus.emit('overlay', { name: o.name, on: o.on });
    } });
    return b;
  });
  // scene은 ui 다음에 만들어지므로 초기 오버레이 상태는 다음 틱에 알린다.
  setTimeout(() => OVERLAYS.forEach((o) => ctx.bus.emit('overlay', { name: o.name, on: o.on })), 0);

  el.append(
    h('div', { class: 'ov-col' },
      h('div', { class: 'float-bar', role: 'group', 'aria-label': '카메라 프리셋' }, icon('camera', 'muted'), ...btns),
      h('div', { class: 'float-bar', role: 'group', 'aria-label': '오버레이' }, icon('layers', 'muted'), ...chips)),
    legend,
    h('div', { class: 'edit-hint', text: '레이아웃 편집 중: 랙·구역을 끌어 옮기면 격자에 맞춰 놓입니다' }),
  );
  return {};
}

export function createUI(root, { sim, bus, SPECS = {} }) {
  const ctx = { sim, bus, SPECS: SPECS ?? {}, state: null, live: true, selectedId: null, zoom: { level: 'site' }, mode: createMode(bus) };
  const $ = (id) => root.querySelector(`#${id}`);
  bus.on('select', ({ id } = {}) => { ctx.selectedId = id ?? null; });

  const parts = [
    createAnatomy(root, ctx),
    createRail($('rail'), ctx),
    createTopbar($('topbar'), ctx),
    createLeft($('left'), ctx),
    createOverlay($('overlay'), ctx),
    createRight($('right'), ctx),
    createBottom($('bottom'), ctx),
  ];

  let last = -Infinity;
  return {
    update(state) {
      if (!state) return;
      ctx.state = state;
      const now = performance.now();
      if (now - last < 250) return; // 4 Hz 스로틀
      last = now;
      simClock.sync(state.t, now); // 차트 흐름용 시계(프레임 사이 보간)
      for (const p of parts) p.update?.(state);
    },
  };
}
