const D = __DATA__;
const stage = document.querySelector(".fk-stage");
const still = matchMedia("(prefers-reduced-motion: reduce)");
const $ = (sel) => document.querySelector(sel);
const infoName = $("[data-info-name]");
const infoDesc = $("[data-info-desc]");
const stateEl = $("[data-state]");
const cgLine = $("[data-cgline]");
const explodeBtn = $("[data-explode]");
const presetBtns = [...document.querySelectorAll("[data-preset]")];
const cells = Object.fromEntries([...document.querySelectorAll("[data-v]")].map((el) => [el.dataset.v, el]));
const HINT = [infoName.textContent, infoDesc.textContent];
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const numberIn = (text) => { const m = String(text ?? "").replace(/,/g, "").match(/-?\d+(\.\d+)?/); return m ? Number(m[0]) : NaN; };

// ---- 상태 ----
const piece = Object.fromEntries(D.stagger.map((id) => [id, { x: 0, v: 0, target: 0, pending: null }]));
let apart = false;
let clock = 0;
const lift = { h: 0, target: 0 };
const load = { kg: 0, show: 0 };
const view = { yaw: 0, yawTarget: 0, tilt: 0, tiltTarget: 0 };
let source = "idle"; // idle | twin | hand
let handUntil = 0;
let twinSeen = false;

let frame = 0;
const perf = { ema: 0, odd: false, yaw: 0, detail: 1, drawn: true };
let last = 0;
const run = () => { if (!frame) { last = 0; frame = requestAnimationFrame(tick); } };

let ready = false;
const controller = TURN.mount(stage, D.turn, { onHold: () => {}, onFrame: () => { if (ready) drawOverlay(); } });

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

// ---- 안정 삼각형·무게중심 오버레이 (트럭 그룹의 정지 좌표를 매 프레임 투영) ----
const over = stage.querySelector(".fk-over");
const triEl = over.querySelector("[data-tri]");
const axisEl = over.querySelector("[data-axis]");
const triDots = over.querySelector("[data-tridots]");
const plumb = over.querySelector("[data-plumb]");
const cgFloor = over.querySelector("[data-cgfloor]");
const cgDots = [over.querySelector("[data-cg]"), over.querySelector("[data-cgcore]")];
const overlayEl = over.querySelector(".fk-overlay");
const sinT = Math.sin((D.load.tilt * Math.PI) / 180);
const scr = (p) => controller.anchor("truck", p).screen;
const f1 = (v) => v.toFixed(1);
function centre(h, kg) {
  // 합성 무게중심: 차량(공차) + 화물. 화물은 마스트 앞 5° 기울기 가정에서 높이만큼 앞으로 나간다.
  const zl = h + D.load.zAboveFork;
  const xl = D.load.x + (zl - D.load.pivotZ) * sinT;
  const M = D.truck.mass;
  return { x: (M * D.truck.cg[0] + kg * xl) / (M + kg), z: (M * D.truck.cg[2] + kg * zl) / (M + kg), xl };
}
function drawOverlay() {
  const t = D.tri.map(scr);
  triEl.setAttribute("d", `M${t.map(([x, y]) => `${f1(x)} ${f1(y)}`).join("L")}Z`);
  const a0 = scr([D.rx, 0, 0]);
  const a1 = scr([0, 0, 0]);
  axisEl.setAttribute("d", `M${f1(a0[0])} ${f1(a0[1])}L${f1(a1[0])} ${f1(a1[1])}`);
  triDots.innerHTML = t.map(([x, y]) => `<circle cx="${f1(x)}" cy="${f1(y)}" r="1.6"/>`).join("");
  const kg = load.kg * load.show;
  const c = centre(lift.h, kg);
  const top = scr([c.x, 0, c.z]);
  const floor = scr([c.x, 0, 0]);
  plumb.setAttribute("d", `M${f1(top[0])} ${f1(top[1])}L${f1(floor[0])} ${f1(floor[1])}`);
  for (const el of cgDots) { el.setAttribute("cx", f1(top[0])); el.setAttribute("cy", f1(top[1])); }
  cgFloor.setAttribute("cx", f1(floor[0]));
  cgFloor.setAttribute("cy", f1(floor[1]));
  const apartShare = Math.max(...D.stagger.map((id) => piece[id].x));
  overlayEl.style.opacity = String(1 - 0.75 * apartShare);
  const inside = c.x < 0 && c.x > D.rx;
  const behind = Math.round(-c.x * 10);
  let text = `무게중심 투영: 전축 ${behind >= 0 ? "뒤" : "앞"} ${Math.abs(behind)} mm · ${inside ? "안정 삼각형 안" : "삼각형 밖 · 전도 위험"}`;
  if (kg > 0) { const lc = Math.round((c.xl - 38.5) * 10); text += ` · 하중중심 ${lc} mm → 허용 ${Math.round((D.rated.kg * D.rated.centre) / lc).toLocaleString("ko-KR")} kg`; }
  if (cgLine.textContent !== text) cgLine.textContent = text;
  cgLine.toggleAttribute("data-warn", !inside);
}

// ---- 팔레트 표시 ----
const palletEls = [...stage.querySelectorAll('[data-name^="pallet|"]')];
let palletShown = -1;
function showPallet() {
  const v = Math.round(load.show * 100) / 100;
  if (v === palletShown) return;
  palletShown = v;
  for (const el of palletEls) { el.style.opacity = String(v); el.style.visibility = v < 0.02 ? "hidden" : ""; }
}

// ---- 루프 ----
function liftTarget() {
  if (apart || D.stagger.some((id) => piece[id].x > 0.001 || piece[id].pending)) return 0; // 분해는 포크를 내린 상태에서
  if (source === "idle") return still.matches ? 0 : 80 * (1 - Math.cos((clock * 2 * Math.PI) / 16));
  return lift.target;
}
const ease = (x, target, dt, tau, calm) => (calm ? target : Math.abs(target - x) < 0.01 ? target : x + (target - x) * (1 - Math.exp(-dt / tau)));
function tick(now) {
  const dt = last ? Math.min((now - last) / 1000, 1 / 30) : 1 / 60;
  last = now;
  clock += dt;
  const calm = still.matches;
  if (source === "hand" && performance.now() > handUntil) source = twinSeen ? "twin" : "idle";
  const want = liftTarget();
  lift.h = ease(lift.h, want, dt, 0.6, calm);
  if (apart && lift.h < 0.5 && D.stagger.every((id) => piece[id].target === 0 && !piece[id].pending)) schedule(1);
  let moving = false;
  for (const id of D.stagger) moving = stepSpring(piece[id], dt, calm) || moving;
  const showWant = load.kg > 0 ? 1 : 0;
  load.show = ease(load.show, showWant, dt, 0.35, calm);
  if (!dragging) { view.yaw = ease(view.yaw, view.yawTarget, dt, 0.18, calm); view.tilt = ease(view.tilt, view.tiltTarget, dt, 0.18, calm); }
  const values = { tilt: view.tilt, truck: view.yaw, inner: lift.h / 2, car: lift.h };
  for (const id of D.stagger) values[id] = piece[id].x * D.ex[id][3];
  // 빠르게 돌릴 때는 옅은 선·점을 줄이고(외곽선과 음영은 그대로), 한 프레임이 무거우면 격 프레임으로 그린다.
  const omega = Math.abs(view.yaw - perf.yaw) / dt;
  perf.yaw = view.yaw;
  const s = Math.min(1, Math.max(0, (omega - 120) / 120));
  perf.detail = ease(perf.detail, 1 - s * s * (3 - 2 * s), dt, 0.25, calm);
  perf.odd = !perf.odd;
  if (perf.ema < 12 || perf.odd || !frame) {
    const t0 = performance.now();
    controller.set(values, { detail: perf.detail });
    perf.ema = perf.ema * 0.9 + (performance.now() - t0) * 0.1;
    perf.drawn = true;
  } else perf.drawn = false;
  showPallet();
  const settled = perf.drawn && perf.detail === 1 && !moving && lift.h === want && load.show === showWant && view.yaw === view.yawTarget && view.tilt === view.tiltTarget && !(source === "idle" && !calm) && apart === D.stagger.every((id) => piece[id].target === 1);
  frame = !settled && !document.hidden ? requestAnimationFrame(tick) : 0;
}
document.addEventListener("visibilitychange", () => { if (!document.hidden) run(); });
still.addEventListener?.("change", run);

// ---- 보기: 드래그 회전·기울기, 프리셋, 더블클릭 ----
let dragging = null;
const nearest = (from, to) => from + ((((to - from) % 360) + 540) % 360) - 180;
function preset(name) {
  view.yawTarget = nearest(view.yaw, D.presets[name]);
  view.tiltTarget = 0;
  presetBtns.forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.preset === name)));
  run();
}
const markFree = () => presetBtns.forEach((b) => b.setAttribute("aria-pressed", "false"));
stage.addEventListener("pointerdown", (event) => {
  if (event.button !== 0) return;
  dragging = { id: event.pointerId, x: event.clientX, y: event.clientY, yaw: view.yaw, tilt: view.tilt, moved: false };
});
stage.addEventListener("pointermove", (event) => {
  if (!dragging || event.pointerId !== dragging.id) return;
  const dx = event.clientX - dragging.x;
  const dy = event.clientY - dragging.y;
  if (!dragging.moved && Math.hypot(dx, dy) < 4) return;
  if (!dragging.moved) { dragging.moved = true; try { stage.setPointerCapture(event.pointerId); } catch (error) { /* 무시 */ } stage.classList.add("fk-grab"); markFree(); }
  const scale = 360 / Math.max(320, stage.clientWidth);
  view.yaw = view.yawTarget = dragging.yaw - dx * scale;
  view.tilt = view.tiltTarget = clamp(dragging.tilt + dy * 0.25, D.tilt[0], D.tilt[1]);
  run();
});
const endDrag = (event) => { if (dragging && event.pointerId === dragging.id) { dragging = null; stage.classList.remove("fk-grab"); run(); } };
stage.addEventListener("pointerup", endDrag);
stage.addEventListener("pointercancel", endDrag);
stage.addEventListener("dblclick", () => preset("iso"));
presetBtns.forEach((b) => b.addEventListener("click", () => preset(b.dataset.preset)));

// ---- 실시간 연동 (같은 origin만) ----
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
  if (grp) { stage.setAttribute("data-hl", grp); stage.setAttribute("data-focus", ""); } else { stage.removeAttribute("data-hl"); stage.removeAttribute("data-focus"); }
  const part = grp ? D.parts[grp] : null;
  infoName.textContent = part ? part.name : HINT[0];
  infoDesc.textContent = part ? part.desc : HINT[1];
  const key = part ? part.key : null;
  if (key && key !== sentKey) {
    try { parent.postMessage({ type: "anatomy:part", key }, location.origin); } catch (error) { /* 부모 없음 */ }
  }
  sentKey = key;
}
stage.addEventListener("pointerover", (event) => {
  if (dragging?.moved) return;
  const el = event.target.closest?.("[data-name]");
  hover(el ? el.dataset.name.split("|")[0] : null);
});
stage.addEventListener("pointerleave", () => hover(null));
explodeBtn.addEventListener("click", () => setApart(!apart));
stage.addEventListener("keydown", (event) => {
  const key = event.key;
  if (key === "e" || key === "E" || key === " ") { event.preventDefault(); setApart(!apart); return; }
  if (key === "Escape") { setApart(false); return; }
  if (key === "ArrowLeft" || key === "ArrowRight") { event.preventDefault(); markFree(); view.yawTarget += (key === "ArrowLeft" ? 1 : -1) * (event.shiftKey ? 45 : 15); run(); return; }
  if (key === "PageUp" || key === "PageDown") { event.preventDefault(); markFree(); view.tiltTarget = clamp(view.tiltTarget + (key === "PageUp" ? 4 : -4), D.tilt[0], D.tilt[1]); run(); return; }
  if (key === "Home") { event.preventDefault(); preset("iso"); return; }
  if (key === "ArrowUp" || key === "ArrowDown") {
    event.preventDefault();
    const from = source === "hand" ? lift.target : lift.h;
    lift.target = clamp(Math.round(from / 10) * 10 + (key === "ArrowUp" ? 30 : -30), 0, D.lift);
    source = "hand";
    handUntil = performance.now() + 6000;
    setTimeout(run, 6100);
    run();
  }
});

ready = true;
run();
