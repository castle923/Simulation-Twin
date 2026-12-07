"""FC-01 AGF ROS 쪽 전체: rosbridge(9091) + map_server + 네임스페이스별 Nav2 ×2 + task_manager.

tf는 전역 /tf, /tf_static을 그대로 쓴다(nav2_bringup navigation_launch.py는 tf를 네임스페이스로
리매핑하므로 재사용하지 않고 직접 구성). 프레임 이름에 네임스페이스가 붙는다({ns}/odom 등).
브라우저 없이 시험할 때는 별도로 `ros2 run fc01_agf fake_world`를 띄운다.
"""
import os
import tempfile

import yaml
from ament_index_python.packages import get_package_share_directory
from launch import LaunchDescription
from launch.actions import DeclareLaunchArgument, OpaqueFunction
from launch.substitutions import LaunchConfiguration
from launch_ros.actions import Node

NAMESPACES = ['agf_01', 'agf_02']
NAV_NODES = [
    ('nav2_planner', 'planner_server'),
    ('nav2_controller', 'controller_server'),
    ('nav2_behaviors', 'behavior_server'),
    ('nav2_bt_navigator', 'bt_navigator'),
]


def _subst(obj, ns, cfg):
    if isinstance(obj, dict):
        return {k: _subst(v, ns, cfg) for k, v in obj.items()}
    if isinstance(obj, list):
        return [_subst(v, ns, cfg) for v in obj]
    if isinstance(obj, str):
        return obj.replace('<NS>', ns).replace('<CONFIG>', cfg)
    return obj


def ns_params_file(ns, cfg_dir):
    """config/nav2_agf.yaml의 자리표시를 채우고 네임스페이스 루트 키로 감싼 임시 파라미터 파일."""
    with open(os.path.join(cfg_dir, 'nav2_agf.yaml')) as f:
        data = _subst(yaml.safe_load(f), ns, cfg_dir)
    for node in data.values():  # 모든 노드(하위 costmap 포함) use_sim_time
        target = node.get('ros__parameters', None)
        if target is None:
            for sub in node.values():
                sub['ros__parameters']['use_sim_time'] = True
        else:
            target['use_sim_time'] = True
    path = os.path.join(tempfile.gettempdir(), f'fc01_agf_nav2_{ns}.yaml')
    with open(path, 'w') as f:
        yaml.safe_dump({ns: data}, f)
    return path


def _setup(context):
    share = get_package_share_directory('fc01_agf')
    cfg = os.path.join(share, 'config')
    port = int(LaunchConfiguration('port').perform(context))
    sim = {'use_sim_time': True}
    acts = [
        Node(package='rosbridge_server', executable='rosbridge_websocket', name='rosbridge_websocket',
             output='screen',
             parameters=[{'port': port, 'address': '127.0.0.1', 'use_sim_time': True}]),
        Node(package='nav2_map_server', executable='map_server', name='map_server', output='screen',
             parameters=[{'yaml_filename': os.path.join(share, 'maps', 'fc01.yaml'),
                          'topic_name': 'map', 'frame_id': 'map', **sim}]),
        Node(package='nav2_lifecycle_manager', executable='lifecycle_manager', name='lifecycle_manager_map',
             output='screen',
             parameters=[{'autostart': True, 'node_names': ['map_server'], **sim}]),
        Node(package='fc01_agf', executable='task_manager', name='task_manager', output='screen',
             parameters=[{'agfs': NAMESPACES, **sim}]),
    ]
    for ns in NAMESPACES:
        pf = ns_params_file(ns, cfg)
        for pkg, exe in NAV_NODES:
            acts.append(Node(package=pkg, executable=exe, name=exe, namespace=ns, output='screen',
                             parameters=[pf]))
        acts.append(Node(package='nav2_lifecycle_manager', executable='lifecycle_manager',
                         name='lifecycle_manager_navigation', namespace=ns, output='screen',
                         parameters=[pf]))
    return acts


def generate_launch_description():
    return LaunchDescription([
        DeclareLaunchArgument('port', default_value='9091'),
        OpaqueFunction(function=_setup),
    ])
