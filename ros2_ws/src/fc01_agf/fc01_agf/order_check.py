"""검증 도구: 주문을 /fc01/orders로 보내고 AGF마다 DONE(또는 FAILED)이 될 때까지 기다린다.

사용: ros2 run fc01_agf order_check [--orders <JSON 배열>] [--timeout 600]
/{ns}/plan 수신 횟수도 센다. 모두 DONE이고 plan을 받았으면 종료 코드 0.
"""
import argparse
import json
import math
import sys
import time

import rclpy
from nav_msgs.msg import Path
from rclpy.qos import DurabilityPolicy, QoSProfile
from std_msgs.msg import String

DEFAULT_ORDERS = [
    {'orderId': 'T-01', 'agf': 'agf_01', 'steps': [
        {'type': 'pick', 'x': 30.0, 'y': 14.0, 'yaw': math.pi, 'forkH': 0.15},
        {'type': 'drop', 'x': 10.0, 'y': 20.0, 'yaw': math.pi / 2, 'forkH': 0.15}]},
    {'orderId': 'T-02', 'agf': 'agf_02', 'steps': [
        {'type': 'pick', 'x': 25.0, 'y': 10.0, 'yaw': -math.pi / 2, 'forkH': 0.15},
        {'type': 'drop', 'x': 15.0, 'y': 24.0, 'yaw': math.pi / 2, 'forkH': 1.2}]},
]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--orders', default=None)
    ap.add_argument('--timeout', type=float, default=600.0)
    args = ap.parse_args(rclpy.utilities.remove_ros_args(sys.argv)[1:])
    orders = json.loads(args.orders) if args.orders else DEFAULT_ORDERS
    rclpy.init()
    node = rclpy.create_node('order_check')
    final, plans, seen = {}, {}, {}

    def on_state(m):
        s = json.loads(m.data)
        key = (s['agf'], s['status'], s.get('step'), s.get('message'))
        if seen.get(s['agf']) != key:
            seen[s['agf']] = key
            print(f"[t={s['t']:8.2f}] {s['agf']} {s['orderId']} step={s['step']} {s['status']} {s['message']}", flush=True)
        if s['orderId'] in want and s['status'] in ('DONE', 'FAILED'):
            final[s['orderId']] = s['status']

    want = {o['orderId'] for o in orders}
    node.create_subscription(String, '/fc01/agf_state', on_state, 100)
    for ns in {o['agf'] for o in orders}:
        plans[ns] = 0
        node.create_subscription(Path, f'/{ns}/plan', lambda m, ns=ns: plans.__setitem__(ns, plans[ns] + 1), 10)
    pub = node.create_publisher(String, '/fc01/orders', QoSProfile(depth=100, durability=DurabilityPolicy.VOLATILE))
    t0 = time.monotonic()
    while pub.get_subscription_count() == 0 and time.monotonic() - t0 < 30:
        rclpy.spin_once(node, timeout_sec=0.2)
    for _ in range(10):
        rclpy.spin_once(node, timeout_sec=0.1)
    for o in orders:
        pub.publish(String(data=json.dumps(o)))
        rclpy.spin_once(node, timeout_sec=0.05)
    while len(final) < len(want) and time.monotonic() - t0 < args.timeout:
        rclpy.spin_once(node, timeout_sec=0.1)
    ok = all(final.get(i) == 'DONE' for i in want) and all(n > 0 for n in plans.values())
    print(f'RESULT {"PASS" if ok else "FAIL"} final={final} plan_msgs={plans} wall={time.monotonic() - t0:.0f}s')
    node.destroy_node()
    rclpy.try_shutdown()
    sys.exit(0 if ok else 1)


if __name__ == '__main__':
    main()
