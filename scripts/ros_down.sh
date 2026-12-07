#!/usr/bin/env bash
# FC-01 ROS 쪽 종료: ~/twin/.run/ros.pids에 기록된 프로세스 그룹만 SIGINT → 대기 → SIGTERM.
# 이름으로 일괄 종료하지 않는다. 강제 종료(SIGKILL)도 하지 않는다(남으면 보고하고 실패 코드).
set -uo pipefail
TWIN_ROOT="${TWIN_ROOT:-$HOME/twin}"
PIDS="$TWIN_ROOT/.run/ros.pids"
PORT=9091

wait_gone() { # pgid, seconds
  for _ in $(seq 1 $(( $2 * 4 ))); do pgrep -g "$1" >/dev/null || return 0; sleep 0.25; done
  return 1
}

if [ ! -f "$PIDS" ]; then
  echo "no pid file ($PIDS). 이 프로젝트가 띄운 ROS 프로세스 없음."
else
  read -r pid pgid start < "$PIDS"
  if ! pgrep -g "$pgid" >/dev/null; then
    echo "pgid $pgid already gone"
  else
    # 그룹 리더가 살아 있으면 기록한 시작 시각으로 PID 재사용 여부 확인
    if now=$(cut -d')' -f2 "/proc/$pid/stat" 2>/dev/null | awk '{print $20}') && [ -n "$now" ] && [ "$now" != "$start" ]; then
      echo "pid $pid start time differs ($now != $start): 다른 프로세스일 수 있어 건드리지 않음" >&2; exit 1
    fi
    echo "SIGINT → pgid $pgid ($(pgrep -g "$pgid" | wc -l) procs)"
    kill -INT -- "-$pgid" 2>/dev/null
    if ! wait_gone "$pgid" 20; then
      echo "SIGTERM → pgid $pgid ($(pgrep -g "$pgid" | wc -l) procs left)"
      kill -TERM -- "-$pgid" 2>/dev/null
      if ! wait_gone "$pgid" 10; then
        echo "남은 프로세스(강제 종료하지 않음):" >&2; ps -o pid,cmd -g "$pgid" >&2; exit 1
      fi
    fi
    echo "pgid $pgid stopped"
  fi
  rm -f "$PIDS"
fi

# ros2 CLI가 띄웠을 수 있는 도메인 73 데몬만 정지(다른 도메인 데몬은 별개)
env -i HOME="$HOME" PATH=/usr/local/bin:/usr/bin:/bin LANG=C.UTF-8 bash --noprofile --norc -c \
  "source '$TWIN_ROOT/scripts/ros_env.sh'; ros2 daemon status >/dev/null 2>&1 && ros2 daemon stop" || true

if ss -ltnH "sport = :$PORT" | grep -q .; then
  echo "port $PORT still in use:" >&2; ss -ltnp "sport = :$PORT" >&2; exit 1
fi
echo "port $PORT free"
