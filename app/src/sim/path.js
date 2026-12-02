// 격자 A*. 4방향, 회전 벌점, 일방통행 마스크, 회피 셀 집합.
// grid: { w, h, cost: Float32Array (0 = 막힘), mask?: Uint8Array (비트 d = 방향 d로 진입 허용), turn?: number, minCost?: number }
// 방향: 0 +x, 1 +z, 2 -x, 3 -z
export const DX = [1, 0, -1, 0];
export const DZ = [0, 1, 0, -1];

// startMask: 출발 노드에서 허용할 첫 이동 방향 비트 (차량은 차체 축 방향만)
export function astar(g, start, goal, avoid = null, startMask = 15) {
  const { w, h, cost, mask } = g;
  const n = w * h;
  if (start < 0 || goal < 0 || start >= n || goal >= n) return null;
  if (start === goal) return [start];
  const turn = g.turn ?? 0.5, minCost = g.minCost ?? 1;
  if (!g._gs || g._gs.length !== n * 4) {
    g._gs = new Float32Array(n * 4);
    g._from = new Int32Array(n * 4);
    g._stamp = new Uint32Array(n * 4);
    g._closed = new Uint32Array(n * 4);
    g._gen = 0;
  }
  const gs = g._gs, from = g._from, stamp = g._stamp, closed = g._closed;
  const gen = ++g._gen;
  const gx = goal % w, gz = (goal / w) | 0;
  const hf = (c) => (Math.abs((c % w) - gx) + Math.abs(((c / w) | 0) - gz)) * minCost;

  // 이진 힙 (f, node)
  const hk = [], hn = [];
  const push = (f, node) => {
    let i = hk.length;
    hk.push(f); hn.push(node);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (hk[p] <= f) break;
      hk[i] = hk[p]; hn[i] = hn[p]; i = p;
    }
    hk[i] = f; hn[i] = node;
  };
  const pop = () => {
    const top = hn[0];
    const lk = hk.pop(), ln = hn.pop();
    const len = hk.length;
    if (len) {
      let i = 0;
      for (;;) {
        let c = 2 * i + 1;
        if (c >= len) break;
        if (c + 1 < len && hk[c + 1] < hk[c]) c++;
        if (hk[c] >= lk) break;
        hk[i] = hk[c]; hn[i] = hn[c]; i = c;
      }
      hk[i] = lk; hn[i] = ln;
    }
    return top;
  };

  for (let d = 0; d < 4; d++) {
    const node = start * 4 + d;
    gs[node] = 0; stamp[node] = gen; from[node] = -1;
    push(hf(start), node);
  }
  while (hn.length) {
    const node = pop();
    if (closed[node] === gen) continue;
    closed[node] = gen;
    const c = node >> 2, d = node & 3;
    if (c === goal) {
      const cells = [];
      for (let k = node; k !== -1; k = from[k]) cells.push(k >> 2);
      return cells.reverse();
    }
    const cx = c % w, cz = (c / w) | 0;
    for (let nd = 0; nd < 4; nd++) {
      const nx = cx + DX[nd], nz = cz + DZ[nd];
      if (nx < 0 || nz < 0 || nx >= w || nz >= h) continue;
      if (c === start && !(startMask & (1 << nd))) continue;
      const nb = nz * w + nx;
      let cc = cost[nb];
      if (nb === goal) { if (cc === 0) cc = 1; }
      else if (cc === 0 || (avoid && avoid.has(nb))) continue;
      if (mask && !(mask[nb] & (1 << nd))) continue;
      const ng = gs[node] + cc + (c !== start && nd !== d ? turn : 0);
      const nn = nb * 4 + nd;
      if (stamp[nn] !== gen || ng < gs[nn]) {
        stamp[nn] = gen; gs[nn] = ng; from[nn] = node;
        push(ng + hf(nb), nn);
      }
    }
  }
  return null;
}

// 직선 구간을 합쳐 꺾이는 셀만 남긴다 (처음·끝 포함).
export function simplify(cells, w) {
  if (cells.length <= 2) return cells.slice();
  const out = [cells[0]];
  for (let i = 1; i < cells.length - 1; i++) {
    const a = cells[i - 1], b = cells[i], c = cells[i + 1];
    const d1 = b - a, d2 = c - b;
    if (d1 !== d2) out.push(b);
  }
  out.push(cells[cells.length - 1]);
  return out;
}
