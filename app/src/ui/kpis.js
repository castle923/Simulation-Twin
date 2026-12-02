// 헤더 KPI 줄: 작은 라벨 위 큰 숫자, 증감 화살표, 흐르는 스파크라인.
import { h, setText, setAttr, countTo, num, pct } from './dom.js';
import { sparkline } from './charts.js';

const KPIS = [
  { key: 'uph', label: '시간당 처리량', unit: 'UPH', goodUp: true, d: 0, get: (k) => k.uph, series: (k) => k.series?.uph },
  { key: 'util', label: '장비 가동률', unit: '%', goodUp: true, d: 1, get: (k) => pct(k.utilization), series: (k) => k.series?.util?.map(pct) },
  // 계약상 시간 단위는 초 → 분으로 표시
  { key: 'lead', label: '평균 리드타임', unit: '분', goodUp: false, d: 1, get: (k) => (Number.isFinite(k.leadTimeAvg) ? k.leadTimeAvg / 60 : NaN) },
  { key: 'near', label: '근접 경보', unit: '건', goodUp: false, d: 0, hot: true, get: (k) => k.nearMiss },
];

export function createKpis(el) {
  // 시리즈가 없는 KPI는 30 sim초마다 직접 표본을 쌓는다
  const local = { lead: { t: [], v: [] }, near: { t: [], v: [] } };
  let lastSampleT = -Infinity;

  const cards = KPIS.map((def) => {
    const value = h('span', { class: 'kpi-value mono' }, '–');
    const delta = h('span', { class: 'kpi-delta mono' });
    const sp = sparkline();
    const card = h('div', { class: 'kpi', role: 'group', 'aria-label': def.label },
      h('span', { class: 'kpi-label', text: def.label }),
      h('div', { class: 'kpi-row' }, value, h('span', { class: 'kpi-unit', text: def.unit }), delta),
      sp.el);
    el.append(card);
    return { def, card, value, delta, sp };
  });

  return {
    update(state) {
      const k = state.kpi ?? {};
      const t = state.t ?? 0;
      if (t < lastSampleT) { for (const o of Object.values(local)) { o.t = []; o.v = []; } lastSampleT = -Infinity; } // 재생으로 되감김
      if (t - lastSampleT >= 30) {
        lastSampleT = t;
        for (const [key, idx] of [['lead', 2], ['near', 3]]) {
          local[key].t.push(t); local[key].v.push(KPIS[idx].get(k));
          if (local[key].t.length > 120) { local[key].t.shift(); local[key].v.shift(); }
        }
      }
      for (const c of cards) {
        const v = c.def.get(k);
        countTo(c.value, v, (x) => num(x, c.def.d));
        const times = c.def.series ? k.series?.t : local[c.def.key].t;
        const series = c.def.series ? c.def.series(k) : local[c.def.key].v;
        c.sp.set(times, series);
        if (c.def.hot) c.card.classList.toggle('hot', v > 0);
        const arr = (series ?? []).filter(Number.isFinite);
        if (arr.length >= 2) {
          const diff = arr[arr.length - 1] - arr[arr.length - 2];
          const dir = Math.abs(diff) < 1e-9 ? 'flat' : diff > 0 ? 'up' : 'down';
          const good = dir === 'flat' ? 'neutral' : (dir === 'up') === c.def.goodUp ? 'good' : 'bad';
          setAttr(c.delta, 'class', `kpi-delta mono ${good}`);
          setText(c.delta, `${dir === 'up' ? '▲' : dir === 'down' ? '▼' : '–'} ${num(Math.abs(diff), c.def.d)}`);
          setAttr(c.delta, 'aria-label', `이전 값 대비 ${dir === 'up' ? '증가' : dir === 'down' ? '감소' : '변화 없음'}`);
        } else setText(c.delta, '');
      }
    },
  };
}
