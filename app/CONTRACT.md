# 모듈 계약 (빌더 공통)

가상 풀필먼트센터 디지털 트윈 웹앱. Vite + Three.js 0.187, 순수 ES 모듈, 프레임워크 없음. 추가 npm 의존성 금지(three, vite만).
화면 문구는 한국어. 아마존·쿠팡 상표·로고 금지("가상 풀필먼트센터 FC-01").

## 좌표계

- 단위 m, s, kg. 바닥 평면 x(0..W, 동쪽), z(0..D, 남쪽), 높이 y.
- 3D 씬은 바닥 중심이 원점이 되도록 (x - W/2, y, z - D/2)로 변환한다. 이 변환은 scene 모듈 안에서만 한다.
- heading: 라디안, +x 방향이 0, 반시계(+z 쪽에서 위에서 보면 y축 회전)로 증가. scene은 `mesh.rotation.y = -heading`.

## 파일 소유권 (다른 사람 파일은 수정 금지)

| 소유자 | 파일 |
|---|---|
| sim_engine_builder | `src/sim/**`, `test/**` |
| scene3d_builder | `src/scene/**` |
| dashboard_ui_builder | `index.html`, `src/ui/**`, `src/styles.css` |
| 메인(통합) | `src/main.js`, `src/bus.js`, `src/tokens.css`, `CONTRACT.md` |

## 이벤트 버스 `src/bus.js`

`bus.on(name, fn)`, `bus.off(name, fn)`, `bus.emit(name, payload)`.

| 이벤트 | payload | 발행 | 구독 |
|---|---|---|---|
| `select` | `{ id }` 또는 `{ id: null }` | scene(클릭), ui(목록 클릭) | scene, ui |
| `explode` | `{ id, on }` | ui(분해도 버튼) | scene |
| `camera` | `{ preset }` (`overview`,`inbound`,`racks`,`amr`,`outbound`,`follow`) | ui | scene |
| `overlay` | `{ name, on }` (`heatmap`,`paths`,`zones`,`labels`) | ui | scene |
| `editMode` | `{ on }` | ui | scene |
| `layoutChanged` | `{ layout }` | scene(편집 드롭) | main → sim.setLayout |
| `locate` | `{ sku }` | ui(검색) | main → sim.findSku 결과를 `highlight`로 |
| `highlight` | `{ loc, path }` 또는 `null` | main | scene, ui |
| `timeMode` | `{ live: true }` 또는 `{ live:false, t }` | ui(스크러버) | main |
| `speed` | `{ x }` (0, 1, 2, 5, 10) | ui | main |
| `approve` / `reject` | `{ id }` | ui(AI 제안 카드) | main → sim |
| `ackAlert` | `{ id }` | ui | main → sim |

### 확대 단계(LOD)와 Anatomy 도면 (2026-12-02 추가)

| 이벤트 | payload | 발행 | 구독 |
|---|---|---|---|
| `zoomLevel` | `{ level, targetId, zoneId }` level: `site`(카메라 높이 > 45 m) \| `zone`(15~45 m) \| `object`(엔티티와 거리 < 8 m 또는 선택 엔티티에 follow 상태로 확대) | scene (단계가 바뀔 때만) | ui |
| `anatomyPart` | `{ key }` 또는 `{ key: null }` 부품 키(mast, forks, …) | ui(부품 카드 호버), main(도면 iframe의 `anatomy:part` 메시지 중계) | scene(부품 외곽 강조) |
| `anatomy` | `{ key, on, targetId }` key는 `src/anatomy/registry.js`의 키 | ui(버튼), ui(zoomLevel=object 자동) | ui(패널) |

`src/anatomy/` 소유: anatomy_builder. `registry.js`가 `export const ANATOMY = { [key]: { title, kind: 'object'|'zone', file, bind: (state, id) => ({ 표시이름: 값 }) } }`를 내보낸다. `file`은 `public/anatomy/<key>.svg` 또는 `.html`(Anatomy 스킬 산출물). ui는 우측 상세 영역 위로 펼쳐지는 "Anatomy 패널"에 해당 파일을 `<iframe sandbox="allow-scripts">`(html) 또는 `<object>`/인라인(svg)로 띄우고, 1초마다 `bind()` 결과를 `postMessage({type:'anatomy:values', values})`로 보낸다. 도면이 아직 없으면 "도면 준비 중" 상태와 SPECS parts 목록을 대신 보여 준다.

키 목록: `forklift-b20x`, `agf-eks215a`, `amr-p800r`, `zone-rack`(랙 구조 배치도: 베이·단·로케이션 코드·통로 폭), `zone-amr`(격자·pod·스테이션 배치도), `zone-dock`(도크 단면: 도크 높이·레벨러·트레일러), `zone-conveyor`(컨베이어·분류 흐름도).

## sim 모듈 `src/sim/index.js`

```js
export function createSim({ seed = 42, preset = 'fc01' } = {})
// 반환
{
  state,                  // 아래 State. 매 step마다 같은 객체를 갱신(교체하지 않음)
  step(dt),               // dt: 시뮬레이션 초. 내부에서 0.1s 고정 스텝으로 쪼갬
  setLayout(layout),      // 랙·구역·스테이션 이동 후 점유 격자와 경로 재계산
  findSku(sku),           // { loc, path } 또는 null. path는 [[x,z],...] 가장 가까운 대기 작업자/AMR 기준
  approve(recId), reject(recId), ackAlert(alertId),
  snapshot(),             // 직렬화 가능한 얕은 사본 (재생용)
  history,                // 최근 600개 snapshot 링버퍼(1 sim초 간격): { times:[], get(t) }
}
export { SPECS } from './specs.js'
```

### State

```js
state = {
  t,                                   // sim 초 (0부터). 표시 시각 = 06:00 + t
  layout: {
    W, D, cell: 1,
    zones:   [{ id, type, name, x, z, w, d, speedLimit }],  // type: inbound|receiving|rack|amr|pick|pack|sort|outbound|charge|walkway|nogo
    racks:   [{ id, x, z, w, d, bays, levels, rot }],        // x,z = 좌상단, rot 0|90
    pods:    [{ id, x, z }],                                  // AMR 선반 위치(셀 중심)
    stations:[{ id, type, x, z }],                            // pick|pack|stow
    docks:   [{ id, side: 'in'|'out', x, z, occupied }],
    chargers:[{ id, x, z, kind: 'forklift'|'amr' }],
    conveyors:[{ id, points: [[x,z],...], speed }],
  },
  entities: [{
    id, type,          // forklift|agf|amr|worker|truck
    model,             // SPECS 키
    name,              // 'FL-01' 등 표시명
    x, z, heading, speed,          // speed m/s
    forkH,             // 포크 높이 m (지게차류)
    loaded,            // bool, 적재 여부(AMR은 pod 들고 있음)
    podId,             // AMR이 들고 있는 pod
    battery,           // 0..100
    status,            // idle|moving|loading|unloading|charging|waiting|fault
    task,              // 사람이 읽는 작업 설명 문자열 또는 null
    path,              // 남은 경로 [[x,z],...]
    odometer, hours, impacts, nearMiss,
    zone,              // 현재 구역 id
  }],
  parcels: [{ id, x, z, y }],          // 컨베이어 위 소포
  orders: { open, done, created },
  kpi: {
    uph, utilization, leadTimeAvg, nearMiss, overspeed, emptyTravelRatio, dockTurnAvg,
    series: { t:[], uph:[], util:[], inbound:[], outbound:[], picking:[] }, // 30초 간격, 최대 240점
    statusCounts: { moving, idle, charging, waiting, fault, loading },
    zoneHourHeat: number[zones][24],   // 구역×시간대 처리 건수
  },
  alerts: [{ id, t, level, type, msg, entityIds, x, z, ack }],  // level: info|warn|danger. type: proximity|overspeed|nogo|ttc|impact|battery|deadlock|inventory
  recommendations: [{ id, t, title, detail, impact, status }],  // status: pending|approved|rejected|expired
  heat: { gw, gd, data: Float32Array },  // 1m 격자 체류 시간
  inventory: [{ loc, rackId, bay, level, sku, name, qty, systemQty, x, y, z }], // qty≠systemQty면 재고 불일치
  events: [{ t, kind }],   // 스크러버 히스토그램용 (alert, order, dock)
}
```

## scene 모듈 `src/scene/index.js`

```js
export function createScene(container, { sim, bus })
// 반환
{ update(state, dtReal), resize(), dispose() }
```

`bus` 이벤트로만 제어받는다. 엔티티 클릭 시 `bus.emit('select', {id})`.

## ui 모듈 `src/ui/index.js`

```js
export function createUI(root, { sim, bus, SPECS })
// 반환
{ update(state) }   // 매 프레임 호출. 내부에서 4Hz로 스로틀해 DOM 갱신
```

`index.html`의 `#scene` 요소가 3D 캔버스 자리다. ui는 그 주위 패널을 그린다.

## 디자인 토큰 `src/tokens.css`

Midnight Navy 팔레트(로컬 `ui-color-palettes`) 기반. 색은 토큰만 쓴다.
