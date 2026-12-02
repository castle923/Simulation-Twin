// 검증 보조: orbit 감사의 order 줄만 빠르게 돌려 순환 부품을 출력한다.
import { pathToFileURL } from "node:url";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
const HERE = dirname(fileURLToPath(import.meta.url));
const TA = await import(pathToFileURL(join(HERE, "turn-audit-scc.mjs")).href);
const B = await import(pathToFileURL(join(HERE, "build.mjs")).href);
const v = (yaw, extra = {}) => ({ tilt: 0, truck: yaw, inner: 0, car: 0, ...extra });
const r = TA.orbit(B.T, B.R, B.P, { only: ["order"], quick: true, sweep: { at: (x) => v(x), from: 0, to: 360, frame: 3 }, clips: [{ name: "lift", at: (t) => v(37, { inner: 165 * t / 2, car: 330 * t / 2 }), from: 0, to: 2, frame: 1 / 15 }, { name: "tilt", at: (t) => v(120, { tilt: -14 + 15 * t }), from: 0, to: 2, frame: 1 / 15 }] });
const seen = new Map();
for (const c of r.cycles) { const key = c.parts.join(" , "); if (!seen.has(key)) seen.set(key, { n: 0, state: c.state, split: c.split }); seen.get(key).n++; }
for (const [k, s] of seen) console.log(`cycle x${s.n} @${JSON.stringify(s.state).slice(0, 60)}: ${k}${s.split ? ` | split ${s.split.part}` : ""}`);
console.log("cycles", r.cycles.length, "forced", r.forced.length, "unseparated", r.unseparated.length, "swaps", r.swaps.length);
for (const u of r.unseparated.slice(0, 8)) console.log("unsep", u.a, u.b, u.margin?.toFixed(2), JSON.stringify(u.state).slice(0, 60));
