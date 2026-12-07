// 시안 장면 배치(단위 m). x 동쪽, z 남쪽, y 위. 건물 바닥 y=0, 야드 y=-1.22.
// 랙 치수는 src/sim/layout.js(LEVEL_H, BAY_W, RACK_D), 도크 치수는 research/01 4.4절.
export const LEVEL_H = [0.15, 1.2, 2.25, 3.3];
export const TOP_BEAM = 4.35;
export const UPRIGHT_H = 4.6;
export const BAY_W = 2.6;
export const RACK_D = 1.0;
export const FLUE = 0.15;
export const BAYS = 5;
export const AISLE = 4.0;

export const DOCK_H = 1.22; // 야드 대비 건물 바닥 높이
export const DOOR = { w: 3.0, h: 3.2, pitch: 3.66 };
export const LEVELER = { w: 2.13, d: 2.44 };

export const BLD = { x0: -5, x1: 24, z0: 0, z1: 24, colH: 11, wallCut: 1.2, dockWallH: 10 };

export const RACK_Z0 = 6.5; // 랙 북쪽 끝
export const ROW_W = 2 * RACK_D + FLUE; // 2.15
// 두 겹 랙 2열이 x 2.15~6.15 통로를 마주봄
export const ROWS = [
  { x0: 0, label: 'A-03' },
  { x0: ROW_W + AISLE, label: 'A-04' },
];
export const AISLE_X = ROW_W + AISLE / 2; // 4.15

export const DOORS = [
  { id: 'D-01', x: 17.5, open: 1, truck: true },
  { id: 'D-02', x: 17.5 + DOOR.pitch, open: 0.5, truck: false },
];

export const COLUMNS_X = [-1.5, 13.5];
export const COLUMNS_Z = [0.2, 16.2];

// 지게차가 넣을 칸: 1열(A-03) 통로 쪽 줄, 3번째 베이, 2단, 북쪽 팔레트 자리
export const TARGET = { row: 0, line: 1, bay: 2, level: 1, slot: 0 };
export const slotZ = (bay, slot) => RACK_Z0 + bay * BAY_W + BAY_W / 2 + (slot ? 0.65 : -0.65);
export const lineX0 = (row, line) => ROWS[row].x0 + line * (RACK_D + FLUE);

export const LANE_Z = 4.95; // 가로 지게차 동선 중심
export const WALK = { z0: 2.6, z1: 3.8, wx0: -4.4, wx1: -3.2 };
