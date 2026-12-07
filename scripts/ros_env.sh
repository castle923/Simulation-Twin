# FC-01 트윈 전용 ROS 2 환경. `source ~/twin/scripts/ros_env.sh`
# 같은 WSL의 다른 프로젝트(ROS_DOMAIN_ID 88, ~/ros2_ws)와 섞이지 않게 도메인·탐색 범위를 고정한다.
# 주의: ~/.bashrc가 다른 프로젝트 환경을 이미 불러온 셸에서는 그 오버레이 경로가 남는다.
#       ros_up.sh / ros_down.sh는 `env -i`로 깨끗한 셸에서 이 파일만 읽는다.
TWIN_ROOT="${TWIN_ROOT:-$HOME/twin}"
export TWIN_ROOT
export ROS_DOMAIN_ID=73
export ROS_AUTOMATIC_DISCOVERY_RANGE=LOCALHOST
unset ROS_LOCALHOST_ONLY ROS_STATIC_PEERS
export FC01_ROSBRIDGE_PORT=9091
# setup.bash는 set -u에서 깨지므로 잠시 끈다
_fc01_u=$-; set +u
source /opt/ros/jazzy/setup.bash
if [ -f "$TWIN_ROOT/ros2_ws/install/setup.bash" ]; then
  source "$TWIN_ROOT/ros2_ws/install/setup.bash"
fi
case $_fc01_u in *u*) set -u ;; esac
unset _fc01_u
