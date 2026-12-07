"""랙 통로(C1~C5) 안 작업의 고정 궤적.

통로 폭 4 m에서 차체+포크(뒤 1.28 m ~ 포크 끝 1.9 m = 3.18 m)를 90° 돌린다. base_link 곡률 한계 1/2.033 m
(브라우저 규칙)로는 단일 원호가 불가능하다: 중앙선에서 랙 쪽으로 90° 원호를 돌면 base_link가 R(≥2.033 m)만큼
랙 쪽으로 밀려 랙 정면(중앙선에서 2 m)을 넘는다. 그래서 전진·후진 원호를 번갈아 쓰는 다점 기동을 만든다.

정규 좌표계: u = 통로 진행 방향, v = 작업 랙 정면 쪽(정면은 v = +W/2), θ = u축에서 v축 쪽으로 잰 heading.
기동: (0, 0, 0)에서 시작해 θ = 90°(랙을 바라봄)까지, 매 구간 차체+포크 모서리가 |v| ≤ lim 안에 있는 한
전진(θ 증가, v 증가) / 후진(θ 증가, v 감소)을 번갈아 끝까지 돈다. 그 뒤 v 방향 직진으로 접근 자세에 맞춘다.
정규 좌표계 궤적을 map 좌표로 옮긴 뒤 맵 점유와 footprint로 다시 검사한 것만 실행한다.
"""
import math

import yaml

from fc01_agf.geometry import FORK_END, FORK_HALF, FRONT, HALF, REAR

TURN_R = 2.3        # 고정 원호 반경: 한계 2.033보다 크게 잡아 추종 보정 여유(곡률 0.435 vs 0.492)
TURN_MARGIN = 0.1   # 기동 중 차체·포크 모서리 ~ 랙 정면 최소 여유 (m)
ENTRY_OUT = 2.5     # 대기(입구) 지점: 통로 끝에서 바깥으로
DS = 0.02           # 궤적 표본 간격 (m)


def load_aisles(path):
    with open(path) as f:
        rows = yaml.safe_load(f)['aisles']
    return [dict(r, yc=(r['y0'] + r['y1']) / 2, width=r['y1'] - r['y0']) for r in rows]


def find_aisle(aisles, x, y):
    for a in aisles:
        if a['x0'] <= x <= a['x1'] and a['y0'] <= y <= a['y1']:
            return a
    return None


def _corners(u, v, th):
    c, s = math.cos(th), math.sin(th)
    pts = [(REAR, -HALF), (REAR, HALF), (FRONT, -HALF), (FRONT, HALF), (FORK_END, -FORK_HALF), (FORK_END, FORK_HALF)]
    return [(u + c * a - s * b, v + s * a + c * b) for a, b in pts]


def plan_turn(lim, r=TURN_R, dth=math.radians(0.5), max_segs=10):
    """정규 좌표계 다점 90° 기동. 반환: [(sgn, [(u, v, th), ...]), ...]. 불가능하면 None."""
    u = v = th = 0.0
    segs, sgn = [], 1
    for _ in range(max_segs):
        pts = [(u, v, th)]
        while th < math.pi / 2 - 1e-9:
            d = min(dth, math.pi / 2 - th)
            mid = th + d / 2
            nu, nv, nth = u + sgn * r * d * math.cos(mid), v + sgn * r * d * math.sin(mid), th + d
            if any(abs(q[1]) > lim for q in _corners(nu, nv, nth)):
                break
            u, v, th = nu, nv, nth
            pts.append((u, v, th))
        if len(pts) == 1:
            return None  # 더 못 돈다
        segs.append((sgn, pts))
        if th >= math.pi / 2 - 1e-9:
            return segs
        sgn = -sgn
    return None


def _resample(pts, ds=DS):
    """정규 좌표 점열을 ds 간격으로 다시 뽑는다(호 길이 기준 선형 보간)."""
    out = [pts[0]]
    acc = 0.0
    for a, b in zip(pts, pts[1:]):
        seg = math.hypot(b[0] - a[0], b[1] - a[1])
        acc += seg
        while acc >= ds:
            acc -= ds
            f = 1 - acc / seg if seg else 1
            out.append(tuple(a[i] + (b[i] - a[i]) * f for i in range(3)))
    if out[-1] != pts[-1]:
        out.append(pts[-1])
    return out


def _line(p, q, th, ds=DS):
    n = max(1, int(math.ceil(math.hypot(q[0] - p[0], q[1] - p[1]) / ds)))
    return [(p[0] + (q[0] - p[0]) * i / n, p[1] + (q[1] - p[1]) * i / n, th) for i in range(n + 1)]


def build_plan(aisle, step, world=None, west=None):
    """통로 안 작업 단계(step: x, y, yaw = 작업 자세)의 고정 궤적.

    반환 dict:
      entry: 대기 지점 (x, y, yaw)  — Nav2 목표
      enter: 중앙선 직진 [(x, y, yaw)...] (전진)
      turn:  [(sgn, poses), ...]  다점 기동
      square:(sgn, poses) 기동 끝 → 접근 자세 직진
      approach: 접근 자세 (작업 자세에서 1.5 m 뒤)
    world가 주어지면 모든 표본 자세를 footprint(차체+포크)로 검사해 겹치면 ValueError.
    """
    x, y, yaw = step['x'], step['y'], step['yaw']
    ny = round(math.sin(yaw))
    if abs(math.cos(yaw)) > 0.2 or ny == 0:
        raise ValueError(f'aisle {aisle["id"]}: step yaw must face a rack (±90°), got {yaw:.2f}')
    yc = aisle['yc']
    # 입구: 기본은 작업 칸에 가까운 통로 끝(west=None). 호출자가 반대쪽 끝을 강제할 수 있다
    if west is None:
        west = (x - aisle['x0']) <= (aisle['x1'] - x)
    tx = 1.0 if west else -1.0                      # 통로 진행 방향(map x 부호)
    end_x = aisle['x0'] if west else aisle['x1']
    lim = aisle['width'] / 2 - TURN_MARGIN
    segs = plan_turn(lim)
    if segs is None:
        raise ValueError(f'aisle {aisle["id"]}: no multi-point turn within width {aisle["width"]}')
    du = segs[-1][1][-1][0]

    # 정규 (u, v, th) → map. u 원점 = 작업 칸 x에서 du만큼 앞(진행 반대쪽), v 원점 = 중앙선
    u0 = x - tx * du

    def to_map(p):
        u, v, th = p
        wx, wy = u0 + tx * u, yc + ny * v
        dx, dy = math.cos(th) * tx, math.sin(th) * ny
        return (wx, wy, math.atan2(dy, dx))

    t_yaw = 0.0 if west else math.pi
    entry = (end_x - tx * ENTRY_OUT, yc, t_yaw)
    enter = _line((entry[0], yc), (u0, yc), t_yaw)
    turn = [(sgn, [to_map(p) for p in _resample(pts)]) for sgn, pts in segs]
    face_yaw = math.atan2(ny, 0.0)
    approach = (x - 1.5 * math.cos(face_yaw), y - 1.5 * math.sin(face_yaw), face_yaw)
    end = turn[-1][1][-1]
    v_end, v_app = (end[1] - yc) * ny, (approach[1] - yc) * ny
    square = (1 if v_app >= v_end else -1, _line(end[:2], approach[:2], face_yaw))
    plan = {'aisle': aisle['id'], 'west': west, 'entry': entry, 'enter': enter, 'turn': turn, 'square': square,
            'approach': approach, 'n_turn': len(segs)}
    if world is not None:
        for name, poses in [('enter', enter), ('square', square[1])] + [(f'turn{i}', p) for i, (_, p) in enumerate(turn)]:
            for px, py, pyaw in poses[::2]:
                if world.hits(px, py, pyaw, forks=True):
                    raise ValueError(f'aisle {aisle["id"]}: {name} footprint hits map at ({px:.2f}, {py:.2f})')
        # 최종 삽입 구간만 포크가 랙에 들어가도 된다: 차체만 검사
        for px, py, pyaw in _line(approach[:2], (x, y), face_yaw)[::2]:
            if world.hits(px, py, pyaw):
                raise ValueError(f'aisle {aisle["id"]}: insert body hits map at ({px:.2f}, {py:.2f})')
    return plan
