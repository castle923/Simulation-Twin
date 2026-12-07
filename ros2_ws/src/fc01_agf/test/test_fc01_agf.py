import json
import math
import os

import pytest

from fc01_agf.aisle import _corners, build_plan, find_aisle, load_aisles, plan_turn
from fc01_agf.fake_world import step
from fc01_agf.geometry import MIN_R, World, load_map
from fc01_agf.task_manager import (approach_pose, dynamic_only, fork_plan, front_blocked, line_track,
                                   parse_order, path_profile, path_track, split_cusps)

MAP = os.path.join(os.path.dirname(__file__), '..', 'maps', 'fc01.yaml')
AISLES = os.path.join(os.path.dirname(__file__), '..', 'maps', 'fc01_aisles.yaml')


@pytest.fixture(scope='module')
def world():
    return World(*load_map(MAP))


def test_map_shape_and_origin():
    occ, res, ox, oy = load_map(MAP)
    assert occ.shape == (640, 960) and res == pytest.approx(0.1) and (ox, oy) == (0.0, 0.0)


def test_map_cells(world):
    import numpy as np
    b = lambda x, y: bool(world.blocked(np.array([x]), np.array([y]))[0])  # noqa: E731
    # 랙 R01: sim x 6..19, z 8..9 → ROS y = 64 - z = 55..56
    assert b(10.0, 55.5)
    # 그 앞 통로(sim z 11..13 → y 51..53)는 비어 있다
    assert not b(10.0, 52.0)
    # 입고 대기 구역 중앙, 충전 구역은 통행 가능
    assert not b(20.0, 16.0) and not b(45.0, 13.0)
    # AMR 필드(sim x 57..92, z 10..44 → y 20..54), 집품 스테이션(sim x 52..57)은 막힘
    assert b(70.0, 40.0) and b(54.5, 30.0)
    # 맵 밖은 막힘
    assert b(-1.0, 5.0) and b(5.0, 64.5)


def test_raycast_hits_rack(world):
    import numpy as np
    # 통로(y 52)에서 +y로 쏘면 랙 S면(sim z 10 → y 54)까지 약 2 m
    r = world.raycast(10.0, 52.0, np.array([math.pi / 2]))[0]
    assert r == pytest.approx(2.0, abs=0.06)


def test_ray_box_sees_other_agf():
    import numpy as np
    # 다른 AGF가 (10, 0)에서 +y를 봄: 차체+포크 상자 x 9.4..10.6. 원점에서 +x로 쏘면 9.4 m
    r = World.ray_box(0.0, 0.0, np.array([0.0, math.pi / 2, math.pi]), 10.0, 0.0, math.pi / 2)
    assert r[0] == pytest.approx(9.4) and np.isinf(r[1]) and np.isinf(r[2])
    # 상자 뒤끝(-1.28) 쪽에서 정면으로
    assert World.ray_box(-5.0, 0.0, np.array([0.0]), 0.0, 0.0, 0.0)[0] == pytest.approx(5.0 - 1.28)


def test_agf_overlap():
    from fc01_agf.geometry import agf_overlap
    assert agf_overlap((0, 0, 0), (2.5, 0, math.pi))       # 포크 끝(1.9)이 상대 차체 앞(2.5-0.67)을 넘음
    assert not agf_overlap((0, 0, 0), (0, 1.3, 0))          # 나란히 0.1 m 틈
    assert not agf_overlap((0, 0, 0), (4.0, 0, math.pi))


def test_other_behind_rack_is_ignored(world):
    from types import SimpleNamespace
    from fc01_agf.task_manager import Agf
    node = SimpleNamespace(world=world, agfs={})
    a, b = object.__new__(Agf), object.__new__(Agf)
    a.node = b.node = node
    node.agfs = {'agf_01': a, 'agf_02': b}
    a.pose, b.pose = (12.0, 46.0, 0.0), (12.0, 40.0, 0.0)   # C3·C4 중앙선: 사이에 랙(y 42..44)
    assert a.other_near(10.0) is None
    b.pose = (16.0, 46.0, 0.0)                              # 같은 통로 C3
    assert a.other_near(10.0) is b


def test_yield_rule():
    from types import SimpleNamespace
    import numpy as np
    from fc01_agf.task_manager import Agf, Yield
    open_floor = SimpleNamespace(blocked=lambda x, y: np.zeros(np.shape(x), bool))
    log = SimpleNamespace(info=lambda *_: None, warn=lambda *_: None)
    node = SimpleNamespace(sim_now=lambda: 10.0, agfs={}, world=open_floor, get_logger=lambda: log)

    def mk(ns, x, blocked, can):
        a = object.__new__(Agf)
        a.node, a.ns, a.pose = node, ns, (x, 0.0, 0.0)
        a.blocked_since, a.can_yield = blocked, can
        a.speed, a.omega, a.in_nav = 0.0, 0.0, False
        a.stop = lambda: None
        node.agfs[ns] = a
        return a
    a1, a2 = mk('agf_01', 0.0, 0.0, True), mk('agf_02', 3.0, 0.0, True)
    a1._blocked(True)              # 둘 다 막히고 둘 다 비켜 줄 수 있음: agf_01은 기다림
    with pytest.raises(Yield):
        a2._blocked(True)          # agf_02가 비켜 줌
    a2.can_yield = False           # agf_02가 통로·정렬 중이면 agf_01이 비켜 줌
    with pytest.raises(Yield):
        a1._blocked(True)
    a1._blocked(False)             # 비켜 줄 수 없는 추종은 기다리기만

    # 충돌 예측: agf_01이 (0,0)에서 +x를 보고 0.5 m/s 후진(2.5 s 뒤 뒤끝 x -2.53), agf_02는 (-3.2, 0)에 옆으로(차체 x -3.8..-2.6) 서 있음
    a1.pose, a2.pose = (0.0, 0.0, 0.0), (-3.2, 0.0, math.pi / 2)
    a2.speed = 0.0
    assert a1.must_hold(-0.5) is a2
    assert a1.must_hold(+0.5) is None
    # 교차: agf_02가 남쪽에서 북으로 1.2 m/s, agf_01은 동쪽으로 1.2 m/s → 우선권 없는 agf_02가 섬
    a1.pose, a2.pose = (-3.0, 0.0, 0.0), (0.0, -3.0, math.pi / 2)
    a1.speed = a2.speed = 1.2
    a1.in_nav = a2.in_nav = True
    a1.can_yield = a2.can_yield = False
    assert a2.must_hold() is a1 and a1.must_hold() is None


def test_maneuver_retreats_from_obstacle():
    """통로 기동 중 scan 장애물에 오래 막히면 지나온 구간(진입 직선 포함)을 거꾸로 되짚고 다시 한다."""
    from types import SimpleNamespace
    from fc01_agf.task_manager import Agf, Retreat, StepFailed
    log = SimpleNamespace(info=lambda *_: None, warn=lambda *_: None)
    a = object.__new__(Agf)
    a.ns, a.node = 'agf_01', SimpleNamespace(get_logger=lambda: log)
    a.set = lambda *_: None
    calls = []
    a.straight_in = lambda *_: calls.append('enter')

    def wait(*_, **__):
        raise StepFailed('timeout')
    a._wait = wait
    enter, arc1, arc2 = [(0, 0, 0), (1, 0, 0)], [(1, 0, 0), (2, 0, 0)], [(2, 0, 0), (3, 0, 0), (4, 0, 0)]
    blocked = [True]

    def follow(poses, sgn, vmax, what, yieldable=False, retreat=False):
        calls.append((what, sgn, poses[0]))
        if what == 'C1 arc in 2' and blocked[0]:
            assert retreat
            blocked[0] = False
            raise Retreat(poses[:2], sgn)
    a.follow = follow
    a.maneuver([('m1', 'arc in 1', +1, arc1), ('m2', 'arc in 2', -1, arc2)], 'C1', 0, 'o',
               pre=lambda: a.straight_in(), pre_seg=(+1, enter))
    assert calls == ['enter', ('C1 arc in 1', 1, arc1[0]), ('C1 arc in 2', -1, arc2[0]),
                     ('C1 retreat', 1, arc2[1]), ('C1 retreat', -1, arc1[1]), ('C1 retreat', -1, enter[1]),
                     'enter', ('C1 arc in 1', 1, arc1[0]), ('C1 arc in 2', -1, arc2[0])]


def test_step_limits():
    s = [0.0, 0.0, 0.0, 0.0]
    for _ in range(200):
        s, w = step(s, 5.0, 5.0, 0.05)
    assert s[3] == pytest.approx(1.94)
    assert abs(w / s[3]) <= 1 / MIN_R + 1e-9
    s2, w2 = step([0.0, 0.0, 0.0, 0.0], 0.0, 1.0, 0.05)
    assert s2[2] == 0.0 and w2 == 0.0  # 제자리 회전 불가


@pytest.mark.parametrize('sgn', [1, -1])
def test_line_track_converges(sgn):
    # 목표 직선 y=0, 방향 0. 측면 0.2 m, 방향 0.1 rad 어긋난 채로 0.3 m/s 전·후진
    s = [0.0, 0.2, 0.1, 0.0]
    v = 0.3 * sgn
    for _ in range(400):
        k = line_track(s[0], s[1], s[2], 100.0 * sgn, 0.0, 0.0, v)
        s, _ = step(s, v, v * k, 0.05)
    assert abs(s[1]) < 0.03 and abs(s[2]) < 0.03


def test_approach_and_fork_plan():
    ax, ay, ayaw = approach_pose(10.0, 20.0, math.pi / 2)
    assert (ax, ay, ayaw) == pytest.approx((10.0, 18.5, math.pi / 2))
    assert fork_plan('pick', 1.2) == pytest.approx((1.2, 1.3))
    assert fork_plan('drop', 1.2) == pytest.approx((1.2, 1.1))
    assert fork_plan('drop', 0.05) == pytest.approx((0.05, 0.0))


def test_front_blocked_ignores_target_beyond_remaining():
    assert front_blocked([(0.67 + 0.3, 0.0)], remaining=1.0)
    assert not front_blocked([(0.67 + 0.3, 0.0)], remaining=0.2)  # 랙 정면(목표) 자체
    assert not front_blocked([(0.67 + 0.3, 1.5)], remaining=1.0)  # 차체 폭 밖
    assert not front_blocked([(0.67 + 0.8, 0.0)], remaining=1.5)  # 0.5 m 밖


def test_single_arc_cannot_turn_into_rack():
    # 중앙선(랙 정면에서 2 m)에서 랙 쪽 90° 단일 원호: base_link가 R만큼 랙 쪽으로 가서 작업 자세(정면 0.77 m)를 넘는다
    assert MIN_R > 2.0 - 0.77


def test_plan_turn_multi_point_within_aisle():
    segs = plan_turn(1.9)
    assert segs is not None and len(segs) >= 3
    assert [s for s, _ in segs] == [(-1) ** i for i in range(len(segs))]  # 전·후진 교대, 전진부터
    for _, pts in segs:
        for u, v, th in pts:
            assert all(abs(q[1]) <= 1.9 + 1e-9 for q in _corners(u, v, th))
    assert segs[-1][1][-1][2] == pytest.approx(math.pi / 2)


def test_build_plan_all_bays_clear(world):
    aisles = load_aisles(AISLES)
    assert [a['id'] for a in aisles] == ['C1', 'C2', 'C3', 'C4', 'C5']
    n = 0
    for a in aisles:
        for face, ny in ((a['y1'], 1), (a['y0'], -1)):
            for bay in range(5):
                for x0 in (6.0, 23.0):
                    x = x0 + (bay + 0.5) * 2.6
                    st = {'x': x, 'y': face - ny * 0.77, 'yaw': ny * math.pi / 2}
                    assert find_aisle(aisles, st['x'], st['y']) is a
                    p = build_plan(a, st, world)  # 겹치면 ValueError
                    assert p['approach'] == pytest.approx((x, face - ny * 2.27, ny * math.pi / 2))
                    n += 1
    assert n == 100
    with pytest.raises(ValueError):
        build_plan(aisles[1], {'x': 12.5, 'y': 53.23, 'yaw': 0.0}, world)  # 랙을 보지 않는 자세


def test_path_track_follows_arc():
    # 반경 2.3 m 원호를 측면 0.1 m 어긋난 채 0.3 m/s로 추종 → 끝 오차 작음
    r, n = 2.3, 300
    poses = [(r * math.sin(i / n), r * (1 - math.cos(i / n)), i / n) for i in range(n + 1)]
    s, k = path_profile(poses, 1)
    assert k[10] == pytest.approx(1 / r, rel=1e-3)
    st, j = [0.0, -0.1, 0.0, 0.0], 0
    for _ in range(2000):
        j = min(range(j, min(len(poses), j + 60)), key=lambda q: (poses[q][0] - st[0]) ** 2 + (poses[q][1] - st[1]) ** 2)
        if j >= len(poses) - 2:
            break
        kk = path_track(st[0], st[1], st[2], *poses[j], 0.3, k[j])
        st, _ = step(st, 0.3, 0.3 * kk, 0.05)
    xr, yr, thr = poses[j]
    assert abs(-(st[0] - xr) * math.sin(thr) + (st[1] - yr) * math.cos(thr)) < 0.03


def test_split_cusps_forward_then_reverse():
    # 동쪽으로 2 m 전진 후 서쪽으로 1 m 후진(차체는 계속 동쪽을 봄). 계획기 yaw 표기는 일부러 엉뚱하게
    fwd = [(0.1 * i, 0.0, 9.9) for i in range(21)]
    rev = [(2.0 - 0.1 * i, 0.0, 9.9) for i in range(1, 11)]
    segs = split_cusps(fwd + rev, start_yaw=0.0)
    assert [s for s, _ in segs] == [1, -1]
    assert segs[0][1][-1][:2] == pytest.approx((2.0, 0.0)) and segs[1][1][0][:2] == pytest.approx((2.0, 0.0))
    assert all(abs(p[2]) < 1e-9 for _, seg in segs for p in seg)


def test_dynamic_only_ignores_static_map(world):
    # 통로 C2(중앙선 y 52)에서 +y(랙 정면 y 54)를 보는 차량: 랙 위 점은 제외, 빈 칸 점은 남김
    pose = (12.5, 52.0, math.pi / 2)
    assert dynamic_only([(2.05, 0.0)], pose, world) == []
    assert dynamic_only([(1.0, 0.0)], pose, world) == [(1.0, 0.0)]


def test_parse_order():
    ok = parse_order(json.dumps({'orderId': 'A', 'agf': 'agf_01', 'steps': [
        {'type': 'pick', 'x': 1, 'y': 2, 'yaw': 0, 'forkH': 0.15}, {'type': 'park', 'x': 3, 'y': 4}]}),
        ['agf_01'])
    assert ok['steps'][1] == {'type': 'park', 'x': 3.0, 'y': 4.0, 'yaw': 0.0}
    for bad in [{'agf': 'agf_09', 'steps': [{'type': 'park', 'x': 0, 'y': 0}]},
                {'agf': 'agf_01', 'steps': []},
                {'agf': 'agf_01', 'steps': [{'type': 'fly', 'x': 0, 'y': 0}]},
                {'agf': 'agf_01', 'steps': [{'type': 'pick', 'x': 0, 'y': 0}]},
                {'agf': 'agf_01', 'steps': [{'type': 'park', 'x': 'nan', 'y': 0}]}]:
        with pytest.raises(ValueError):
            parse_order(json.dumps(bad), ['agf_01'])
