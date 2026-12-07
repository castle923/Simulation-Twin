// 무인지게차 ↔ ROS 2 연결 (ROS_CONTRACT.md 4절).
// 발행: /clock, /tf_static, /tf, /{ns}/odom, /{ns}/scan, /{ns}/fork_state, /fc01/orders
// 구독: /{ns}/cmd_vel, /{ns}/fork_cmd, /{ns}/plan, /fc01/agf_state
// 발행 주기는 실시간(벽시계) 기준이고, 메시지 시각은 sim 시간이다(/clock 과 같은 시계).
import { createRosbridge, DEFAULT_URL } from './rosbridge.js';
import { simToMap, mapToSim, yawToQuat, quatToYaw, stamp } from './frames.js';
import { laserScan } from './scan.js';
import { FOOT } from '../sim/vehicle.js';

export const LASER = { x: 0.6, y: 0, z: 0.3 }; // base_link → laser (EKS 215a 전방 인원 보호 스캐너 위치 근사, 가정)
export const SCAN = { angleMin: (-135 * Math.PI) / 180, angleMax: (135 * Math.PI) / 180, inc: (0.5 * Math.PI) / 180, rangeMin: 0.1, rangeMax: 20 };
const PERIOD = { clock: 1 / 20, tf: 1 / 20, scan: 1 / 10, fork: 1 / 5, tfStatic: 2 };
const ZERO36 = new Array(36).fill(0);

// 스캔 평면(높이 0.3 m)에 걸리는 다른 엔티티 외곽 (sim 좌표, 엔티티 원점 기준 직사각형)
function outline(o) {
  if (o.type === 'forklift' || o.type === 'agf') return { u0: FOOT.rear, u1: FOOT.forkEnd, v0: -FOOT.half, v1: FOOT.half };
  if (o.type === 'worker') return { u0: -0.3, u1: 0.3, v0: -0.3, v1: 0.3 };
  if (o.type === 'truck') return { u0: -6, u1: 6.4, v0: -1.25, v1: 1.25 };
  return null; // AMR(높이 0.2 m)은 스캔 평면 아래
}

export function createAgfBridge({ sim, bus = null, url = DEFAULT_URL, rb = null, ...rbOpts } = {}) {
  const bridge = rb || createRosbridge({ url, ...rbOpts });
  const D = () => sim.state.layout.D;
  const nss = sim.ros.agfs().map((e) => sim.ros.nsOf(e));
  const acc = { clock: 0, tf: 0, scan: 0, fork: 0, tfStatic: 0 };
  sim.state.ros.url = bridge.url || url;
  sim.state.ros.status = 'idle';

  const T = (topic, type) => bridge.advertise(topic, type);
  T('/clock', 'rosgraph_msgs/msg/Clock');
  T('/tf', 'tf2_msgs/msg/TFMessage');
  T('/tf_static', 'tf2_msgs/msg/TFMessage');
  T('/fc01/orders', 'std_msgs/msg/String');
  for (const ns of nss) {
    T(`/${ns}/odom`, 'nav_msgs/msg/Odometry');
    T(`/${ns}/scan`, 'sensor_msgs/msg/LaserScan');
    T(`/${ns}/fork_state`, 'std_msgs/msg/Float32');
    bridge.subscribe(`/${ns}/cmd_vel`, 'geometry_msgs/msg/Twist', (m) => sim.ros.cmd(ns, m?.linear?.x, m?.angular?.z));
    bridge.subscribe(`/${ns}/fork_cmd`, 'std_msgs/msg/Float32', (m) => sim.ros.forkCmd(ns, m?.data));
    bridge.subscribe(`/${ns}/plan`, 'nav_msgs/msg/Path', (m) => {
      const pts = (m?.poses || []).map((p) => { const s = mapToSim(p.pose.position.x, p.pose.position.y, 0, D()); return [s.x, s.z]; });
      sim.ros.setPlan(ns, pts);
    }, { throttle_rate: 200, queue_length: 1 });
  }
  bridge.subscribe('/fc01/agf_state', 'std_msgs/msg/String', (m) => {
    let st;
    try { st = JSON.parse(m?.data ?? ''); } catch { return; }
    if (st && typeof st.agf === 'string') sim.ros.setState(st.agf, st);
  });

  bridge.on('status', (s) => { sim.state.ros.status = s.state; sim.state.ros.attempt = s.attempt; bus?.emit('rosStatus', { ...sim.state.ros }); });
  bridge.on('open', () => { sim.ros.setConnected(true, bridge.url || url); publishStatic(); acc.tfStatic = 0; });
  bridge.on('close', () => { sim.ros.setConnected(false); });

  const header = (frame_id) => ({ stamp: stamp(sim.state.t), frame_id });
  const agfs = () => sim.ros.agfs();

  function publishStatic() {
    bridge.publish('/tf_static', {
      transforms: nss.map((ns) => ({
        header: header('map'), child_frame_id: `${ns}/odom`,
        transform: { translation: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 } },
      })),
    });
  }

  function pose(e) {
    const m = simToMap(e.x, e.z, e.heading, D());
    return { m, q: yawToQuat(m.yaw) };
  }

  function publishTfOdom() {
    const transforms = [];
    for (const e of agfs()) {
      const ns = sim.ros.nsOf(e), { m, q } = pose(e);
      // 진행 속도(후진이면 음수): 실제 변위를 차체 축에 투영
      const v = e.control === 'ros' ? (e._v || 0) : (e._vx || 0) * Math.cos(e.heading) + (e._vz || 0) * Math.sin(e.heading);
      const w = e.control === 'ros' ? (e._w || 0) : 0;
      transforms.push(
        { header: header(`${ns}/odom`), child_frame_id: `${ns}/base_link`, transform: { translation: { x: m.x, y: m.y, z: 0 }, rotation: q } },
        { header: header(`${ns}/base_link`), child_frame_id: `${ns}/laser`, transform: { translation: { ...LASER }, rotation: { x: 0, y: 0, z: 0, w: 1 } } },
      );
      bridge.publish(`/${ns}/odom`, {
        header: header(`${ns}/odom`), child_frame_id: `${ns}/base_link`,
        pose: { pose: { position: { x: m.x, y: m.y, z: 0 }, orientation: q }, covariance: ZERO36 },
        twist: { twist: { linear: { x: v, y: 0, z: 0 }, angular: { x: 0, y: 0, z: w } }, covariance: ZERO36 },
      });
    }
    bridge.publish('/tf', { transforms });
  }

  function publishScans() {
    const G = sim._grids();
    const obstacles = [];
    for (const o of sim.state.entities) { const b = outline(o); if (b) obstacles.push({ ...b, x: o.x, z: o.z, h: o.heading, id: o.id }); }
    for (const e of agfs()) {
      const ns = sim.ros.nsOf(e);
      const lx = e.x + LASER.x * Math.cos(e.heading), lz = e.z + LASER.x * Math.sin(e.heading);
      const ranges = laserScan({ occ: G.occ, W: G.W, D: G.D, x: lx, z: lz, heading: e.heading, obstacles: obstacles.filter((b) => b.id !== e.id), ...SCAN });
      bridge.publish(`/${ns}/scan`, {
        header: header(`${ns}/laser`),
        angle_min: SCAN.angleMin, angle_max: SCAN.angleMax, angle_increment: SCAN.inc,
        time_increment: 0, scan_time: PERIOD.scan, range_min: SCAN.rangeMin, range_max: SCAN.rangeMax,
        ranges, intensities: [],
      });
    }
  }

  function publishOrders() {
    for (const o of sim.ros.takeOrders()) {
      const steps = o.steps.map((s) => {
        const m = simToMap(s.x, s.z, s.heading, D());
        return { type: s.type, x: +m.x.toFixed(3), y: +m.y.toFixed(3), yaw: +m.yaw.toFixed(4), forkH: s.forkH, loc: s.label };
      });
      bridge.publish('/fc01/orders', { data: JSON.stringify({ orderId: o.orderId, agf: o.agf, steps }) });
    }
  }

  const due = (k, dt) => { acc[k] += dt; if (acc[k] < PERIOD[k]) return false; acc[k] = acc[k] % PERIOD[k]; return true; };

  return {
    rb: bridge,
    start() { bridge.connect(); },
    stop() { bridge.close(); sim.ros.setConnected(false); },
    get connected() { return bridge.connected; },
    // 매 프레임 호출. dt = 실시간 초.
    update(dt) {
      if (!bridge.connected) return;
      publishOrders();
      if (due('clock', dt)) bridge.publish('/clock', { clock: stamp(sim.state.t) });
      if (due('tf', dt)) publishTfOdom();
      if (due('scan', dt)) publishScans();
      if (due('fork', dt)) for (const e of agfs()) bridge.publish(`/${sim.ros.nsOf(e)}/fork_state`, { data: e.forkH });
      if (due('tfStatic', dt)) publishStatic();
    },
    _publishScans: publishScans,
    _quatToYaw: quatToYaw,
  };
}
