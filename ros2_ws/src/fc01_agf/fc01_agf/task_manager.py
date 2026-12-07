"""FC-01 AGF 작업 관리자.

/fc01/orders(JSON) → AGF별 큐 → 단계마다:
  pick/drop(열린 바닥): 접근 지점(작업 자세 1.5 m 앞)까지 NavigateToPose → 포크 높이 → 저속 직진 진입(0.3 m/s,
             cmd_vel 직접, scan 전방 0.5 m 장애물 시 정지) → 포크 들기/내리기 → 후진 이탈 → 주행 높이
  pick/drop(랙 통로 C1~C5 안): 통로 잠금 → 통로 끝 바깥 대기 지점까지 NavigateToPose → 중앙선 직진 →
             다점 기동(aisle.py) → 위와 같은 포크 작업 → 기동 역순 → 중앙선 후진으로 대기 지점
  park:      목표 자세까지 NavigateToPose
단계의 (x, y, yaw) = 포크가 팔레트에 들어간 '작업 자세'의 base_link 위치·방향(map 좌표).
상태: /fc01/agf_state(JSON) 이벤트마다 + 2초마다.
"""
import json
import math
import os
import threading
import time
from collections import deque

import numpy as np
import rclpy
from action_msgs.msg import GoalStatus
from ament_index_python.packages import get_package_share_directory
from geometry_msgs.msg import PoseStamped, Twist
from nav2_msgs.action import ComputePathToPose, NavigateToPose
from nav_msgs.msg import Odometry
from rclpy.action import ActionClient
from rclpy.callback_groups import ReentrantCallbackGroup
from rclpy.clock import Clock, ClockType
from rclpy.executors import MultiThreadedExecutor
from rclpy.node import Node
from rclpy.time import Time
from rosgraph_msgs.msg import Clock as ClockMsg
from sensor_msgs.msg import LaserScan
from std_msgs.msg import Float32, String
from tf2_ros import Buffer, TransformListener

from fc01_agf.aisle import build_plan, find_aisle, load_aisles
from fc01_agf.geometry import FRONT, HALF, MIN_R, World, agf_overlap

APPROACH_DIST = 1.5      # 접근 지점 ~ 작업 자세 (계약 5절)
CREEP_V = 0.3            # 직진 진입·이탈 속도
AISLE_V = 0.8            # 통로 중앙선 직진 최고 속도
AISLE_REV_V = 0.5        # 통로 중앙선 후진(나오기) 최고 속도
ARC_V = 0.3              # 통로 안 다점 기동 속도
STOP_DIST = 0.5          # 차체 앞면 기준 정지 거리
PRE_DIST = 2.0           # 열린 바닥 작업: Nav2 목표 = 접근 지점에서 이만큼 뒤
LEAVE_DIST = 3.0        # 통로 잠금 해제: 나간 AGF가 대기 지점에서 이만큼 멀어지면
ENTER_TOL = 0.05    # 원호 시작 전 중앙선 횡·방향 오차 한계(m, rad)
ENTER_TRIES = 3
RESET_FRESH = 2.0        # 초기화 때 이보다 최근(벽시계 s)에 받은 주문은 새 클라이언트 것으로 보고 남긴다
YIELD_AFTER = 4.0        # 다른 AGF에 막혀 이만큼(sim s) 서 있으면 양보 판단
YIELD_NEAR = 6.0         # 막은 것이 다른 AGF라고 보는 중심 거리
YIELD_TRIES = 4
RETREAT_AFTER = 8.0      # 통로 기동 중 scan 장애물(지게차·작업자)에 이만큼(sim s) 막히면 기동을 되돌려 물러남
RETREAT_WAIT = 10.0      # 물러난 뒤 다시 들어가기 전 대기(sim s)
RETREAT_TRIES = 3
PLAN_RETRY_WAIT = 8.0    # 계획 실패(길 없음) 뒤 다시 계획하기 전 대기(sim s)
TRAFFIC_R = 10.0         # 충돌 예측을 하는 두 AGF 중심 거리
TRAFFIC_T = 2.5          # 충돌 예측 시간(s)
TRAFFIC_MARGIN = 0.3     # 충돌 예측 여유(m)
FORK_TOL = 0.03
FORK_LIFT = 0.10         # 팔레트를 들어 올리거나 내려놓는 높이 차
TRAVEL_H = 0.15          # 주행 포크 높이
STEP_TYPES = ('pick', 'drop', 'park')


class StepFailed(Exception):
    pass


class Reset(StepFailed):
    """새 클라이언트(/clock 되감김)로 진행 중 주문을 버림."""


class Yield(Exception):
    """경로 추종 중 다른 AGF(args[0])에 막혀 길을 비켜 주기로 함."""


class Retreat(Exception):
    """통로 기동 중 scan 장애물에 RETREAT_AFTER 넘게 막힘. args[0] = 이 구간에서 지나온 자세열(진행 순)."""


def wrap(a):
    return math.atan2(math.sin(a), math.cos(a))


def sweep(pose, v, w, horizon=TRAFFIC_T, dt=0.25):
    """속도 v, 각속도 w를 유지할 때 dt마다의 예측 자세(0 < t ≤ horizon)."""
    x, y, th = pose
    out = []
    for j in range(1, int(horizon / dt) + 1):
        t = j * dt
        h = th + w * t / 2
        out.append((x + v * t * math.cos(h), y + v * t * math.sin(h), th + w * t))
    return out


def approach_pose(x, y, yaw, dist=APPROACH_DIST):
    return x - dist * math.cos(yaw), y - dist * math.sin(yaw), yaw


def fork_plan(kind, h):
    """(진입 높이, 진입 후 높이). forkH = 포크를 넣는 높이(브라우저 규칙).
    pick: forkH로 넣고 FORK_LIFT만큼 들어 올림, drop: forkH로 넣고 FORK_LIFT만큼 내려놓음."""
    return (h, h + FORK_LIFT) if kind == 'pick' else (h, max(0.0, h - FORK_LIFT))


def path_track(px, py, pyaw, tx, ty, tyaw, v, kref=0.0):
    """기준 자세(tx, ty, tyaw, 곡률 kref)에 대한 추종 곡률. 측면 오차·yaw 오차 되먹임.
    v 부호(전·후진)에 따라 안정한 이득 부호를 고른다. 곡률 = dθ/d(전진 변위), |곡률| ≤ 1/MIN_R."""
    c, s = math.cos(tyaw), math.sin(tyaw)
    e = -(px - tx) * s + (py - ty) * c
    psi = wrap(pyaw - tyaw)
    k = kref - 1.0 * e - math.copysign(2.0, v) * psi
    return max(-1 / MIN_R, min(1 / MIN_R, k))


def line_track(px, py, pyaw, tx, ty, tyaw, v):
    """직선(목표점 tx,ty를 지나는 tyaw 방향) 추종 곡률."""
    return path_track(px, py, pyaw, tx, ty, tyaw, v)


def path_profile(poses, sgn):
    """표본 자세열의 누적 거리와 기준 곡률(dθ/d전진변위)."""
    s, k = [0.0], []
    for a, b in zip(poses, poses[1:]):
        d = math.hypot(b[0] - a[0], b[1] - a[1])
        s.append(s[-1] + d)
        k.append(wrap(b[2] - a[2]) / (sgn * d) if d > 1e-9 else 0.0)
    k.append(k[-1] if k else 0.0)
    return s, k


def front_blocked(points_base, remaining):
    """base_link 좌표 점들 중 차체 폭 안, 앞면에서 min(STOP_DIST, 남은 거리) 안에 있는 점이 있는가.
    남은 거리 너머(랙 정면 등 목표 자체)는 장애물로 보지 않는다."""
    lim = min(STOP_DIST, remaining)
    for x, y in points_base:
        if abs(y) <= HALF + 0.05 and 0.0 < x - FRONT < lim:
            return True
    return False


def split_cusps(poses, start_yaw):
    """계획 경로(자세열)를 진행 방향이 뒤집히는 곳(cusp: 연속 변위의 내적 < 0)에서 나눈다.
    반환 [(sgn, poses), ...], sgn +1 전진 / -1 후진. 첫 구간 방향은 현재 차체 heading(start_yaw)과 첫 변위로 정하고
    이후 교대. 각 구간 자세의 yaw는 변위 방향(후진이면 +π)으로 다시 계산한다(계획기의 yaw 표기 관례에 기대지 않음)."""
    pts = [poses[0]]
    for p in poses[1:]:
        if math.hypot(p[0] - pts[-1][0], p[1] - pts[-1][1]) > 1e-4:
            pts.append(p)
    if len(pts) < 2:
        return []
    runs, cur = [], [pts[0], pts[1]]
    for a, b, c in zip(pts, pts[1:], pts[2:]):
        if (b[0] - a[0]) * (c[0] - b[0]) + (b[1] - a[1]) * (c[1] - b[1]) < 0:
            runs.append(cur)
            cur = [b]
        cur.append(c)
    runs.append(cur)
    d0 = (pts[1][0] - pts[0][0], pts[1][1] - pts[0][1])
    sgn = 1 if d0[0] * math.cos(start_yaw) + d0[1] * math.sin(start_yaw) >= 0 else -1
    out = []
    for run in runs:
        seg = []
        for j, p in enumerate(run):
            a, b = (run[j], run[j + 1]) if j + 1 < len(run) else (run[j - 1], run[j])
            th = math.atan2(b[1] - a[1], b[0] - a[0]) + (math.pi if sgn < 0 else 0.0)
            seg.append((p[0], p[1], wrap(th)))
        out.append((sgn, seg))
        sgn = -sgn
    return out


def dynamic_only(points_base, pose, world, tol=0.15):
    """base_link 좌표 점 중 정적 맵 칸(tol 이내 포함)에 해당하지 않는 점만 남긴다(사람·다른 차량 등)."""
    if not points_base or world is None:
        return points_base
    px, py, pyaw = pose
    c, s = math.cos(pyaw), math.sin(pyaw)
    out = []
    for bx, by in points_base:
        mx, my = px + c * bx - s * by, py + s * bx + c * by
        xs = [mx, mx + tol, mx - tol, mx, mx]
        ys = [my, my, my, my + tol, my - tol]
        if not world.blocked(xs, ys).any():
            out.append((bx, by))
    return out


def parse_order(raw, agfs):
    """주문 JSON 검증(신뢰 경계). 정상이면 dict, 아니면 ValueError."""
    o = json.loads(raw)
    if not isinstance(o, dict):
        raise ValueError('order must be an object')
    agf = o.get('agf')
    if agf not in agfs:
        raise ValueError(f'unknown agf: {agf!r}')
    steps = o.get('steps')
    if not isinstance(steps, list) or not steps:
        raise ValueError('steps must be a non-empty list')
    out = []
    for i, st in enumerate(steps):
        if not isinstance(st, dict) or st.get('type') not in STEP_TYPES:
            raise ValueError(f'step {i}: type must be one of {STEP_TYPES}')
        try:
            s = {'type': st['type'], 'x': float(st['x']), 'y': float(st['y']), 'yaw': float(st.get('yaw', 0.0))}
            if s['type'] != 'park':
                s['forkH'] = float(st['forkH'])
        except (KeyError, TypeError, ValueError) as ex:
            raise ValueError(f'step {i}: bad field ({ex})') from None
        if not all(math.isfinite(v) for v in s.values() if isinstance(v, float)):
            raise ValueError(f'step {i}: non-finite value')
        out.append(s)
    return {'orderId': str(o.get('orderId', '')), 'agf': agf, 'steps': out}


class Agf:
    def __init__(self, node, ns):
        self.node, self.ns = node, ns
        self.queue = deque()
        self.wake = threading.Event()
        self.pose = None
        self.speed = 0.0
        self.fork = None
        self.scan = None
        self.laser = None  # (x, y, yaw) of laser in base_link
        self.blocked_since = None  # 전방 장애물로 서 있기 시작한 sim 시각(다른 AGF가 양보 판단에 읽음)
        self.can_yield = False     # 지금 추종 중인 경로를 버리고 비켜 줄 수 있는가(Nav2 경로 직접 추종 중일 때만)
        self.in_nav = False        # NavigateToPose 진행 중
        self.omega = 0.0
        self.current = None        # 실행 중 주문
        self.abort = False         # 초기화 요청: 다음 _wait에서 Reset
        self.state = {'agf': ns, 'orderId': None, 'step': None, 'status': 'IDLE', 'message': '', 't': 0.0}
        cg = node.cg
        node.create_subscription(Odometry, f'/{ns}/odom', self._odom, 10, callback_group=cg)
        node.create_subscription(Float32, f'/{ns}/fork_state', self._fork, 10, callback_group=cg)
        node.create_subscription(LaserScan, f'/{ns}/scan', self._scan, 5, callback_group=cg)
        self.cmd = node.create_publisher(Twist, f'/{ns}/cmd_vel', 10)
        self.fork_cmd = node.create_publisher(Float32, f'/{ns}/fork_cmd', 10)
        self.nav = ActionClient(node, NavigateToPose, f'/{ns}/navigate_to_pose', callback_group=cg)
        self.planner = ActionClient(node, ComputePathToPose, f'/{ns}/compute_path_to_pose', callback_group=cg)
        threading.Thread(target=self._run, daemon=True).start()

    def _odom(self, m):
        p, q = m.pose.pose.position, m.pose.pose.orientation
        self.pose = (p.x, p.y, math.atan2(2 * (q.w * q.z + q.x * q.y), 1 - 2 * (q.y * q.y + q.z * q.z)))
        self.speed = m.twist.twist.linear.x
        self.omega = m.twist.twist.angular.z

    def _fork(self, m):
        self.fork = m.data

    def _scan(self, m):
        self.scan = m

    # ---- 상태
    def set(self, status, message='', step=None, order=None):
        if order is not None:
            self.state['orderId'] = order
        self.state.update(status=status, message=message, step=step)
        self.node.publish_state(self)

    # ---- 작업 스레드
    def _run(self):
        while rclpy.ok():
            self.wake.wait(0.5)
            self.wake.clear()
            while self.queue:
                order = self.queue.popleft()
                self._do_order(order)

    def _do_order(self, order):
        oid = order['orderId']
        step = 0
        self.current, self.abort = order, False
        try:
            for step, st in enumerate(order['steps']):
                self._do_step(oid, step, st)
            self.set('DONE', f'{len(order["steps"])} steps done', step, oid)
        except Reset as ex:
            self.stop()
            self.go_idle(str(ex))
            self.node.get_logger().warn(f'{self.ns} order {oid} dropped: {ex}')
        except StepFailed as ex:
            self.stop()
            self.node.on_fail(self)
            self.set('FAILED', str(ex), step, oid)
            self.node.get_logger().warn(f'{self.ns} order {oid} step {step} FAILED: {ex}')
        self.current = None
        if not self.queue:
            self.node.on_idle(self)

    def go_idle(self, message):
        self.state.update(orderId=None, step=None)
        self.set('IDLE', message)

    def _do_step(self, oid, i, st):
        k, x, y, yaw = st['type'], st['x'], st['y'], st['yaw']
        if k == 'park':
            self.set('NAVIGATING', 'park', i, oid)
            self.navigate(x, y, yaw)
            return
        aisle = find_aisle(self.node.aisles, x, y)
        if aisle is not None:
            self._aisle_step(oid, i, st, aisle)
            return
        ax, ay, _ = approach_pose(x, y, yaw)
        # Nav2는 끝 자세(특히 yaw)를 정밀하게 못 맞춘다(후륜조향, 제자리 회전 불가, goal yaw 허용 0.8 rad).
        # 그래서 접근 지점 PRE_DIST 뒤까지 Nav2로 가고, 거기서 접근 지점까지 직선을 직접 추종해 자세를 맞춘다.
        px, py, _ = approach_pose(ax, ay, yaw, PRE_DIST)
        line = [(px + (ax - px) * j / 50, py + (ay - py) * j / 50, yaw) for j in range(51)]
        if any(self.node.world.hits(*p) for p in line[::5]):
            self.set('NAVIGATING', f'{k}: to approach point', i, oid)
            self.navigate(ax, ay, yaw)
        else:
            self.set('NAVIGATING', f'{k}: to pre-approach point', i, oid)
            self.navigate(px, py, yaw)
            self.set('NAVIGATING', f'{k}: align to approach point', i, oid)
            self.straight_in(line, 0.5, f'{k} align', k, i, oid)
        self._fork_work(oid, i, st, k)

    def _fork_work(self, oid, i, st, label):
        """접근 자세에서: 포크 높이 → 직진 삽입 → 들기/내리기 → 후진 이탈 → 주행 높이."""
        k, x, y, yaw = st['type'], st['x'], st['y'], st['yaw']
        ax, ay, _ = approach_pose(x, y, yaw)
        pre, post = fork_plan(k, st['forkH'])
        self.set('FORK', f'{label}: fork to {pre:.2f} m', i, oid)
        self.fork_to(pre)
        self.set('NAVIGATING', f'{label}: creep in', i, oid)
        self.creep(x, y, yaw, +1)
        self.set('FORK', f'{label}: fork to {post:.2f} m', i, oid)
        self.fork_to(post)
        self.set('NAVIGATING', f'{label}: back out', i, oid)
        self.creep(ax, ay, yaw, -1)
        self.set('FORK', f'{label}: fork to travel {TRAVEL_H:.2f} m', i, oid)
        self.fork_to(TRAVEL_H)

    def _aisle_step(self, oid, i, st, aisle):
        """랙 통로 안 작업: 대기 지점까지 Nav2 → 중앙선 직진 → 다점 기동 → 포크 작업 → 역순으로 나옴."""
        n = self.node
        aid = aisle['id']
        try:
            plan = build_plan(aisle, st, n.world)
        except ValueError as ex:
            raise StepFailed(str(ex)) from None
        tag = f'aisle {aid}'
        if not n.try_lock(aid, self):
            # 앞 통로에서 막 나와 그 대기 지점에 선 채로 기다리면 서로의 잠금을 쥔 교착이 생긴다(시험에서 발생):
            # 기다리기 전에 내가 쥔 '나가는 중' 잠금을 놓는다
            n.release_leaving(self)
            self.set('NAVIGATING', f'{tag}: waiting for lock (held by {n.locks[aid]["ns"]})', i, oid)
            self._wait(lambda: n.try_lock(aid, self), f'{tag} lock', timeout=n.lock_timeout)
        self.set('NAVIGATING', f'{tag}: to entry', i, oid)
        try:
            self.navigate(*plan['entry'])
        except StepFailed as ex:
            # 가까운 끝 대기 지점에 Nav2가 못 가면(막다른 좁은 구역 등) 반대쪽 끝으로 한 번 더
            try:
                plan = build_plan(aisle, st, n.world, west=not plan['west'])
            except ValueError:
                raise ex from None
            self.node.get_logger().warn(f'{self.ns} {tag}: entry failed ({ex}), trying other end')
            self.set('NAVIGATING', f'{tag}: to other entry', i, oid)
            self.navigate(*plan['entry'])
        turn = plan['turn']
        n_t = len(turn)
        sq_sgn, sq = plan['square']

        def enter():
            self.set('NAVIGATING', f'{tag}: entering', i, oid)
            self.straight_in(plan['enter'], AISLE_V, f'{tag} enter', tag, i, oid)
        self.maneuver([(f'arc in {j + 1}/{n_t}', f'arc in {j + 1}', sgn, poses) for j, (sgn, poses) in enumerate(turn)]
                      + [(None, 'square', sq_sgn, sq)], tag, i, oid, pre=enter, pre_seg=(+1, plan['enter']))
        self._fork_work(oid, i, st, f'{tag} {st["type"]}')
        self.maneuver([(None, 'unsquare', -sq_sgn, sq[::-1])]
                      + [(f'arc out {j + 1}/{n_t}', f'arc out {j + 1}', -sgn, poses[::-1])
                         for j, (sgn, poses) in enumerate(reversed(turn))], tag, i, oid)
        self.set('NAVIGATING', f'{tag}: leaving', i, oid)
        # shortcut: 후진으로 나온다. 전방 270° scan뿐이라 후방 장애물 검사는 없다(통로 잠금으로 다른 AGF는 없음)
        self.follow(plan['enter'][::-1], -1, AISLE_REV_V, f'{tag} leave')
        n.mark_leaving(aid, self, plan['entry'])

    def straight_in(self, line, vmax, what, tag, i, oid):
        """Nav2 도착점에서 직선(통로 중앙선·접근 직선)을 전진 추종. Nav2 허용 오차(0.35 m)가 커서 짧은 직선으로는
        다 못 줄일 수 있다(시험: 통로 -0.060 m, 바닥 +0.396 m). 끝 오차가 ENTER_TOL을 넘으면 같은 직선을
        후진했다가 다시 들어간다. 원호·삽입은 이 직선 끝 자세를 전제로 검증했다."""
        for k in range(ENTER_TRIES):
            lat, dyaw = self.follow(line, +1, vmax, what)
            if abs(lat) <= ENTER_TOL and abs(dyaw) <= ENTER_TOL:
                return
            if k < ENTER_TRIES - 1:
                self.set('NAVIGATING', f'{tag}: re-entering (lateral {lat:+.2f} m)', i, oid)
                self.follow(line[::-1], -1, AISLE_REV_V, f'{what} back out {k + 1}')
        raise StepFailed(f'{tag}: line error {lat:+.3f} m / {dyaw:+.3f} rad after {ENTER_TRIES} tries')

    def maneuver(self, segs, tag, i, oid, pre=None, pre_seg=None):
        """통로 안 고정 궤적 구간 segs [(상태 메시지|None, 로그 이름, sgn, poses)]을 차례로 추종.
        브라우저 유인 지게차는 랙 작업(prims) 중엔 비켜 주지 않고 AGF가 잡은 셀 예약에 막혀 선다. 그 지게차를 scan으로
        보고 선 AGF와 서로 기다리다 90 s 시간 초과가 났다(통합 시험 C4 arc out 4, C3 arc in 1).
        scan 장애물에 RETREAT_AFTER 넘게 막히면 지나온 구간을 거꾸로 되짚어(검증된 궤적) 자리를 비우고 RETREAT_WAIT 뒤
        처음부터 다시 한다. pre: 매 시도 처음에 할 동작(통로 진입 직선), pre_seg: 그 궤적 (sgn, poses) — 되짚을 때 함께."""
        for k in range(RETREAT_TRIES + 1):
            done = []
            try:
                if pre:
                    pre()
                    done.append(pre_seg)
                for msg, what, sgn, poses in segs:
                    if msg:
                        self.set('NAVIGATING', f'{tag}: {msg}', i, oid)
                    # 마지막 시도는 물러나지 않고 기다린다(그래도 안 풀리면 step_timeout으로 FAILED)
                    self.follow(poses, sgn, ARC_V, f'{tag} {what}', retreat=k < RETREAT_TRIES)
                    done.append((sgn, poses))
                return
            except Retreat as ex:
                passed, sgn = ex.args
                self.node.get_logger().warn(f'{self.ns} {tag}: obstacle ahead for {RETREAT_AFTER:.0f} s, '
                                            f'retreating along the maneuver ({k + 1}/{RETREAT_TRIES})')
                self.set('NAVIGATING', f'{tag}: retreating from obstacle ({k + 1}/{RETREAT_TRIES})', i, oid)
                back = [(sgn, passed)] if len(passed) > 1 else []
                for b_sgn, b_poses in reversed(done + back):
                    v = AISLE_REV_V if pre_seg and b_poses is pre_seg[1] else ARC_V  # 진입 직선은 후진 속도로
                    self.follow(b_poses[::-1], -b_sgn, v, f'{tag} retreat')
                try:
                    self._wait(lambda: False, f'{tag} retreat wait', timeout=RETREAT_WAIT)
                except Reset:
                    raise
                except StepFailed:
                    pass

    # ---- 동작
    def stop(self):
        self.cmd.publish(Twist())

    def navigate(self, x, y, yaw):
        """NavigateToPose(Nav2 계획 + RPP 추종). 실패하면 같은 Nav2 계획기(ComputePathToPose)로 현재 자세에서
        다시 계획하고, 그 경로를 후진 전환점(cusp)마다 나눠 직접 추종한다.
        이유: 끝 자세를 맞추는 전·후진 기동에서 RPP가 곡률 한계(1/2.033)를 넘는 명령을 내고 그 가상 궤적으로
        충돌 검사를 해 멈추는 일이 반복됐다(시험에서 103/104)."""
        try:
            return self._navigate_once(x, y, yaw)
        except StepFailed as ex:
            self.node.get_logger().warn(f'{self.ns} Nav2 failed ({ex}); following planner path directly')
        # 두 AGF가 서로를 전방 정지 구역에 둔 채 함께 서면 풀리지 않는다(시험: 서쪽 통로 나란히 주행 중 90 s 시간 초과).
        # 막힌 쪽이 물러나 다시 계획한다(전역 costmap obstacle_layer에 상대가 들어가 돌아가는 경로가 나온다).
        why = f'still blocked by the other AGF after {YIELD_TRIES} re-plans'
        for k in range(YIELD_TRIES):
            try:
                return self.drive_planned(x, y, yaw)
            except Reset:
                raise
            except StepFailed as ex:
                # 전역 costmap obstacle_layer에 다른 AGF·지게차가 목표 근처에 찍혀 길이 없을 수 있다(통합 시험:
                # 'no valid path found' error_code 208로 FAILED). 비키기를 기다렸다 다시 계획한다
                if not str(ex).startswith('planner failed'):
                    raise
                why = str(ex)
                self.node.get_logger().warn(f'{self.ns} {ex}: waiting {PLAN_RETRY_WAIT:.0f} s and re-planning ({k + 1}/{YIELD_TRIES})')
                try:
                    self._wait(lambda: False, 'plan retry wait', timeout=PLAN_RETRY_WAIT)
                except Reset:
                    raise
                except StepFailed:
                    pass
            except Yield as ex:
                o = ex.args[0]
                self.node.get_logger().warn(f'{self.ns} blocked by {o.ns}: backing off and re-planning ({k + 1}/{YIELD_TRIES})')
                self.back_off(o)
                try:
                    self._wait(lambda: o.blocked_since is None or self.dist_to(o) > YIELD_NEAR, 'yield', timeout=20.0)
                except StepFailed:
                    pass
        raise StepFailed(why)

    def dist_to(self, o):
        if self.pose is None or o.pose is None:
            return math.inf
        return math.hypot(self.pose[0] - o.pose[0], self.pose[1] - o.pose[1])

    def other_near(self, r=YIELD_NEAR):
        """r 안의 다른 AGF. 두 중심을 잇는 선이 정적 맵(랙·벽)을 지나면 제외: 랙 너머 옆 통로 AGF는 부딪힐 수 없다
        (브라우저 통합 시험: C3에서 기동 중인 AGF-01 때문에 C4의 AGF-02가 90 s 섰다)."""
        for a in self.node.agfs.values():
            if a is self or self.dist_to(a) >= r:
                continue
            (x0, y0, _), (x1, y1, _) = self.pose, a.pose
            n = max(2, int(math.hypot(x1 - x0, y1 - y0) / 0.1))
            ts = np.linspace(0.0, 1.0, n)
            if not self.node.world.blocked(x0 + (x1 - x0) * ts, y0 + (y1 - y0) * ts).any():
                return a
        return None

    def has_way(self, o):
        """교차 충돌 예측 시 통행 우선권: 고정 궤적·작업(비켜 줄 수 없음)이 Nav2·계획 경로 추종보다 먼저, 같으면 agf_01."""
        mine, theirs = self.in_nav or self.can_yield, o.in_nav or o.can_yield
        return (not mine) if mine != theirs else self.ns < o.ns

    def must_hold(self, v=None):
        """다른 AGF와 부딪힐 예측이면 그 AGF를 돌려준다(이 AGF가 서야 함). Nav2 RPP는 다가오는 차량을 늦게 보고
        후진 구간엔 후방 scan이 없어, 시험에서 두 AGF 차체가 6회 겹쳤다. task_manager는 두 자세를 다 알므로
        여기서 막는다. v: 지금 내려는 속도(없으면 odom). 1) 내 앞으로 쓸 영역이 상대 현재 차체(+0.3 m)와 겹치면
        항상 섬 2) 둘 다 움직이며 같은 시각 자세가 겹치면 우선권 없는 쪽이 섬."""
        o = self.other_near(TRAFFIC_R)
        if o is None or o.pose is None or self.pose is None:
            return None
        v = self.speed if v is None else v
        if abs(v) < 0.05:
            return None
        mine = sweep(self.pose, v, self.omega)
        if any(agf_overlap(p, o.pose, TRAFFIC_MARGIN) for p in mine):
            return o
        if abs(o.speed) > 0.05 and not self.has_way(o):
            theirs = sweep(o.pose, o.speed, o.omega)
            if any(agf_overlap(p, q, TRAFFIC_MARGIN) for p, q in zip(mine, theirs)):
                return o
        return None

    def back_off(self, o):
        """현재 방향 그대로 후진해 상대와 틈을 만든다. 후방 scan이 없어 맵과 상대 AGF 자세로 경로를 검사한다."""
        px, py, th = self.pose
        c, s = math.cos(th), math.sin(th)
        for d in (1.5, 1.0, 0.5):
            pts = [(px - t * c, py - t * s, th) for t in [d * j / 10 for j in range(1, 11)]]
            if not any(self.node.world.hits(*p) or (o.pose and agf_overlap(p, o.pose, 0.3)) for p in pts):
                self.creep(px - d * c, py - d * s, th, -1)
                return
        self.node.get_logger().warn(f'{self.ns} no room to back off')

    def drive_planned(self, x, y, yaw):
        g = ComputePathToPose.Goal()
        g.goal.header.frame_id = 'map'
        g.goal.header.stamp = self.node.get_clock().now().to_msg()
        g.goal.pose.position.x, g.goal.pose.position.y = x, y
        g.goal.pose.orientation.z, g.goal.pose.orientation.w = math.sin(yaw / 2), math.cos(yaw / 2)
        g.planner_id = 'GridBased'
        if not self.planner.wait_for_server(timeout_sec=10.0):
            raise StepFailed('compute_path_to_pose server not available')
        fut = self.planner.send_goal_async(g)
        self._wait(lambda: fut.done(), 'plan send')
        gh = fut.result()
        if not gh.accepted:
            raise StepFailed('planner rejected goal')
        res = gh.get_result_async()
        self._wait(lambda: res.done(), 'plan')
        r = res.result()
        poses = [(p.pose.position.x, p.pose.position.y, 2 * math.atan2(p.pose.orientation.z, p.pose.orientation.w))
                 for p in r.result.path.poses]
        if r.status != GoalStatus.STATUS_SUCCEEDED or len(poses) < 2:
            raise StepFailed(f'planner failed (status {r.status}, error_code {getattr(r.result, "error_code", 0)})')
        for k, (sgn, seg) in enumerate(split_cusps(poses, self.pose[2])):
            self.follow(seg, sgn, AISLE_V if sgn > 0 else AISLE_REV_V, f'planned {k + 1}', yieldable=True)

    def _navigate_once(self, x, y, yaw):
        n = self.node
        if not self.nav.wait_for_server(timeout_sec=10.0):
            raise StepFailed('navigate_to_pose server not available')
        g = NavigateToPose.Goal()
        g.pose = PoseStamped()
        g.pose.header.frame_id = 'map'
        g.pose.header.stamp = n.get_clock().now().to_msg()
        g.pose.pose.position.x, g.pose.pose.position.y = x, y
        g.pose.pose.orientation.z, g.pose.pose.orientation.w = math.sin(yaw / 2), math.cos(yaw / 2)
        # Nav2가 아직 활성화 전이면(기동 직후) 거절한다: step_timeout 안에서 1초마다 다시 보낸다
        sent = {'fut': None, 'at': 0.0}

        def accepted():
            f = sent['fut']
            if f is not None and f.done() and f.result().accepted:
                return True
            if (f is None or f.done()) and time.monotonic() - sent['at'] > 1.0:
                sent['fut'], sent['at'] = self.nav.send_goal_async(g), time.monotonic()
            return False
        try:
            self._wait(accepted, 'Nav2 goal accept')
        except StepFailed:
            raise StepFailed('Nav2 rejected goal (not active?)') from None
        gh = sent['fut'].result()
        res = gh.get_result_async()
        held = []

        def done():
            if res.done():
                return True
            o = self.must_hold()
            if o is not None:
                held.append(o)
                return True
            return False
        self.in_nav = True
        try:
            self._wait(done, 'Nav2')
        except StepFailed:
            gh.cancel_goal_async()
            raise
        finally:
            self.in_nav = False
        if held and not res.done():
            # 다른 AGF와 부딪힐 예측: Nav2를 멈추고 상대가 지나가기를 기다린 뒤 실패로 돌려 직접 추종으로 넘긴다
            # (그때 전역 costmap obstacle_layer에 상대가 들어가 돌아가는 경로가 나온다)
            o = held[0]
            gh.cancel_goal_async()
            self.stop()
            self.node.get_logger().warn(f'{self.ns} giving way to {o.ns} (Nav2 cancelled)')
            try:
                self._wait(lambda: abs(o.speed) < 0.05 or self.dist_to(o) > TRAFFIC_R
                           or not any(agf_overlap(q, self.pose, TRAFFIC_MARGIN) for q in sweep(o.pose, o.speed, o.omega)),
                           'give way', timeout=15.0)
            except StepFailed:
                pass
            raise StepFailed(f'gave way to {o.ns}')
        r = res.result()
        if r.status != GoalStatus.STATUS_SUCCEEDED:
            code = getattr(r.result, 'error_code', 0)
            raise StepFailed(f'Nav2 status {r.status} error_code {code}')

    def fork_to(self, h):
        m = Float32()
        m.data = float(h)
        last = [0.0]

        def reached():
            if time.monotonic() - last[0] > 1.0:  # 유실 대비 1초마다 다시 보냄
                self.fork_cmd.publish(m)
                last[0] = time.monotonic()
            return self.fork is not None and abs(self.fork - h) <= FORK_TOL
        self._wait(reached, f'fork {h:.2f}')

    def creep(self, tx, ty, tyaw, sgn):
        """tyaw 방향 직선을 따라 (tx, ty)까지 전진(sgn=+1) 또는 후진(-1)."""
        c, s = math.cos(tyaw), math.sin(tyaw)

        def step():
            if self.pose is None:
                return False
            px, py, pyaw = self.pose
            rem = sgn * ((tx - px) * c + (ty - py) * s)
            if rem <= 0.02:
                self.stop()
                return True
            v = sgn * min(CREEP_V, max(0.05, rem))
            # shortcut: 후진 때는 전방 270° scan뿐이라 후방 장애물 검사를 하지 않는다(후방 센서 추가 시 보강)
            why = self.block_reason(sgn, rem, v)
            if why:
                self._blocked(False, why)
                return False
            self.blocked_since = None
            t = Twist()
            t.linear.x = v
            t.angular.z = v * line_track(px, py, pyaw, tx, ty, tyaw, v)
            self.cmd.publish(t)
            return False
        self._wait(step, 'creep', period=0.05)
        px, py, pyaw = self.pose
        self.node.get_logger().info(
            f'{self.ns} creep end: lateral {-(px - tx) * s + (py - ty) * c:+.3f} m, '
            f'along {(px - tx) * c + (py - ty) * s:+.3f} m, yaw {wrap(pyaw - tyaw):+.3f} rad')

    def follow(self, poses, sgn, vmax, what, yieldable=False, retreat=False):
        """표본 자세열을 odom 폐루프로 추종(전진 sgn=+1 / 후진 -1). 끝에서 정지 후 멈출 때까지 기다린다.
        yieldable: 다른 AGF에 YIELD_AFTER 넘게 막히면 Yield를 던진다. 둘 다 비켜 줄 수 있고 둘 다 막혔으면
        이름이 뒤인 쪽(agf_02)만 비켜 준다; 상대가 비켜 줄 수 없거나(통로·정렬·작업 중) 서 있기만 하면 내가 비켜 준다."""
        s, kref = path_profile(poses, sgn)
        total = s[-1]
        idx = [0]
        self.can_yield = yieldable
        try:
            return self._follow(poses, sgn, vmax, what, yieldable, retreat, s, kref, total, idx)
        except Retreat:
            self.node.get_logger().info(f'{self.ns} {what} interrupted at sample {idx[0]}/{len(poses)}')
            raise Retreat(poses[:idx[0] + 1], sgn) from None
        finally:
            self.can_yield = False
            self.blocked_since = None

    def block_reason(self, sgn, ahead, v):
        """지금 서야 하는 이유(없으면 None): 전진 중 scan 전방 장애물 또는 다른 AGF와 충돌 예측."""
        if sgn > 0 and front_blocked(self.scan_points(), ahead):
            return 'scan obstacle ahead'
        o = self.must_hold(v)
        return f'traffic: {o.ns} at ({o.pose[0]:.1f}, {o.pose[1]:.1f})' if o is not None else None

    def _blocked(self, yieldable, why='', retreat=False):
        """전방이 막혀 서 있는 동안 매 주기 호출."""
        self.stop()
        now = self.node.sim_now()
        if self.blocked_since is None:
            self.blocked_since = now
            p = self.pose or (0.0, 0.0, 0.0)
            self.node.get_logger().info(f'{self.ns} stopped at ({p[0]:.2f}, {p[1]:.2f}, {p[2]:.2f}): {why}')
        if retreat and why.startswith('scan') and now - self.blocked_since > RETREAT_AFTER:
            raise Retreat()
        if yieldable and now - self.blocked_since > YIELD_AFTER:
            o = self.other_near()
            if o is not None and not (o.blocked_since is not None and o.can_yield and self.ns < o.ns):
                raise Yield(o)

    def _follow(self, poses, sgn, vmax, what, yieldable, retreat, s, kref, total, idx):
        def step():
            if self.pose is None:
                return False
            px, py, pyaw = self.pose
            lo, hi = idx[0], min(len(poses), idx[0] + 60)
            idx[0] = min(range(lo, hi), key=lambda j: (poses[j][0] - px) ** 2 + (poses[j][1] - py) ** 2)
            xr, yr, thr = poses[idx[0]]
            along = (px - xr) * math.cos(thr) + (py - yr) * math.sin(thr)
            rem = total - s[idx[0]] - sgn * along
            if rem <= 0.01:
                self.stop()
                return True
            v = sgn * min(vmax, max(0.05, 0.8 * rem))
            why = self.block_reason(sgn, STOP_DIST, v)
            if why:
                self._blocked(yieldable, why, retreat)  # 다른 AGF·지게차·작업자: 비켜날 때까지 정지 대기
                return False
            self.blocked_since = None
            t = Twist()
            t.linear.x = v
            t.angular.z = v * path_track(px, py, pyaw, xr, yr, thr, v, kref[idx[0]])
            self.cmd.publish(t)
            return False
        self._wait(step, what, period=0.05)
        self._wait(lambda: abs(self.speed) < 0.02 or self.stop(), f'{what} settle', period=0.05)
        px, py, pyaw = self.pose
        xr, yr, thr = poses[-1]
        lat = -(px - xr) * math.sin(thr) + (py - yr) * math.cos(thr)
        self.node.get_logger().info(f'{self.ns} {what} end: lateral {lat:+.3f} m, yaw {wrap(pyaw - thr):+.3f} rad')
        return lat, wrap(pyaw - thr)

    def scan_points(self):
        """scan 점 중 정적 맵(랙·벽)에 없는 점만 base_link 좌표로. 정적 맵 위 점은 장애물로 보지 않는다."""
        m = self.scan
        if m is None or self.pose is None:
            return []
        if self.laser is None:
            try:
                tf = self.node.tf.lookup_transform(f'{self.ns}/base_link', m.header.frame_id, Time())
            except Exception:  # noqa: BLE001 - tf 아직 없음
                return []
            t, q = tf.transform.translation, tf.transform.rotation
            self.laser = (t.x, t.y, 2 * math.atan2(q.z, q.w))
        lx, ly, lyaw = self.laser
        pts = []
        a = m.angle_min
        for r in m.ranges:
            if m.range_min <= r <= min(m.range_max, 3.0):
                bx, by = lx + r * math.cos(lyaw + a), ly + r * math.sin(lyaw + a)
                if abs(by) <= HALF + 0.05 and 0.0 < bx - FRONT < STOP_DIST:  # 전방 정지 구역 후보만
                    pts.append((bx, by))
            a += m.angle_increment
        return dynamic_only(pts, self.pose, self.node.world)

    def _wait(self, cond, what, period=0.02, timeout=None):
        """cond()가 참이 될 때까지. sim 시간으로 timeout(기본 step_timeout) 초 넘으면 실패."""
        limit = self.node.step_timeout if timeout is None else timeout
        t0 = self.node.sim_now()
        while rclpy.ok():
            if self.abort:
                self.stop()
                raise Reset(self.node.reset_why)
            if cond():
                return
            if self.node.sim_now() - t0 > limit:
                self.stop()
                raise StepFailed(f'{what} timeout {limit:.0f} s (sim)')
            time.sleep(period)
        raise StepFailed('shutdown')


class TaskManager(Node):
    def __init__(self):
        super().__init__('task_manager')
        self.cg = ReentrantCallbackGroup()
        agfs = self.declare_parameter('agfs', ['agf_01', 'agf_02']).value
        self.step_timeout = float(self.declare_parameter('step_timeout', 90.0).value)
        self.lock_timeout = float(self.declare_parameter('lock_timeout', 900.0).value)
        maps = os.path.join(get_package_share_directory('fc01_agf'), 'maps')
        self.world = World.from_yaml(self.declare_parameter('map_yaml', os.path.join(maps, 'fc01.yaml')).value)
        self.aisles = load_aisles(self.declare_parameter('aisles_yaml', os.path.join(maps, 'fc01_aisles.yaml')).value)
        # 통로 점유 잠금: aisle id → {'ns', 'leaving', 'entry'}. 통로 하나에 AGF 한 대
        self.locks = {}
        self.lock_mx = threading.Lock()
        self.last_clock = None
        self.reset_why = ''
        self.tf = Buffer()
        self.tf_listener = TransformListener(self.tf, self)
        self.state_pub = self.create_publisher(String, '/fc01/agf_state', 10)
        self.agfs = {ns: Agf(self, ns) for ns in agfs}
        # 새 클라이언트(브라우저 새로고침·하네스 재시작)는 sim 시각 0부터 다시 보낸다: 되감기면 초기화
        self.create_subscription(ClockMsg, '/clock', self._on_clock, 10, callback_group=self.cg)
        # 주문은 한 번만 온다(latch 없음): 몰려 와도 버리지 않게 깊이 100
        self.create_subscription(String, '/fc01/orders', self._order, 100, callback_group=self.cg)
        # 2초 주기 상태: sim 시계가 멈춰 있어도 나가도록 steady 시계
        self.create_timer(2.0, self._tick, callback_group=self.cg, clock=Clock(clock_type=ClockType.STEADY_TIME))
        self.create_timer(0.5, self._release_left, callback_group=self.cg, clock=Clock(clock_type=ClockType.STEADY_TIME))
        self.get_logger().info(f'task_manager ready: {agfs}, aisles {[a["id"] for a in self.aisles]}')

    # ---- 통로 잠금
    def try_lock(self, aid, agf):
        with self.lock_mx:
            cur = self.locks.get(aid)
            if cur is None or cur['ns'] == agf.ns:
                self.locks[aid] = {'ns': agf.ns, 'leaving': False, 'entry': None}
                if cur is None:
                    self.get_logger().info(f'aisle {aid} locked by {agf.ns}')
                return True
            return False

    def _release(self, aid, why):
        self.locks.pop(aid, None)
        self.get_logger().info(f'aisle {aid} released ({why})')

    def mark_leaving(self, aid, agf, entry):
        with self.lock_mx:
            if self.locks.get(aid, {}).get('ns') == agf.ns:
                self.locks[aid].update(leaving=True, entry=entry)

    def _release_left(self):
        with self.lock_mx:
            for aid, lk in list(self.locks.items()):
                a = self.agfs[lk['ns']]
                if lk['leaving'] and a.pose and math.hypot(a.pose[0] - lk['entry'][0], a.pose[1] - lk['entry'][1]) > LEAVE_DIST:
                    self._release(aid, f'{lk["ns"]} left')

    def release_leaving(self, agf, why='waits'):
        # shortcut: 대기 지점에 선 채로 잠금을 푼다. 그 통로에 오는 다른 AGF의 Nav2가 비켜 가야 한다(다음 단계: 대기 전용 자리)
        with self.lock_mx:
            for aid, lk in list(self.locks.items()):
                if lk['ns'] == agf.ns and lk['leaving']:
                    self._release(aid, f'{agf.ns} {why}')

    def on_idle(self, agf):
        self.release_leaving(agf, 'idle')

    def on_fail(self, agf):
        """실패: 차량이 통로 밖이면 잠금 해제, 통로 안이면 유지(다른 AGF가 들어가지 않게)."""
        with self.lock_mx:
            for aid, lk in list(self.locks.items()):
                if lk['ns'] != agf.ns:
                    continue
                here = find_aisle(self.aisles, agf.pose[0], agf.pose[1]) if agf.pose else None
                if here is not None and here['id'] == aid:
                    self.get_logger().warn(f'aisle {aid} stays locked: {agf.ns} failed inside')
                else:
                    self._release(aid, f'{agf.ns} failed outside')

    def _on_clock(self, m):  # _clock은 rclpy Node 내부 속성이라 쓰면 안 된다
        t = m.clock.sec + m.clock.nanosec * 1e-9
        if self.last_clock is not None and t < self.last_clock - 1.0:
            self.reset(f'reset: /clock jumped back {self.last_clock:.1f} -> {t:.1f} s (new client)')
        self.last_clock = t

    def reset(self, why):
        """진행 중 주문·대기 주문·통로 잠금을 버리고 IDLE. 새 클라이언트가 /clock보다 먼저 보낸 주문(RESET_FRESH 안)은 남긴다."""
        self.get_logger().warn(why)
        self.reset_why = why
        now = time.monotonic()
        with self.lock_mx:
            for aid in list(self.locks):
                self._release(aid, 'reset')
        for a in self.agfs.values():
            keep = [o for o in a.queue if now - o['_rx'] < RESET_FRESH]
            a.queue.clear()
            a.queue.extend(keep)
            cur = a.current
            if cur is not None and now - cur['_rx'] >= RESET_FRESH:
                a.abort = True  # 작업 스레드가 다음 _wait에서 멈추고 IDLE을 알린다
            elif cur is None:
                a.stop()
                a.go_idle(why)

    def sim_now(self):
        return self.get_clock().now().nanoseconds * 1e-9

    def publish_state(self, agf):
        agf.state['t'] = round(self.sim_now(), 3)
        self.state_pub.publish(String(data=json.dumps(agf.state, ensure_ascii=False)))

    def _tick(self):
        for a in self.agfs.values():
            self.publish_state(a)

    def _order(self, msg):
        try:
            o = parse_order(msg.data, self.agfs)
        except (ValueError, json.JSONDecodeError) as ex:
            self.get_logger().warn(f'order rejected: {ex}')
            try:
                raw = json.loads(msg.data)
                a = self.agfs.get(raw.get('agf')) if isinstance(raw, dict) else None
            except json.JSONDecodeError:
                a = None
            if a is not None:
                a.set('FAILED', f'order rejected: {ex}', None, str(raw.get('orderId', '')))
            return
        o['_rx'] = time.monotonic()
        a = self.agfs[o['agf']]
        a.queue.append(o)
        a.wake.set()
        self.get_logger().info(f'order {o["orderId"]} queued for {o["agf"]} ({len(o["steps"])} steps)')


def main():
    rclpy.init()
    node = TaskManager()
    ex = MultiThreadedExecutor(num_threads=4)
    ex.add_node(node)
    try:
        ex.spin()
    except (KeyboardInterrupt, rclpy.executors.ExternalShutdownException):
        pass
    except Exception:  # noqa: BLE001 - SIGINT 직후 컨텍스트가 먼저 닫히는 rclpy 종료 경합은 무시
        if rclpy.ok():
            raise
    finally:
        node.destroy_node()
        rclpy.try_shutdown()


if __name__ == '__main__':
    main()
