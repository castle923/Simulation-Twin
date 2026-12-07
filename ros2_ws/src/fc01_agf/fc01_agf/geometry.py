"""맵 격자·차체 footprint 공용 기하 (task_manager, fake_world, 테스트가 함께 쓴다)."""
import math
import os

import numpy as np
import yaml

# app/src/sim/vehicle.js FOOT. base_link = sim 엔티티 원점, +x = 진행 방향
REAR, FRONT, HALF = -1.28, 0.67, 0.6
FORK_END, FORK_HALF = 1.9, 0.55
MIN_R = 2.033  # specs.js EKS215a turnRadius


def load_map(yaml_path):
    """map_server 형식(P5 PGM + YAML) → (occ bool[h,w] 행0=y 최대, res, ox, oy)."""
    with open(yaml_path) as f:
        meta = yaml.safe_load(f)
    img = os.path.join(os.path.dirname(yaml_path), meta['image'])
    with open(img, 'rb') as f:
        data = f.read()
    tok, pos = [], 0
    while len(tok) < 4:  # P5 w h maxval (주석 줄 건너뜀)
        while data[pos:pos + 1].isspace():
            pos += 1
        if data[pos:pos + 1] == b'#':
            pos = data.index(b'\n', pos) + 1
            continue
        end = pos
        while not data[end:end + 1].isspace():
            end += 1
        tok.append(data[pos:end])
        pos = end
    pos += 1
    w, h = int(tok[1]), int(tok[2])
    px = np.frombuffer(data, np.uint8, w * h, pos).reshape(h, w)
    occ = (255 - px) / 255.0 > meta['occupied_thresh']
    return occ, float(meta['resolution']), float(meta['origin'][0]), float(meta['origin'][1])


def _grid(u0, u1, v0, v1, step=0.05):
    u, v = np.meshgrid(np.linspace(u0, u1, max(2, int((u1 - u0) / step) + 1)),
                       np.linspace(v0, v1, max(2, int((v1 - v0) / step) + 1)))
    return u.ravel(), v.ravel()


_BODY = _grid(REAR, FRONT, -HALF, HALF)
_FORK = _grid(FRONT, FORK_END, -FORK_HALF, FORK_HALF)


def agf_overlap(s1, s2, margin=0.0):
    """두 AGF 자세 (x, y, yaw)에서 한쪽 차체가 다른 쪽 차체+포크 상자(margin만큼 키움)에 들어가는가."""
    for a, b in ((s1, s2), (s2, s1)):
        c, s = math.cos(a[2]), math.sin(a[2])
        px, py = a[0] + c * _BODY[0] - s * _BODY[1], a[1] + s * _BODY[0] + c * _BODY[1]
        cb, sb = math.cos(b[2]), math.sin(b[2])
        u = (px - b[0]) * cb + (py - b[1]) * sb
        v = -(px - b[0]) * sb + (py - b[1]) * cb
        if ((u >= REAR - margin) & (u <= FORK_END + margin) & (abs(v) <= HALF + margin)).any():
            return True
    return False


class World:
    def __init__(self, occ, res, ox, oy):
        self.occ, self.res, self.ox, self.oy = occ, res, ox, oy
        self.h, self.w = occ.shape

    @classmethod
    def from_yaml(cls, path):
        return cls(*load_map(path))

    def blocked(self, xs, ys):
        xs, ys = np.asarray(xs, float), np.asarray(ys, float)
        c = np.floor((xs - self.ox) / self.res).astype(int)
        r = self.h - 1 - np.floor((ys - self.oy) / self.res).astype(int)
        out = (c < 0) | (r < 0) | (c >= self.w) | (r >= self.h)
        ok = ~out
        out[ok] = self.occ[r[ok], c[ok]]
        return out

    def raycast(self, x, y, angles, rmax=20.0, ds=0.05):
        d = np.arange(ds, rmax + ds, ds)
        xs = x + np.cos(angles)[:, None] * d[None, :]
        ys = y + np.sin(angles)[:, None] * d[None, :]
        hit = self.blocked(xs, ys)
        first = np.where(hit.any(axis=1), hit.argmax(axis=1), -1)
        return np.where(first >= 0, d[np.maximum(first, 0)], np.inf)

    @staticmethod
    def ray_box(x, y, angles, bx, by, byaw, u0=REAR, u1=FORK_END, half=HALF):
        """(x, y)에서 angles로 쏜 광선이 자세 (bx, by, byaw)의 직사각형(u0..u1 × ±half)에 닿는 거리(없으면 inf)."""
        c, s = math.cos(byaw), math.sin(byaw)
        ox, oy = (x - bx) * c + (y - by) * s, -(x - bx) * s + (y - by) * c
        dx, dy = np.cos(angles - byaw), np.sin(angles - byaw)
        with np.errstate(divide='ignore', invalid='ignore'):
            t1, t2 = (u0 - ox) / dx, (u1 - ox) / dx
            t3, t4 = (-half - oy) / dy, (half - oy) / dy
        tx0, tx1 = np.fmin(t1, t2), np.fmax(t1, t2)
        ty0, ty1 = np.fmin(t3, t4), np.fmax(t3, t4)
        # 축과 평행한 광선: 그 축 범위 안이면 제한 없음
        tx0 = np.where(dx == 0, np.where((u0 <= ox) & (ox <= u1), -np.inf, np.inf), tx0)
        tx1 = np.where(dx == 0, np.where((u0 <= ox) & (ox <= u1), np.inf, -np.inf), tx1)
        ty0 = np.where(dy == 0, np.where(abs(oy) <= half, -np.inf, np.inf), ty0)
        ty1 = np.where(dy == 0, np.where(abs(oy) <= half, np.inf, -np.inf), ty1)
        tin, tout = np.fmax(tx0, ty0), np.fmin(tx1, ty1)
        return np.where((tout >= tin) & (tout > 0), np.maximum(tin, 0.0), np.inf)

    def hits(self, x, y, yaw, forks=False):
        """차체(forks=True면 포크 포함) footprint가 막힌 셀과 겹치는가. 0.05 m 간격 표본."""
        c, s = math.cos(yaw), math.sin(yaw)
        for u, v in (_BODY, _FORK) if forks else (_BODY,):
            if self.blocked(x + c * u - s * v, y + s * u + c * v).any():
                return True
        return False
