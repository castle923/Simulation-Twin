const D = __DATA__;
const stage = document.querySelector(".fk-stage");
const svg = stage.querySelector("svg");
const box = svg.querySelector(".fk-items");
const still = matchMedia("(prefers-reduced-motion: reduce)");
const $ = (sel) => document.querySelector(sel);
const infoName = $("[data-info-name]");
const infoDesc = $("[data-info-desc]");
const stateEl = $("[data-state]");
const cgLine = $("[data-cgline]");
const explodeBtn = $("[data-explode]");
const cells = Object.fromEntries([...document.querySelectorAll("[data-v]")].map((el) => [el.dataset.v, el]));
const HINT = [infoName.textContent, infoDesc.textContent];

const vec = (text) => text.split(",").map(Number);
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const nodes = [...box.querySelectorAll(":scope > .it")].map((el) => {
  const m = vec(el.dataset.m);
  const l = vec(el.dataset.l);
  return { el, grp: el.dataset.g, ex: el.dataset.ex, key: Number(el.dataset.k), m, l, km: dot(m, D.V), kl: dot(l, D.V), rod: el.hasAttribute("data-rod"), shown: "", vis: "" };
});
let order = nodes.map((_, i) => i);
const screen = (w) => [D.EX[0] * w[0] + D.EY[0] * w[1] + D.EZ[0] * w[2], D.EX[1] * w[0] + D.EY[1] * w[1] + D.EZ[1] * w[2]];

const piece = Object.fromEntries([...D.stagger, "body"].map((id) => [id, { x: 0, v: 0, target: 0, pending: null }]));
let apart = false;
let clock = 0;
const lift = { h: 0, target: 0 };
const load = { kg: 0, show: 0 };
let source = "idle"; // idle | twin | hand
let handUntil = 0;

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const numberIn = (text) => { const m = String(text ?? "").replace(/,/g, "").match(/-?\d+(\.\d+)?/); return m ? Number(m[0]) : NaN; };

function schedule(goal) {
  const list = goal ? D.stagger : [...D.stagger].reverse();
  let index = 0;
  for (const id of list) {
    const p = piece[id];
    if (p.target === goal && !p.pending) continue;
    p.pending = { value: goal, at: clock + (still.matches ? 0 : index++ * D.spring.stagger) };
  }
}
function setApart(next) {
  apart = next;
  explodeBtn.setAttribute("aria-pressed", String(next));
  explodeBtn.textContent = next ? "조립" : "분해";
  if (!next) schedule(0);
  run();
}
function stepSpring(p, dt, calm) {
  if (p.pending && clock >= p.pending.at) { p.target = p.pending.value; p.pending = null; }
  if (calm) { p.x = p.target; p.v = 0; return !!p.pending; }
  const n = D.spring.substeps;
  for (let i = 0; i < n; i++) { const h = dt / n; p.v += ((p.target - p.x) * D.spring.stiffness - p.v * D.spring.damping) * h; p.x += p.v * h; }
  if (Math.abs(p.target - p.x) < 2e-4 && Math.abs(p.v) < 2e-4) { p.x = p.target; p.v = 0; return !!p.pending; }
  return true;
}

// ---- 체인과 무게중심 ----
const chains = [...box.querySelectorAll("[data-chain]")].map((el) => ({ y: Number(el.dataset.chain), front: el.dataset.side === "front", path: el.querySelector("path"), dots: el.querySelector(".iso-dots") }));
const P = D.P;
const pt = (p) => iso(p, P).map((v) => v.toFixed(1)).join(" ");
function drawChain(h) {
  const C = D.chain;
  for (const { y, front, path, dots } of chains) {
    // 노드 자체가 앞 가닥은 h, 뒤 가닥은 0만큼 옮겨지므로 그만큼 빼고 그린다.
    // 앞 가닥: 캐리지 고정점 → 시브 앞 접점. 뒤 가닥: 실린더 위 고정점 → 크로스헤드 아래(슬롯으로 들어감).
    const a = front ? [C.front, y, C.carZ] : [C.back, y, C.anchorZ];
    const b = front ? [C.front, y, C.sheaveZ + h / 2 - h] : [C.back, y, C.crossZ + h / 2];
    path.setAttribute("d", `M${pt(a)}L${pt(b)}`);
    const [x0, y0] = iso(a, P);
    dots.innerHTML = `<circle cx="${x0.toFixed(1)}" cy="${y0.toFixed(1)}" r="0.7"/>`;
  }
}
const plumb = svg.querySelector("[data-plumb]");
const cgFloor = svg.querySelector("[data-cgfloor]");
const cgDots = [svg.querySelector("[data-cg]"), svg.querySelector("[data-cgcore]")];
const overlayEl = svg.querySelector(".fk-overlay");
const sinT = Math.sin((D.load.tilt * Math.PI) / 180);
function centre(h, kg) {
  // 합성 무게중심: 차량(공차) + 화물. 화물은 마스트 앞 5° 기울기 가정에서 높이만큼 앞으로 나간다.
  const zl = h + D.load.zAboveFork;
  const xl = D.load.x + (zl - D.load.pivotZ) * sinT;
  const M = D.truck.mass;
  const x = (M * D.truck.cg[0] + kg * xl) / (M + kg);
  const z = (M * D.truck.cg[2] + kg * zl) / (M + kg);
  return { x, z, xl };
}
function drawCentre(h, kg, apartShare) {
  const c = centre(h, kg);
  const top = iso([c.x, 0, c.z], P);
  const floor = iso([c.x, 0, 0], P);
  plumb.setAttribute("d", `M${top[0].toFixed(1)} ${top[1].toFixed(1)}L${floor[0].toFixed(1)} ${floor[1].toFixed(1)}`);
  for (const el of cgDots) { el.setAttribute("cx", top[0].toFixed(1)); el.setAttribute("cy", top[1].toFixed(1)); }
  cgFloor.setAttribute("cx", floor[0].toFixed(1));
  cgFloor.setAttribute("cy", floor[1].toFixed(1));
  overlayEl.style.opacity = String(1 - 0.75 * apartShare);
  const inside = c.x < 0 && c.x > D.rx;
  const behind = Math.round(-c.x * 10);
  let text = `무게중심 투영: 전축 ${behind >= 0 ? "뒤" : "앞"} ${Math.abs(behind)} mm · ${inside ? "안정 삼각형 안" : "삼각형 밖 · 전도 위험"}`;
  if (kg > 0) { const lc = Math.round((c.xl - 38.5) * 10); text += ` · 하중중심 ${lc} mm → 허용 ${Math.round((D.rated.kg * D.rated.centre) / lc).toLocaleString("ko-KR")} kg`; }
  if (cgLine.textContent !== text) cgLine.textContent = text;
  cgLine.toggleAttribute("data-warn", !inside);
}

// ---- 배치 ----
function place() {
  const t = lift.h / D.lift;
  const liftScreen = screen([0, 0, D.lift / 2 * t]);
  for (const node of nodes) {
    const share = piece[node.ex] ? piece[node.ex].x : 0;
    const w = [node.m[0] * share + node.l[0] * t, node.m[1] * share + node.l[1] * t, node.m[2] * share + node.l[2] * t];
    const [tx, ty] = screen(w);
    const text = Math.abs(tx) < 0.005 && Math.abs(ty) < 0.005 ? "" : `translate(${tx.toFixed(2)} ${ty.toFixed(2)})`;
    if (text !== node.shown) { node.shown = text; text ? node.el.setAttribute("transform", text) : node.el.removeAttribute("transform"); }
    if (node.rod) holdStill(node.el, liftScreen);
    node.now = node.key + node.km * share + node.kl * t;
    if (node.grp === "pallet") {
      const vis = load.show < 0.02 ? "hidden" : "";
      if (vis !== node.vis) { node.vis = vis; node.el.style.visibility = vis; }
      node.el.style.opacity = load.show.toFixed(3);
    }
  }
  const next = nodes.map((_, i) => i).sort((a, b) => nodes[a].now - nodes[b].now);
  if (next.some((index, i) => index !== order[i])) {
    const fragment = document.createDocumentFragment();
    for (const index of next) fragment.appendChild(nodes[index].el);
    box.appendChild(fragment);
    order = next;
  }
  drawChain(lift.h);
  const apartShare = Math.max(...D.stagger.map((id) => piece[id].x));
  drawCentre(lift.h, load.kg * Math.min(1, load.show * 1.0001), apartShare);
}

// ---- 루프 ----
let frame = 0;
let last = 0;
function liftTarget() {
  if (apart || D.stagger.some((id) => piece[id].x > 0.001 || piece[id].pending)) return 0; // 분해 보기는 포크를 내린 상태에서만
  if (source === "idle") return still.matches ? 0 : 80 * (1 - Math.cos((clock * 2 * Math.PI) / 16));
  return lift.target;
}
function tick(now) {
  const dt = last ? Math.min((now - last) / 1000, 1 / 30) : 1 / 60;
  last = now;
  clock += dt;
  const calm = still.matches;
  if (source === "hand" && performance.now() > handUntil) source = twinSeen ? "twin" : "idle";
  const want = liftTarget();
  lift.h = calm ? want : lift.h + (want - lift.h) * (1 - Math.exp(-dt / 0.6));
  if (Math.abs(want - lift.h) < 0.02) lift.h = want;
  // 분해는 포크가 내려온 뒤에 시작한다.
  if (apart && lift.h < 0.5 && D.stagger.every((id) => piece[id].target === 0 && !piece[id].pending)) schedule(1);
  let moving = false;
  for (const id of D.stagger) moving = stepSpring(piece[id], dt, calm) || moving;
  const showWant = load.kg > 0 ? 1 : 0;
  load.show = calm ? showWant : load.show + (showWant - load.show) * (1 - Math.exp(-dt / 0.35));
  if (Math.abs(showWant - load.show) < 0.003) load.show = showWant;
  place();
  const busy = moving || lift.h !== want || load.show !== showWant || (source === "idle" && !calm) || apart !== D.stagger.every((id) => piece[id].target === 1);
  frame = busy && !document.hidden ? requestAnimationFrame(tick) : 0;
}
const run = () => { if (!frame) { last = 0; frame = requestAnimationFrame(tick); } };
document.addEventListener("visibilitychange", () => { if (!document.hidden) run(); });
still.addEventListener?.("change", run);

// ---- 실시간 연동 (같은 origin만) ----
let twinSeen = false;
function show(values) {
  for (const name of ["속도", "포크 높이", "적재", "배터리"]) if (values[name] != null && cells[name]) cells[name].textContent = String(values[name]);
  if (values["상태"] != null) stateEl.textContent = String(values["상태"]);
}
window.addEventListener("message", (event) => {
  if (event.origin !== location.origin) return;
  const data = event.data;
  if (!data || data.type !== "anatomy:values" || typeof data.values !== "object" || !data.values) return;
  const values = data.values;
  show(values);
  twinSeen = true;
  if (source !== "hand") source = "twin";
  const m = numberIn(values["포크 높이"]);
  if (Number.isFinite(m)) lift.target = clamp(m * 100, 0, D.lift);
  if (values["적재"] != null) { const kg = numberIn(values["적재"]); load.kg = Number.isFinite(kg) && kg > 0 ? kg : 0; }
  run();
});

// ---- 호버: 이름·설명, 강조, 부모 창 알림 ----
let hoverGrp = null;
let sentKey = null;
function hover(grp) {
  if (grp === hoverGrp) return;
  hoverGrp = grp;
  for (const node of nodes) node.el.toggleAttribute("data-on", grp !== null && node.grp === grp);
  stage.toggleAttribute("data-focus", grp !== null);
  const part = grp ? D.parts[grp] : null;
  infoName.textContent = part ? part.name : HINT[0];
  infoDesc.textContent = part ? part.desc : HINT[1];
  const key = part ? part.key : null;
  if (key && key !== sentKey) {
    try { parent.postMessage({ type: "anatomy:part", key }, location.origin); } catch (error) { /* 부모 없음 */ }
  }
  sentKey = key;
}
stage.addEventListener("pointerover", (event) => { const it = event.target.closest?.(".it"); hover(it ? it.dataset.g : null); });
stage.addEventListener("pointerleave", () => hover(null));
explodeBtn.addEventListener("click", () => setApart(!apart));
stage.addEventListener("keydown", (event) => {
  if (event.key === "e" || event.key === "E" || event.key === " ") { event.preventDefault(); setApart(!apart); return; }
  if (event.key === "Escape") { setApart(false); return; }
  if (event.key === "ArrowUp" || event.key === "ArrowDown") {
    event.preventDefault();
    const from = source === "hand" ? lift.target : lift.h;
    lift.target = clamp(Math.round(from / 10) * 10 + (event.key === "ArrowUp" ? 30 : -30), 0, D.lift);
    source = "hand";
    handUntil = performance.now() + 6000;
    setTimeout(run, 6100);
    run();
  }
});

place();
run();
