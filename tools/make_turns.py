"""Turn arrows for the Rumo band app: white on transparent PNGs.

usage: python3 -I tools/make_turns.py rumo-band/assets/band7/turn 110
Files: straight, slight_left/right, left/right, sharp_left/right,
keep_left/right, uturn_left/right, roundabout, arrive.
"""
import math
import os
import struct
import sys
import zlib

W = 0.085  # stroke half-width, in units of the image size


def seg_dist(px, py, ax, ay, bx, by):
    dx, dy = bx - ax, by - ay
    t = max(0.0, min(1.0, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy or 1)))
    return math.hypot(px - ax - t * dx, py - ay - t * dy)


def in_tri(u, v, t):
    (x1, y1), (x2, y2), (x3, y3) = t
    d1 = (u - x2) * (y1 - y2) - (x1 - x2) * (v - y2)
    d2 = (u - x3) * (y2 - y3) - (x2 - x3) * (v - y3)
    d3 = (u - x1) * (y3 - y1) - (x3 - x1) * (v - y1)
    return not ((d1 < 0 or d2 < 0 or d3 < 0) and (d1 > 0 or d2 > 0 or d3 > 0))


def head(end, direction, size=0.19):
    """Arrowhead triangle with its tip at end + direction * size."""
    ex, ey = end
    dx, dy = direction
    n = math.hypot(dx, dy)
    dx, dy = dx / n, dy / n
    tip = (ex + dx * size, ey + dy * size)
    px, py = -dy, dx
    return (tip, (ex + px * size * 0.95, ey + py * size * 0.95), (ex - px * size * 0.95, ey - py * size * 0.95))


def turn(angle_deg, side=1, stem_x=0.5):
    """Stem up from the bottom, then a branch at angle_deg (0 = straight)."""
    a = math.radians(angle_deg) * side
    sharp = abs(angle_deg) > 100
    if sharp:
        stem_x += 0.12 * side  # leave room for the branch going back
    mid = (stem_x, 0.36 if sharp else 0.52)
    length = 0.30 if sharp else 0.24
    d = (math.sin(a), -math.cos(a))
    end = (mid[0] + d[0] * length, mid[1] + d[1] * length)
    return [((stem_x, 0.92), mid), (mid, end)], [head(end, d)]


def uturn(side):
    pts = [(0.5 - 0.16 * side, 0.9), (0.5 - 0.16 * side, 0.42)]
    cx, cy, r = 0.5, 0.42, 0.16
    for i in range(1, 13):
        t = math.pi * i / 12
        pts.append((cx - r * side * math.cos(t), cy - r * math.sin(t)))
    end = (0.5 + 0.16 * side, 0.58)
    pts.append(end)
    segs = list(zip(pts, pts[1:]))
    return segs, [head(end, (0, 1), 0.16)]


def shapes():
    out = {
        "straight": turn(0),
        "slight_right": turn(40), "slight_left": turn(40, -1),
        "right": turn(90), "left": turn(90, -1),
        "sharp_right": turn(140), "sharp_left": turn(140, -1),
        "uturn_right": uturn(1), "uturn_left": uturn(-1),
    }
    # keep left/right: the stem forks; the kept branch is drawn, the other faint
    for name, side in (("keep_right", 1), ("keep_left", -1)):
        segs, heads = turn(22, side)
        out[name] = (segs, heads)
    return out


def ring(u, v, cx=0.5, cy=0.42, r=0.2):
    return abs(math.hypot(u - cx, v - cy) - r) <= W * 0.8


def render(size, segs=(), heads=(), extra=None, ss=4):
    n = size * ss
    acc = [0] * (size * size)
    for py in range(n):
        v = (py + 0.5) / n
        for px in range(n):
            u = (px + 0.5) / n
            on = any(seg_dist(u, v, *a, *b) <= W for a, b in segs) or any(in_tri(u, v, t) for t in heads)
            if not on and extra:
                on = extra(u, v)
            if on:
                acc[(py // ss) * size + px // ss] += 1
    k = ss * ss
    rows = b""
    for y in range(size):
        row = bytearray([0])
        for x in range(size):
            row += bytes([255, 255, 255, round(255 * acc[y * size + x] / k)])
        rows += bytes(row)
    return rows


def write_png(path, size, data):
    def chunk(t, d):
        return struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d))
    with open(path, "wb") as f:
        f.write(b"\x89PNG\r\n\x1a\n"
                + chunk(b"IHDR", struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0))
                + chunk(b"IDAT", zlib.compress(data, 9))
                + chunk(b"IEND", b""))


def main(out_dir, size):
    os.makedirs(out_dir, exist_ok=True)
    for name, (segs, heads) in shapes().items():
        write_png(os.path.join(out_dir, name + ".png"), size, render(size, segs, heads))
    # roundabout: ring with the entry stem; the exit number is drawn by the app in the middle
    write_png(os.path.join(out_dir, "roundabout.png"), size,
              render(size, [((0.5, 0.92), (0.5, 0.64))], [], ring))
    # arrival: a target (ring + dot)
    write_png(os.path.join(out_dir, "arrive.png"), size,
              render(size, [], [], lambda u, v: ring(u, v, 0.5, 0.5, 0.26) or math.hypot(u - 0.5, v - 0.5) <= 0.1))
    print("wrote turn arrows to", out_dir)


if __name__ == "__main__":
    main(sys.argv[1], int(sys.argv[2]))
