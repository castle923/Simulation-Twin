// Anatomy 도면 패널 + 확대 단계(zoomLevel) 처리.
import { h, icon, setText } from './dom.js';

// registry가 아직 없거나 실패하면 빈 객체로 처리
let reg = { ANATOMY: {} };
const ready = import('../anatomy/registry.js').then((m) => { reg = m; }).catch(() => {});

const ENT_FALLBACK = { forklift: 'forklift-b20x', agf: 'agf-eks215a', amr: 'amr-p800r' };
const ZONE_FALLBACK = { rack: 'zone-rack', amr: 'zone-amr', pick: 'zone-amr', inbound: 'zone-dock', outbound: 'zone-dock', sort: 'zone-conveyor', pack: 'zone-conveyor' };
export const keyForEntity = (e) => (e ? reg.anatomyKeyForEntity?.(e) ?? ENT_FALLBACK[e.type] ?? null : null);
export const keyForZone = (z) => (z ? reg.anatomyKeyForZone?.(z) ?? ZONE_FALLBACK[z.type] ?? null : null);

// Vite 개발 서버는 없는 경로에 index.html을 돌려줄 수 있어 내용으로 실제 도면인지 확인한다.
const fileCache = new Map();
function checkFile(file) {
  if (!fileCache.has(file)) {
    fileCache.set(file, fetch(file).then(async (r) => {
      if (!r.ok) return false;
      const txt = await r.text();
      return !txt.includes('/src/main.js');
    }).catch(() => false));
  }
  return fileCache.get(file);
}

export function createAnatomy(root, ctx) {
  const { bus } = ctx;
  const title = h('h2', { class: 'ana-title' });
  const sub = h('p', { class: 'muted small' });
  const popBtn = h('button', { type: 'button', class: 'btn btn-sm', text: '새 창' });
  const closeBtn = h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Anatomy 패널 닫기', onclick: () => close(true) }, icon('close'));
  const stage = h('div', { class: 'ana-stage' });
  const tbody = h('tbody');
  const valuesSec = h('section', { class: 'ana-values' }, h('h3', { class: 'sub-title', text: '실시간 수치' }), h('table', { class: 'spec-table' }, tbody));
  const sheet = h('aside', { class: 'ana-sheet', id: 'anatomy', 'aria-label': 'Anatomy 도면', hidden: true },
    h('header', { class: 'ana-head' }, h('div', { class: 'grow' }, title, sub), popBtn, closeBtn),
    stage, valuesSec);
  root.append(sheet);

  let cur = null; // { key, targetId, frame }
  let dismissed = null; // 사용자가 닫은 "key:target" — 같은 대상엔 자동으로 다시 열지 않음
  let timer = 0, token = 0;

  function entityOf(id) { return ctx.state?.entities?.find((e) => e.id === id) ?? null; }

  function fallback(entry, targetId) {
    const e = entityOf(targetId);
    const parts = (entry?.kind !== 'zone' && e && Array.isArray(ctx.SPECS?.[e.model]?.parts)) ? ctx.SPECS[e.model].parts : [];
    stage.replaceChildren(h('div', { class: 'ana-fallback' },
      h('p', { class: 'empty', text: 'Anatomy 도면 준비 중' }),
      parts.length ? h('ul', { class: 'parts', role: 'list' }, parts.map((p) => h('li', { class: 'part', tabindex: '0',
        onmouseenter: () => bus.emit('anatomyPart', { key: p.key }), onfocus: () => bus.emit('anatomyPart', { key: p.key }),
        onmouseleave: () => bus.emit('anatomyPart', { key: null }), onblur: () => bus.emit('anatomyPart', { key: null }) },
      h('b', { text: p.name ?? p.key }), h('span', { text: p.desc ?? '' })))) : null));
  }

  async function open(key, targetId) {
    await ready;
    const my = ++token;
    const entry = reg.ANATOMY?.[key];
    cur = { key, targetId, frame: null };
    const e = entityOf(targetId);
    setText(title, entry?.title ?? 'Anatomy 도면');
    setText(sub, entry?.kind === 'zone' ? '구역 구조 배치도' : e ? `${e.name ?? e.id}${e.model ? ` · ${e.model}` : ''}` : '');
    popBtn.disabled = !entry?.file;
    popBtn.onclick = () => entry?.file && window.open(entry.file, '_blank', 'noopener');
    sheet.hidden = false;
    sheet.classList.remove('enter'); void sheet.offsetWidth; sheet.classList.add('enter');
    stage.replaceChildren(h('p', { class: 'empty', text: '도면을 불러오는 중…' }));
    const okFile = entry?.file ? await checkFile(entry.file) : false;
    if (my !== token) return; // 그 사이 다른 대상으로 바뀜
    if (!okFile) fallback(entry, targetId);
    else {
      const frame = /\.svg($|\?)/i.test(entry.file)
        ? h('object', { type: 'image/svg+xml', data: entry.file, class: 'ana-frame', 'aria-label': entry.title })
        : h('iframe', { src: entry.file, sandbox: 'allow-scripts allow-same-origin', // 자체 도면(같은 서버의 public/anatomy)만 띄움. allow-scripts만 주면 opaque origin이 되어 Vite 개발 서버에서 문서가 로드되지 않음
 class: 'ana-frame', title: entry.title });
      frame.addEventListener('error', () => { if (my === token) fallback(entry, targetId); });
      frame.addEventListener('load', push);
      cur.frame = frame;
      stage.replaceChildren(frame);
    }
    clearInterval(timer);
    timer = setInterval(push, 1000);
    push();
  }

  function push() {
    if (!cur) return;
    const entry = reg.ANATOMY?.[cur.key];
    let values = {};
    try { values = entry?.bind?.(ctx.state, cur.targetId) ?? {}; } catch { values = {}; }
    // 표는 키 순서가 같으면 행을 재사용
    const entries = Object.entries(values);
    while (tbody.children.length > entries.length) tbody.lastChild.remove();
    entries.forEach(([k, v], i) => {
      let tr = tbody.children[i];
      if (!tr) { tr = h('tr', {}, h('th', { scope: 'row' }), h('td', { class: 'mono' })); tbody.append(tr); }
      setText(tr.children[0], k); setText(tr.children[1], v);
    });
    valuesSec.hidden = entries.length === 0;
    try { cur.frame?.contentWindow?.postMessage({ type: 'anatomy:values', values }, '*'); } catch { /* 도면 미로딩 */ }
  }

  function close(byUser) {
    if (!cur) { sheet.hidden = true; return; }
    if (byUser) dismissed = `${cur.key}:${cur.targetId}`;
    token++;
    clearInterval(timer);
    cur = null;
    sheet.hidden = true;
    stage.replaceChildren();
  }

  bus.on('anatomy', ({ key, on, targetId } = {}) => {
    if (!on) { if (!key || cur?.key === key) close(false); return; }
    const kind = reg.ANATOMY?.[key]?.kind ?? (String(key).startsWith('zone-') ? 'zone' : 'object');
    const tid = targetId ?? (kind === 'zone' ? ctx.zoom?.zoneId : ctx.selectedId);
    if (cur?.key === key && cur.targetId === tid) return;
    open(key, tid);
  });

  bus.on('zoomLevel', (z = {}) => {
    ctx.zoom = z;
    if (z.level === 'object') {
      const id = z.targetId ?? ctx.selectedId;
      const key = keyForEntity(entityOf(id));
      if (key && dismissed !== `${key}:${id}`) bus.emit('anatomy', { key, on: true, targetId: id });
    }
  });

  return {};
}
