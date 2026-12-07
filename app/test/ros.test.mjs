// ROS 2 연동(브라우저 쪽) 테스트. 실제 rosbridge 없이 목 WebSocket·가짜 타이머로 돌린다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSim, SPECS } from '../src/sim/index.js';
import { simToMap, mapToSim, headingToYaw, yawToHeading, yawToQuat, quatToYaw, norm } from '../src/ros/frames.js';
import { createRosbridge, encode } from '../src/ros/rosbridge.js';
import { createAgfBridge } from '../src/ros/agfBridge.js';
import { bodyHits, forkHits } from '../src/sim/vehicle.js';

class MockWS {
  static all = [];
  constructor(url) { this.url = url; this.sent = []; MockWS.all.push(this); }
  send(s) { this.sent.push(s); }
  close() { this.onclose?.(); }
  // 테스트 쪽 조작
  open() { this.onopen?.(); }
  drop() { this.onclose?.(); }
  recv(obj) { this.onmessage?.({ data: JSON.stringify(obj) }); }
  ops() { return this.sent.map((s) => JSON.parse(s.replace(/-?Infinity/g, '1e999'))); }
}
const last = () => MockWS.all[MockWS.all.length - 1];

function fakeTimers() {
  const q = [];
  return {
    q,
    setTimer: (fn, ms) => { const t = { fn, ms }; q.push(t); return t; },
    clearTimer: (t) => { const i = q.indexOf(t); if (i >= 0) q.splice(i, 1); },
    fire() { const t = q.shift(); t.fn(); return t.ms; },
  };
}

const run = (sim, seconds, each) => { for (let i = 0; i < Math.round(seconds * 10); i++) { sim.step(0.1); each?.(sim); } };
const agf = (sim, id = 'AGF-01') => sim.state.entities.find((e) => e.id === id);
const blkOf = (sim) => { const G = sim._grids(); return (cx, cz) => cx < 0 || cz < 0 || cx >= G.W || cz >= G.D || G.occ[cz * G.W + cx] === 1; };

function connected(seed = 42) {
  MockWS.all.length = 0;
  const sim = createSim({ seed });
  const tm = fakeTimers();
  const bridge = createAgfBridge({ sim, url: 'ws://test:9091', WebSocketImpl: MockWS, setTimer: tm.setTimer, clearTimer: tm.clearTimer });
  bridge.start();
  last().open();
  return { sim, bridge, ws: last(), tm };
}
// 진행 중인 내부 작업을 마친 뒤 ROS 제어로 넘어간다
function untilRos(sim, ids = ['AGF-01', 'AGF-02']) {
  for (let i = 0; i < 6000 && !ids.every((id) => agf(sim, id).control === 'ros'); i++) sim.step(0.1);
  for (const id of ids) assert.equal(agf(sim, id).control, 'ros', `${id} ROS 전환`);
}

test('frames: sim ↔ map 왕복과 방향 규약', () => {
  const D = 64;
  for (let i = 0; i < 500; i++) {
    const x = (i * 7.31) % 96, z = (i * 3.77) % 64, h = norm(i * 0.731 - 3);
    const m = simToMap(x, z, h, D), s = mapToSim(m.x, m.y, m.yaw, D);
    assert.ok(Math.abs(s.x - x) < 1e-12 && Math.abs(s.z - z) < 1e-12);
    assert.ok(Math.abs(norm(s.heading - h)) < 1e-12, `heading ${h}`);
    assert.ok(Math.abs(norm(quatToYaw(yawToQuat(m.yaw)) - m.yaw)) < 1e-12);
  }
  assert.deepEqual(simToMap(10, 4, 0, D), { x: 10, y: 60, yaw: 0 });
  // sim heading +π/2 = +z(남쪽) = map -y → yaw -π/2
  assert.ok(Math.abs(headingToYaw(Math.PI / 2) + Math.PI / 2) < 1e-12);
  assert.ok(Math.abs(yawToHeading(Math.PI / 2) + Math.PI / 2) < 1e-12);
  // 같은 방향 벡터인지 직접 확인: sim에서 heading 방향으로 1 m 가면 map 에서 yaw 방향으로 1 m
  for (const h of [0.3, 1.2, -2.5, 3]) {
    const a = simToMap(5, 5, h, D), b = simToMap(5 + Math.cos(h), 5 + Math.sin(h), h, D);
    assert.ok(Math.abs(b.x - a.x - Math.cos(a.yaw)) < 1e-12 && Math.abs(b.y - a.y - Math.sin(a.yaw)) < 1e-12);
  }
});

test('rosbridge: advertise·subscribe 복원, 메시지 전달, 지수 백오프(최대 10 s), Infinity 직렬화', () => {
  MockWS.all.length = 0;
  const tm = fakeTimers();
  const rb = createRosbridge({ url: 'ws://x:9091', WebSocketImpl: MockWS, setTimer: tm.setTimer, clearTimer: tm.clearTimer });
  const got = [], states = [];
  rb.on('status', (s) => states.push(s.state));
  rb.advertise('/clock', 'rosgraph_msgs/msg/Clock');
  rb.subscribe('/a/cmd_vel', 'geometry_msgs/msg/Twist', (m) => got.push(m));
  assert.equal(rb.publish('/clock', {}), false, '연결 전 발행은 버린다');
  rb.connect();
  last().open();
  assert.ok(rb.connected);
  const ops = last().ops();
  assert.deepEqual(ops.map((o) => o.op), ['advertise', 'subscribe']);
  assert.equal(ops[1].type, 'geometry_msgs/msg/Twist');
  last().recv({ op: 'publish', topic: '/a/cmd_vel', msg: { linear: { x: 1 } } });
  assert.equal(got[0].linear.x, 1);
  assert.ok(rb.publish('/clock', { clock: { sec: 1, nanosec: 0 } }));
  assert.equal(JSON.parse(last().sent.at(-1)).op, 'publish');
  // 끊김 → 재연결 지연 0.5, 1, 2, 4, 8, 10, 10 s
  const delays = [];
  for (let k = 0; k < 7; k++) {
    last().drop();
    assert.equal(rb.connected, false);
    delays.push(tm.fire());
  }
  assert.deepEqual(delays, [500, 1000, 2000, 4000, 8000, 10000, 10000]);
  last().open();
  assert.deepEqual(last().ops().map((o) => o.op), ['advertise', 'subscribe'], '재연결 후 다시 advertise·subscribe');
  last().drop(); tm.fire(); last().open();
  assert.equal(tm.q.length, 0);
  last().drop();
  assert.equal(tm.q[0].ms, 500, '연결 성공 후엔 백오프가 처음부터');
  rb.close();
  assert.equal(tm.q.length, 0, 'close 하면 재연결 안 함');
  assert.ok(states.includes('open') && states.includes('waiting'));
  assert.equal(encode({ r: [1, Infinity, -Infinity] }), '{"r":[1,Infinity,-Infinity]}');
});

test('agfBridge: 연결 → ROS 제어 전환, 발행 토픽·좌표, 주문(map 좌표), cmd_vel·plan·agf_state 반영', () => {
  const { sim, bridge, ws } = connected(42);
  assert.equal(sim.state.ros.connected, true);
  untilRos(sim);
  ws.sent.length = 0;
  for (let i = 0; i < 20; i++) { sim.step(0.05); bridge.update(0.05); }
  const ops = ws.ops().filter((o) => o.op === 'publish');
  const topics = new Set(ops.map((o) => o.topic));
  for (const t of ['/clock', '/tf', '/agf_01/odom', '/agf_02/odom', '/agf_01/scan', '/agf_01/fork_state', '/fc01/orders']) assert.ok(topics.has(t), t);
  // odom 위치 = frames 변환
  const e = agf(sim), D = sim.state.layout.D;
  const odom = ops.filter((o) => o.topic === '/agf_01/odom').at(-1).msg;
  assert.equal(odom.header.frame_id, 'agf_01/odom');
  assert.equal(odom.child_frame_id, 'agf_01/base_link');
  assert.ok(Math.abs(odom.pose.pose.position.y - (D - e.z)) < 1e-9);
  assert.ok(Math.abs(norm(quatToYaw(odom.pose.pose.orientation) - headingToYaw(e.heading))) < 1e-9);
  // scan: 270°/0.5° = 541 개, 0.1~20 m 또는 Infinity
  const scan = ops.find((o) => o.topic === '/agf_01/scan').msg;
  assert.equal(scan.ranges.length, 541);
  assert.ok(scan.ranges.every((r) => r === 1e999 || (r >= 0.1 && r <= 20)));
  assert.ok(scan.ranges.some((r) => r < 20), '주변 랙·벽이 보여야 함');
  // 주문
  const order = JSON.parse(ops.find((o) => o.topic === '/fc01/orders').msg.data);
  assert.match(order.agf, /^agf_0[12]$/);
  assert.ok(order.steps.length >= 1 && order.steps.every((s) => ['pick', 'drop', 'park'].includes(s.type) && Number.isFinite(s.x + s.y + s.yaw + s.forkH)));
  assert.ok(order.steps.every((s) => s.y >= 0 && s.y <= D));
  // tf_static: map → ns/odom 항등
  bridge.update(2.1);
  const st = ws.ops().filter((o) => o.topic === '/tf_static').at(-1).msg.transforms;
  assert.deepEqual(st.map((t) => `${t.header.frame_id}>${t.child_frame_id}`), ['map>agf_01/odom', 'map>agf_02/odom']);

  // plan → sim 좌표로 저장
  ws.recv({ op: 'publish', topic: '/agf_01/plan', msg: { header: { frame_id: 'map' }, poses: [{ pose: { position: { x: 10, y: 54, z: 0 } } }, { pose: { position: { x: 12, y: 54, z: 0 } } }] } });
  assert.deepEqual(agf(sim).rosPlan, [[10, 10], [12, 10]]);
  // agf_state: 단계가 넘어가면 앞 단계 효과(픽업) 반영, DONE 이면 주문 끝
  const a = sim.state.entities.find((x) => x.id === (order.agf === 'agf_01' ? 'AGF-01' : 'AGF-02'));
  const hasPick = order.steps[0].type === 'pick';
  ws.recv({ op: 'publish', topic: '/fc01/agf_state', msg: { data: JSON.stringify({ agf: order.agf, orderId: order.orderId, step: 1, status: 'NAVIGATING', message: '', t: 1 }) } });
  if (hasPick && order.steps.length > 1) assert.equal(a.loaded, true, '픽업 반영');
  assert.equal(a.rosState.status, 'NAVIGATING');
  ws.recv({ op: 'publish', topic: '/fc01/agf_state', msg: { data: JSON.stringify({ agf: order.agf, orderId: order.orderId, step: order.steps.length - 1, status: 'DONE', message: '', t: 2 }) } });
  assert.equal(a._rosOrder, null);
  // cmd_vel → 움직인다
  const b = agf(sim, 'AGF-02'), x0 = b.x, z0 = b.z;
  for (let i = 0; i < 30; i++) { ws.recv({ op: 'publish', topic: '/agf_02/cmd_vel', msg: { linear: { x: -0.5, y: 0, z: 0 }, angular: { x: 0, y: 0, z: 0 } } }); sim.step(0.1); }
  assert.ok(Math.hypot(b.x - x0, b.z - z0) > 0.3, 'cmd_vel 로 이동');
  bridge.stop();
});

test('cmd_vel 적분: 속도 ≤ 1.94, 곡률 ≤ 1/2.033, 가감속 한계, 제자리 회전 없음, 0.5 s 무명령 정지', () => {
  const { sim, bridge } = connected(7);
  untilRos(sim, ['AGF-01']);
  const e = agf(sim);
  e.x = 20; e.z = 46; e.heading = 0; e._v = 0; e._rosOrder = null; // 넓은 입고 대기 구역
  const S = SPECS.EKS215a;
  let prev = { x: e.x, z: e.z, h: e.heading, v: 0 }, maxV = 0, maxK = 0, maxDv = 0;
  for (let i = 0; i < 80; i++) {
    sim.ros.cmd('agf_01', 5, 3); // 한계를 넘는 명령
    sim.step(0.1);
    const ds = Math.hypot(e.x - prev.x, e.z - prev.z), dh = Math.abs(norm(e.heading - prev.h));
    maxV = Math.max(maxV, e.speed);
    if (ds > 1e-6) maxK = Math.max(maxK, dh / ds);
    maxDv = Math.max(maxDv, Math.abs(e._v - prev.v));
    prev = { x: e.x, z: e.z, h: e.heading, v: e._v };
  }
  assert.ok(maxV <= S.maxSpeed + 1e-9, `v ${maxV}`);
  assert.ok(maxV > 1.9, '최고속도까지 가속');
  assert.ok(maxK <= 1 / S.turnRadius + 1e-6, `곡률 ${maxK}`);
  assert.ok(maxDv <= Math.max(S.accel, S.decel) * 0.1 + 1e-9, `가감속 ${maxDv}`);
  // 명령이 끊기면 0.5 s 뒤부터 감속해 정지
  let stopT = null;
  for (let i = 0; i < 40; i++) { sim.step(0.1); if (stopT == null && e.speed === 0) stopT = (i + 1) * 0.1; }
  assert.ok(stopT != null && stopT <= 0.5 + S.maxSpeed / S.decel + 0.25, `정지 ${stopT}`);
  // 제자리 회전 명령(v=0)은 방향을 바꾸지 않는다
  const h0 = e.heading;
  for (let i = 0; i < 10; i++) { sim.ros.cmd('agf_01', 0, 1); sim.step(0.1); }
  assert.ok(Math.abs(norm(e.heading - h0)) < 1e-12);
  bridge.stop();
});

test('ROS 모드에서 랙 쪽으로 cmd_vel 을 줘도 footprint 겹침 0 (이동 거부 + 경보)', () => {
  const { sim, bridge } = connected(3);
  untilRos(sim, ['AGF-01']);
  const e = agf(sim), blk = blkOf(sim);
  // C2 통로 중앙선(z=12)에서 남쪽 랙(R? z=14, 북면) 을 향해 선다
  e.x = 10; e.z = 12; e.heading = Math.PI / 2; e._v = 0; e._rosOrder = null; e.forkH = 0.2;
  assert.equal(bodyHits(blk, e.x, e.z, e.heading) || forkHits(blk, e.x, e.z, e.heading), false);
  let hits = 0;
  for (let i = 0; i < 100; i++) {
    sim.ros.cmd('agf_01', 1.0, 0.3);
    sim.step(0.1);
    if (bodyHits(blk, e.x, e.z, e.heading) || (!e._stack && forkHits(blk, e.x, e.z, e.heading))) hits++;
  }
  assert.equal(hits, 0);
  assert.ok(sim.stats.rosRejects > 0, '이동 거부');
  assert.ok(sim.state.alerts.some((a) => a.type === 'impact' && a.msg.includes('ROS 명령 거부')));
  assert.equal(e.speed, 0);
  // 후진 명령은 받아들인다
  for (let i = 0; i < 10; i++) { sim.ros.cmd('agf_01', -0.5, 0); sim.step(0.1); }
  assert.ok(e.z < 12, '후진으로 빠져나옴');
  bridge.stop();
});

test('연결 끊김 → internal 복귀, 진행 중 주문 해제·이어받기, 내부 경로로 계속 (겹침 0)', () => {
  const { sim, ws, tm } = connected(42);
  untilRos(sim);
  run(sim, 3); // 주문 생성
  const a = agf(sim), b = agf(sim, 'AGF-02');
  const claimedBefore = sim.state.inventory.filter((l) => l._claim).length;
  assert.ok(a._rosOrder || b._rosOrder, 'ROS 주문 있음');
  ws.drop(); // rosbridge 끊김
  assert.equal(sim.state.ros.connected, false);
  assert.equal(a.control, 'internal');
  assert.equal(b.control, 'internal');
  assert.equal(a._rosOrder, null);
  assert.ok(tm.q.length === 1, '재연결 예약');
  assert.ok(sim.state.inventory.filter((l) => l._claim).length <= claimedBefore, '주문 점유 해제');
  const blk = blkOf(sim), put0 = sim.stats.putaways + sim.stats.replenish;
  let hits = 0;
  run(sim, 900, (s) => { for (const e of [a, b]) if (bodyHits(blk, e.x, e.z, e.heading) || (!e._stack && forkHits(blk, e.x, e.z, e.heading))) hits++; });
  assert.equal(hits, 0);
  assert.ok(sim.stats.putaways + sim.stats.replenish > put0, '내부 경로로 작업 계속');
  assert.ok(a.odometer > 1 && b.odometer > 1);
  // 다시 연결되면 ROS 로 돌아간다
  tm.fire(); last().open();
  untilRos(sim);
});
