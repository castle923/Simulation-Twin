// Fig. 1 — 전동 카운터밸런스 지게차 (B20X-7P급), 회전 가능한 3D(turn) 모드.
// 단위: 1 world unit = 10 mm (1 cm). x = 포크 방향(앞), y = 좌우, z = 위. 전축(앞바퀴 축) 중심이 x = 0.
// 제원 출처: research/02_지게차_로봇_제원데이터.md 1.1(a), 6.3, 9.1. (2D 판은 build-2d.mjs)
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const SKILL = join(HERE, "..", "..", ".claude", "skills", "anatomy");
const imp = (p) => import(pathToFileURL(join(SKILL, p)).href);
const k = await imp("kit/iso-kit.mjs");
const G = await imp("kit/lathe.mjs");
const A = await imp("kit/audit.mjs");
const { turning } = await imp("kit/turn-build.mjs");
const TA = await imp("kit/turn-audit.mjs");
const { turnScript } = await imp("scripts/inline-kit.mjs");
const argv = process.argv.slice(2);

// ---- 제원 (확인됨) ----
const SPEC = { rated: 2000, loadCentre: 500, wheelbase: 1495, lengthToFace: 2125, liftMax: 3300, tiltF: 5, mass: 3461, axleEmpty: [1692, 1769] };
// 공차 무게중심: 전축 뒤 1495 × 1769/3461 ≈ 764 mm (축하중에서 계산). 높이 550 mm는 추정.
const TRUCK_CG = [-(SPEC.wheelbase * SPEC.axleEmpty[1]) / SPEC.mass / 10, 0, 55];

export const W = 600;
export const H = 560;
const AZ = 45;
const EL = 26;
const PIV = -15; // 회전 중심(차체 길이 가운데쯤)

const WB = SPEC.wheelbase / 10;
const RX = -WB;
const FW = { r: 22, y0: 41, y1: 56, z: 22 };
const RW = { r: 19, y0: 30.5, y1: 41.5, z: 19 };
const REAR = 38.5 - SPEC.lengthToFace / 10;
const FACE = 38.5;
const LIFT = SPEC.liftMax / 10;
const PALLET = { x0: 39, x1: 149, y: 55 };
const LOAD_TOP = 18.9;
const FLOOR = { x: -192, y: -64, w: 352, d: 128, r: 10 };

export const EX = { guard: [0, 0, 1, 80], seat: [0, 0, 1, 62], battery: [0, 1, 0, 92], cw: [-1, 0, 0, 46], mast: [1, 0, 0, 46], wFR: [0, 1, 0, 26], wFL: [0, -1, 0, 26], wRR: [0, 1, 0, 24], wRL: [0, -1, 0, 24] };
export const STAGGER = ["guard", "seat", "battery", "cw", "mast", "wFR", "wFL", "wRR", "wRL"];
export const SPRING = { stagger: 0.06, stiffness: 64, damping: 14.2, substeps: 4 };
export const TILT = [-14, 16];

const ring = (r, z, n = 24) => Array.from({ length: n }, (_, i) => [PIV + r * Math.cos((i / n) * 2 * Math.PI), r * Math.sin((i / n) * 2 * Math.PI), z]);
export const P = k.fitProjection([...ring(196, -6), ...ring(60, LIFT + 106), ...ring(125, 205), ...ring(205, 60, 12)], W, H, { pad: 8, azimuth: AZ, elevation: EL });
const V = G.viewOf(P);
const KS = G.scaleOf(P);

export const R = A.recorder(P, { ground: (shape) => String(shape.name).startsWith("stand.") });
export const T = turning(P, { recorder: R });
const rad = (AZ * Math.PI) / 180;
const tilt = T.group("tilt", { hinge: { point: [PIV, 0, 0], axis: [-Math.sin(rad), Math.cos(rad), 0], range: TILT } });
const truck = T.group("truck", { parent: tilt, turn: { pivot: [PIV, 0] } });
const slide = (name) => T.group(name, { parent: truck, slide: { direction: EX[name].slice(0, 3), travel: EX[name][3] } });
const GR = Object.fromEntries(STAGGER.map((n) => [n, slide(n)]));
const inner = T.group("inner", { parent: GR.mast, slide: { direction: [0, 0, 1], travel: LIFT / 2 } });
const car = T.group("car", { parent: GR.mast, slide: { direction: [0, 0, 1], travel: LIFT } });
const layer = T.layer("truck");
T.stack(["truck"]);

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
  "stand.floor": { name: "작업장 바닥", desc: "바닥 눈금은 10 cm 간격. 지게차와 함께 돌아간다.", key: null },
};

// ---- 부품 헬퍼: 이름은 "그룹|색|번호" ----
let ctx = { grp: "frame", group: truck, cls: "n" };
const within = (next, fn) => { const keep = ctx; ctx = { ...ctx, ...next }; fn(); ctx = keep; };
let serial = 0;
const nm = (base) => `${ctx.grp}|${ctx.cls}|${base}#${serial++}`;
const VERT = (x, y) => G.frameOf([x, y, 0], [0, 0, 1], [1, 0, 0], [0, 1, 0]);
const along = (o, a) => G.frameAlong(o, a);
const mirror = (fn) => [1, -1].forEach(fn);
function box(base, [x0, y0, z0], [x1, y1, z1], { r = 0.4, steps = 2, bevel = 0, tone = "mid", lit, details } = {}) {
  const rr = Math.min(r, (x1 - x0) / 2 - 1e-3, (y1 - y0) / 2 - 1e-3);
  return T.prism({ name: nm(base), group: ctx.group, layer, plan: { x: x0, y: y0, w: x1 - x0, d: y1 - y0, r: Math.max(0, rr) }, z: z0, h: z1 - z0, steps, bevel, tone, lit: lit ?? ctx.lit, details });
}
function round(base, F, s0, s1, r, { tone = "mid", ends, details, lit } = {}) {
  return T.round({ name: nm(base), group: ctx.group, layer, F, s0, s1, r, ends, tone, lit: lit ?? ctx.lit, details });
}
function ball(base, c, r, { tone = "hi", flats } = {}) {
  return T.ball({ name: nm(base), group: ctx.group, layer, c, r, flats, tone });
}
// 면 위의 선: 면 좌표 (u, v)로 그린다. 선은 면 가장자리에서 가장자리까지.
const line = (pts, tone = "lo", extra = "") => `<path class="iso-line" data-tone="${tone}"${extra} d="${pts.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(2)} ${y.toFixed(2)}`).join("")}"/>`;
const topPlane = (part, z, svg, o = [0, 0]) => T.plane({ part, o: [o[0], o[1], z], u: [1, 0, 0], v: [0, 1, 0], normal: [0, 0, 1], svg });
const sideY = (part, y, sign, svg) => T.plane({ part, o: [0, y, 0], u: [1, 0, 0], v: [0, 0, -1], normal: [0, sign, 0], svg });

// ---- 바닥 (트럭과 함께 도는 바닥판) ----
within({ grp: "stand.floor", cls: "n" }, () => {
  const f = box("floor", [FLOOR.x, FLOOR.y, -6], [FLOOR.x + FLOOR.w, FLOOR.y + FLOOR.d, 0], { r: FLOOR.r, steps: 6, bevel: 1.2, tone: "lo" });
  // 눈금자: 바닥 근측 가장자리에 10 cm 눈금, 50 cm 큰 눈금. 눈금은 띠의 모서리에서 자란다.
  const y0 = FLOOR.y + FLOOR.d - 12;
  const ticks = [];
  for (let x = -180, i = 0; x <= 150; x += 10, i++) ticks.push(line([[x, y0], [x, y0 + (i % 5 ? 2 : 3.6)]], i % 5 ? "lo" : "mid"));
  topPlane(f, 0.02, line([[-185, y0], [155, y0], [155, y0 + 6], [-185, y0 + 6], [-185, y0]], "lo") + ticks.join(""));
  topPlane(f, 0.02, `<path class="fk-lane" d="M${FLOOR.x + 6} -58H${FLOOR.x + FLOOR.w - 6}V-54H${FLOOR.x + 6}Z"/>`);
});

// ---- 바퀴 ----
function wheel(cx, side, w, grp, gname) {
  within({ grp, group: GR[gname], cls: "t" }, () => {
    const F = along([cx, side * w.y0, w.z], [0, side, 0]);
    const L = w.y1 - w.y0;
    round("tire", F, 0, L, w.r, { tone: "mid", details: { ribs: { s0: 1.2, s1: L - 1.2, count: 30, fade: [0.1, 0.55], seams: true, tone: "lo" } } });
    within({ cls: "n" }, () => {
      const rim = w.r * 0.58;
      round("rim", F, L, L + 0.8, rim, { tone: "mid", details: { bolts: [{ s: L + 0.8, r: rim * 0.68, count: 6, size: 0.5, tone: "hi" }] } });
      round("hub", F, L + 0.8, L + 2, rim * 0.42, { tone: "hi" });
    });
  });
}
wheel(0, 1, FW, "driveAxle", "wFR");
wheel(0, -1, FW, "driveAxle", "wFL");
wheel(RX, 1, RW, "steerAxle", "wRR");
wheel(RX, -1, RW, "steerAxle", "wRL");

// ---- 전륜 구동축과 모터 2기 ----
within({ grp: "driveAxle" }, () => {
  mirror((s) => box("axle.gear", [-5, s > 0 ? 30 : -41, 15], [5, s > 0 ? 41 : -30, 29], { r: 1.2, steps: 3, bevel: 0.4 }));
  box("axle.diff", [-6, -12, 13], [6, 12, 31], { r: 2, steps: 3, bevel: 0.5 });
  mirror((s) => round("axle.motor", along([0, s * 12, 22], [0, s, 0]), 0, 18, 8.5, { tone: "hi", details: { ribs: { s0: 2, s1: 16, count: 22, fade: [0.1, 0.55], seams: true, tone: "lo" } } }));
});

// ---- 후륜 조향축 ----
within({ grp: "steerAxle" }, () => {
  box("steer.beam", [RX - 3.5, -25.5, 15], [RX + 3.5, 25.5, 23], { r: 0.8, bevel: 0.4 });
  mirror((s) => round("steer.kingpin", VERT(RX, s * 28), 13, 25, 2.5, { tone: "hi" }));
  round("steer.pivot", along([RX - 6, 0, 27], [1, 0, 0]), 0, 12, 4, { tone: "hi" });
  box("steer.bracket", [RX - 4.5, -6, 31], [RX + 4.5, 6, 40]);
  round("steer.cyl", along([RX + 6, -14, 19], [0, 1, 0]), 0, 28, 2.5);
  mirror((s) => {
    round("steer.rod", along([RX + 6, s * 14, 19], [0, s, 0]), 0, 8, 1.1, { tone: "hi" });
    box("steer.arm", [RX + 3.5, s > 0 ? 22 : -25, 16.5], [RX + 8.5, s > 0 ? 25 : -22, 21.5]);
  });
});

// ---- 차체 프레임, 카울, 데크 ----
within({ grp: "frame", cls: "y" }, () => {
  box("frame.rear", [-122, -56, 10], [-26, 56, 30], { r: 1, steps: 3, bevel: 0.6, details: { seams: [20] } });
  mirror((s) => box("frame.front", [-26, s > 0 ? 0 : -40, 10], [-8.5, s > 0 ? 40 : 0, 30], { r: 0.4, bevel: 0.6 }));
  box("body.wallFar", [-122, -56, 30], [-28, -52, 92], { r: 0.6 });
  box("body.wallFront", [-28, -56, 30], [-26, 56, 92], { r: 0.6 });
  within({ cls: "n" }, () => {
    mirror((s) => {
      const dots = [];
      for (let i = 0; i < 4; i++) for (let j = 0; j < 7; j++) dots.push({ at: [33, -23 + i * 4.5, s * (3 + j * 5.2)], normal: [0, 0, 1], size: 0.4, tone: "lo" });
      box("deck.plate", [-26, s > 0 ? 0 : -40, 30], [-8.5, s > 0 ? 40 : 0, 33], { r: 0.4, details: { dots } });
    });
  });
  mirror((s) => box("body.fender", [-26, s > 0 ? 40 : -57, 46], [22, s > 0 ? 57 : -40, 49], { r: 2, steps: 3, bevel: 0.5 }));
  box("body.cowl", [-14, -26, 33], [4, 26, 92], { r: 3, steps: 4, bevel: 0.8, details: { seams: [80] } });
  mirror((s) => box("tilt.lug", [-14, s > 0 ? 34 : -40, 33], [-6, s > 0 ? 40 : -34, 44], { r: 0.5 }));
});

// ---- 배터리 (근측 커버를 떼어 냄) ----
within({ grp: "battery", group: GR.battery, cls: "b" }, () => {
  const B = { x0: -110, x1: -28, y0: -36, y1: 36, z0: 30, z1: 86 };
  const dots = [];
  const straps = [];
  for (let i = 0; i < 6; i++) for (let j = 0; j < 4; j++) {
    const cx = B.x0 + ((B.x1 - B.x0) * (i + 0.5)) / 6;
    const cy = B.y0 + ((B.y1 - B.y0) * (j + 0.5)) / 4;
    dots.push({ at: [B.z1, cx - 3.4, cy], normal: [0, 0, 1], size: 0.55, tone: "hi" }, { at: [B.z1, cx + 3.4, cy], normal: [0, 0, 1], size: 0.55, tone: "hi" });
    if (i < 5) straps.push(line([[cx + 3.4, cy], [cx + (B.x1 - B.x0) / 6 - 3.4, cy]], "mid"));
  }
  const part = box("battery.case", [B.x0, B.y0, B.z0], [B.x1, B.y1, B.z1], { r: 1, steps: 3, bevel: 0.6, details: { dots } });
  const cols = [1, 2, 3, 4, 5].map((i) => B.x0 + ((B.x1 - B.x0) * i) / 6);
  const rows = [1, 2, 3].map((j) => B.y0 + ((B.y1 - B.y0) * j) / 4);
  topPlane(part, B.z1, cols.map((x) => line([[x, B.y0], [x, B.y1]])).join("") + rows.map((y) => line([[B.x0, y], [B.x1, y]])).join("") + straps.join(""));
  sideY(part, B.y1, 1, cols.map((x) => line([[x, -B.z1], [x, -B.z0]])).join(""));
  sideY(part, B.y0, -1, cols.map((x) => line([[x, -B.z1], [x, -B.z0]])).join(""));
  within({ cls: "n" }, () => box("battery.plug", [-44, 16, B.z1], [-34, 30, B.z1 + 4.5], { tone: "hi", r: 1, steps: 3, bevel: 0.4, details: { dots: [{ at: [B.z1 + 4.5, -39, 20], normal: [0, 0, 1] }, { at: [B.z1 + 4.5, -39, 26], normal: [0, 0, 1] }] } }));
});

// ---- 후드·좌석 (분해 시 위로), 조향 핸들·레버 (카울에 고정) ----
within({ grp: "seat", group: GR.seat }, () => {
  within({ cls: "y" }, () => { const h = box("hood", [-122, -56, 92], [-26, 56, 96], { r: 2, steps: 3, bevel: 0.6 }); topPlane(h, 96, line([[-116, -50], [-32, -50], [-32, 50], [-116, 50], [-116, -50]], "faint")); });
  box("seat.base", [-102, -22, 96], [-74, 22, 102], { tone: "lo", r: 1.5, steps: 3 });
  box("seat.cushion", [-105, -24, 102], [-71, 24, 110], { r: 4, steps: 4, bevel: 1, details: { seams: [106] } });
  box("seat.back", [-110, -23, 110], [-103, 23, 138], { r: 3, steps: 3, bevel: 0.8 });
});
within({ grp: "seat" }, () => {
  const dir = G.unit3([-0.55, 0, 0.835]);
  const F = along([-10, 0, 92 + 2.2 * Math.sqrt(1 - dir[2] * dir[2]) + 0.02], dir);
  round("steer.column", F, 0, 24, 2.2);
  const wheelPart = round("steer.wheel", F, 24, 26, 14.6, { tone: "lo", details: { seams: [] } });
  const fw = G.frameOf(G.pointOf(F, 26, 0, 0), F.a, F.u, F.v);
  T.plane({ part: wheelPart, o: fw.o, u: fw.u, v: fw.v, normal: fw.a, svg: [0, 2.1, 4.2].map((a) => line([[3.4 * Math.cos(a), 3.4 * Math.sin(a)], [14.6 * Math.cos(a), 14.6 * Math.sin(a)]], "mid")).join("") + `<circle class="iso-line" data-tone="mid" cx="0" cy="0" r="12.4"/>` });
  round("steer.hub", F, 26, 27, 3.4, { tone: "hi" });
  round("steer.knob", along(G.pointOf(F, 26, 13.5, 0.6), dir), 0, 3.4, 1.4, { tone: "hi" });
  [12, 16, 20].forEach((y) => { round("lever.stem", VERT(0, y), 92, 103, 0.6, { tone: "hi" }); ball("lever.knob", [0, y, 104.6], 1.6); });
  box("dash.display", [-13, -21, 92], [-6, -8, 97], { tone: "lo", r: 0.8 });
});

// ---- 카운터웨이트 ----
within({ grp: "counterweight", group: GR.cw, cls: "y" }, () => {
  const up = box("cw.upper", [REAR, -56, 40], [-122, 56, 100], { r: 16, steps: 8, bevel: 1.4, details: { seams: [70] } });
  const slots = [0, 1, 2, 3].map((i) => { const y = -30 + i * 16; return line([[REAR + 9.4, y], [REAR + 36.6, y], [REAR + 38, y + 1.6], [REAR + 36.6, y + 3.2], [REAR + 9.4, y + 3.2], [REAR + 8, y + 1.6], [REAR + 9.4, y]], "lo"); }).join("");
  topPlane(up, 100, slots);
  box("cw.lower", [REAR, -26, 10], [-160, 26, 40], { r: 4, steps: 3, bevel: 0.6 });
  within({ cls: "n" }, () => mirror((s) => round("cw.lamp", along([REAR, s * 30, 84], [-1, 0, 0]), 0, 1.6, 3, { tone: "hi" })));
});

// ---- 오버헤드 가드, 텔레매틱스, 경광등 ----
within({ grp: "guard", group: GR.guard }, () => {
  mirror((s) => {
    const y = s > 0 ? [47, 52] : [-52, -47];
    box("guard.postF", [8, y[0], 49], [13, y[1], 195], { r: 1.2, steps: 3, bevel: 0.4 });
    box("guard.postR", [-127, y[0], 100], [-122, y[1], 195], { r: 1.2, steps: 3, bevel: 0.4 });
    round("guard.lamp", along([13, s * 49.5, 172], [1, 0, 0]), 0, 2.4, 3, { tone: "hi" });
  });
  // 지붕: 한 장의 틀(볼록 부품)과 그 위의 격자 홈(닫힌 윤곽). 막대를 따로 두면 서로 엇갈려 순서가 순환한다.
  // 지붕은 세 토막(뒤·가운데·앞 가로대)으로 나눠 서로 다른 깊이의 부품과 순환하지 않게 한다. 격자 홈은 토막 안에서 닫힌다.
  const slot = (x0, x1, y0, y1) => line([[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]], "lo");
  const roofA = box("guard.roof", [-129, -54, 195], [-60, 54, 201], { r: 0.4, bevel: 0.5 });
  const roofB = box("guard.roof", [-60, -54, 195], [0, 54, 201], { r: 0.4, bevel: 0.5 });
  [[-54, -30], [-30, 30], [30, 54]].forEach(([y0, y1]) => box("guard.roof", [0, y0, 195], [15, y1, 201], { r: 0.4, bevel: 0.5 }));
  topPlane(roofA, 201, [-49, -24.5, 0, 24.5].map((y) => slot(-117, -64, y + 2.5, y + 22)).join(""));
  topPlane(roofB, 201, [-49, -24.5, 0, 24.5].map((y) => slot(-56, -4, y + 2.5, y + 22)).join(""));
});
within({ grp: "telematics", group: GR.guard }, () => {
  box("telem.box", [-108, -8, 201], [-94, 8, 206], { tone: "hi", r: 1.2, steps: 3, bevel: 0.5, details: { seams: [203.5], dots: [{ at: [203.5, -94, -2], normal: [1, 0, 0], size: 0.8, tone: "hi" }] } });
  round("telem.antenna", VERT(-100, 4), 206, 220, 0.6, { tone: "hi" });
  ball("telem.tip", [-100, 4, 220.95], 0.9);
});
within({ grp: "beacon", group: GR.guard }, () => {
  round("beacon.base", VERT(-124, 42), 201, 203.4, 3.4);
  within({ cls: "l" }, () => round("beacon.lens", VERT(-124, 42), 203.4, 206.3, 2.9, { tone: "hi", ends: ["flat", "dome"] }));
});

// ---- 마스트 (외측 고정, 내측 1/2 인상) ----
const OUT = { x0: 23.5, x1: 29.5, z0: 6, z1: 215 };
const INN = { x0: 27.5, x1: 33.5, z0: 16, z1: 213 };
within({ grp: "mast", group: GR.mast }, () => {
  mirror((s) => {
    const y = s > 0 ? [33, 40] : [-40, -33];
    // 긴 레일·통·로드는 같은 높이(z 110)에서 토막 낸다: 마스트 틀의 순서 순환을 끊는다. 토막 이음은 용접선처럼 보인다.
    box("mast.outer", [OUT.x0, y[0], OUT.z0], [OUT.x1, y[1], 110], { bevel: 0.4, details: { seams: [60] } });
    box("mast.outer", [OUT.x0, y[0], 110], [OUT.x1, y[1], OUT.z1], { bevel: 0.4, details: { seams: [180] } });
    box("mast.bracket", [5, y[0], 16], [OUT.x0, y[1], 26], { details: { dots: [9, 19].map((x) => ({ at: [26, x, s * 36.5], normal: [0, 0, 1] })) } });
    box("tilt.lugB", [19, s > 0 ? 34 : -40, 88], [OUT.x0, s > 0 ? 40 : -34, 96]);
  });
  // 가로대는 가운데에서 둘로 나눈다(레일·실린더·가로대가 이루는 틀이 그리는 순서를 순환시키지 않게).
  mirror((s) => box("mast.tieLow", [13, s > 0 ? 0 : -40, 8], [OUT.x0, s > 0 ? 40 : 0, 16], { r: 0.4, bevel: 0.4 }));
});
within({ grp: "tiltCyl", group: GR.mast }, () => {
  mirror((s) => {
    const a = [-10, s * 37, 47];
    const b = [16, s * 37, 92];
    const d = G.unit3(G.sub3(b, a));
    const L = G.len3(G.sub3(b, a));
    const F = along(a, d);
    // 실린더 끝 테두리가 볼의 평면(flat)에 앉는다.
    ball("tilt.pinA", a, 3, { flats: [{ n: d, d: 1.8 }] });
    // 통과 로드를 두 토막씩(순서 순환 방지).
    round("tilt.barrel", F, 1.8, 16, 2.4);
    round("tilt.barrel", F, 16, 30, 2.4);
    const end = L - Math.sqrt(9 - 1.44);
    round("tilt.rod", F, 30, (30 + end) / 2, 1.2, { tone: "hi" });
    round("tilt.rod", F, (30 + end) / 2, end, 1.2, { tone: "hi" });
    ball("tilt.pinB", b, 3, { flats: [{ n: G.mul3(d, -1), d: Math.sqrt(9 - 1.44) }] });
  });
});
// 리프트 실린더: 실린더 통은 네 벽으로 된 속 빈 각통(볼록한 판 4장), 그 속으로 로드가 드나든다.
// (둥근 판 여러 장의 고리는 서로 가리는 순서가 순환해서 각통으로 그렸다.)
const CYL = { h: 3.6, wall: 0.9, z0: 16, z1: 190 };
const ROD = { r: 2, top: 207 };
within({ grp: "liftCyl", group: GR.mast }, () => {
  mirror((s) => {
    const [cx, cy] = [18, s * 20];
    const o = CYL.h, i = CYL.h - CYL.wall;
    [[CYL.z0, 110], [110, CYL.z1]].forEach(([z0, z1]) => {
      box("lift.wall", [cx - o, cy - o, z0], [cx + o, cy - i, z1]);
      box("lift.wall", [cx - o, cy + i, z0], [cx + o, cy + o, z1]);
      box("lift.wall", [cx - o, cy - i, z0], [cx - i, cy + i, z1]);
      box("lift.wall", [cx + i, cy - i, z0], [cx + o, cy + i, z1]);
    });
  });
});
within({ grp: "liftCyl", group: inner }, () => {
  // 로드 길이 = 드러난 17 + 행정 165. 정지 상태에서 로드 아래 끝은 통 속 z 25.
  mirror((s) => [[ROD.top - 17 - LIFT / 2, 110], [110, ROD.top]].forEach(([a, b]) => round("lift.rod", VERT(18, s * 20), a, b, ROD.r, { tone: "hi" })));
});
within({ grp: "mast", group: inner }, () => {
  mirror((s) => [[INN.z0, 110], [110, INN.z1]].forEach(([a, b]) => box("mast.inner", [INN.x0, s > 0 ? 27 : -33, a], [INN.x1, s > 0 ? 33 : -27, b], { tone: "hi", bevel: 0.4 })));
  mirror((s) => box("mast.crosshead", [14, s > 0 ? 0 : -27, 207], [28, s > 0 ? 27 : 0, 213], { r: 0.4, bevel: 0.4 }));
});
within({ grp: "chain", group: inner }, () => {
  mirror((s) => {
    round("chain.sheave", along([27, s * 18 - 1.5, 217], [0, 1, 0]), 0, 3, 4, { tone: "hi", details: { bolts: [{ s: 3, r: 0, count: 1, size: 0.6, tone: "lo" }] } });
    // 앞 가닥: 시브 앞 접점에서 캐리지 고정점 높이(정지 상태)까지. 길이 고정 근사.
    box("chain.front", [30.3, s * 18 - 0.8, 40], [31.7, s * 18 + 0.8, 214.5], { tone: "mid", r: 0.3 });
  });
});

// ---- 캐리지, 백레스트, 포크 (포크 속도로 인상), 팔레트·화물 ----
within({ grp: "fork", group: car, lit: true }, () => {
  mirror((s) => box("car.side", [29.6, s > 0 ? 21 : -27, 6], [INN.x1, s > 0 ? 27 : -21, 40]));
  mirror((s) => box("chain.anchor", [30, s > 0 ? 19 : -21, 34], [32, s > 0 ? 21 : -19, 40], { tone: "hi" }));
  box("car.barLow", [INN.x1, -46, 6], [35.5, 46, 14], { tone: "hi", bevel: 0.3 });
  box("car.barUp", [INN.x1, -46, 30], [35.5, 46, 40], { tone: "hi", bevel: 0.3 });
  mirror((s) => box("car.post", [INN.x1, s > 0 ? 42 : -46, 40], [35.5, s > 0 ? 46 : -42, 101]));
  box("car.topBar", [INN.x1, -46, 101], [35.5, 46, 105]);
  [-24, 0, 24].forEach((y) => box("car.slat", [INN.x1 + 0.4, y - 1, 40], [35.1, y + 1, 101], { tone: "lo" }));
  mirror((s) => {
    const y = s > 0 ? [25, 35] : [-35, -25];
    box("fork.shank", [35.5, y[0], 0.5], [FACE, y[1], 41], { tone: "hi", bevel: 0.3 });
    box("fork.blade", [FACE, y[0], 0.5], [145.5, y[1], 4.5], { tone: "hi", r: 1.5, steps: 3, bevel: 0.4 });
  });
});
within({ grp: "pallet", group: car, cls: "w" }, () => {
  const { x0, x1, y } = PALLET;
  box("pallet.bottom", [x0, -y, 4.5], [x1, y, 6.7], { tone: "lo" });
  [-y + 5, 0, y - 5].forEach((yy) => box("pallet.stringer", [x0, yy - 5, 6.7], [x1, yy + 5, 16.7]));
  const deck = box("pallet.deck", [x0, -y, 16.7], [x1, y, LOAD_TOP]);
  topPlane(deck, LOAD_TOP, [1, 2, 3, 4].map((i) => line([[x0 + i * 22, -y], [x0 + i * 22, y]], "hi")).join(""));
});
within({ grp: "pallet", group: car, cls: "c" }, () => {
  [[40.5, 92.5], [95.5, 147.5]].forEach(([a, b]) => [[-53, -1], [1, 53]].forEach(([c, d]) => {
    const part = box("load.box", [a, c, LOAD_TOP], [b, d, LOAD_TOP + 44], { r: 0.6 });
    topPlane(part, LOAD_TOP + 44, line([[(a + b) / 2, c], [(a + b) / 2, d]], "lo"));
  }));
});

// ---- 도달 가능한 상태: 인상 × 분해(순차) ----
const valuesOf = ({ h = 0, shares = {}, yaw = 0, tiltDeg = 0 }) => ({ tilt: tiltDeg, truck: yaw, inner: h / 2, car: h, ...Object.fromEntries(STAGGER.map((n) => [n, (shares[n] ?? 0) * EX[n][3]])) });
export const poses = () => {
  const out = [];
  for (let i = 0; i <= 20; i++) out.push(valuesOf({ h: (LIFT * i) / 20 }));
  STAGGER.forEach((_, k) => [0.25, 0.5, 0.75, 1].forEach((t) => out.push(valuesOf({ shares: Object.fromEntries(STAGGER.map((n, j) => [n, j < k ? 1 : j === k ? t : 0])) }))));
  for (let i = 0; i <= 10; i++) out.push(valuesOf({ h: (LIFT * i) / 10, shares: Object.fromEntries(STAGGER.map((n) => [n, 1])) }));
  return out;
};

const verify = argv.includes("--verify");
const out = T.build({ statics: [], poses, verify });
A.settle(R, P);
if (argv.includes("--audit")) {
  A.auditOrExit(R, P, { ground: (shape) => String(shape.name).startsWith("stand.") });
  TA.orbitOrExit(T, R, P, {
    sweep: { at: (x) => valuesOf({ yaw: x }), from: 0, to: 360, frame: 1 },
    clips: [
      { name: "lift", at: (t) => valuesOf({ h: (LIFT * t) / 2 }), from: 0, to: 2, frame: 1 / 30 },
      { name: "tilt", at: (t) => valuesOf({ yaw: 30, tiltDeg: TILT[0] + ((TILT[1] - TILT[0]) * t) / 2 }), from: 0, to: 2, frame: 1 / 30 },
    ],
    quick: argv.includes("--quick"),
    only: argv.find((a) => a.startsWith("--only="))?.slice(7).split(",") ?? null,
  });
}

// ---- 페이지 ----
const LABEL = "전동 카운터밸런스 지게차 B20X-7P급의 회전 가능한 아이소메트릭 도면. 마스트·체인·캐리지·포크·틸트와 리프트 실린더·오버헤드 가드·운전석·48 V 배터리·구동축과 모터·조향축·카운터웨이트·바퀴·텔레매틱스·경광등을 그렸고, 바닥에는 안정 삼각형과 무게중심 투영점을 표시한다.";
const TRI = [[0, FW.y0 + (FW.y1 - FW.y0) / 2, 0], [0, -(FW.y0 + (FW.y1 - FW.y0) / 2), 0], [RX, 0, 0]];
const overlay = `<svg class="iso-svg iso-layer fk-over" viewBox="0 0 ${W} ${H}" aria-hidden="true"><g class="fk-overlay"><path class="fk-tri" data-tri d=""/><path class="fk-tri-axis" data-axis d=""/><g data-tridots></g><path class="fk-plumb" data-plumb d=""/><circle class="fk-cg-floor" data-cgfloor r="2.6"/><circle class="fk-cg" data-cg r="3.2"/><circle class="fk-cg-core" data-cgcore r="1.1"/></g></svg>`;
const live = out.layerSvg("truck", { width: W, height: H, label: LABEL }).replace(` xmlns="http://www.w3.org/2000/svg"`, "").replace(`aria-hidden="true" aria-label`, `role="img" aria-label`);
const groupsCss = Object.keys(PARTS).map((g) => `.fk-stage[data-hl="${g}"] [data-name^="${g}|"]`).join(",") + "{filter:none}";
const DATA = {
  turn: out.data, W, H,
  spring: SPRING, stagger: STAGGER, ex: EX, lift: LIFT, tilt: TILT,
  presets: { iso: 0, front: AZ, side: AZ - 90 },
  parts: PARTS,
  truck: { mass: SPEC.mass, cg: TRUCK_CG },
  load: { x: FACE + (PALLET.x1 - PALLET.x0) / 2, zAboveFork: LOAD_TOP - 0.5 + 22, pivotZ: 21, tilt: SPEC.tiltF },
  rated: { kg: SPEC.rated, centre: SPEC.loadCentre },
  tri: TRI, rx: RX,
};
const LIVE = readFileSync(join(HERE, "live.js"), "utf8").replace("__DATA__", JSON.stringify(DATA));
const CSS = out.css + "\n" + readFileSync(join(HERE, "forklift.css"), "utf8") + "\n" + groupsCss;

const top = `
<div class="fk-top">
  <div class="fk-title"><span class="fk-fig">Fig. 1 — 전동 카운터밸런스 지게차 (B20X-7P급)</span><span class="fk-cgline" data-cgline>무게중심 투영 계산 중</span></div>
  <div class="fk-ctl"><span class="fk-state" data-state>대기</span>
    <span class="fk-seg" role="group" aria-label="보기 방향"><button type="button" class="fk-btn" data-preset="front">정면</button><button type="button" class="fk-btn" data-preset="side">측면</button><button type="button" class="fk-btn" data-preset="iso" aria-pressed="true">등각</button></span>
    <button type="button" class="fk-btn" data-explode aria-pressed="false">분해</button></div>
</div>`;
const bottom = `
<div class="fk-bottom">
  <div class="fk-info" data-info aria-live="polite"><b data-info-name>부품에 마우스를 올려 보세요</b><span data-info-desc>끌어서 회전(상하로 기울기) · ← → 회전 · 더블클릭 등각 · E 분해 · ↑↓ 포크</span></div>
  <div class="fk-readout" data-readout>
    <div class="fk-cell"><span>속도</span><b data-v="속도">정지</b></div>
    <div class="fk-cell"><span>포크 높이</span><b data-v="포크 높이">0.00 m</b></div>
    <div class="fk-cell"><span>적재</span><b data-v="적재">공차</b></div>
    <div class="fk-cell"><span>배터리</span><b data-v="배터리">100%</b></div>
  </div>
</div>`;
const stage = `<div class="iso-stage iso-turn fk-stage" tabindex="0" role="group" aria-label="지게차 도면. 끌거나 좌우 화살표로 회전, 위아래로 끌면 기울기, 더블클릭으로 등각 복귀. 부품에 포인터를 올리면 설명. E로 분해, 위아래 화살표로 포크 높이.">${live}${overlay}</div>`;
const html = `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>지게차 B20X-7P 도면</title><style>${k.ISO_CSS}${CSS}</style></head><body class="iso" data-theme="dark"><main class="fk"><figure class="iso-figure fk-figure"><div class="iso-plate fk-plate">${top}${stage}${bottom}</div></figure></main><script type="module">${(turnScript() + (verify ? `window.__isoVerify = ${JSON.stringify(out.verify)};\n` : "") + LIVE).replace(/<\/(script)/gi, "<\\/$1")}</script></body></html>`;

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const name = verify ? "forklift-b20x-verify.html" : "forklift-b20x.html";
  writeFileSync(join(HERE, name), html);
  if (!verify) writeFileSync(join(HERE, "..", "..", "app", "public", "anatomy", "forklift-b20x.html"), html);
  console.log(`wrote ${name} · ${(html.length / 1024).toFixed(0)} KB · ${out.report.parts} parts · ${out.report.layers.map((l) => `${l.name}: ${l.planar} planar, ${l.framed} framed, ${l.dynamic} dynamic`).join(" · ")} · build ${out.report.seconds.toFixed(1)} s · scale ${KS.toFixed(3)}`);
}
export { out };
