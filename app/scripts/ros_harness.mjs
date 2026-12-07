// 통합 검증 하네스: 브라우저와 같은 sim + agfBridge 모듈을 Node에서 돌려 실제 rosbridge에 붙인다. 렌더링만 뺀다.
// 실행: cd ~/twin/app && node scripts/ros_harness.mjs <벽시계초> [rosbridge URL, 기본 ws://127.0.0.1:9091]
// 격리 시험은 도메인 75 / 포트 9092: node scripts/ros_harness.mjs 900 ws://127.0.0.1:9092
const APP = new URL('../src/', import.meta.url).pathname;
const { createSim } = await import(`${APP}sim/index.js`);
const { bus } = await import(`${APP}bus.js`);
const { createAgfBridge } = await import(`${APP}ros/agfBridge.js`);
const { bodyHits, forkHits } = await import(`${APP}sim/vehicle.js`);

const WALL = Number(process.argv[2] ?? 600);
const URL_ = process.argv[3] ?? 'ws://127.0.0.1:9091';
const sim = createSim({ seed: 42 });
const ros = createAgfBridge({ sim, bus, url: URL_ });
ros.start();

const G = sim._grids();
const blk = (cx, cz) => cx < 0 || cz < 0 || cx >= G.W || cz >= G.D || G.occ[cz * G.W + cx] === 1;
// 포크가 랙 칸에 들어가도 되는 구간: 최종 삽입(creep in) ~ 포크 작업 ~ 후진 이탈(back out)
const INSERT = /creep|fork|back out/i;
const stall = {}, prev = {}, done = new Set(), failed = new Set(), forkOutBy = {};
let body = 0, forkIn = 0, forkOut = 0, plans = 0, connSeen = false;
const t0 = Date.now(); let last = t0;
const log = (s) => console.log(`[wall ${((Date.now() - t0) / 1000).toFixed(0).padStart(4)}s sim ${sim.state.t.toFixed(1).padStart(7)}] ${s}`);

const iv = setInterval(() => {
  const now = Date.now(); const dt = Math.min((now - last) / 1000, 0.1); last = now;
  sim.step(dt); ros.update(dt);
  if (ros.connected && !connSeen) { connSeen = true; log(`rosbridge connected ${URL_}`); }
  for (const a of sim.ros.agfs()) {
    const s = a.rosState; const key = s ? `${s.orderId}|${s.step}|${s.status}|${s.message}` : '';
    if (key !== prev[a.id]) { prev[a.id] = key; if (s) log(`${a.id} ${a.control} ${s.orderId} step=${s.step} ${s.status} ${s.message ?? ''}`); }
    if (s?.status === 'DONE') done.add(s.orderId);
    if (s?.status === 'FAILED') failed.add(s.orderId);
    if (a.rosPlan?.length) plans++;
    // 진단: 주행 단계인데 10 s(sim) 넘게 제자리면 주변 4 m 개체를 남긴다(최대 3번)
    const st = stall[a.id] ??= { x: a.x, z: a.z, t: sim.state.t, said: 0 };
    if (Math.hypot(a.x - st.x, a.z - st.z) > 0.05) Object.assign(st, { x: a.x, z: a.z, t: sim.state.t, said: 0 });
    else if (s?.status === 'NAVIGATING' && sim.state.t - st.t > 10 + 20 * st.said && st.said < 3) {
      st.said++;
      const near = sim.state.entities.filter((o) => o.id !== a.id && Math.hypot(o.x - a.x, o.z - a.z) < 4)
        .map((o) => `${o.type}:${o.id}:${o.status}@${o.x.toFixed(1)},${o.z.toFixed(1)} h=${(o.heading ?? 0).toFixed(2)} blk=${o._blk?.id ?? '-'} act=${o._q?.[0]?.a ?? '-'} wait=${(o._waitT ?? 0).toFixed(0)} res=${!!o._res}`);
      log(`STALL ${a.id} @${a.x.toFixed(2)},${a.z.toFixed(2)} h=${a.heading.toFixed(2)} "${s.message}" near: ${near.join(' ; ') || 'none'}`);
    }
    if (bodyHits(blk, a.x, a.z, a.heading)) { body++; if (body < 5) log(`BODY HIT ${a.id} ${a.x.toFixed(2)},${a.z.toFixed(2)}`); }
    if (forkHits(blk, a.x, a.z, a.heading)) {
      if (INSERT.test(s?.message ?? '')) forkIn++;
      else {
        const k = (s?.message ?? '(none)').replace(/[-+]?\d+\.\d+.*$/, '').trim();
        if (!forkOutBy[k]) log(`FORK HIT outside insert ${a.id} "${s?.message}" @${a.x.toFixed(2)},${a.z.toFixed(2)} h=${a.heading.toFixed(2)}`);
        forkOutBy[k] = (forkOutBy[k] || 0) + 1; forkOut++;
      }
    }
  }
  if (Math.floor((now - t0) / 30000) !== Math.floor((now - t0 - 50) / 30000)) log(`tick connected=${ros.connected} ${sim.ros.agfs().map((a) => `${a.id}:${a.control}:${a.status}`).join(' ')}`);
  if ((now - t0) / 1000 >= WALL) finish();
}, 50);

let finished = false;
function finish() {
  if (finished) return;
  finished = true;
  clearInterval(iv);
  const agfs = sim.ros.agfs().map((a) => `${a.id}:${a.control}@${a.x.toFixed(1)},${a.z.toFixed(1)} odo=${a.odometer.toFixed(0)}m`);
  console.log(`RESULT connected=${connSeen} simT=${sim.state.t.toFixed(0)} DONE=${done.size} FAILED=${failed.size} [${[...failed]}] bodyHits=${body} forkHitsInsert=${forkIn} forkHitsOutsideInsert=${forkOut} rosRejects=${sim.stats.rosRejects || 0} planFrames=${plans}`);
  console.log(`FORKOUT ${JSON.stringify(forkOutBy)}`);
  console.log(`AGFS ${agfs.join(' | ')}`);
  console.log(`DONE ${[...done].join(' ')}`);
  ros.stop();
  setTimeout(() => process.exit(0), 500);
}
process.on('SIGINT', finish);
