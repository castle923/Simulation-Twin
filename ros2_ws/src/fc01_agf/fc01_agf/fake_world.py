"""테스트 전용 가짜 세계: 브라우저 sim이 하는 일을 대신해 ROS 쪽만으로 검증한다.

발행: /clock(20 Hz), /tf(odom→base_link), /tf_static(map→odom, base_link→laser, 한 메시지),
      /{ns}/odom(20 Hz), /{ns}/scan(10 Hz, 맵 레이캐스트), /{ns}/fork_state(5 Hz)
구독: /{ns}/cmd_vel(삼륜 후륜조향 제한으로 적분), /{ns}/fork_cmd
실제 운영에서는 브라우저가 이 역할을 한다(계약 1·4절).
"""
import math
import os

import numpy as np
import rclpy
from geometry_msgs.msg import TransformStamped, Twist
from nav_msgs.msg import Odometry
from rclpy.node import Node
from rosgraph_msgs.msg import Clock
from sensor_msgs.msg import LaserScan
from std_msgs.msg import Float32
from tf2_ros import StaticTransformBroadcaster, TransformBroadcaster

from fc01_agf.geometry import MIN_R, World, agf_overlap

V_MAX = 1.94      # specs.js EKS215a maxSpeed
ACC = 0.8         # specs.js EKS215a accel
FORK_V = 0.3
DEC = 1.5         # 브라우저 감속 한계
LASER = (0.6, 0.0, 0.3)  # base_link → laser (x, y, z), yaw 0 (브라우저와 같음)
DT = 0.05


def step(st, v_cmd, w_cmd, dt):
    """삼륜 후륜조향 근사: 속도·가속 제한, 곡률 ≤ 1/MIN_R, 제자리 회전 불가. st = [x, y, yaw, v]."""
    x, y, yaw, v = st
    target = max(-V_MAX, min(V_MAX, v_cmd))
    a = DEC if abs(target) < abs(v) or target * v < 0 else ACC
    v += max(-a * dt, min(a * dt, target - v))
    k = 0.0
    if abs(v_cmd) > 1e-3:
        k = max(-1 / MIN_R, min(1 / MIN_R, w_cmd / v_cmd))
    yaw = math.atan2(math.sin(yaw + v * k * dt), math.cos(yaw + v * k * dt))
    return [x + v * math.cos(yaw) * dt, y + v * math.sin(yaw) * dt, yaw, v], v * k


def _q(yaw):
    return 0.0, 0.0, math.sin(yaw / 2), math.cos(yaw / 2)


class FakeWorld(Node):
    def __init__(self):
        super().__init__('fake_world')
        self.agfs = self.declare_parameter('agfs', ['agf_01', 'agf_02']).value
        starts = self.declare_parameter('starts', [45.0, 13.0, math.pi, 51.0, 13.0, math.pi]).value
        path = self.declare_parameter('map_yaml', '').value
        if not path:
            from ament_index_python.packages import get_package_share_directory
            path = os.path.join(get_package_share_directory('fc01_agf'), 'maps', 'fc01.yaml')
        self.world = World.from_yaml(path)
        self.t = 0.0
        self.tick = 0
        self.clock_pub = self.create_publisher(Clock, '/clock', 10)
        self.tfb = TransformBroadcaster(self)
        self.st = {}
        statics = []
        for i, ns in enumerate(self.agfs):
            a = {'s': list(starts[3 * i:3 * i + 3]) + [0.0], 'cmd': (0.0, 0.0), 'cmd_t': -1.0,
                 'fork': 0.15, 'fork_cmd': 0.15, 'hit': False, 'w': 0.0,
                 'odom': self.create_publisher(Odometry, f'/{ns}/odom', 10),
                 'scan': self.create_publisher(LaserScan, f'/{ns}/scan', 5),
                 'forkp': self.create_publisher(Float32, f'/{ns}/fork_state', 10)}
            self.create_subscription(Twist, f'/{ns}/cmd_vel', lambda m, a=a: self._cmd(a, m), 10)
            self.create_subscription(Float32, f'/{ns}/fork_cmd', lambda m, a=a: a.update(fork_cmd=m.data), 10)
            self.st[ns] = a
            statics += [self._tf('map', f'{ns}/odom', 0.0, 0.0, 0.0), self._tf(f'{ns}/base_link', f'{ns}/laser', LASER[0], LASER[1], 0.0, LASER[2])]
        self.stb = StaticTransformBroadcaster(self)
        self.stb.sendTransform(statics)
        self.angles = np.radians(np.arange(-135.0, 135.0 + 1e-9, 0.5))
        self.create_timer(DT, self._step)
        self.get_logger().info(f'fake_world: {self.agfs}')

    def _cmd(self, a, m):
        a['cmd'], a['cmd_t'] = (m.linear.x, m.angular.z), self.t

    def _stamp(self):
        return rclpy.time.Time(seconds=self.t).to_msg()

    def _tf(self, parent, child, x, y, yaw, z=0.0):
        tf = TransformStamped()
        tf.header.stamp = self._stamp()
        tf.header.frame_id, tf.child_frame_id = parent, child
        tf.transform.translation.x, tf.transform.translation.y = float(x), float(y)
        tf.transform.translation.z = float(z)
        (tf.transform.rotation.x, tf.transform.rotation.y,
         tf.transform.rotation.z, tf.transform.rotation.w) = _q(yaw)
        return tf

    def _step(self):
        self.t += DT
        self.tick += 1
        clk = Clock()
        clk.clock = self._stamp()
        self.clock_pub.publish(clk)
        tfs = []
        for ns, a in self.st.items():
            v, w = a['cmd'] if self.t - a['cmd_t'] < 0.5 else (0.0, 0.0)
            a['s'], a['w'] = step(a['s'], v, w, DT)
            df = a['fork_cmd'] - a['fork']
            a['fork'] += max(-FORK_V * DT, min(FORK_V * DT, df))
            x, y, yaw, vv = a['s']
            hit = self.world.hits(x, y, yaw)
            if hit and not a['hit']:
                self.get_logger().warn(f'{ns} footprint overlaps map at ({x:.2f}, {y:.2f}, {yaw:.2f})')
            a['hit'] = hit
            if self.tick % 100 == 0:  # 5 s마다 상태 기록(검증용)
                self.get_logger().info(f'{ns} pose ({x:.2f}, {y:.2f}, {yaw:.2f}) v {vv:.2f} cmd {v:.2f},{w:.2f}')
            tfs.append(self._tf(f'{ns}/odom', f'{ns}/base_link', x, y, yaw))
            od = Odometry()
            od.header.stamp = self._stamp()
            od.header.frame_id, od.child_frame_id = f'{ns}/odom', f'{ns}/base_link'
            od.pose.pose.position.x, od.pose.pose.position.y = x, y
            q = od.pose.pose.orientation
            q.x, q.y, q.z, q.w = _q(yaw)
            od.twist.twist.linear.x, od.twist.twist.angular.z = vv, a['w']
            a['odom'].publish(od)
            if self.tick % 2 == 0:
                lx = x + LASER[0] * math.cos(yaw)
                ly = y + LASER[0] * math.sin(yaw)
                sc = LaserScan()
                sc.header.stamp = self._stamp()
                sc.header.frame_id = f'{ns}/laser'
                sc.angle_min, sc.angle_max = float(self.angles[0]), float(self.angles[-1])
                sc.angle_increment = math.radians(0.5)
                sc.scan_time = 0.1
                sc.range_min, sc.range_max = 0.1, 20.0
                r = self.world.raycast(lx, ly, self.angles + yaw)
                for on, b in self.st.items():  # 브라우저 scan처럼 다른 AGF(차체+포크 상자)도 보이게
                    if on != ns:
                        r = np.minimum(r, World.ray_box(lx, ly, self.angles + yaw, *b['s'][:3]))
                sc.ranges = r.astype(np.float32).tolist()
                a['scan'].publish(sc)
            if self.tick % 4 == 0:
                a['forkp'].publish(Float32(data=float(a['fork'])))
        self.tfb.sendTransform(tfs)
        st = list(self.st.items())
        for i in range(len(st)):
            for j in range(i + 1, len(st)):
                (n1, a1), (n2, a2) = st[i], st[j]
                near = math.hypot(a1['s'][0] - a2['s'][0], a1['s'][1] - a2['s'][1]) < 1.3
                if near and not a1.get('near'):
                    self.get_logger().warn(f'{n1} and {n2} closer than 1.3 m')
                a1['near'] = near
                touch = agf_overlap(a1['s'], a2['s'])
                if touch and not a1.get('touch'):
                    self.get_logger().warn(f'{n1} and {n2} footprints overlap')
                a1['touch'] = touch


def main():
    rclpy.init()
    node = FakeWorld()
    try:
        rclpy.spin(node)
    except (KeyboardInterrupt, rclpy.executors.ExternalShutdownException):
        pass
    finally:
        node.destroy_node()
        rclpy.try_shutdown()


if __name__ == '__main__':
    main()
