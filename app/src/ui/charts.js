// 직접 그리는 SVG 차트 4종 + 스파크라인. 요소는 한 번 만들고, 4Hz 데이터 사이를 rAF로 보간한다.
// 경로 문자열은 값 트윈 중(약 500ms)에만 다시 만들고, 흐름(스크롤)은 transform 한 속성만 바꾼다.
import { s, h, setAttr, setText, clock, num, tip, countTo } from './dom.js';
import { onFrame, progress, lerp, simClock } from './anim.js';

const VW = 300, VH = 140;
let uid = 0;

function toSvg(svg, evt) {
  const p = svg.createSVGPoint();
  p.x = evt.clientX; p.y = evt.clientY;
  return p.matrixTransform(svg.getScreenCTM().inverse());
}
const niceMax = (v) => {
  if (!(v > 0)) return 1;
  const m = 10 ** Math.floor(Math.log10(v)), r = v / m;
  return (r <= 1 ? 1 : r <= 2 ? 2 : r <= 5 ? 5 : 10) * m;
};

function frame(host, title, caption) {
  const svg = s('svg', { class: 'chart-svg', viewBox: `0 0 ${VW} ${VH}`, role: 'img', 'aria-label': title });
  const legend = h('div', { class: 'chart-legend' });
  host.append(h('div', { class: 'chart-head' }, h('h3', { text: title }), h('span', { class: 'muted', text: caption })), svg, legend);
  svg.addEventListener('pointerleave', () => tip.hide());
  return { svg, legend };
}
const legendItems = (el, items) => el.append(...items.map(([, label, color]) => h('span', { class: 'lg-item' }, h('i', { class: 'lg-sw', style: `background:${color}` }), label)));

// 시간축 스트림: 점마다 이전 표시값→새 값으로 보간. 새 점은 직전 마지막 값에서 자라난다.
function stream(nKeys) {
  let pts = [], sig = '';
  const prog = progress();
  const valuesAt = (pt, p) => pt.to.map((v, k) => lerp(pt.from[k], v, p));
  return {
    get pts() { return pts; },
    get refT() { return pts.length ? pts[pts.length - 1].t : 0; },
    prog,
    // times: number[], cols: number[][] (키별 배열). 바뀌었으면 true
    set(times, cols, now) {
      const n = times?.length ?? 0;
      const last = n ? cols.map((c) => Number(c?.[n - 1]) || 0) : [];
      const nsig = `${n}:${times?.[0]}:${times?.[n - 1]}:${last.join(',')}`;
      if (nsig === sig) return false;
      sig = nsig;
      const p = prog.value(now);
      const cur = new Map(pts.map((pt) => [pt.t, valuesAt(pt, p)]));
      const tail = pts.length ? valuesAt(pts[pts.length - 1], p) : null;
      pts = Array.from({ length: n }, (_, i) => {
        const to = Array.from({ length: nKeys }, (_, k) => Number(cols[k]?.[i]) || 0);
        return { t: times[i], from: cur.get(times[i]) ?? tail ?? to, to };
      });
      prog.start(now);
      return true;
    },
    at(p) { return pts.map((pt) => ({ t: pt.t, v: valuesAt(pt, p) })); },
  };
}

// 스파크라인(KPI): 시간 기준으로 왼쪽으로 흐르고, 첫 등장 때 선이 그려진다.
export function sparkline(win = 1800) {
  const area = s('path', { class: 'spark-area' });
  const line = s('path', { class: 'spark-line', 'vector-effect': 'non-scaling-stroke', pathLength: 1 });
  const g = s('g', {}, area, line);
  const el = s('svg', { class: 'spark', viewBox: '0 0 100 28', preserveAspectRatio: 'none', 'aria-hidden': 'true' }, g);
  const st = stream(1);
  let lo0 = 0, hi0 = 1, lo1 = 0, hi1 = 1, drawn = false, dirty = false, lastShift = NaN;
  onFrame(el, (now) => {
    if (!st.pts.length) return;
    const p = st.prog.value(now);
    if (dirty || st.prog.active(now)) {
      dirty = st.prog.active(now);
      const lo = lerp(lo0, lo1, p), span = lerp(hi0, hi1, p) - lo || 1, ref = st.refT;
      const xy = st.at(p).map(({ t, v }) => `${(100 - (ref - t) / win * 100).toFixed(2)},${(26 - (v[0] - lo) / span * 24).toFixed(2)}`);
      const d = `M${xy.join('L')}`;
      line.setAttribute('d', d);
      area.setAttribute('d', `${d}L100,28L${xy[0].split(',')[0]},28Z`);
      if (!drawn) { drawn = true; requestAnimationFrame(() => el.classList.add('drawn')); }
    }
    const shift = ((simClock.now() - st.refT) / win * 100);
    if (!(Math.abs(shift - lastShift) <= 0.02)) { lastShift = shift; g.setAttribute('transform', `translate(${(-shift).toFixed(2)} 0)`); }
  });
  return {
    el,
    set(times, vals) {
      const ok = (times ?? []).map((t, i) => [t, vals?.[i]]).filter(([t, v]) => Number.isFinite(t) && Number.isFinite(v));
      const cut = (ok.at(-1)?.[0] ?? 0) - win * 1.1;
      const w = ok.filter(([t]) => t >= cut);
      if (w.length < 2) return;
      const now = performance.now();
      const pPrev = st.prog.value(now);
      const lo = Math.min(...w.map((x) => x[1])), hi = Math.max(...w.map((x) => x[1]));
      if (st.set(w.map((x) => x[0]), [w.map((x) => x[1])], now)) {
        lo0 = lerp(lo0, lo1, pPrev); hi0 = lerp(hi0, hi1, pPrev);
        if (!drawn) { lo0 = lo; hi0 = hi; }
        lo1 = lo; hi1 = hi; dirty = true;
      }
    },
  };
}

// 1. 구역별 처리량 누적 영역 — 최근 30분 창이 시간에 맞춰 왼쪽으로 흐른다
export function stackedArea(host) {
  const KEYS = [['inbound', '입고', 'var(--series-3)'], ['picking', '피킹', 'var(--series-2)'], ['outbound', '출고', 'var(--series-1)']];
  const WIN = 1800;
  const { svg, legend } = frame(host, '구역별 처리량', '누적 · 최근 30분');
  legendItems(legend, KEYS);
  const m = { l: 30, r: 8, t: 10, b: 20 }, w = VW - m.l - m.r, ih = VH - m.t - m.b;
  const grid = [0, 0.5, 1].map((f) => {
    const y = m.t + ih * (1 - f);
    const label = s('text', { class: 'axis', x: m.l - 4, y: y + 3, 'text-anchor': 'end' });
    svg.append(s('line', { class: 'grid', x1: m.l, x2: VW - m.r, y1: y, y2: y }), label);
    return label;
  });
  const id = `clip-area-${++uid}`;
  const clipRect = s('rect', { x: m.l, y: 0, width: 0, height: VH });
  svg.append(s('defs', {}, s('clipPath', { id }, clipRect)));
  const inner = s('g');
  const areas = KEYS.map(([, , c]) => { const p = s('path', { class: 'area', fill: c }); inner.append(p); return p; });
  const topLine = s('path', { class: 'area-top' });
  inner.append(topLine);
  svg.append(s('g', { 'clip-path': `url(#${id})` }, inner));
  const x0 = s('text', { class: 'axis', x: m.l, y: VH - 6 }), x1 = s('text', { class: 'axis', x: VW - m.r, y: VH - 6, 'text-anchor': 'end' });
  svg.append(x0, x1,
    s('text', { class: 'axis axis-title', x: 2, y: 8, text: '건' }),
    s('text', { class: 'axis axis-title', x: VW / 2, y: VH - 6, 'text-anchor': 'middle', text: '시각' }));
  const guide = s('line', { class: 'guide', y1: m.t, y2: m.t + ih, visibility: 'hidden' });
  const hit = s('rect', { x: m.l, y: m.t, width: w, height: ih, fill: 'transparent' });
  svg.append(guide, hit);

  const st = stream(KEYS.length);
  const entry = progress(700);
  let max0 = 1, max1 = 1, dirty = false, started = false, shift = 0, lastShift = NaN;
  const X = (t, ref) => m.l + w - (ref - t) / WIN * w;

  onFrame(svg, (now) => {
    if (!st.pts.length) return;
    if (started && entry.active(now) || dirty) setAttr(clipRect, 'width', (w * entry.value(now)).toFixed(1));
    if (dirty || st.prog.active(now)) {
      dirty = st.prog.active(now) || entry.active(now);
      const p = st.prog.value(now), max = lerp(max0, max1, p), ref = st.refT;
      const pts = st.at(p);
      const Y = (v) => (m.t + ih * (1 - v / max)).toFixed(1);
      const xs = pts.map((pt) => X(pt.t, ref).toFixed(1));
      const tops = new Array(pts.length).fill(0);
      KEYS.forEach((_, j) => {
        let up = '', down = '';
        for (let i = 0; i < pts.length; i++) {
          const lo = tops[i]; tops[i] += pts[i].v[j];
          up += `${i ? 'L' : 'M'}${xs[i]},${Y(tops[i])}`;
          down = `L${xs[i]},${Y(lo)}${down}`;
        }
        areas[j].setAttribute('d', `${up}${down}Z`);
        if (j === KEYS.length - 1) topLine.setAttribute('d', up);
      });
    }
    shift = (simClock.now() - st.refT) / WIN * w;
    if (!(Math.abs(shift - lastShift) <= 0.02)) { lastShift = shift; inner.setAttribute('transform', `translate(${(-shift).toFixed(2)} 0)`); }
  });

  hit.addEventListener('pointermove', (e) => {
    const pts = st.pts;
    if (pts.length < 1) return;
    const p = toSvg(svg, e), ref = st.refT;
    const tH = ref - (m.l + w - (p.x + shift)) / w * WIN;
    let i = 0;
    for (let j = 1; j < pts.length; j++) if (Math.abs(pts[j].t - tH) < Math.abs(pts[i].t - tH)) i = j;
    const x = X(pts[i].t, ref) - shift;
    setAttr(guide, 'x1', x); setAttr(guide, 'x2', x); guide.setAttribute('visibility', 'visible');
    const v = pts[i].to;
    tip.show(e, clock(pts[i].t), [...KEYS.map(([, label, c], k) => [label, `${num(v[k])}건`, c]), ['합계', `${num(v.reduce((a, b) => a + b, 0))}건`]]);
  });
  hit.addEventListener('pointerleave', () => guide.setAttribute('visibility', 'hidden'));

  return {
    update(series) {
      const tNow = simClock.now();
      setText(x0, clock(Math.max(0, tNow - WIN), false)); setText(x1, clock(tNow, false));
      const n = series?.t?.length ?? 0;
      if (n < 2) return;
      // 창 밖(조금 여유) 점은 버린다
      let i0 = 0;
      while (i0 < n - 2 && series.t[i0] < series.t[n - 1] - WIN * 1.15) i0++;
      const times = series.t.slice(i0), cols = KEYS.map(([k]) => (series[k] ?? []).slice(i0));
      const now = performance.now(), pPrev = st.prog.value(now);
      if (!st.set(times, cols, now)) return;
      let top = 0;
      for (let i = 0; i < times.length; i++) top = Math.max(top, cols.reduce((a, c) => a + (Number(c[i]) || 0), 0));
      const target = niceMax(top);
      max0 = started ? lerp(max0, max1, pPrev) : target; max1 = target;
      grid.forEach((g, j) => setText(g, num(target * [0, 0.5, 1][j])));
      if (!started) { started = true; entry.start(now); }
      dirty = true;
    },
  };
}

// 2. 장비 유형별 가동 묶음 막대 — 높이 보간, 첫 등장은 아래에서 위로
export function groupedBars(host) {
  const GROUPS = [['forklift', '지게차'], ['agf', '무인지게차'], ['amr', 'AMR'], ['worker', '작업자']];
  const SER = [['work', '작업 중', 'var(--series-1)'], ['idle', '대기', 'var(--series-3)'], ['stop', '충전·고장', 'var(--series-2)']];
  const CLASS = { moving: 'work', loading: 'work', unloading: 'work', idle: 'idle', waiting: 'idle', charging: 'stop', fault: 'stop' };
  const { svg, legend } = frame(host, '장비 유형별 가동', '대수');
  legendItems(legend, SER);
  const m = { l: 24, r: 6, t: 10, b: 20 }, w = VW - m.l - m.r, ih = VH - m.t - m.b, gw = w / GROUPS.length, bw = gw * 0.2;
  const yLabels = [0, 0.5, 1].map((f) => {
    const y = m.t + ih * (1 - f);
    const t = s('text', { class: 'axis', x: m.l - 4, y: y + 3, 'text-anchor': 'end' });
    svg.append(s('line', { class: 'grid', x1: m.l, x2: VW - m.r, y1: y, y2: y }), t);
    return t;
  });
  svg.append(s('text', { class: 'axis axis-title', x: 2, y: 8, text: '대' }));
  let counts = null, sig = '';
  const bars = GROUPS.map(([g, label], gi) => {
    const gx = m.l + gi * gw;
    svg.append(s('text', { class: 'axis', x: gx + gw / 2, y: VH - 6, 'text-anchor': 'middle', text: label }));
    const rects = SER.map(([, , c], si) => { const r = s('rect', { class: 'bar', x: gx + gw * 0.2 + si * bw, width: bw - 2, fill: c, rx: 1.5, y: m.t + ih, height: 0 }); svg.append(r); return r; });
    const hit = s('rect', { x: gx, y: m.t, width: gw, height: ih, fill: 'transparent' });
    hit.addEventListener('pointermove', (e) => counts && tip.show(e, label, SER.map(([k, l, c]) => [l, `${counts[g][k]}대`, c])));
    svg.append(hit);
    return rects;
  });
  const n = GROUPS.length * SER.length;
  let from = new Array(n).fill(0), to = new Array(n).fill(0), cur = new Array(n).fill(0);
  const prog = progress(550);
  let dirty = false;
  onFrame(svg, (now) => {
    if (!dirty && !prog.active(now)) return;
    dirty = false;
    const p = prog.value(now);
    for (let i = 0; i < n; i++) {
      cur[i] = lerp(from[i], to[i], p);
      const r = bars[Math.floor(i / SER.length)][i % SER.length], hh = cur[i] * ih;
      r.setAttribute('y', (m.t + ih - hh).toFixed(1)); r.setAttribute('height', hh.toFixed(1));
    }
  });
  return {
    update(entities = []) {
      counts = Object.fromEntries(GROUPS.map(([g]) => [g, { work: 0, idle: 0, stop: 0 }]));
      for (const e of entities) if (counts[e.type]) counts[e.type][CLASS[e.status] ?? 'idle']++;
      const flat = GROUPS.flatMap(([g]) => SER.map(([k]) => counts[g][k]));
      if (flat.join() === sig) return;
      sig = flat.join();
      const max = niceMax(Math.max(1, ...flat));
      yLabels.forEach((t, j) => setText(t, num(max * [0, 0.5, 1][j], max < 4 ? 1 : 0)));
      // 높이는 축 최대값 대비 비율로 보간(축이 바뀌어도 연속)
      from = cur.slice(); to = flat.map((v) => v / max);
      prog.start(); dirty = true;
    },
  };
}

// 3. 상태 구성 도넛 (5조각) — 원 둘레 대시로 그려 조각 각도를 경로 재생성 없이 보간
export function donut(host) {
  // 장비(지게차·무인지게차·AMR)만. 유휴(idle)와 교통 정체 대기(waiting)를 나눠 혼잡이 보이게 한다
  const SL = [['work', '작업 중', 'var(--series-1)', ['moving', 'loading', 'unloading']], ['idle', '유휴', 'var(--series-4)', ['idle']],
    ['wait', '교통 대기', 'var(--series-2)', ['waiting']], ['charging', '충전', 'var(--series-3)', ['charging']], ['fault', '고장', 'var(--danger)', ['fault']]];
  const { svg, legend } = frame(host, '장비 상태 구성', '작업자 제외 · 대수');
  legendItems(legend, SL);
  const cx = VW / 2, cy = VH / 2, R = 46;
  svg.append(s('circle', { class: 'donut-track', cx, cy, r: R }));
  const arcs = SL.map(([, , c]) => {
    const a = s('circle', { class: 'slice', cx, cy, r: R, stroke: c, pathLength: 100, 'stroke-dasharray': '0 100', transform: `rotate(-90 ${cx} ${cy})` });
    svg.append(a); return a;
  });
  const total = s('text', { class: 'donut-total mono', x: cx, y: cy + 4, 'text-anchor': 'middle' });
  svg.append(total, s('text', { class: 'axis', x: cx, y: cy + 17, 'text-anchor': 'middle', text: '전체(대)' }));
  let vals = [], sum = 0, sig = '';
  arcs.forEach((p, i) => p.addEventListener('pointermove', (e) =>
    tip.show(e, '장비 상태', SL.map(([, l, c], j) => [j === i ? `▶ ${l}` : l, `${vals[j] ?? 0}대 (${sum ? Math.round((vals[j] ?? 0) / sum * 100) : 0}%)`, c]))));
  let from = new Array(SL.length).fill(0), to = from.slice(), cur = from.slice();
  const prog = progress(600);
  let dirty = false;
  const GAP = 0.6; // 조각 사이 틈(둘레 %)
  onFrame(svg, (now) => {
    if (!dirty && !prog.active(now)) return;
    dirty = false;
    const p = prog.value(now);
    let start = 0;
    cur.forEach((_, i) => {
      cur[i] = lerp(from[i], to[i], p);
      const len = Math.max(0, cur[i] - (cur[i] > GAP * 2 ? GAP : 0));
      arcs[i].setAttribute('stroke-dasharray', `${len.toFixed(2)} ${(100 - len).toFixed(2)}`);
      arcs[i].setAttribute('stroke-dashoffset', (-start).toFixed(2));
      start += cur[i];
    });
  });
  return {
    update(_sc, entities = []) {
      const src = {};
      for (const e of entities) if (e.type !== 'worker' && e.type !== 'truck') src[e.status] = (src[e.status] ?? 0) + 1;
      vals = SL.map(([, , , ks]) => ks.reduce((a, k) => a + (Number(src[k]) || 0), 0));
      sum = vals.reduce((a, b) => a + b, 0);
      countTo(total, sum, (x) => num(x));
      if (vals.join() === sig) return;
      sig = vals.join();
      from = cur.slice(); to = vals.map((v) => (sum ? v / sum * 100 : 0));
      prog.start(); dirty = true;
    },
  };
}

// 4. 공정×시간 히트맵: 공정 그룹 행 × 최근 12개 5분 구간 열 (sim kpi.zoneBins)
// 새 구간이 생기면 열 전체가 왼쪽으로 밀리고 새 열이 오른쪽에서 들어온다.
export function heatmap(host) {
  const COLS = 12;
  const { svg, legend } = frame(host, '구역×시간 처리 건수', '최근 1시간 · 5분 단위');
  legend.append(h('span', { class: 'lg-item' }, '적음'), h('i', { class: 'heat-scale', 'aria-hidden': 'true' }), h('span', { class: 'lg-item' }, '많음'));
  const m = { l: 52, r: 4, t: 4, b: 16 }, w = VW - m.l - m.r, ih = VH - m.t - m.b, cw = w / COLS;
  const id = `clip-heat-${++uid}`;
  svg.append(s('defs', {}, s('clipPath', { id }, s('rect', { x: m.l, y: 0, width: w, height: VH }))));
  const labels = s('g'), g = s('g'), xg = s('g');
  svg.append(labels, s('g', { 'clip-path': `url(#${id})` }, g), xg);
  const xl = [0, 6, 11].map((c) => { const t = s('text', { class: 'axis', x: m.l + (c + 0.5) * cw, y: VH - 4, 'text-anchor': 'middle' }); xg.append(t); return [c, t]; });
  let cells = [], groups = [], cols = [], rowsN = -1, lastT0 = null;
  let from = [], to = [], cur = [];
  const prog = progress(550);
  let slide = 0, dirty = false;
  const hhmm = (t) => { const s0 = 6 * 3600 + Math.floor(t); return `${String(Math.floor(s0 / 3600) % 24).padStart(2, '0')}:${String(Math.floor(s0 / 60) % 60).padStart(2, '0')}`; };
  svg.addEventListener('pointermove', (e) => {
    const c = e.target.dataset;
    if (c?.r == null) { tip.hide(); return; }
    const col = cols[c.c];
    if (!col) { tip.show(e, groups[c.r], [['구간', '데이터 없음']]); return; }
    tip.show(e, groups[c.r], [['구간', `${hhmm(col.t0)}~${hhmm(col.t0 + 300)}`], ['처리 건수', `${num(col.counts[c.r] ?? 0)}건`]]);
  });
  onFrame(svg, (now) => {
    if (!dirty && !prog.active(now)) return;
    dirty = false;
    const p = prog.value(now);
    g.setAttribute('transform', `translate(${(slide * (1 - p)).toFixed(2)} 0)`);
    for (let i = 0; i < cur.length; i++) {
      cur[i] = lerp(from[i], to[i], p);
      cells[i].setAttribute('fill-opacity', cur[i].toFixed(3));
    }
  });
  return {
    update(zb) {
      if (!zb?.groups) return;
      groups = zb.groups;
      // 오른쪽 끝이 가장 최근 구간
      const bins = zb.bins.slice(-COLS);
      cols = Array.from({ length: COLS }, (_, i) => bins[i - (COLS - bins.length)] ?? null);
      const n = groups.length;
      if (n !== rowsN) {
        rowsN = n; g.replaceChildren(); labels.replaceChildren(); cells = [];
        const rh = ih / n;
        for (let r = 0; r < n; r++) {
          labels.append(s('text', { class: 'axis', x: m.l - 4, y: m.t + (r + 0.5) * rh + 3, 'text-anchor': 'end', text: groups[r] }));
          for (let c = 0; c < COLS; c++) {
            const rect = s('rect', { class: 'cell', x: m.l + c * cw + 0.5, y: m.t + r * rh + 0.5, width: cw - 1, height: Math.max(1, rh - 1), 'data-r': r, 'data-c': c, 'fill-opacity': 0 });
            g.append(rect); cells.push(rect);
          }
        }
        cur = new Array(cells.length).fill(0); lastT0 = null;
      }
      for (const [c, t] of xl) setText(t, cols[c] ? hhmm(cols[c].t0) : '');
      let max = 1;
      for (const col of cols) if (col) for (const v of col.counts) if (v > max) max = v;
      const target = cells.map((_, i) => { const v = cols[i % COLS]?.counts[Math.floor(i / COLS)] ?? 0; return v ? 0.15 + 0.85 * v / max : 0.04; });
      const t0 = cols[COLS - 1]?.t0 ?? null;
      const k = lastT0 != null && t0 != null ? Math.round((t0 - lastT0) / 300) : 0;
      if (target.join() === to.join() && k === 0) return;
      // k칸 밀림: 기존 표시값을 왼쪽으로 옮기고 새 열은 0에서 시작
      let base = cur.slice();
      slide = 0;
      if (k > 0 && k < COLS) {
        base = cur.map((_, i) => { const c = i % COLS; return c + k < COLS ? cur[i + k] : 0; });
        slide = k * cw;
      }
      lastT0 = t0;
      from = base; to = target;
      prog.start(); dirty = true;
    },
  };
}
