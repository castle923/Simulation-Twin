#!/usr/bin/env bash
# FC-01 ROS 쪽 기동: (필요 시) colcon build → fc01_agf.launch.py를 새 세션(프로세스 그룹)으로 백그라운드 실행.
# PID 기록: ~/twin/.run/ros.pids ("pid pgid 시작시각"), 로그: ~/twin/.run/ros.log
set -euo pipefail
TWIN_ROOT="${TWIN_ROOT:-$HOME/twin}"
RUN="$TWIN_ROOT/.run"
PIDS="$RUN/ros.pids"
LOG="$RUN/ros.log"
PORT=9091
mkdir -p "$RUN"

# 다른 프로젝트 환경(~/.bashrc)이 섞이지 않도록 깨끗한 셸에서 실행
clean() { env -i HOME="$HOME" USER="${USER:-user}" PATH=/usr/local/bin:/usr/bin:/bin LANG=C.UTF-8 \
  bash --noprofile --norc -c "source '$TWIN_ROOT/scripts/ros_env.sh'; $1"; }

if [ -f "$PIDS" ]; then
  read -r pid pgid start < "$PIDS" || true
  if [ -n "${pgid:-}" ] && pgrep -g "$pgid" >/dev/null 2>&1; then
    echo "already running (pgid $pgid). 중복 실행 안 함."
    exit 0
  fi
  echo "stale pid file 제거"; rm -f "$PIDS"
fi

if ss -ltnH "sport = :$PORT" | grep -q .; then
  echo "port $PORT already in use by another process. 중단." >&2
  exit 1
fi

WS="$TWIN_ROOT/ros2_ws"
STAMP="$WS/install/.fc01_built"
if [ ! -f "$STAMP" ] || [ -n "$(find "$WS/src" -newer "$STAMP" -type f -print -quit)" ]; then
  echo "colcon build ..."
  if ! clean "cd '$WS' && colcon build --packages-select fc01_agf" > "$RUN/build.log" 2>&1; then
    echo "build failed: $RUN/build.log" >&2; tail -20 "$RUN/build.log" >&2; exit 1
  fi
  touch "$STAMP"
fi

echo "=== ros_up $(date -Is) ===" >> "$LOG"
setsid env -i HOME="$HOME" USER="${USER:-user}" PATH=/usr/local/bin:/usr/bin:/bin LANG=C.UTF-8 \
  bash --noprofile --norc -c "source '$TWIN_ROOT/scripts/ros_env.sh'; exec ros2 launch fc01_agf fc01_agf.launch.py port:=$PORT" \
  >> "$LOG" 2>&1 < /dev/null &
pid=$!
sleep 0.5
pgid=$(ps -o pgid= -p "$pid" | tr -d ' ')
# 시작 시각 = /proc stat 22번째 필드(부팅 후 clock tick). ps lstart는 WSL 시계 보정으로 흔들려 쓰지 않는다
start=$(cut -d')' -f2 "/proc/$pid/stat" | awk '{print $20}')
echo "$pid $pgid $start" > "$PIDS"
echo "launched pid $pid pgid $pgid (domain 73), log $LOG"

MARK=$(grep -c '^=== ros_up' "$LOG")
active() { awk -v m="$MARK" '/^=== ros_up/{n++} n==m && /Managed nodes are active/{c++} END{print c+0}' "$LOG"; }
for _ in $(seq 1 120); do
  if ! pgrep -g "$pgid" >/dev/null; then echo "launch exited early, see $LOG" >&2; rm -f "$PIDS"; exit 1; fi
  # map_server는 바로 활성화된다. AGF Nav2 두 벌은 브라우저가 /clock·tf를 보내기 시작해야 활성화된다.
  if ss -ltnH "sport = :$PORT" | grep -q . && [ "$(active)" -ge 1 ]; then
    echo "rosbridge listening on 127.0.0.1:$PORT, lifecycle active $(active)/3 (Nav2 ×2는 브라우저 연결 후 활성화)"; exit 0
  fi
  sleep 0.5
done
# Fast DDS 서비스 응답 유실로 lifecycle 전이가 멈추는 경우가 드물게 있다(시험 중 1회 관찰)
echo "warning: 60 s 안에 rosbridge/map_server 활성화를 확인하지 못함. ros_down.sh 후 다시 실행 권장. log: $LOG" >&2
exit 2
