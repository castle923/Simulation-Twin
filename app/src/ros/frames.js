// sim(x, z, heading) ↔ ROS map(x, y, yaw) 변환. 이 변환식은 여기 한 곳에만 둔다 (ROS_CONTRACT.md 3절).
//
// sim: x 동쪽, z 남쪽, heading = atan2(dz, dx) (src/sim 이동 코드가 이 식으로 heading을 만든다)
// ROS map: x 동쪽, y 북쪽(= D - z), yaw 반시계 +, +x에서 0
// 방향 벡터 (dx, dz) 는 map 에서 (dx, -dz) 이므로 yaw = atan2(-dz, dx) = -heading.
// 같은 이유로 yaw 각속도 ω(ROS) 는 sim heading 변화율의 부호 반대: dheading/dt = -ω.

export const norm = (a) => {
  a %= 2 * Math.PI;
  if (a > Math.PI) a -= 2 * Math.PI;
  else if (a <= -Math.PI) a += 2 * Math.PI;
  return a + 0; // -0 → 0
};

export const headingToYaw = (heading) => norm(-heading);
export const yawToHeading = (yaw) => norm(-yaw);

export function simToMap(x, z, heading, D) {
  return { x, y: D - z, yaw: headingToYaw(heading ?? 0) };
}

export function mapToSim(x, y, yaw, D) {
  return { x, z: D - y, heading: yawToHeading(yaw ?? 0) };
}

export const yawToQuat = (yaw) => ({ x: 0, y: 0, z: Math.sin(yaw / 2), w: Math.cos(yaw / 2) });
export const quatToYaw = (q) => Math.atan2(2 * (q.w * q.z + q.x * q.y), 1 - 2 * (q.y * q.y + q.z * q.z));

// sim 시간(초) → builtin_interfaces/Time
export function stamp(t) {
  const sec = Math.floor(t);
  return { sec, nanosec: Math.round((t - sec) * 1e9) % 1000000000 };
}
