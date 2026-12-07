// 캔버스로 만든 텍스처(이미지 파일 없음): 바닥 표시, 패널 이음선, 줄무늬, 글자.
import * as THREE from 'three';

export const FONT = "'Pretendard','Noto Sans KR','Malgun Gothic',system-ui,sans-serif";

export function canvasTex(w, h, draw, { repeat = null, srgb = true, aniso = 8 } = {}) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = aniso;
  if (repeat) {
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(repeat[0], repeat[1]);
  }
  return t;
}

// 미세 얼룩(콘크리트·아스팔트 단조로움 제거)
function mottle(g, w, h, n, light, dark, rand = Math.random) {
  for (let i = 0; i < n; i++) {
    g.fillStyle = rand() < 0.5 ? light : dark;
    const r = 6 + rand() * 40;
    g.beginPath();
    g.arc(rand() * w, rand() * h, r, 0, Math.PI * 2);
    g.fill();
  }
}

// 건물 바닥 전체를 한 장에 그린다. 캔버스 위쪽 = 북쪽(z 작은 쪽).
export function floorTexture(F, px, rand) {
  const W = (F.x1 - F.x0) * px, H = (F.z1 - F.z0) * px;
  return canvasTex(W, H, (g) => {
    const X = (x) => (x - F.x0) * px, Z = (z) => (z - F.z0) * px, S = (m) => m * px;
    g.fillStyle = F.base;
    g.fillRect(0, 0, W, H);
    mottle(g, W, H, 2600, 'rgba(255,255,255,0.018)', 'rgba(0,0,0,0.03)', rand);
    // 6 m 줄눈
    g.strokeStyle = 'rgba(16,17,19,0.55)';
    g.lineWidth = 2;
    for (let x = F.jx; x < F.x1; x += 6) { g.beginPath(); g.moveTo(X(x), 0); g.lineTo(X(x), H); g.stroke(); }
    for (let z = F.jz; z < F.z1; z += 6) { g.beginPath(); g.moveTo(0, Z(z)); g.lineTo(W, Z(z)); g.stroke(); }
    // 보행 통로(녹색)
    g.fillStyle = 'rgba(46,150,96,0.78)';
    for (const [x0, z0, x1, z1] of F.walk) g.fillRect(X(x0), Z(z0), S(x1 - x0), S(z1 - z0));
    // 횡단보도: 보행 통로를 지게차가 가로지르는 곳
    for (const [x0, z0, x1, z1] of F.cross) {
      g.fillStyle = F.base;
      g.fillRect(X(x0), Z(z0), S(x1 - x0), S(z1 - z0));
      g.fillStyle = 'rgba(232,234,236,0.88)';
      for (let x = x0 + 0.1; x + 0.4 <= x1; x += 0.8) g.fillRect(X(x), Z(z0 + 0.05), S(0.4), S(z1 - z0 - 0.1));
    }
    // 지게차 동선(황색 실선 0.1 m)
    g.fillStyle = '#E8B40C';
    for (const [x0, z0, x1, z1] of F.yellow) {
      const w = Math.max(S(x1 - x0), S(0.1)), h = Math.max(S(z1 - z0), S(0.1));
      g.fillRect(X(x0) - (x1 === x0 ? S(0.05) : 0), Z(z0) - (z1 === z0 ? S(0.05) : 0), w, h);
    }
    // 정지선(흰색)
    g.fillStyle = 'rgba(236,238,240,0.92)';
    for (const [x0, z0, x1, z1] of F.stop) g.fillRect(X(x0), Z(z0), S(x1 - x0), S(z1 - z0));
    // 스테이징 칸(흰 파선)
    g.strokeStyle = 'rgba(220,222,226,0.6)';
    g.lineWidth = S(0.06);
    g.setLineDash([S(0.4), S(0.25)]);
    for (const [x0, z0, x1, z1] of F.stage) g.strokeRect(X(x0), Z(z0), S(x1 - x0), S(z1 - z0));
    g.setLineDash([]);
    // 구역 번호 글자
    for (const t of F.text) {
      g.save();
      g.fillStyle = t.color || 'rgba(232,234,236,0.78)';
      g.font = `800 ${S(t.size)}px ${FONT}`;
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.translate(X(t.x), Z(t.z));
      if (t.rot) g.rotate(t.rot);
      g.fillText(t.text, 0, 0);
      g.restore();
    }
  });
}

export function yardTexture(Y, px, rand) {
  const W = (Y.x1 - Y.x0) * px, H = (Y.z1 - Y.z0) * px;
  return canvasTex(W, H, (g) => {
    const X = (x) => (x - Y.x0) * px, Z = (z) => (z - Y.z0) * px, S = (m) => m * px;
    g.fillStyle = '#1D1E21';
    g.fillRect(0, 0, W, H);
    mottle(g, W, H, 1800, 'rgba(255,255,255,0.02)', 'rgba(0,0,0,0.05)', rand);
    g.fillStyle = 'rgba(214,170,30,0.8)';
    for (const [x, z0, z1] of Y.guides) g.fillRect(X(x) - S(0.075), Z(z0), S(0.15), S(z1 - z0));
  });
}

// 샌드위치 패널: 1 m마다 세로 이음선. repeat는 m 단위 UV 기준.
export function panelTexture(color = '#7E838A') {
  return canvasTex(128, 128, (g, w, h) => {
    g.fillStyle = color;
    g.fillRect(0, 0, w, h);
    const grd = g.createLinearGradient(0, 0, w, 0);
    grd.addColorStop(0, 'rgba(255,255,255,0.06)');
    grd.addColorStop(1, 'rgba(0,0,0,0.06)');
    g.fillStyle = grd;
    g.fillRect(0, 0, w, h);
    g.fillStyle = 'rgba(20,22,25,0.55)';
    g.fillRect(0, 0, 3, h);
    g.fillStyle = 'rgba(255,255,255,0.10)';
    g.fillRect(3, 0, 1, h);
    // 얕은 골(리브)
    g.fillStyle = 'rgba(0,0,0,0.07)';
    for (const x of [32, 64, 96]) g.fillRect(x, 0, 2, h);
  }, { repeat: [1, 1] });
}

// 셔터 도어: 가로 패널 이음선(0.1 m 피치 기준 1장)
export function shutterTexture() {
  return canvasTex(64, 64, (g, w, h) => {
    g.fillStyle = '#AEB3B9';
    g.fillRect(0, 0, w, h);
    g.fillStyle = 'rgba(0,0,0,0.35)';
    g.fillRect(0, h - 6, w, 6);
    g.fillStyle = 'rgba(255,255,255,0.18)';
    g.fillRect(0, 0, w, 3);
  }, { repeat: [1, 1] });
}

// 트레일러 측면: 0.6 m마다 세로 이음선(리벳 띠)
export function trailerTexture() {
  return canvasTex(64, 64, (g, w, h) => {
    g.fillStyle = '#C9CED3';
    g.fillRect(0, 0, w, h);
    g.fillStyle = 'rgba(40,44,50,0.35)';
    g.fillRect(0, 0, 3, h);
    g.fillStyle = 'rgba(40,44,50,0.18)';
    for (let y = 4; y < h; y += 8) g.fillRect(5, y, 2, 2);
  }, { repeat: [1, 1] });
}

// 황색·검정 사선 줄무늬
export function hazardTexture(rep = [1, 1]) {
  return canvasTex(128, 128, (g, w, h) => {
    g.fillStyle = '#F0B400';
    g.fillRect(0, 0, w, h);
    g.fillStyle = '#141414';
    for (let i = -2; i < 4; i++) {
      g.beginPath();
      g.moveTo(i * 64, 0); g.lineTo(i * 64 + 32, 0); g.lineTo(i * 64 + 32 + h, h); g.lineTo(i * 64 + h, h);
      g.closePath(); g.fill();
    }
  }, { repeat: rep });
}

// 랙 기둥: 청색 + 천공 구멍(위아래 반복)
export function uprightTexture() {
  return canvasTex(32, 32, (g, w, h) => {
    g.fillStyle = '#2A62B0';
    g.fillRect(0, 0, w, h);
    g.fillStyle = '#0E1A2C';
    g.fillRect(9, 6, 4, 14);
    g.fillRect(19, 6, 4, 14);
    g.fillStyle = 'rgba(255,255,255,0.12)';
    g.fillRect(0, 0, 2, h);
  }, { repeat: [1, 60] });
}

// 와이어 데크: 50 mm 격자
export function deckTexture() {
  return canvasTex(32, 32, (g, w, h) => {
    g.fillStyle = '#3B3F45';
    g.fillRect(0, 0, w, h);
    g.fillStyle = '#7D848C';
    g.fillRect(0, 0, w, 2);
    g.fillRect(0, 0, 2, h);
  }, { repeat: [19, 25] });
}

// 판 위 글자(표지판). bg 없으면 투명.
export function labelTexture(text, { w = 256, h = 96, bg = '#141518', fg = '#F2F2F3', accent = '#FF7A1A', size = 0.62 } = {}) {
  return canvasTex(w, h, (g) => {
    if (bg) { g.fillStyle = bg; g.fillRect(0, 0, w, h); }
    if (accent) { g.fillStyle = accent; g.fillRect(0, 0, Math.round(w * 0.04), h); }
    g.fillStyle = fg;
    g.font = `800 ${Math.round(h * size)}px ${FONT}`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(text, w / 2 + (accent ? w * 0.02 : 0), h / 2 + h * 0.04);
  });
}

// 청색 안전 스폿: 원형 그라데이션
export function spotTexture() {
  return canvasTex(128, 128, (g, w) => {
    const r = w / 2;
    const grd = g.createRadialGradient(r, r, 0, r, r, r);
    grd.addColorStop(0, 'rgba(120,180,255,1)');
    grd.addColorStop(0.45, 'rgba(60,130,255,0.85)');
    grd.addColorStop(0.75, 'rgba(40,100,255,0.25)');
    grd.addColorStop(1, 'rgba(40,100,255,0)');
    g.fillStyle = grd;
    g.fillRect(0, 0, w, w);
  });
}
