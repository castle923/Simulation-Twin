import { h, icon, setText, setAttr, countTo, clock, num, TYPE_LABEL, TYPE_COLOR, STATUS, LEVEL, ALERT_TYPE, REC_STATUS } from './dom.js';
import { keyForEntity, keyForZone } from './anatomy.js';

// zoomLevel=zone일 때 구역 구조 배치도 버튼
function createZoneCard(ctx) {
  const name = h('span', { class: 'muted' });
  const btn = h('button', { type: 'button', class: 'btn' }, icon('layers'), '구역 구조 배치도 보기');
  const el = h('section', { class: 'sec zone-card', hidden: true }, h('h2', { class: 'sec-title' }, '현재 구역 ', name), btn);
  let key = null, zoneId = null;
  btn.addEventListener('click', () => key && ctx.bus.emit('anatomy', { key, on: true, targetId: zoneId }));
  function refresh() {
    const z = ctx.zoom ?? {};
    zoneId = z.zoneId ?? null;
    const zone = ctx.state?.layout?.zones?.find((x) => x.id === zoneId);
    key = z.level === 'zone' ? keyForZone(zone) : null;
    el.hidden = !key;
    setText(name, zone?.name ?? zoneId ?? '');
  }
  ctx.bus.on('zoomLevel', refresh);
  return { el, update: refresh };
}

const MAX_ALERTS = 40;

// SPECS 필드명 → 한국어 라벨(모르는 키는 원래 이름 그대로)
const SPEC_LABEL = {
  L: '길이', W: '폭', H: '높이', length: '길이', width: '폭', height: '높이', weight: '자중', mass: '자중',
  ratedLoad: '정격하중', capacity: '정격하중', maxSpeed: '최고속도', speed: '최고속도', liftHeight: '최대 인상 높이', maxLift: '최대 인상 높이',
  turningRadius: '회전 반경', battery: '배터리', batteryKWh: '배터리 용량', runtime: '연속 가동', maker: '제조사', type: '유형', drive: '구동 방식',
  navigation: '주행 방식', payload: '적재 하중', loadCenter: '하중 중심',
};

// SPECS 필드 → [키, 라벨, 포맷, 그룹]. 단위: m, m/s, kg, s (src/sim/specs.js)
const n0 = (v) => num(v, 0), n2 = (v) => num(v, 2);
const mps = (v) => `${n2(v)} m/s (${num(v * 3.6, 1)} km/h)`;
const pair = (o, u) => (o && typeof o === 'object' ? `적재 ${n2(o.loaded)} / 공차 ${n2(o.empty)} ${u}` : `${n2(o)} ${u}`);
const SPEC_FIELDS = [
  ['dims', '차체 (길이×폭×높이)', (d) => `${n2(d.L)} × ${n2(d.W)} × ${n2(d.H)} m`],
  ['weight', '자중', (v) => `${n0(v)} kg`],
  ['ratedLoad', '정격하중', (v) => `${n0(v)} kg`],
  ['loadCenter', '하중중심', (v) => `${n0(v * 1000)} mm`],
  ['palletCapacity', '적재 팔레트', (v) => `${n0(v)}장`],
  ['maxShelf', '최대 선반 크기', (v) => (typeof v === 'object' ? `${n2(v.L ?? v.w)} × ${n2(v.W ?? v.d)} m` : `${n2(v)} m`)],
  ['forkLength', '포크 길이', (v) => `${n2(v)} m`],
  ['wheelbase', '축거', (v) => `${n0(v * 1000)} mm`],
  ['turnRadius', '최소 회전반경(외측)', (v) => `${n0(v * 1000)} mm`],
  ['liftHeight', '최대 인상 높이', (v) => `${n2(v)} m`],
  ['liftSpeed', '인상 속도', (v) => pair(v, 'm/s')],
  ['lowerSpeed', '하강 속도', (v) => pair(v, 'm/s')],
  ['liftTime', '리프트 시간', (v) => `${n2(v)} s`],
  ['maxSpeed', '최고 속도', mps],
  ['maxSpeedLoaded', '최고 속도(적재)', mps],
  ['opLimit', '창고 내 운영 제한속도', mps],
  ['walkSpeed', '보행 속도', mps],
  ['yardSpeed', '야드 진입 속도', mps],
  ['protectiveField', '보호 필드 길이', (v) => `${n2(v)} m`],
  ['battery', '배터리', (v) => (typeof v === 'object' ? v.desc ?? `${v.voltage} V ${v.Ah} Ah` : String(v))],
  ['nav', '항법', (v) => String(v)],
  ['sensors', '센서', (v) => (Array.isArray(v) ? v.join(', ') : String(v))],
  ['accel', '가속도', (v) => `${n2(v)} m/s²`, 'sim'],
  ['decel', '감속도', (v) => `${n2(v)} m/s²`, 'sim'],
  ['rotRate', '제자리 회전 속도', (v) => `${n2(v)} rad/s`, 'sim'],
  ['drainPerM', '주행 배터리 소모', (v) => `${num(v, 3)} %/m`, 'sim'],
  ['drainLiftPerM', '인상 배터리 소모', (v) => `${num(v, 3)} %/m`, 'sim'],
  ['chargeRate', '충전 속도', (v) => `${num(v, 2)} %/s`, 'sim'],
];

function gradeOf(sources, key) {
  if (!sources) return null;
  const g = (x) => (typeof x === 'string' ? x : x?.grade ?? x?.level ?? x?.type ?? x?.kind ?? null);
  if (Array.isArray(sources)) {
    const f = sources.find((x) => x?.key === key || x?.field === key || x?.fields?.includes?.(key));
    return f ? g(f) : null;
  }
  if (typeof sources === 'object') return sources[key] != null ? g(sources[key]) : null;
  return null;
}

function createRecs(bus) {
  const count = h('span', { class: 'count mono' });
  const list = h('div', { class: 'rec-list' });
  const empty = h('p', { class: 'empty', text: '현재 제안 없음' });
  const histCount = h('span', { class: 'mono' });
  const hist = h('ul', { class: 'rec-hist', role: 'list' });
  const details = h('details', { class: 'rec-history' }, h('summary', {}, '처리된 제안 ', histCount), hist);
  const cards = new Map(), histRows = new Map();
  const el = h('section', { class: 'sec' },
    h('h2', { class: 'sec-title' }, 'AI 관제 제안 ', count),
    h('p', { class: 'note', text: '제안은 운영자가 승인하기 전에는 실행되지 않습니다.' }),
    empty, list, details);

  function card(r) {
    const title = h('h3', { class: 'rec-title' }), time = h('time', { class: 'mono muted' });
    const detail = h('p', { class: 'rec-detail' }), impact = h('p', { class: 'rec-impact' });
    const ok = h('button', { type: 'button', class: 'btn btn-primary', onclick: () => act('approve') }, icon('approve'), '승인');
    const no = h('button', { type: 'button', class: 'btn', onclick: () => act('reject') }, icon('reject'), '거절');
    function act(kind) { ok.disabled = no.disabled = true; bus.emit(kind, { id: r.id }); }
    const el = h('article', { class: 'rec-card enter' },
      h('div', { class: 'rec-head' }, title, time), detail,
      h('div', { class: 'rec-impact-row' }, h('span', { class: 'tag', text: '예상 효과' }), impact),
      h('div', { class: 'btn-row' }, ok, no));
    return { el, title, time, detail, impact };
  }

  return {
    el,
    update(recs = []) {
      const pending = recs.filter((r) => r.status === 'pending');
      const done = recs.filter((r) => r.status !== 'pending');
      const ids = new Set(pending.map((r) => r.id));
      for (const r of pending) {
        let c = cards.get(r.id);
        if (!c) { c = card(r); cards.set(r.id, c); list.prepend(c.el); }
        setText(c.title, r.title); setText(c.time, clock(r.t, false));
        setText(c.detail, r.detail ?? ''); setText(c.impact, r.impact ?? '–');
      }
      for (const [id, c] of cards) if (!ids.has(id)) { c.el.remove(); cards.delete(id); }
      setText(count, pending.length || '');
      empty.hidden = pending.length > 0;
      for (const r of done) {
        let row = histRows.get(r.id);
        if (!row) {
          const badge = h('span', { class: 'badge' });
          row = { li: h('li', {}, h('span', { class: 'mono muted', text: clock(r.t, false) }), h('span', { class: 'hist-title', text: r.title }), badge), badge };
          histRows.set(r.id, row); hist.prepend(row.li);
        }
        setText(row.badge, REC_STATUS[r.status] ?? r.status);
        setAttr(row.badge, 'class', `badge tone-${r.status === 'approved' ? 'ok' : r.status === 'rejected' ? 'danger' : 'muted'}`);
      }
      setText(histCount, `(${done.length})`);
      details.hidden = done.length === 0;
    },
  };
}

function createAlerts(bus) {
  const count = h('span', { class: 'count mono' });
  const feed = h('ul', { class: 'alert-feed', role: 'list', 'aria-live': 'polite', 'aria-relevant': 'additions' });
  const empty = h('p', { class: 'empty', text: '경보 없음' });
  const rows = new Map();
  let first = true;
  const el = h('section', { class: 'sec alerts-sec' }, h('h2', { class: 'sec-title' }, '경보 ', count), empty, feed);

  function row(a) {
    const lv = LEVEL[a.level] ?? LEVEL.info;
    const ackBtn = h('button', { type: 'button', class: 'btn btn-sm', text: '확인', onclick: () => { ackBtn.disabled = true; bus.emit('ackAlert', { id: a.id }); } });
    const ackDone = h('span', { class: 'acked', text: '확인됨' });
    const main = h('button', { type: 'button', class: 'alert-main', onclick: () => {
      const id = a.entityIds?.[0];
      if (id != null) { bus.emit('select', { id }); bus.emit('camera', { preset: 'follow' }); }
    } },
    icon(lv.icon, 'alert-ico'),
    h('span', { class: 'alert-body' },
      h('span', { class: 'alert-meta' }, h('b', { text: lv.label }), ' · ', ALERT_TYPE[a.type] ?? a.type ?? '', ' · ', h('time', { class: 'mono', text: clock(a.t) })),
      h('span', { class: 'alert-msg', text: a.msg ?? '' })));
    const li = h('li', { class: `alert lv-${a.level ?? 'info'}${first ? '' : ' enter'}` }, main, ackBtn, ackDone);
    return { li, ackBtn, ackDone };
  }

  return {
    el,
    update(alerts = []) {
      const list = [...alerts].sort((a, b) => b.t - a.t).slice(0, MAX_ALERTS);
      const keep = new Set(list.map((a) => a.id));
      for (const [id, r] of rows) if (!keep.has(id)) { r.li.remove(); rows.delete(id); }
      list.forEach((a, i) => {
        let r = rows.get(a.id);
        if (!r) { r = row(a); rows.set(a.id, r); }
        if (feed.children[i] !== r.li) feed.insertBefore(r.li, feed.children[i] ?? null);
        r.ackBtn.hidden = !!a.ack; r.ackDone.hidden = !a.ack;
        r.li.classList.toggle('is-acked', !!a.ack);
      });
      first = false;
      const unack = alerts.filter((a) => !a.ack).length;
      setText(count, unack ? `미확인 ${unack}` : '');
      empty.hidden = list.length > 0;
    },
  };
}

function createDetail(ctx) {
  const { bus, SPECS } = ctx;
  const empty = h('p', { class: 'empty', text: '3D 화면이나 목록에서 장비를 선택하세요' });
  const body = h('div', { class: 'detail-body', hidden: true });
  const el = h('section', { class: 'sec' }, h('h2', { class: 'sec-title', text: '선택 장비 상세' }), empty, body);
  let cur = null; // { id, tele, explodeBtn, exploded }

  const TELE = [
    ['speed', '속도', (e) => (Number.isFinite(e.speed) ? `${e.speed.toFixed(2)} m/s` : null)],
    ['forkH', '포크 높이', (e) => (Number.isFinite(e.forkH) ? `${e.forkH.toFixed(2)} m` : null)],
    ['loaded', '적재', (e) => (e.loaded == null ? null : e.loaded ? (e.podId ? `적재 (${e.podId})` : '적재') : '비어 있음')],
    ['battery', '배터리', (e) => (Number.isFinite(e.battery) ? `${Math.round(e.battery)}%` : null)],
    ['status', '상태', (e) => STATUS[e.status]?.label ?? e.status ?? null],
    ['task', '작업', (e) => e.task ?? '작업 없음'],
    // 무인지게차 ROS 2 연동 상태 (다른 장비에선 행을 숨긴다)
    ['control', '제어', (e) => (e.type !== 'agf' ? null : e.control === 'ros' ? 'ROS 2 (Nav2)' : ctx.sim?.state?.ros?.connected ? 'ROS 전환 대기(내부 작업 마무리 중)' : 'ROS 미연결(내부 경로)')],
    ['rosStatus', 'Nav2 상태', (e) => (e.type !== 'agf' || e.control !== 'ros' ? null : e.rosState?.status ?? '상태 수신 전')],
    ['rosOrder', '주문 · 단계', (e) => (e.type !== 'agf' || !e.rosState?.orderId ? null : `${e.rosState.orderId} · ${Number.isFinite(+e.rosState.step) ? +e.rosState.step + 1 : '–'}`)],
    ['rosMsg', 'ROS 메시지', (e) => (e.type === 'agf' && e.rosState?.message ? e.rosState.message : null)],
    ['zone', '현재 구역', (e) => (e.zone ? ctx.state?.layout?.zones?.find((z) => z.id === e.zone)?.name ?? e.zone : '구역 밖')],
    ['odometer', '주행거리', (e) => (Number.isFinite(e.odometer) ? (e.odometer >= 1000 ? `${num(e.odometer / 1000, 2)} km` : `${num(e.odometer)} m`) : null)],
    ['hours', '가동 시간', (e) => (Number.isFinite(e.hours) ? `${num(e.hours, 1)} h` : null)],
    ['impacts', '충격 횟수', (e) => (Number.isFinite(e.impacts) ? `${e.impacts}회` : null)],
    ['nearMiss', '근접 횟수', (e) => (Number.isFinite(e.nearMiss) ? `${e.nearMiss}회` : null)],
  ];

  function build(e) {
    const spec = SPECS?.[e.model] ?? null;
    const ic = icon(e.type in TYPE_LABEL ? e.type : 'forklift', 'detail-ico');
    ic.style.color = TYPE_COLOR[e.type] ?? 'var(--text-2)';
    const tele = {};
    const dl = h('dl', { class: 'tele' }, TELE.flatMap(([k, label]) => {
      tele[k] = { dt: h('dt', { text: label }), dd: h('dd', { class: 'mono' }) };
      return [tele[k].dt, tele[k].dd];
    }));
    // 큰 값 두 개(배터리·속도): 작은 라벨 위 큰 숫자
    const heroBatt = h('span', { class: 'hero-num mono' }, '–'), heroSpeed = h('span', { class: 'hero-num mono' }, '–');
    const hero = h('div', { class: 'hero' },
      h('div', {}, h('span', { class: 'kpi-label', text: '배터리' }), h('div', { class: 'kpi-row' }, heroBatt, h('span', { class: 'kpi-unit', text: '%' }))),
      h('div', {}, h('span', { class: 'kpi-label', text: '속도' }), h('div', { class: 'kpi-row' }, heroSpeed, h('span', { class: 'kpi-unit', text: 'm/s' }))));
    const exBtn = h('button', { type: 'button', class: 'btn btn-primary btn-block', 'aria-pressed': 'false', onclick: () => {
      cur.exploded = !cur.exploded;
      exBtn.setAttribute('aria-pressed', String(cur.exploded));
      setText(exLabel, cur.exploded ? '분해도 닫기' : '분해도 보기');
      bus.emit('explode', { id: e.id, on: cur.exploded });
    } }, icon('explode'));
    const exLabel = h('span', { text: '분해도 보기' });
    exBtn.append(exLabel);
    const anaBtn = h('button', { type: 'button', class: 'btn', onclick: () =>
      bus.emit('anatomy', { key: keyForEntity(e) ?? `model:${e.model}`, on: true, targetId: e.id }) }, icon('layers'), 'Anatomy 도면');

    const nodes = [
      h('header', { class: 'detail-head' }, ic,
        h('div', {}, h('h3', { class: 'detail-name', text: e.name ?? e.id }),
          h('p', { class: 'muted', text: `${TYPE_LABEL[e.type] ?? e.type ?? ''}${spec?.label ? ` · ${spec.label}` : e.model ? ` · ${e.model}` : ''}` })),
        h('button', { type: 'button', class: 'icon-btn', 'aria-label': '선택 해제', onclick: () => bus.emit('select', { id: null }) }, icon('close'))),
      hero,
      h('h4', { class: 'sub-title', text: '실시간 텔레메트리' }), dl,
      h('div', { class: 'btn-col' }, exBtn, anaBtn),
    ];
    if (spec) nodes.push(...specNodes(spec));
    else nodes.push(h('p', { class: 'muted small', text: '이 장비의 제원 정보가 없습니다' }));
    body.replaceChildren(...nodes);
    body.classList.remove('enter'); void body.offsetWidth; body.classList.add('enter');
    return { id: e.id, tele, exploded: false, heroBatt, heroSpeed };
  }

  function specNodes(spec) {
    const assumedMap = spec.assumed && typeof spec.assumed === 'object' ? spec.assumed : {};
    const row = (k, label, v) => {
      const assumed = !!assumedMap[k];
      return h('tr', {}, h('th', { scope: 'row', text: label }),
        h('td', { class: 'mono' }, v, assumed ? h('span', { class: 'src-badge assumed', title: '공개 자료 없음, 시뮬레이션 가정값', text: '가정' }) : null));
    };
    const main = [], sim = [];
    for (const [k, label, fmt, group] of SPEC_FIELDS) {
      if (spec[k] == null) continue;
      const v = fmt(spec[k]);
      if (v == null || v === '') continue;
      (group === 'sim' ? sim : main).push(row(k, label, v));
    }
    const out = [h('h4', { class: 'sub-title', text: '제원' })];
    out.push(main.length ? h('table', { class: 'spec-table' }, h('tbody', {}, main)) : h('p', { class: 'muted small', text: '표시할 제원이 없습니다' }));
    if (sim.length) {
      out.push(h('details', { class: 'spec-sim' }, h('summary', { text: `시뮬레이션 파라미터 (${sim.length})` }),
        h('table', { class: 'spec-table' }, h('tbody', {}, sim))));
    }
    if (typeof spec.sources === 'string') out.push(h('p', { class: 'muted small spec-src', text: `출처: ${spec.sources}` }));
    const parts = Array.isArray(spec.parts) ? spec.parts : [];
    if (parts.length) {
      out.push(h('h4', { class: 'sub-title', text: '부품' }),
        h('ul', { class: 'parts', role: 'list' }, parts.map((p) => h('li', { class: 'part', tabindex: '0', 'data-key': p.key ?? '' },
          h('b', { text: p.name ?? p.key }), h('span', { text: p.desc ?? '' })))));
    }
    return out;
  }

  function show(state) {
    const id = ctx.selectedId;
    if (cur && cur.id !== id) {
      if (cur.exploded) bus.emit('explode', { id: cur.id, on: false });
      cur = null;
    }
    const e = id != null ? state?.entities?.find((x) => x.id === id) : null;
    empty.hidden = !!e; body.hidden = !e;
    if (id != null && !e) setText(empty, '선택한 장비를 현재 화면 데이터에서 찾을 수 없습니다');
    else setText(empty, '3D 화면이나 목록에서 장비를 선택하세요');
    if (!e) { cur = null; return; }
    if (!cur) cur = build(e);
    countTo(cur.heroBatt, Number.isFinite(e.battery) ? e.battery : NaN, (x) => num(x));
    countTo(cur.heroSpeed, Number.isFinite(e.speed) ? e.speed : NaN, (x) => num(x, 2));
    for (const [k, , fmt] of TELE) {
      const v = fmt(e), t = cur.tele[k];
      t.dt.hidden = t.dd.hidden = v == null;
      if (v != null) setText(t.dd, v);
    }
  }

  bus.on('select', () => show(ctx.state));
  return { el, update: show };
}

export function createRight(el, ctx) {
  const recs = createRecs(ctx.bus), alerts = createAlerts(ctx.bus), detail = createDetail(ctx), zone = createZoneCard(ctx);
  el.append(zone.el, recs.el, alerts.el, detail.el);
  // 서랍 모드에서 장비를 고르면 상세가 보이도록 연다
  ctx.bus.on('select', ({ id } = {}) => {
    if (id == null) return;
    if (matchMedia('(max-width: 1279px)').matches) {
      el.classList.add('open');
      document.querySelector('.drawer-toggle')?.setAttribute('aria-expanded', 'true');
    }
    detail.el.scrollIntoView?.({ block: 'nearest' });
  });
  return {
    update(state) {
      recs.update(state.recommendations);
      alerts.update(state.alerts);
      detail.update(state);
      zone.update();
    },
  };
}
