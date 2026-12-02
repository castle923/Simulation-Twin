// 좌측: 장비 목록 중심(KPI는 헤더로 옮김)
import { h, icon, setText, setAttr, TYPE_LABEL, TYPE_COLOR, STATUS } from './dom.js';

const FILTERS = [['all', '전체'], ['forklift', '지게차'], ['agf', '무인지게차'], ['amr', 'AMR'], ['worker', '작업자']];

export function createLeft(el, ctx) {
  const { bus } = ctx;
  let filter = 'all';
  const filterBtns = FILTERS.map(([key, label]) => h('button', { type: 'button', class: 'chip', 'aria-pressed': String(key === 'all'), text: label,
    onclick: () => { filter = key; filterBtns.forEach((b, i) => b.setAttribute('aria-pressed', String(FILTERS[i][0] === key))); applyFilter(); } }));
  const countEl = h('span', { class: 'count mono' });
  const list = h('ul', { class: 'equip-list', role: 'list' });
  const empty = h('p', { class: 'empty', text: '장비 데이터를 불러오는 중…' });
  const rows = new Map();

  el.append(
    h('section', { class: 'sec sec-fill' },
      h('h2', { class: 'panel-title' }, '장비 ', countEl),
      h('div', { class: 'chips filter', role: 'group', 'aria-label': '장비 유형 필터' }, filterBtns),
      empty, list),
  );

  function applyFilter() {
    let n = 0;
    for (const r of rows.values()) { r.li.hidden = !(filter === 'all' || r.type === filter); if (!r.li.hidden) n++; }
    setText(countEl, n);
  }

  function makeRow(e) {
    const ic = icon(e.type in TYPE_LABEL ? e.type : 'forklift', 'eicon');
    ic.style.color = TYPE_COLOR[e.type] ?? 'var(--text-2)';
    const name = h('span', { class: 'ename' });
    const task = h('span', { class: 'etask' });
    const badgeText = h('span');
    const badge = h('span', { class: 'badge' }, h('i', { class: 'dot', 'aria-hidden': 'true' }), badgeText);
    const battBar = h('i', { class: 'batt-bar' });
    const battTxt = h('span', { class: 'mono' });
    const batt = h('span', { class: 'batt' }, h('span', { class: 'batt-track', 'aria-hidden': 'true' }, battBar), battTxt);
    const speed = h('span', { class: 'espeed mono' });
    const btn = h('button', { type: 'button', class: 'erow', 'aria-pressed': 'false',
      onclick: () => bus.emit('select', { id: ctx.selectedId === e.id ? null : e.id }) },
      ic, h('span', { class: 'ecol' }, name, h('span', { class: 'esub' }, speed, task)), badge, batt);
    const li = h('li', {}, btn);
    return { li, btn, name, task, badge, badgeText, battBar, battTxt, batt, speed, type: e.type };
  }

  function updateRow(r, e) {
    setText(r.name, e.name ?? e.id);
    setText(r.task, e.task ?? TYPE_LABEL[e.type] ?? '');
    const st = STATUS[e.status] ?? { label: e.status ?? '–', tone: 'muted' };
    setText(r.badgeText, st.label);
    setAttr(r.badge, 'class', `badge tone-${st.tone}`);
    setAttr(r.btn, 'class', `erow st-${e.status ?? 'idle'}`);
    setAttr(r.btn, 'aria-pressed', String(ctx.selectedId === e.id));
    const b = Number.isFinite(e.battery) ? Math.max(0, Math.min(100, e.battery)) : null;
    r.batt.hidden = b == null;
    if (b != null) {
      r.battBar.style.width = `${b}%`;
      setAttr(r.batt, 'class', `batt ${b < 20 ? 'low' : b < 40 ? 'mid' : ''}`);
      setText(r.battTxt, `${Math.round(b)}%`);
    }
    setText(r.speed, Number.isFinite(e.speed) ? `${e.speed.toFixed(1)} m/s` : '–');
    setAttr(r.btn, 'aria-label', `${e.name ?? e.id}, ${TYPE_LABEL[e.type] ?? e.type}, ${st.label}${b != null ? `, 배터리 ${Math.round(b)}%` : ''}`);
  }

  function renderList(state) {
    const ents = state.entities ?? [];
    const seen = new Set();
    for (const e of ents) {
      seen.add(e.id);
      let r = rows.get(e.id);
      if (!r) { r = makeRow(e); rows.set(e.id, r); list.append(r.li); }
      updateRow(r, e);
    }
    for (const [id, r] of rows) if (!seen.has(id)) { r.li.remove(); rows.delete(id); }
    empty.hidden = rows.size > 0;
    if (!rows.size) setText(empty, '표시할 장비가 없습니다');
    applyFilter();
  }

  bus.on('select', ({ id } = {}) => {
    for (const [rid, r] of rows) setAttr(r.btn, 'aria-pressed', String(rid === id));
    rows.get(id)?.li.scrollIntoView?.({ block: 'nearest' });
  });

  return {
    update(state) {
      renderList(state);
    },
  };
}
