# 무인지게차(AGF) ROS 2 연동 계약

작성일: 2026-12-08
목표: FC-01의 무인지게차 2대(AGF-01, AGF-02)가 ROS 2 Jazzy + Nav2의 경로 계획·주행 제어로 움직인다. 세계(위치·충돌·센서 계산)는 브라우저 시뮬레이터가 맡고, 판단(경로 계획·추종·작업 순서)은 ROS가 맡는다.

## 1. 구성

```
[브라우저 FC-01 sim]  ── WebSocket(rosbridge v2 JSON, ws://127.0.0.1:9091) ──  [WSL ROS 2 Jazzy]
  AGF 운동 적용(cmd_vel → 삼륜 후륜조향 제한)                                   rosbridge_server
  /clock, odom, tf, scan, fork_state 발행                                       map_server(fc01 맵)
  주문(orders) 발행, plan·agf_state 구독                                         Nav2 ×2 (네임스페이스 agf_01, agf_02)
                                                                                 fc01_agf task_manager(주문 → NavigateToPose → 포크 → 상태)
```

- ROS 쪽이 꺼져 있으면 브라우저는 기존 내부 경로계획으로 AGF를 움직이고, UI에 "ROS 미연결(내부 경로)"를 표시한다.
- 유인 지게차·AMR·작업자는 이번 범위에서 내부 sim이 계속 움직인다. ROS 쪽에서는 이들을 scan의 장애물로만 본다.

## 2. 격리 (같은 WSL에 다른 프로젝트 ROS가 실행 중)

| 항목 | 값 |
|---|---|
| `ROS_DOMAIN_ID` | 73 (다른 프로젝트 데몬은 88 사용 중) |
| `ROS_AUTOMATIC_DISCOVERY_RANGE` | LOCALHOST |
| rosbridge 포트 | 9091 |
| 워크스페이스 | `~/twin/ros2_ws` (기존 `~/ros2_ws`, `~/ros_env.sh`는 다른 프로젝트 소유: 읽지도 고치지도 않음) |
| 실행·종료 | `~/twin/scripts/ros_up.sh`, `~/twin/scripts/ros_down.sh`. down은 이 프로젝트가 띄운 PID 파일(`~/twin/.run/ros.pids`)의 프로세스만 종료. 이름으로 일괄 종료 금지 |
| 패키지 설치 | 없음(이미 설치된 jazzy 패키지만 사용). apt 설치·시스템 설정 변경 금지 |

## 3. 좌표·시간

- 맵 프레임 `map`: ROS `x = sim.x`, ROS `y = D - sim.z` (D = layout.D = 64). 단위 m. z축 위.
- yaw: ROS 표준(반시계, +x에서 0). sim heading과의 변환식은 브라우저 쪽 `src/ros/frames.js` 한 곳에만 두고, 왕복 변환 단위 테스트로 보장한다.
- 맵: sim 점유 격자(랙·벽·충전기·nogo 등 AGF 통행 불가 셀)를 0.1 m 해상도로 그린 `ros2_ws/src/fc01_agf/maps/fc01.pgm` + `fc01.yaml`. 생성기 `app/scripts/export_ros_map.mjs`(sim `buildLayout`/`buildOccupancy` 사용). 원점(origin)은 `[0, 0, 0]`.
- 시간: 브라우저가 `/clock`(sim 시간)을 20 Hz로 발행. 모든 ROS 노드 `use_sim_time: true`. 배속을 바꾸면 sim 시간이 빨라지고 Nav2도 그 시간 기준으로 동작.

## 4. 토픽 (네임스페이스 ns = `agf_01`, `agf_02`)

| 토픽 | 타입 | 방향 | 주기·내용 |
|---|---|---|---|
| `/clock` | rosgraph_msgs/Clock | 브라우저→ROS | 20 Hz |
| `/tf_static` | tf2_msgs/TFMessage | 브라우저→ROS | `map → {ns}/odom` 항등(위치 추정 생략, sim 실제값 사용) |
| `/tf` | tf2_msgs/TFMessage | 브라우저→ROS | 20 Hz `{ns}/odom → {ns}/base_link`, `{ns}/base_link → {ns}/laser`(고정) |
| `/{ns}/odom` | nav_msgs/Odometry | 브라우저→ROS | 20 Hz, frame `{ns}/odom`, child `{ns}/base_link`, twist 포함 |
| `/{ns}/scan` | sensor_msgs/LaserScan | 브라우저→ROS | 10 Hz, frame `{ns}/laser`, 270°, 0.5° 간격, 0.1~20 m. 점유 격자 + 다른 엔티티 외곽으로 레이캐스트 |
| `/{ns}/fork_state` | std_msgs/Float32 | 브라우저→ROS | 포크 높이 m, 5 Hz |
| `/{ns}/cmd_vel` | geometry_msgs/Twist | ROS→브라우저 | Nav2 controller 출력. 브라우저가 v ≤ 1.94 m/s, 곡률 ≤ 1/2.033 m, 가감속 한계로 잘라 적용 |
| `/{ns}/fork_cmd` | std_msgs/Float32 | ROS→브라우저 | 목표 포크 높이 m |
| `/{ns}/plan` | nav_msgs/Path | ROS→브라우저 | Nav2 전역 경로. 브라우저 3D에 그림 |
| `/fc01/orders` | std_msgs/String (JSON) | 브라우저→ROS | VDA 5050 order 축약: `{"orderId","agf":"agf_01","steps":[{"type":"pick"\|"drop"\|"park","x","y","yaw","forkH"}]}` (map 좌표) |
| `/fc01/agf_state` | std_msgs/String (JSON) | ROS→브라우저 | VDA 5050 state 축약: `{"agf","orderId","step","status":"IDLE"\|"NAVIGATING"\|"FORK"\|"DONE"\|"FAILED","message","t"}` |

## 5. Nav2 설정 원칙

- 계획기: `SmacPlannerHybrid`, `motion_model_for_search: REEDS_SHEPP`(후진 허용), `minimum_turning_radius: 2.033`.
- 제어기: `RegulatedPurePursuitController`, `allow_reversing: true`, 최대 속도 1.94 m/s, 랙 근처 감속(regulated).
- 코스트맵: global = static(map) + inflation, local = obstacle(scan) + inflation. footprint는 `app/src/sim/vehicle.js` FOOT와 같은 차체+포크 다각형(차체 u -1.28..0.67, v ±0.6 + 포크 u 0.67..1.9, v ±0.55; 길이 3.18 m). 포크를 빼 두었을 때 Nav2 주행 중 포크 끝이 랙 모서리를 스쳤다(통합 시험 2프레임).
- 위치 추정(AMCL) 생략: `map→odom` 항등, odom = sim 실제 위치. 이유: 이 단계의 목표는 계획·제어 연동. 센서 잡음 기반 위치 추정은 다음 단계.
- 작업 동작: 픽·드롭 지점 앞 1.5 m 접근 지점까지 NavigateToPose → 저속 직진 접근(task_manager가 cmd_vel 직접 0.3 m/s) → `fork_cmd` → 후진 이탈. 차체는 랙에 들어가지 않고 포크만 들어간다(기존 sim 규칙과 같음).
  - 열린 바닥(트럭·입고 대기 구역): Nav2 목표는 접근 지점에서 2 m 더 뒤(pre-approach). 거기서 접근 지점까지 직선을 task_manager가 직접 추종해 자세를 맞춘다(끝 오차가 0.05 m / 0.05 rad를 넘으면 직선을 후진했다가 다시, 최대 3회; Nav2 goal 허용: xy 0.35 m, yaw 0.8 rad — 제자리 회전이 안 되는 후륜조향이라 끝 yaw를 Nav2가 정밀하게 못 맞춤).

### 5.1 랙 통로 고정 궤적 (2026-12-08 추가)

넓은 구역은 Nav2 자유 주행, 좁은 랙 통로(C1~C5, 폭 4 m)는 task_manager의 고정 궤적으로 나눈다. 주문 형식·토픽은 바꾸지 않는다.

- 판별: 단계의 (x, y)가 통로 사각형 안이면 통로 작업. 통로 사각형은 `maps/fc01_aisles.yaml`(생성기 `export_ros_map.mjs`가 sim 구역 C1~C5에서 만듦). 통로 작업 단계의 yaw는 랙을 바라보는 ±90°여야 한다(아니면 FAILED).
- 기하: 차체+포크 길이 3.18 m(뒤 1.28, 포크 끝 1.9), base_link 곡률 한계 1/2.033. 중앙선(랙 정면에서 2 m)에서 랙 쪽 90° 단일 원호는 base_link가 R만큼 밀려 정면을 넘으므로 **불가능**. 반경 2.3 m 원호로 전진·후진을 번갈아 도는 **5점 기동**(전진 33.5°, 후진 29°, 전진 10.5°, 후진 12.5°, 전진 4.5°; 기동 중 차체·포크 모서리와 랙 정면 여유 ≥ 0.1 m)을 쓰고, 끝에서 랙 방향 직진으로 접근 자세(정면에서 2.27 m)에 맞춘다. 포크는 최종 삽입 구간에서만 랙에 들어간다.
- 순서: 통로 잠금 획득 → 통로 끝 바깥 2.5 m 대기 지점(중앙선 위, 통로를 바라봄; 작업 칸에 가까운 끝, Nav2가 실패하면 반대쪽 끝)까지 NavigateToPose → 중앙선 직진(≤ 0.8 m/s) → 5점 기동(0.3 m/s) → 접근 자세 → 포크 높이 → 직진 삽입 1.5 m → 들기/내리기 → 후진 이탈 → 기동 역순 → 중앙선 후진(≤ 0.5 m/s)으로 대기 지점 → 다음 단계는 다시 Nav2.
- 추종: 미리 0.02 m 간격으로 샘플링하고 맵 점유·footprint 겹침 0을 검사한 궤적만 실행. odom 폐루프(측면·yaw 오차 되먹임 + 기준 곡률 앞먹임, 곡률 ≤ 1/2.033)로 cmd_vel 직접 발행. 중앙선 직진 끝 횡·방향 오차가 0.05 m / 0.05 rad를 넘으면 같은 직선을 후진했다가 다시 진입(최대 3회, 그래도 넘으면 단계 FAILED).
- 안전: 전진 중 scan 점 가운데 정적 맵(랙·벽)에 없는 점이 차체 앞 0.5 m 안에 있으면 정지 대기. 후진 구간은 전방 270° scan뿐이라 후방 검사 없음(통로 잠금으로 다른 AGF는 같은 통로에 없음).
- 지게차와 서로 기다림 풀기: 브라우저 유인 지게차는 랙 작업(prims) 중엔 비켜 주지 않고 AGF가 잡은 셀 예약에 막혀 선다(통로 잠금은 ROS 쪽만 안다). 기동(원호·정렬) 중 scan 장애물에 8 s 넘게 막히면 지나온 구간을 거꾸로 되짚어(진입 직선까지, 검증된 궤적) 자리를 비우고 10 s 뒤 다시 들어간다(최대 3회, 마지막엔 기다리기만 → 시간 초과 시 FAILED). message `aisle C3: retreating from obstacle (1/3)`.
- 통로 잠금: 통로 하나에 AGF 한 대. 다른 AGF는 현재 위치에서 기다린다(대기 지점은 나오는 AGF가 후진으로 쓰므로 비워 둔다). 나간 AGF가 대기 지점에서 3 m 멀어지거나 주문이 끝나 대기하면 해제. 통로 안에서 실패하면 잠금 유지.
- `agf_state.message` 예: `aisle C3: waiting for lock (held by agf_02)`, `aisle C3: to entry`, `aisle C3: entering`, `aisle C3: re-entering (lateral +0.06 m)`, `aisle C3: arc in 2/5`, `aisle C3 pick: creep in`, `aisle C3: arc out 1/5`, `aisle C3: leaving`.

### 5.2 AGF 간 통행 (2026-12-08 추가)

- task_manager가 두 AGF의 odom을 모두 받으므로 중앙에서 충돌을 예측한다(앞으로 2.5 s, 0.25 s 간격, 여유 0.3 m, 차체+포크 상자).
  1) 내가 쓸 영역이 상대 현재 차체와 겹치면 나는 선다(후진 포함 — 후방 scan 없음을 보완).
  2) 둘 다 움직이며 같은 시각 예측 자세가 겹치면 우선권 없는 쪽이 선다. 우선권: 고정 궤적·작업(통로 기동, 정렬 직선, 삽입) > Nav2·계획 경로 추종, 같으면 agf_01.
- Nav2 주행 중 서야 하면 goal을 취소하고 상대가 지나가길 기다린 뒤(최대 15 s) 계획 경로 직접 추종으로 넘어간다. 계획 경로 추종 중 4 s 넘게 막히면 상대와 반대로 최대 1.5 m 후진하고 다시 계획(최대 4회).
- Nav2 전역 costmap에 scan obstacle_layer를 넣어 서 있는 다른 AGF·장애물을 돌아가는 경로를 만든다. footprint_padding 0.15 m. 그 장애물 때문에 계획이 '길 없음'(ComputePathToPose 실패)이면 8 s 기다렸다 다시 계획(최대 4회).
- 두 AGF 중심을 잇는 선이 정적 맵(랙·벽)을 지나면 서로 통행 대상이 아니다(랙 너머 옆 통로 AGF에 양보하지 않음).
- 멈출 때마다 이유를 로그로 남긴다: `agf_02 stopped at (x, y, yaw): scan obstacle ahead` / `traffic: agf_01 at (x, y)`.
- 한계: 둘 다 고정 궤적 중에 마주 막히면 풀 방법이 없다(단계 시간 초과로 FAILED). 통로 잠금을 기다리는 AGF는 제자리에 서 있으므로, 그 자리가 나오는 AGF의 후진 경로 위면 나오는 AGF가 시간 초과될 수 있다.

### 5.3 포크 기하·삽입 구간 (2026-12-08 추가)

- ROS 궤적 검사와 브라우저 `vehicle.js`는 같은 footprint를 쓴다: 차체 u -1.28..0.67, v ±0.6 / 포크 u 0.67..1.9, v ±0.55. ROS 맵(0.1 m)은 브라우저 막힘 셀(`occ === 1`)을 모두 포함한다(occ ≠ 0, 차량 금지 구역, 외곽 벽 1 px 추가).
- 포크가 랙 칸에 들어가는 구간은 최종 삽입 `creep in` → 포크 작업(`fork to …`) → `back out`뿐이다. 이 구간 속도는 0.3 m/s로, 브라우저 `rosStep`이 포크 겹침을 허용하는 저속(≤ 0.35 m/s, 주문 진행 중)이다. 그 밖(원호 기동, 중앙선, Nav2)은 포크 겹침 0.

### 5.4 새 클라이언트 접속 시 초기화 (2026-12-08 추가)

- 브라우저 새로고침·하네스 재시작은 sim 시각 0부터 다시 보낸다. task_manager는 `/clock`이 1 s 넘게 뒤로 가면 진행 중 주문·대기 주문·통로 잠금을 모두 버리고 두 AGF를 `IDLE`(message `reset: /clock jumped back …`)로 알린다. 버린 주문은 FAILED로 알리지 않는다.
- 새 클라이언트가 `/clock`보다 먼저 보낸 주문(초기화 직전 2 s 안에 받은 것)은 남긴다.
- 통합 검증 하네스: `cd ~/twin/app && node scripts/ros_harness.mjs <벽시계 s> [ws://127.0.0.1:9091]` (브라우저와 같은 `src/sim` + `src/ros/agfBridge.js`, 렌더링만 뺌). 끝에 `RESULT … DONE FAILED bodyHits forkHitsInsert forkHitsOutsideInsert rosRejects` 한 줄. 주행 단계에서 10 s 넘게 제자리인 AGF는 `STALL … near: <주변 4 m 개체>`로 남긴다.

## 6. 검증 기준

1. `ros_up.sh` 후 `ros2 node list`(도메인 73)에 두 네임스페이스 Nav2 노드와 rosbridge가 보이고, 다른 도메인 프로세스에 영향이 없다.
2. 브라우저가 연결되면 AGF 2대가 주문을 받아 Nav2 경로(`/plan`)를 따라 이동하고 픽·드롭을 완료한다(`agf_state` DONE).
3. 1시간(sim) 실행 중 AGF 차체 footprint와 랙·벽 겹침 0(기존 테스트 기준).
4. ROS를 끄면 브라우저가 내부 경로로 자동 복귀하고 UI에 표시된다.
5. `ros_down.sh` 후 이 프로젝트가 띄운 프로세스 0, 포트 9091 해제.
