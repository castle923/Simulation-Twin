import { h, s, icon, setText, setAttr, clock } from './dom.js';
import { stackedArea, groupedBars, donut, heatmap } from './charts.js';

const SPEEDS = [0, 1, 2, 5, 10];
const BINS = 60;

function createScrubber(ctx) {
  const { bus, sim } = ctx;
  const hist = s('svg', { class: 'hist', viewBox: `0 0 ${BINS} 20`, preserveAspectRatio: 'none', 'aria-hidden': 'true' });
  const bars = Array.from({ length: BINS }, (_, i) => {
    const all = s('rect', { class: 'hb', x: i + 0.1, width: 0.8, y: 20, height: 0 });
    const al = s('rect', { class: 'hb-alert', x: i + 0.1, width: 0.8, y: 20, height: 0 });
    hist.append(all, al);
    return [all, al];
  });
  const range = h('input', { type: 'range', class: 'scrub-range', min: 0, max: 1, step: 1, value: 1, 'aria-label': '재생 시각' });
  const bubble = h('output', { class: 'bubble mono', hidden: true });
  const startL = h('span', { class: 'mono muted' }), endL = h('span', { class: 'mono muted' });
  const liveBtn = h('button', { type: 'button', class: 'btn btn-sm', onclick: () => { ctx.live = true; bus.emit('timeMode', { live: true }); } }, icon('live'), '실시간으로');
  let dragging = false;

  const showBubble = () => {
    const min = +range.min, max = +range.max, v = +range.value;
    bubble.hidden = false;
    setText(bubble, clock(v));
    bubble.style.left = `${max > min ? (v - min) / (max - min) * 100 : 100}%`;
  };
  range.addEventListener('pointerdown', () => { dragging = true; });
  range.addEventListener('input', () => { dragging = true; showBubble(); });
  range.addEventListener('change', () => {
    dragging = false; bubble.hidden = true;
    ctx.live = false;
    bus.emit('timeMode', { live: false, t: +range.value });
  });
  range.addEventListener('blur', () => { dragging = false; bubble.hidden = true; });

  const el = h('div', { class: 'scrubber' },
    h('div', { class: 'scrub-head' }, h('span', { class: 'ctl-title', text: '재생' }), startL, h('span', { class: 'grow' }), endL, liveBtn),
    h('div', { class: 'scrub-track' }, hist, range, bubble));

  return {
    el,
    update(state) {
      const times = sim?.history?.times ?? [];
      const t0 = times[0] ?? 0, t1 = Math.max(times[times.length - 1] ?? 0, ctx.live ? state.t ?? 0 : 0);
      range.disabled = !(t1 > t0);
      liveBtn.disabled = ctx.live;
      setText(startL, clock(t0)); setText(endL, clock(t1));
      if (!dragging) {
        setAttr(range, 'min', Math.floor(t0)); setAttr(range, 'max', Math.ceil(t1));
        range.value = ctx.live ? Math.ceil(t1) : Math.round(state.t ?? t1);
      }
      setAttr(range, 'aria-valuetext', clock(+range.value));
      // 이벤트 히스토그램
      const all = new Array(BINS).fill(0), alert = new Array(BINS).fill(0), span = t1 - t0;
      if (span > 0) for (const ev of state.events ?? []) {
        if (ev.t < t0 || ev.t > t1) continue;
        const b = Math.min(BINS - 1, Math.floor((ev.t - t0) / span * BINS));
        all[b]++; if (ev.kind === 'alert') alert[b]++;
      }
      const max = Math.max(1, ...all);
      bars.forEach(([a, al], i) => {
        const ha = all[i] / max * 19, hl = alert[i] / max * 19;
        setAttr(a, 'y', (20 - ha).toFixed(2)); setAttr(a, 'height', ha.toFixed(2));
        setAttr(al, 'y', (20 - hl).toFixed(2)); setAttr(al, 'height', hl.toFixed(2));
      });
    },
  };
}

function createSpeed(ctx) {
  const { bus } = ctx;
  let idx = 1, lastPlaying = 1;
  const label = (i) => (SPEEDS[i] === 0 ? '일시정지' : `${SPEEDS[i]}×`);
  const range = h('input', { type: 'range', class: 'speed-range', min: 0, max: SPEEDS.length - 1, step: 1, value: idx, 'aria-label': '재생 배속', list: 'speed-ticks' });
  const bubble = h('output', { class: 'bubble mono' });
  const playBtn = h('button', { type: 'button', class: 'icon-btn play-btn', 'aria-label': '일시정지', onclick: () => set(idx === 0 ? lastPlaying : 0) });
  const ticks = h('div', { class: 'ticks', 'aria-hidden': 'true' }, SPEEDS.map((_, i) => h('span', { text: i === 0 ? '정지' : `${SPEEDS[i]}×` })));
  const datalist = h('datalist', { id: 'speed-ticks' }, SPEEDS.map((_, i) => h('option', { value: i })));
  function set(i) {
    idx = i; if (i > 0) lastPlaying = i;
    range.value = i;
    setText(bubble, label(i));
    bubble.style.left = `${i / (SPEEDS.length - 1) * 100}%`;
    setAttr(range, 'aria-valuetext', label(i));
    playBtn.innerHTML = i === 0 ? icon('play').innerHTML : icon('pause').innerHTML;
    playBtn.setAttribute('aria-label', i === 0 ? '재생' : '일시정지');
    bus.emit('speed', { x: SPEEDS[i] });
  }
  range.addEventListener('input', () => set(+range.value));
  // main 기본값은 1×이므로 초기 표시만 맞추고 발행은 생략
  setText(bubble, label(idx)); bubble.style.left = `${idx / (SPEEDS.length - 1) * 100}%`;
  setAttr(range, 'aria-valuetext', label(idx)); playBtn.innerHTML = icon('pause').innerHTML;
  const el = h('div', { class: 'speed' },
    h('div', { class: 'scrub-head' }, h('span', { class: 'ctl-title', text: '배속' })),
    h('div', { class: 'speed-track' }, range, bubble, datalist, ticks));
  return { el, playBtn };
}

export function createBottom(el, ctx) {
  const speed = createSpeed(ctx), scrub = createScrubber(ctx);
  // 타임라인 머리에 재생/일시정지 버튼
  scrub.el.querySelector('.scrub-head').prepend(speed.playBtn);
  const hosts = Array.from({ length: 4 }, () => h('figure', { class: 'chart', tabindex: '-1' }));
  const area = stackedArea(hosts[0]), bars = groupedBars(hosts[1]), pie = donut(hosts[2]), heat = heatmap(hosts[3]);
  el.append(h('div', { class: 'controls' }, scrub.el, speed.el), h('div', { class: 'charts' }, hosts));
  return {
    update(state) {
      scrub.update(state);
      const k = state.kpi ?? {};
      area.update(k.series);
      bars.update(state.entities);
      pie.update(k.statusCounts, state.entities);
      heat.update(k.zoneBins);
    },
  };
}
