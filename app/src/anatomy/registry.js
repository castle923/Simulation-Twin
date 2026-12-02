// Anatomy 도면 등록부. file은 public/anatomy/ 아래 Anatomy 스킬 산출물(svg 또는 html).
// 도면이 아직 없으면 ui가 "준비 중" 상태와 SPECS parts를 대신 보여 준다.
const ent = (state, id) => state.entities.find((e) => e.id === id);
const pct = (v) => (v == null ? '-' : `${Math.round(v)}%`);
const mps = (v) => (v == null ? '-' : `${v.toFixed(2)} m/s (${(v * 3.6).toFixed(1)} km/h)`);

const STATUS_KO = { idle: '대기', moving: '이동 중', loading: '적재 중', unloading: '하역 중', charging: '충전 중', waiting: '정지 대기', fault: '고장' };

const vehicleBind = (state, id) => {
  const e = ent(state, id);
  if (!e) return {};
  return {
    속도: mps(e.speed),
    '포크 높이': e.forkH != null ? `${e.forkH.toFixed(2)} m` : '-',
    적재: e.loaded ? '적재' : '공차',
    배터리: pct(e.battery),
    상태: STATUS_KO[e.status] ?? e.status,
    작업: e.task ?? '-',
  };
};

const zoneBind = (type) => (state) => {
  const ids = new Set(state.layout.zones.filter((z) => z.type === type).map((z) => z.id));
  const inZone = state.entities.filter((e) => ids.has(e.zone));
  return {
    '구역 내 장비': `${inZone.length}대`,
    '이동 중': `${inZone.filter((e) => e.status === 'moving').length}대`,
    '미확인 경보': `${state.alerts.filter((a) => !a.ack && a.entityIds?.some((i) => inZone.some((e) => e.id === i))).length}건`,
  };
};

export const ANATOMY = {
  'forklift-b20x': { title: '전동 카운터밸런스 지게차 B20X-7P', kind: 'object', file: '/anatomy/forklift-b20x.html', bind: vehicleBind },
  'agf-eks215a': { title: '무인지게차 EKS 215a', kind: 'object', file: '/anatomy/agf-eks215a.html', bind: vehicleBind },
  'amr-p800r': { title: '선반 운반 AMR P800R', kind: 'object', file: '/anatomy/amr-p800r.html', bind: vehicleBind },
  'zone-rack': { title: '팔레트 랙 구조 배치도', kind: 'zone', file: '/anatomy/zone-rack.html', bind: zoneBind('rack') },
  'zone-amr': { title: 'AMR 필드 격자 배치도', kind: 'zone', file: '/anatomy/zone-amr.html', bind: zoneBind('amr') },
  'zone-dock': { title: '도크 단면도', kind: 'zone', file: '/anatomy/zone-dock.html', bind: zoneBind('inbound') },
  'zone-conveyor': { title: '컨베이어·분류 흐름도', kind: 'zone', file: '/anatomy/zone-conveyor.html', bind: zoneBind('sort') },
};

// 엔티티 모델·구역 유형 → 도면 키
export const anatomyKeyForEntity = (e) =>
  ({ B20X: 'forklift-b20x', EKS215a: 'agf-eks215a', P800R: 'amr-p800r' })[e?.model] ?? null;
export const anatomyKeyForZone = (z) =>
  ({ rack: 'zone-rack', amr: 'zone-amr', pick: 'zone-amr', inbound: 'zone-dock', outbound: 'zone-dock', sort: 'zone-conveyor', pack: 'zone-conveyor' })[z?.type] ?? null;
