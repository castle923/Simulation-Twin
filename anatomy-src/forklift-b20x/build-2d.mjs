// Fig. 1 — 전동 카운터밸런스 지게차 (B20X-7P급). Anatomy 스킬 kit으로 독립 HTML 한 장을 만든다.
// 단위: 1 world unit = 10 mm (1 cm). x = 포크 방향(앞), y = 좌우, z = 위. 전축(앞바퀴 축) 중심이 x = 0.
// 제원 출처: research/02_지게차_로봇_제원데이터.md 1.1(a), 6.3, 9.1.
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const SKILL = join(HERE, "..", "..", ".claude", "skills", "anatomy");
const k = await import(new URL("file:///" + join(SKILL, "kit", "iso-kit.mjs").replace(/\\/g, "/")).href);
const G = await import(new URL("file:///" + join(SKILL, "kit", "lathe.mjs").replace(/\\/g, "/")).href);
const A = await import(new URL("file:///" + join(SKILL, "kit", "audit.mjs").replace(/\\/g, "/")).href);
const { kitScript } = await import(new URL("file:///" + join(SKILL, "scripts", "inline-kit.mjs").replace(/\\/g, "/")).href);

// ---- 제원 (확인됨) ----
const SPEC = {
  rated: 2000, loadCentre: 500, wheelbase: 1495, lengthToFace: 2125, width: 1119, guard: 2010,
  mastDown: 2150, mastUp: 4350, liftMax: 3300, tiltF: 5, tiltB: 7, turn: 1886, mass: 3461,
  axleEmpty: [1692, 1769], axleLaden: [4871, 590],
};
// 공차 무게중심: 전축 뒤 1495 × 1769/3461 ≈ 764 mm (축하중에서 계산). 높이 550 mm는 추정.
const TRUCK_CG = [-(SPEC.wheelbase * SPEC.axleEmpty[1]) / SPEC.mass / 10, 0, 55];

const W = 600;
const H = 640;
const AZ = 60;
const EL = 24;

// ---- 주요 치수 (cm) ----
const WB = SPEC.wheelbase / 10; // 149.5
const RX = -WB; // 후차축 x
const FW = { r: 22, y0: 41, y1: 56, z: 22 }; // 전륜(구동) 18x7-8급
const RW = { r: 19, y0: 30.5, y1: 41.5, z: 19 }; // 후륜(조향)
const REAR = 38.5 - SPEC.lengthToFace / 10; // -174
const FACE = 38.5; // 포크 면
const LIFT = SPEC.liftMax / 10; // 330
const PALLET = { x0: 39, x1: 149, y: 55 };
const LOAD_TOP = 18.9;

const FLOOR = { x: -200, y: -72, w: 365, d: 150, r: 10 };

const EX = { guard: [0, 0, 80], seat: [0, 0, 62], battery: [0, 92, 0], cw: [-46, 0, 0], mast: [46, 0, 0], wFR: [0, 26, 0], wFL: [0, -26, 0], wRR: [0, 24, 0], wRL: [0, -24, 0], body: [0, 0, 0] };
const STAGGER = ["guard", "seat", "battery", "cw", "mast", "wFR", "wFL", "wRR", "wRL"];
const SPRING = { stagger: 0.06, stiffness: 64, damping: 14.2, substeps: 4 };
const LIFTV = { car: [0, 0, LIFT], inner: [0, 0, LIFT / 2], body: [0, 0, 0] };

const P = k.fitProjection(
  [
    ...k.boxCorners(FLOOR, -6, 0),
    [FACE, -56, LIFT + 106], [FACE, 56, LIFT + 106], [30, -40, 384], [30, 40, 384],
    [-129, -56, 281], [5, 56, 281], [-110, 128, 86], [-110, 128, 30],
    [REAR - 46, -56, 100], [REAR - 46, 56, 100], [PALLET.x1 + 46, 56, 60], [PALLET.x1 + 46, -56, 60],
    [0, 82, 44], [RX, 66, 38],
  ],
  W, H, { pad: 18, azimuth: AZ, elevation: EL },
);
const V = G.viewOf(P);
const KS = G.scaleOf(P);
const at = (p) => k.iso(p, P);
const S = (paths, style) => k.solidSvg(paths, style);
const Ln = (d, style) => k.lineSvg(d, style);
const Dots = (points, style) => k.dotsSvg(points, style);
const path3 = (points, closed = false) => k.pathOf(points.map(at), closed);
const seg = (a, b) => path3([a, b]);

// ---- 부품 정보 (호버 문구, 부모 창 key) ----
const PARTS = {
  mast: { name: "2단 마스트", desc: "외측 레일은 고정, 내측 레일이 리프트 실린더에 밀려 포크 속도의 절반으로 올라간다. 하강 2150 / 상승 4350 mm.", key: "mast" },
  chain: { name: "리프트 체인·체인 시브", desc: "내측 레일 꼭대기 시브에 걸린 체인이 2:1로 캐리지를 끌어올린다. 실린더 1 mm에 포크 2 mm.", key: "mast" },
  liftCyl: { name: "리프트 실린더", desc: "인상 모터(14 kW) 펌프의 유압으로 내측 레일 크로스헤드를 민다. 최대 포크 높이 3300 mm.", key: "mast" },
  tiltCyl: { name: "틸트 실린더", desc: "마스트를 앞으로 5°, 뒤로 7° 기울인다. 앞으로 기울면 짐의 무게중심이 앞으로 나간다.", key: "mast" },
  fork: { name: "캐리지·포크", desc: "정격하중 2000 kg, 하중중심 500 mm. 포크 면은 전축 앞 약 385 mm.", key: "fork" },
  pallet: { name: "팔레트·화물", desc: "1100 × 1100 팔레트. 하중중심은 포크 면에서 550 mm라 허용 하중이 2000×500/550 ≈ 1818 kg로 줄어든다.", key: "fork" },
  guard: { name: "오버헤드 가드", desc: "낙하물로부터 운전자를 보호하는 지붕 틀. 높이 2010 mm.", key: "guard" },
  seat: { name: "운전석·조향 핸들", desc: "배터리 위 후드에 놓인 좌석과 스피너 노브가 달린 핸들, 유압 레버 3개.", key: "guard" },
  beacon: { name: "후방 경광등", desc: "가드 뒤쪽에 달린 황색 회전등. 주행·후진 중 주변에 존재를 알린다.", key: "guard" },
  telematics: { name: "텔레매틱스 유닛", desc: "속도·포크 높이·적재·배터리 상태를 수집해 디지털 트윈으로 보내는 단말.", key: "telematics" },
  battery: { name: "48 V 배터리", desc: "2 V 셀 24개 직렬, 585 Ah(약 28 kWh). 최소 1050 kg로 카운터웨이트 역할도 한다. 옆으로 빼서 교환.", key: "battery" },
  driveAxle: { name: "전륜 구동축·구동 모터 2기", desc: "6.0 kW 모터가 좌우 바퀴를 따로 돌린다. 최고 17 km/h. 짐을 실으면 전축이 4871 kg를 받는다.", key: "driveAxle" },
  steerAxle: { name: "후륜 조향축", desc: "가운데 핀으로 흔들리는 조향 액슬. 이 피벗이 안정 삼각형의 뒤 꼭짓점이다. 외측 회전반경 1886 mm.", key: "steerAxle" },
  counterweight: { name: "카운터웨이트", desc: "포크의 짐과 시소처럼 균형을 잡는 주철 덩어리. 자중 3461 kg 중 큰 몫.", key: "counterweight" },
  frame: { name: "차체 프레임·카울", desc: "구동축·배터리·운전석을 받치는 강판 차체. 근측 배터리 커버는 떼어 낸 상태로 그렸다.", key: null },
};

// ---- 기록기와 아이템 ----
const R = A.recorder(P);
const record = R.solid;
let ctx = { grp: "frame", ex: "body", lift: "body", cls: "" };
const within = (next, fn) => { const keep = ctx; ctx = { ...ctx, ...next }; fn(); ctx = keep; };
let count = 0;
function put(name, ref, svg, shapes, { bias = 0, attrs = "" } = {}) {
  count++;
  return R.put({ name: R.nameFor(name), at: ref, bias, svg, shapes, piece: ctx.lift, grp: ctx.grp, ex: ctx.ex, cls: ctx.cls, attrs });
}
function box(name, [x0, y0, z0], [x1, y1, z1], style = {}, { r = 0.4, steps = 2, bevel = 0, extra = "", inner = "", bias = 0 } = {}) {
  const plan = { x: x0, y: y0, w: x1 - x0, d: y1 - y0, r };
  const shape = record(A.slab(plan, z0, z1 - z0, { name }, steps));
  put(name, [(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2], S(k.slabOf(plan, z0, z1 - z0, P, steps, bevel), { tone: "mid", ...style, inner }) + extra, [shape], { bias });
  return plan;
}
function turned(name, F, profile, style = {}, { extra = "", inner = "", bias = 0, bevel = 0, ref, meta = {} } = {}) {
  const paths = G.solidOf(profile, F, P, { bevel });
  const shape = record(A.solid(F, profile, { name, ...meta }));
  const mid = (profile[0][0] + profile[profile.length - 1][0]) / 2;
  put(name, ref ?? G.add3(F.o, G.mul3(F.a, mid)), S(paths, { tone: "mid", ...style, inner }) + extra, [shape], { bias });
}
const disc = (name, F, s0, s1, r, style, opts) => turned(name, F, [[s0, r], [s1, r]], style, opts);
function ring(name, F, s0, s1, rIn, rOut, style = {}, { extra = "", bias = 0 } = {}) {
  const shape = record(A.ring(F, s0, s1, rIn, rOut, { name }));
  put(name, G.add3(F.o, G.mul3(F.a, (s0 + s1) / 2)), S(G.ringBand(s0, s1, rIn, rOut, F, P), { tone: "mid", ...style }) + extra, [shape], { bias });
}
function ball(name, c, r, style = {}, { bias = 0 } = {}) {
  const shape = record(A.ball(c, r, { name }));
  put(name, c, S(G.sphereOf(c, r, P, { steps: 32 }), { tone: "mid", ...style }), [shape], { bias });
  return shape;
}
const along = (o, a) => G.frameAlong(o, a);
const mirror = (fn) => [1, -1].forEach(fn);

// ---- 바닥 (정적, 정렬 밖) ----
const back = [];
back.push(`<path class="iso-halo" d="${k.haloOf(FLOOR, -6, 6, P)}"/>`);
back.push(S(k.slabOf(FLOOR, -6, 6, P, 8, 1.2), { tone: "lo", inner: Ln(k.sideSeam(FLOOR, -3, P, 8), { tone: "faint" }) }));
back.push(Ln(k.planOutline(k.insetPlan(FLOOR, 5), 0, P), { tone: "faint" }));
{
  const screws = k.corners(FLOOR, 10);
  back.push(Ln(screws.map(([x, y]) => k.ring(x, y, 2.2, 0, P, 16)).join(""), { tone: "lo" }));
  back.push(Dots(screws.map(([x, y]) => at([x, y, 0])), { size: 0.5 }));
  // 바닥 눈금자: 10 cm 눈금, 50 cm 큰 눈금. 축거를 재는 자.
  const strip = { x: -180, y: FLOOR.y + FLOOR.d - 12, w: 330, d: 6, r: 1 };
  back.push(S(k.slabOf(strip, 0, 0.5, P, 3), { tone: "lo", crease: "none" }));
  const ticks = k.topTicks(strip.x + 5, strip.x + strip.w - 5, 10, 5, strip.y, 0.5, [2, 3.6], P);
  back.push(Ln(ticks.minor, { tone: "lo" }), Ln(ticks.major, { tone: "mid" }));
  back.push(Dots([at([strip.x + 2.5, strip.y + 3, 0.5]), at([strip.x + strip.w - 2.5, strip.y + 3, 0.5])], { size: 0.45 }));
  // 통로 안전선: 바닥에 칠한 노란 띠(가장자리에서 가장자리까지).
  back.push(`<path class="fk-lane" d="${path3([[FLOOR.x + 6, -66, 0], [FLOOR.x + FLOOR.w - 6, -66, 0], [FLOOR.x + FLOOR.w - 6, -62, 0], [FLOOR.x + 6, -62, 0]], true)}"/>`);
}
record(A.slab(FLOOR, -6, 6, { name: "stand.floor", ground: true }, 8));

// ---- 바퀴 ----
function wheel(name, cx, side, w, ex, grp) {
  within({ grp, ex, cls: "ft" }, () => {
    const F = along([cx, side * w.y0, w.z], [0, side, 0]);
    const L = w.y1 - w.y0;
    const prof = [[0, w.r - 3], [0.9, w.r - 0.6, 1], [2.2, w.r, 1], [L - 2.2, w.r, 1], [L - 0.9, w.r - 0.6, 1], [L, w.r - 3]];
    const tread = k.fadedSvg(G.ribsOf(F, 2.2, L - 2.2, w.r, 30, P, { fade: [0.1, 0.55], seams: true }), { tone: "lo" });
    turned(`${name}.tire`, F, prof, { tone: "mid" }, { extra: tread });
    within({ cls: "" }, () => {
      const rim = w.r * 0.58;
      const nuts = Dots(G.dotsOf(F, L + 0.8, rim * 0.68, 6, P, { all: true }), { size: 0.5, tone: "hi" });
      disc(`${name}.rim`, F, L, L + 0.8, rim, { tone: "mid" }, { bevel: 0.3, extra: nuts });
      disc(`${name}.hub`, F, L + 0.8, L + 2, rim * 0.42, { tone: "hi" });
    });
  });
}
wheel("wheel.FR", 0, 1, FW, "wFR", "driveAxle");
wheel("wheel.FL", 0, -1, FW, "wFL", "driveAxle");
wheel("wheel.RR", RX, 1, RW, "wRR", "steerAxle");
wheel("wheel.RL", RX, -1, RW, "wRL", "steerAxle");

// ---- 전륜 구동축과 모터 2기 ----
within({ grp: "driveAxle" }, () => {
  mirror((s) => box("axle.gear", [-5, s > 0 ? 30 : -41, 15], [5, s > 0 ? 41 : -30, 29], { tone: "mid" }, { r: 1.2, steps: 3, bevel: 0.4 }));
  box("axle.diff", [-6, -12, 13], [6, 12, 31], { tone: "mid" }, { r: 2, steps: 3, bevel: 0.5 });
  mirror((s) => {
    const F = along([0, s * 12, 22], [0, s, 0]);
    const ribs = k.fadedSvg(G.ribsOf(F, 2, 16, 8.5, 22, P, { fade: [0.1, 0.55], seams: true }), { tone: "lo" });
    disc("axle.motor", F, 0, 18, 8.5, { tone: "hi" }, { extra: ribs });
  });
});

// ---- 후륜 조향축 ----
within({ grp: "steerAxle" }, () => {
  box("steer.beam", [RX - 3.5, -25.5, 15], [RX + 3.5, 25.5, 23], { tone: "mid" }, { r: 0.8, steps: 2, bevel: 0.4 });
  mirror((s) => {
    const F = G.frameOf([RX, s * 28, 0], [0, 0, 1], [1, 0, 0], [0, 1, 0]);
    disc("steer.kingpin", F, 13, 25, 2.5, { tone: "hi" });
  });
  disc("steer.pivot", along([RX - 6, 0, 27], [1, 0, 0]), 0, 12, 4, { tone: "hi" }, { bevel: 0.3 });
  box("steer.bracket", [RX - 4.5, -6, 31], [RX + 4.5, 6, 40], { tone: "mid" });
  const cylF = along([RX + 6, -14, 19], [0, 1, 0]);
  disc("steer.cyl", cylF, 0, 28, 2.5, { tone: "mid" }, { bevel: 0.2 });
  mirror((s) => {
    disc("steer.rod", along([RX + 6, s * 14, 19], [0, s, 0]), 0, 8, 1.1, { tone: "hi" });
    box("steer.arm", [RX + 3.5, s > 0 ? 22 : -25, 16.5], [RX + 8.5, s > 0 ? 25 : -22, 21.5], { tone: "mid" });
  });
});

// ---- 차체 프레임, 카울, 운전 데크 ----
within({ grp: "frame", cls: "fy" }, () => {
  box("frame.rear", [-122, -56, 10], [-26, 56, 30], { tone: "mid" }, { r: 1, steps: 3, bevel: 0.6, inner: Ln(k.sideSeam({ x: -122, y: -56, w: 96, d: 112, r: 1 }, 20, P, 3), { tone: "faint" }) });
  box("frame.front", [-26, -40, 10], [-8.5, 40, 30], { tone: "mid" }, { r: 1, steps: 3, bevel: 0.6 });
  box("body.wallFar", [-122, -56, 30], [-28, -52, 92], { tone: "mid" }, { r: 0.6 });
  box("body.wallFront", [-28, -56, 30], [-26, 56, 92], { tone: "mid" }, { r: 0.6 });
  within({ cls: "" }, () => {
    const tread = Dots(k.dotGrid(-24, -36, 7, 15, 5, 33, P).map((p) => p), { size: 0.4, tone: "lo" });
    box("deck.plate", [-26, -40, 30], [-8.5, 40, 33], { tone: "mid" }, { r: 0.8, extra: tread });
  });
  mirror((s) => box("body.fender", [-26, s > 0 ? 40 : -57, 46], [22, s > 0 ? 57 : -40, 49], { tone: "mid" }, { r: 2, steps: 3, bevel: 0.5 }));
  box("body.cowl", [-14, -26, 33], [4, 26, 92], { tone: "mid" }, { r: 3, steps: 4, bevel: 0.8, inner: Ln(k.sideSeam({ x: -14, y: -26, w: 18, d: 52, r: 3 }, 80, P, 4), { tone: "faint" }) });
  mirror((s) => box("tilt.lug", [-14, s > 0 ? 34 : -40, 33], [-6, s > 0 ? 40 : -34, 44], { tone: "mid" }, { r: 0.5 }));
});

// ---- 배터리 (근측 커버를 떼어 냄) ----
within({ grp: "battery", ex: "battery", cls: "fb" }, () => {
  const B = { x0: -110, x1: -28, y0: -36, y1: 36, z0: 30, z1: 86 };
  // 옆면: 셀 열 6개의 칸막이 선(바닥에서 위까지), 근측 면 y = y1.
  const cols = [1, 2, 3, 4, 5].map((i) => B.x0 + ((B.x1 - B.x0) * i) / 6);
  const side = cols.map((x) => seg([x, B.y1, B.z0], [x, B.y1, B.z1])).join("") + cols.map((x) => seg([x, B.y0, B.z1], [x, B.y1, B.z1])).join("");
  const rows = [1, 2, 3].map((j) => B.y0 + ((B.y1 - B.y0) * j) / 4);
  const top = rows.map((y) => seg([B.x0, y, B.z1], [B.x1, y, B.z1])).join("");
  // 셀마다 +/− 단자 두 개, 셀 사이 연결 띠.
  const posts = [];
  const straps = [];
  for (let i = 0; i < 6; i++) for (let j = 0; j < 4; j++) {
    const cx = B.x0 + ((B.x1 - B.x0) * (i + 0.5)) / 6;
    const cy = B.y0 + ((B.y1 - B.y0) * (j + 0.5)) / 4;
    posts.push(at([cx - 3.4, cy, B.z1]), at([cx + 3.4, cy, B.z1]));
    if (i < 5) straps.push(seg([cx + 3.4, cy, B.z1], [cx + (B.x1 - B.x0) / 6 - 3.4, cy, B.z1]));
  }
  const inner = Ln(side + top, { tone: "lo" }) + Ln(straps.join(""), { tone: "mid" }) + Dots(posts, { size: 0.55, tone: "hi" });
  box("battery.case", [B.x0, B.y0, B.z0], [B.x1, B.y1, B.z1], { tone: "mid" }, { r: 1, steps: 3, bevel: 0.6, extra: inner });
  // 인양 고리 4개, 커넥터(플러그), 상태 표시 창.
  const eyes = [[B.x0 + 4, B.y0 + 4], [B.x1 - 4, B.y0 + 4], [B.x0 + 4, B.y1 - 4], [B.x1 - 4, B.y1 - 4]];
  within({ cls: "" }, () => {
    eyes.forEach(([x, y]) => disc("battery.eye", G.frameOf([x, y, 0], [0, 0, 1], [1, 0, 0], [0, 1, 0]), B.z1, B.z1 + 1.6, 1.8, { tone: "hi" }));
    box("battery.plug", [-44, 16, B.z1], [-34, 30, B.z1 + 4.5], { tone: "hi" }, { r: 1, steps: 3, bevel: 0.4, extra: Dots([at([-39, 20, B.z1 + 4.5]), at([-39, 26, B.z1 + 4.5])], { size: 0.5, tone: "lo" }) });
  });
});

// ---- 후드, 좌석, 조향 핸들, 레버 ----
within({ grp: "seat", ex: "seat" }, () => {
  within({ cls: "fy" }, () => box("hood", [-122, -56, 92], [-26, 56, 96], { tone: "mid" }, { r: 2, steps: 3, bevel: 0.6, inner: Ln(k.planOutline({ x: -116, y: -50, w: 84, d: 100, r: 3 }, 96, P, 3), { tone: "faint" }) }));
  box("seat.base", [-102, -22, 96], [-74, 22, 102], { tone: "lo" }, { r: 1.5, steps: 3 });
  box("seat.cushion", [-105, -24, 102], [-71, 24, 110], { tone: "mid" }, { r: 4, steps: 5, bevel: 1, inner: Ln(k.sideSeam({ x: -105, y: -24, w: 34, d: 48, r: 4 }, 106, P, 5), { tone: "faint" }) });
  box("seat.back", [-110, -23, 110], [-103, 23, 138], { tone: "mid" }, { r: 3, steps: 4, bevel: 0.8 });
});
within({ grp: "seat" }, () => {
  const dir = G.unit3([-0.55, 0, 0.835]);
  const F = along([-10, 0, 92 + 2.2 * Math.sqrt(1 - dir[2] * dir[2]) + 0.02], dir);
  disc("steer.column", F, 0, 24, 2.2, { tone: "mid" });
  const spokesD = [0, 2.1, 4.2].map((a) => path3([G.pointOf(F, 25.05, 3.5, a), G.pointOf(F, 25.05, 12.3, a)])).join("");
  disc("steer.dish", F, 24, 25, 14.6, { tone: "lo" }, { extra: Ln(spokesD, { tone: "lo" }) });
  const rimF = F;
  ring("steer.rim", rimF, 25, 26, 12.4, 14.6, { tone: "hi" });
  disc("steer.hub", F, 25, 26.2, 3.4, { tone: "hi" });
  const knob = G.pointOf(F, 26, 13.5, 0.6);
  disc("steer.knob", along(knob, dir), 0, 3.4, 1.4, { tone: "hi" });
  [12, 16, 20].forEach((y) => {
    const LF = G.frameOf([0, y, 0], [0, 0, 1], [1, 0, 0], [0, 1, 0]);
    disc("lever.stem", LF, 92, 103, 0.6, { tone: "hi" });
    ball("lever.knob", [0, y, 104.6], 1.6, { tone: "hi" });
  });
  box("dash.display", [-13, -21, 92], [-6, -8, 97], { tone: "lo" }, { r: 0.8, extra: Ln(k.planOutline({ x: -12, y: -20, w: 5, d: 11, r: 0.6 }, 97, P, 2), { tone: "mid" }) });
});

// ---- 카운터웨이트 ----
within({ grp: "counterweight", ex: "cw", cls: "fy" }, () => {
  const top = { x: REAR, y: -56, w: -122 - REAR, d: 112, r: 16 };
  const grille = [0, 1, 2, 3].map((i) => k.planOutline({ x: REAR + 8, y: -30 + i * 16, w: 30, d: 3.2, r: 1.4 }, 100, P, 2)).join("");
  box("cw.upper", [REAR, -56, 40], [-122, 56, 100], { tone: "mid" }, { r: 16, steps: 10, bevel: 1.4, inner: Ln(k.sideSeam(top, 70, P, 10), { tone: "faint" }), extra: Ln(grille, { tone: "lo" }) });
  box("cw.lower", [REAR, -26, 10], [-160, 26, 40], { tone: "mid" }, { r: 4, steps: 4, bevel: 0.6 });
  // 견인 핀 구멍과 뒷면 조명 렌즈 2개.
  within({ cls: "" }, () => mirror((s) => disc("cw.lamp", along([REAR, s * 30, 84], [-1, 0, 0]), 0, 1.6, 3, { tone: "hi" })));
});

// ---- 오버헤드 가드, 텔레매틱스, 경광등, 전조등 ----
within({ grp: "guard", ex: "guard" }, () => {
  mirror((s) => {
    const y = s > 0 ? [47, 52] : [-52, -47];
    box("guard.postF", [8, y[0], 49], [13, y[1], 195], { tone: "mid" }, { r: 1.2, steps: 3, bevel: 0.4 });
    box("guard.postR", [-127, y[0], 100], [-122, y[1], 195], { tone: "mid" }, { r: 1.2, steps: 3, bevel: 0.4 });
    disc("guard.lamp", along([13, s * 49.5, 172], [1, 0, 0]), 0, 2.4, 3, { tone: "hi" }, { extra: "" });
  });
  // 앞 가로대는 가운데 용접 이음에서 둘로 나눠 그린다(좌우가 마스트·기둥과 서로 다른 깊이로 겹친다).
  box("guard.barF", [5, -54, 195], [15, 0, 201], { tone: "mid" }, { r: 0.4, bevel: 0.5 });
  box("guard.barF", [5, 0, 195], [15, 54, 201], { tone: "mid" }, { r: 0.4, bevel: 0.5 });
  box("guard.barR", [-129, -54, 195], [-119, 54, 201], { tone: "mid" }, { r: 1, steps: 3, bevel: 0.5 });
  mirror((s) => box("guard.side", [-119, s > 0 ? 49 : -54, 195], [5, s > 0 ? 54 : -49, 201], { tone: "mid" }, { r: 0.4 }));
  [-30, -10, 10, 30].forEach((y) => box("guard.slat", [-119, y - 2.5, 196], [5, y + 2.5, 200], { tone: "lo" }, { r: 0.4 }));
});
within({ grp: "telematics", ex: "guard" }, () => {
  const led = Dots([at([-94, -2, 202.5])], { size: 0.8, tone: "hi" });
  box("telem.box", [-108, -8, 200], [-94, 8, 205], { tone: "hi" }, { r: 1.2, steps: 3, bevel: 0.5, inner: Ln(k.sideSeam({ x: -108, y: -8, w: 14, d: 16, r: 1.2 }, 202.5, P, 3), { tone: "faint" }), extra: `<g class="fk-led">${led}</g>` });
  disc("telem.antenna", G.frameOf([-100, 4, 0], [0, 0, 1], [1, 0, 0], [0, 1, 0]), 205, 219, 0.6, { tone: "hi" });
  ball("telem.tip", [-100, 4, 219.8], 0.9, { tone: "hi" });
});
within({ grp: "beacon", ex: "guard" }, () => {
  const F = G.frameOf([-124, 42, 0], [0, 0, 1], [1, 0, 0], [0, 1, 0]);
  disc("beacon.base", F, 201, 203.4, 3.4, { tone: "mid" });
  within({ cls: "fl" }, () => turned("beacon.lens", F, [[203.4, 2.9], [205, 2.9, 1], [207, 2.4, 1], [208.4, 1.4, 1], [209, 0]], { tone: "hi" }, { bias: 0.1 }));
});

// ---- 마스트 (외측 고정, 내측 1/2 인상) ----
const OUT = { x0: 23.5, x1: 29.5, z0: 6, z1: 215 };
const INN = { x0: 27.5, x1: 33.5, z0: 16, z1: 213 };
within({ grp: "mast", ex: "mast" }, () => {
  mirror((s) => {
    const y = s > 0 ? [33, 40] : [-40, -33];
    box("mast.outer", [OUT.x0, y[0], OUT.z0], [OUT.x1, y[1], OUT.z1], { tone: "mid" }, { r: 0.6, bevel: 0.4, inner: Ln([60, 120, 180].map((z) => k.sideSeam({ x: OUT.x0, y: y[0], w: 6, d: 7, r: 0.6 }, z, P, 2)).join(""), { tone: "faint" }) });
    box("mast.bracket", [5, y[0], 16], [OUT.x0, y[1], 26], { tone: "mid" }, { r: 0.6, extra: Dots([at([9, s * 36.5, 26]), at([19, s * 36.5, 26])], { size: 0.5 }) });
    box("tilt.lugB", [19, s > 0 ? 34 : -40, 88], [OUT.x0, s > 0 ? 40 : -34, 96], { tone: "mid" }, { r: 0.4 });
  });
  box("mast.tieLow", [13, -33, 8], [OUT.x1, 33, 16], { tone: "mid" }, { r: 0.8, bevel: 0.4 });
  box("mast.tieTop", [24.5, -33, 196], [27, 33, 204], { tone: "mid" }, { r: 0.4 });
});
within({ grp: "tiltCyl", ex: "mast" }, () => {
  mirror((s) => {
    const a = [-10, s * 37, 47];
    const b = [16, s * 37, 92];
    const d = G.sub3(b, a);
    const L = G.len3(d);
    const F = along(a, G.unit3(d));
    const pinA = ball("tilt.pinA", a, 3, { tone: "hi" });
    const pinB = ball("tilt.pinB", b, 3, { tone: "hi" });
    turned("tilt.barrel", F, [[1.8, 2.4], [30, 2.4]], { tone: "mid" }, { bevel: 0.2, meta: { seated: true, cut: pinA } });
    disc("tilt.rod", F, 30, L - Math.sqrt(9 - 1.44), 1.2, { tone: "hi" }, { meta: { seated: true, cut: pinB } });
  });
});
const ROD = { z: 150, top: 207, stroke: LIFT / 2 };
within({ grp: "liftCyl", ex: "mast" }, () => {
  mirror((s) => {
    const F = G.frameOf([18, s * 20, 0], [0, 0, 1], [1, 0, 0], [0, 1, 0]);
    disc("lift.barrel", F, 16, ROD.z, 3.5, { tone: "mid" }, { inner: Ln(G.arcOf(F, 40, 3.5, P) + G.arcOf(F, 140, 3.5, P), { tone: "faint" }) });
    box("chain.anchor", [21, s > 0 ? 21.5 : -26.5, ROD.z], [25, s > 0 ? 26.5 : -21.5, ROD.z + 3], { tone: "hi" }, { r: 0.4 });
  });
});
within({ grp: "liftCyl", ex: "mast", lift: "inner" }, () => {
  mirror((s) => {
    const F = along([18, s * 20, ROD.z], [0, 0, 1]);
    const rod = G.rodOut(F, 0, ROD.top - ROD.z, 2, P, { stroke: ROD.stroke });
    const id = `rod${s > 0 ? "R" : "L"}`;
    const svg = `<clipPath id="${id}"><path data-hold d="${rod.clip}"/></clipPath><g clip-path="url(#${id})">${S(rod.paths, { tone: "hi" })}</g>`;
    const shape = record(A.slide(F, 0, ROD.top - ROD.z, 2, { name: "lift.rod" }));
    put("lift.rod", G.add3(F.o, [0, 0, 28]), svg, [shape], { attrs: " data-rod" });
  });
});
within({ grp: "mast", ex: "mast", lift: "inner" }, () => {
  mirror((s) => {
    const y = s > 0 ? [27, 33] : [-33, -27];
    box("mast.inner", [INN.x0, y[0], INN.z0], [INN.x1, y[1], INN.z1], { tone: "hi" }, { r: 0.6, bevel: 0.4 });
  });
  box("mast.crosshead", [14, -27, 207], [28, 27, 213], { tone: "mid" }, { r: 0.8, bevel: 0.4, extra: Ln([18, -18].map((y) => k.planOutline({ x: 22, y: y - 1.6, w: 10, d: 3.2, r: 1.2 }, 213, P, 2)).join(""), { tone: "lo" }) });
});
within({ grp: "chain", ex: "mast", lift: "inner" }, () => {
  mirror((s) => {
    const F = along([27, s * 24 - 1.5, 217], [0, 1, 0]);
    const wrap = path3(Array.from({ length: 13 }, (_, i) => { const t = Math.PI - (i / 12) * Math.PI; return [27 + Math.cos(t) * 4, s * 24 + 1.6, 217 + Math.sin(t) * 4]; }));
    disc("chain.sheave", F, 0, 3, 4, { tone: "hi" }, { extra: Ln(wrap, { tone: "mid" }) + Dots([at([27, s * 24 + 1.5, 217])], { size: 0.6, tone: "lo" }) });
  });
});

// ---- 캐리지, 백레스트, 포크, 팔레트, 화물 (포크 속도로 인상) ----
within({ grp: "fork", ex: "mast", lift: "car" }, () => {
  mirror((s) => box("car.side", [29, s > 0 ? 21 : -27, 6], [INN.x1, s > 0 ? 27 : -21, 40], { tone: "mid" }, { r: 0.4 }));
  box("car.barLow", [INN.x1, -46, 6], [35.5, 46, 14], { tone: "hi" }, { r: 0.6, bevel: 0.3 });
  box("car.barUp", [INN.x1, -46, 30], [35.5, 46, 40], { tone: "hi" }, { r: 0.6, bevel: 0.3, extra: Ln(k.sideTicks(-44, 44, 4, 5, 35.5, 40, [1, 2], P, "y").minor, { tone: "lo" }) });
  mirror((s) => box("car.post", [INN.x1, s > 0 ? 42 : -46, 40], [35.5, s > 0 ? 46 : -42, 101], { tone: "mid" }, { r: 0.4 }));
  box("car.topBar", [INN.x1, -46, 101], [35.5, 46, 105], { tone: "mid" }, { r: 0.4 });
  [-28, -14, 0, 14, 28].forEach((y) => box("car.slat", [INN.x1 + 0.4, y - 1, 40], [35.1, y + 1, 101], { tone: "lo" }, { r: 0.3 }));
  mirror((s) => {
    const y = s > 0 ? [25, 35] : [-35, -25];
    box("fork.shank", [35.5, y[0], 0.5], [FACE, y[1], 41], { tone: "hi" }, { r: 0.6, bevel: 0.3 });
    box("fork.blade", [FACE, y[0], 0.5], [145.5, y[1], 4.5], { tone: "hi" }, { r: 1.5, steps: 3, bevel: 0.4 });
  });
});
within({ grp: "pallet", ex: "mast", lift: "car", cls: "fw" }, () => {
  const { x0, x1, y } = PALLET;
  [x0 + 6, (x0 + x1) / 2, x1 - 6].forEach((x) => box("pallet.bottom", [x - 6, -y, 4.5], [x + 6, y, 6.7], { tone: "lo" }, { r: 0.3 }));
  [-y + 5, 0, y - 5].forEach((yy) => box("pallet.stringer", [x0, yy - 5, 6.7], [x1, yy + 5, 16.7], { tone: "mid" }, { r: 0.3 }));
  [0, 1, 2, 3, 4].forEach((i) => { const x = x0 + 6 + i * 24.5; box("pallet.deck", [x - 6, -y, 16.7], [x + 6, y, LOAD_TOP], { tone: "mid" }, { r: 0.3, extra: Dots([at([x, -y + 5, LOAD_TOP]), at([x, 0, LOAD_TOP]), at([x, y - 5, LOAD_TOP])], { size: 0.45, tone: "lo" }) }); });
});
within({ grp: "pallet", ex: "mast", lift: "car", cls: "fc" }, () => {
  [[40.5, 92.5], [95.5, 147.5]].forEach(([a, b]) => [[-53, -1], [1, 53]].forEach(([c, d]) => {
    const tape = Ln(path3([[(a + b) / 2, c, LOAD_TOP + 44], [(a + b) / 2, d, LOAD_TOP + 44]]), { tone: "lo" });
    const label = Ln(k.planOutline({ x: a + 8, y: d, w: 14, d: 0.01, r: 0 }, LOAD_TOP + 30, P, 1), { tone: "faint" });
    box("load.box", [a, c, LOAD_TOP], [b, d, LOAD_TOP + 44], { tone: "mid" }, { r: 0.6, extra: tape });
  }));
});

// 체인 가닥: 모양은 정지 상태 기준으로 기록해 정렬에만 쓰고, 선은 매 프레임 다시 그린다.
// 앞 가닥은 캐리지와 함께(아래 고정점 근처만 기록), 뒤 가닥은 고정 마스트에 기록한다.
[24, -24].forEach((y) => {
  const node = `<path class="iso-line" data-tone="mid" style="stroke-width:1.3" d=""/><g class="iso-dots"></g>`;
  within({ grp: "chain", ex: "mast", lift: "car" }, () => put("chain.front", [31, y, 50], node, [A.tube([[31, y, 40], [31, y, 60]], 0.65)], { attrs: ` data-chain="${y}" data-side="front"` }));
  within({ grp: "chain", ex: "mast", lift: "body" }, () => put("chain.back", [23, y, 176], node, [A.tube([[23, y, ROD.z + 3], [23, y, 200]], 0.65)], { attrs: ` data-chain="${y}" data-side="back"` }));
});

// ---- 깊이 정렬: 인상 상태 0~1까지 실제 깊이로 키를 맞춘다 ----
const LIFT_STATES = [0, 0.15, 0.3, 0.5, 0.7, 0.85, 1].map((t) => ({ label: `lift ${t}`, shares: { inner: t, car: t, body: 0 } }));
// 리프트 조각을 기록기의 이동 벡터로 등록해 settle이 인상 상태를 포즈로 쓴다.
for (const item of R.items) item.move = LIFTV[item.piece];
for (const shape of R.solids) shape.move = LIFTV[shape.piece] ?? [0, 0, 0];
A.settle(R, P, { states: LIFT_STATES });
R.items.sort((a, b) => a.key - b.key);

const exOf = (name) => EX[name];
const nodeSvg = (item) => {
  const m = exOf(item.ex);
  const l = LIFTV[item.piece];
  return `<g class="it${item.cls ? " " + item.cls : ""}" data-g="${item.grp}" data-ex="${item.ex}" data-lift="${item.piece}" data-k="${item.key.toFixed(3)}" data-m="${m.join(",")}" data-l="${l.join(",")}"${item.attrs}>${item.svg}</g>`;
};
const nodes = R.items.map(nodeSvg);

// ---- 안정 삼각형 오버레이 (전륜 접지 2점 + 후차축 피벗) ----
const TRI = [[0, FW.y0 + (FW.y1 - FW.y0) / 2, 0], [0, -(FW.y0 + (FW.y1 - FW.y0) / 2), 0], [RX, 0, 0]];
const overlay = [
  `<g class="fk-overlay" aria-hidden="true">`,
  `<path class="fk-tri" d="${path3(TRI, true)}"/>`,
  `<path class="fk-tri-axis" d="${path3([[RX, 0, 0], [0, 0, 0]])}"/>`,
  Dots(TRI.map(at), { size: 1.6, tone: "hi" }).replace("iso-dots", "iso-dots fk-tri-dots"),
  `<path class="fk-plumb" data-plumb d=""/>`,
  `<circle class="fk-cg-floor" data-cgfloor r="2.6" cx="0" cy="0"/>`,
  `<circle class="fk-cg" data-cg r="3.2" cx="0" cy="0"/>`,
  `<circle class="fk-cg-core" data-cgcore r="1.1" cx="0" cy="0"/>`,
  `</g>`,
].join("");

const LABEL = "전동 카운터밸런스 지게차 B20X-7P급의 아이소메트릭 도면. 2단 마스트와 리프트 체인, 캐리지와 포크, 틸트·리프트 실린더, 오버헤드 가드, 운전석, 48 V 배터리, 전륜 구동축과 모터 2기, 후륜 조향축, 카운터웨이트, 바퀴 4개, 텔레매틱스 유닛과 경광등을 그렸다. 바닥에는 전륜 두 접지점과 후차축 피벗을 잇는 안정 삼각형과 합성 무게중심의 투영점이 표시된다.";
const svg = k.figureSvg({ width: W, height: H, label: LABEL, body: [...back, `<g class="fk-items">${nodes.join("")}</g>`, overlay] }).replace(` xmlns="http://www.w3.org/2000/svg"`, "");

const DATA = {
  P, V,
  EX: k.axisVector(P, [1, 0, 0]), EY: k.axisVector(P, [0, 1, 0]), EZ: k.axisVector(P, [0, 0, 1]),
  spring: SPRING, stagger: STAGGER, lift: LIFT,
  parts: PARTS,
  truck: { mass: SPEC.mass, cg: TRUCK_CG },
  load: { x: FACE + (PALLET.x1 - PALLET.x0) / 2, zAboveFork: LOAD_TOP - 0.5 + 22, pivotZ: 21, tilt: SPEC.tiltF },
  rated: { kg: SPEC.rated, centre: SPEC.loadCentre },
  chain: { front: 31, back: 23, anchorZ: ROD.z + 3, carZ: 40, sheaveZ: 217, crossZ: 207 },
  rx: RX,
};
const LIVE = readFileSync(join(HERE, "live.js"), "utf8").replace("__DATA__", JSON.stringify(DATA));
const CSS = readFileSync(join(HERE, "forklift.css"), "utf8");

const corners = `
<div class="fk-top">
  <div class="fk-title"><span class="fk-fig">Fig. 1 — 전동 카운터밸런스 지게차 (B20X-7P급)</span><span class="fk-cgline" data-cgline>무게중심 투영 계산 중</span></div>
  <div class="fk-ctl"><span class="fk-state" data-state>대기</span><button type="button" class="fk-btn" data-explode aria-pressed="false">분해</button></div>
</div>`;
const bottom = `
<div class="fk-bottom">
  <div class="fk-info" data-info aria-live="polite"><b data-info-name>부품에 마우스를 올려 보세요</b><span data-info-desc>분해 버튼(E) · ↑↓ 포크 인상 · 바닥의 선은 안정 삼각형, 점은 무게중심 투영</span></div>
  <div class="fk-readout" data-readout>
    <div class="fk-cell"><span>속도</span><b data-v="속도">정지</b></div>
    <div class="fk-cell"><span>포크 높이</span><b data-v="포크 높이">0.00 m</b></div>
    <div class="fk-cell"><span>적재</span><b data-v="적재">공차</b></div>
    <div class="fk-cell"><span>배터리</span><b data-v="배터리">100%</b></div>
  </div>
</div>`;
const html = `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>지게차 B20X-7P 도면</title><style>${k.ISO_CSS}${CSS}</style></head><body class="iso" data-theme="dark"><main class="fk"><figure class="iso-figure fk-figure"><div class="iso-plate fk-plate">${corners}<div class="iso-stage fk-stage" tabindex="0" role="group" aria-label="지게차 도면. 부품에 포인터를 올리면 이름과 설명이 나온다. E 또는 스페이스로 분해, 위아래 화살표로 포크 높이를 바꾼다.">${svg}</div>${bottom}</div></figure></main><script type="module">${(kitScript() + LIVE).replace(/<\/(script)/gi, "<\\/$1")}</script></body></html>`;

const OUTFILE = join(HERE, "..", "..", "app", "public", "anatomy", "forklift-b20x.html");
writeFileSync(join(HERE, "forklift-b20x.html"), html);
writeFileSync(OUTFILE, html);
console.log("wrote", OUTFILE, `${(html.length / 1024).toFixed(0)} KB`, `${R.items.length} items`, `scale ${KS.toFixed(3)}`);

if (process.argv.includes("--cycles")) {
  const { items, overlaps } = R.settled;
  const edges = new Map();
  for (const p of overlaps.pairs) { const [fa, fb] = p.front; const L = overlaps.least; if (fa.area >= L && fb.area >= L) continue; const add = (f, b) => { if (!edges.has(b)) edges.set(b, new Set()); edges.get(b).add(f); }; if (fa.area >= L) add(p.a, p.b); if (fb.area >= L) add(p.b, p.a); }
  for (const d of R.settled.solved.dropped ?? []) {
    // 경로: d.front 뒤에 그려야 하는 것들을 따라가 d.back에 닿는지
    const prev = new Map([[d.front, -1]]); const queue = [d.front];
    while (queue.length) { const n = queue.shift(); if (n === d.back) break; for (const m of edges.get(n) ?? []) if (!prev.has(m)) { prev.set(m, n); queue.push(m); } }
    const path = []; let n = d.back; while (n !== undefined && n !== -1) { path.push(items[n].name); n = prev.get(n); }
    console.log("cycle:", items[d.front].name, "->", path.reverse().join(" -> "));
  }
}
if (process.argv.includes("--dropped")) for (const d of R.settled.solved.dropped ?? []) console.log("dropped", JSON.stringify(d).slice(0, 300));
A.auditOrExit(R, P, {});
