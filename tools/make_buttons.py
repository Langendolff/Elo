"""Icon buttons for the band apps: anti-aliased PNGs, one per state.

usage: python3 -I tools/make_buttons.py pulso band/pulso/assets/band7/btn
       python3 -I tools/make_buttons.py palco band/palco/assets/band7/btn
       python3 -I tools/make_buttons.py role  band/role/assets/band7/btn
Each button comes as <name>.png and <name>_p.png (pressed), drawn with its
rounded background at the exact size of the BUTTON widget, so the widget can
use them as normal_src/press_src. The sizes here must match the pages.
"""
import math
import os
import struct
import sys
import zlib

WHITE = (0xFF, 0xFF, 0xFF)
BLACK = (0x10, 0x10, 0x10)
GREY = (0x8E, 0x8E, 0x93)
DIM = (0x66, 0x66, 0x66)


def rgb(c):
    return ((c >> 16) & 0xFF, (c >> 8) & 0xFF, c & 0xFF)


# ---------------------------------------------------------------- shapes
# Each shape is a function (u, v) -> bool over the unit square.

def seg(px, py, ax, ay, bx, by):
    dx, dy = bx - ax, by - ay
    t = max(0.0, min(1.0, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)))
    return math.hypot(px - ax - t * dx, py - ay - t * dy)


def stroke(points, w):
    """Polyline with round caps and joins, half-width w."""
    pairs = list(zip(points, points[1:]))
    return lambda u, v: any(seg(u, v, a[0], a[1], b[0], b[1]) <= w for a, b in pairs)


def tri(a, b, c):
    def f(u, v):
        def side(p, q):
            return (u - q[0]) * (p[1] - q[1]) - (p[0] - q[0]) * (v - q[1])
        d1, d2, d3 = side(a, b), side(b, c), side(c, a)
        return not ((d1 < 0 or d2 < 0 or d3 < 0) and (d1 > 0 or d2 > 0 or d3 > 0))
    return f


def rrect(x0, y0, x1, y1, r):
    def f(u, v):
        cx = min(max(u, x0 + r), x1 - r)
        cy = min(max(v, y0 + r), y1 - r)
        return x0 <= u <= x1 and y0 <= v <= y1 and math.hypot(u - cx, v - cy) <= r
    return f


def arc(cx, cy, r, w, a0, a1):
    """Ring segment from angle a0 to a1 (degrees, clockwise from +x, screen y down)."""
    def f(u, v):
        if abs(math.hypot(u - cx, v - cy) - r) > w:
            return False
        a = math.degrees(math.atan2(v - cy, u - cx)) % 360
        return (a - a0) % 360 <= (a1 - a0) % 360
    return f


def union(*shapes):
    return lambda u, v: any(s(u, v) for s in shapes)


def mirror(shape):
    return lambda u, v: shape(1 - u, v)


def flip(shape):
    return lambda u, v: shape(u, 1 - v)


# Play triangle sits a little right of centre so it looks centred.
PLAY = tri((0.39, 0.30), (0.39, 0.70), (0.72, 0.50))
PAUSE = union(rrect(0.35, 0.31, 0.45, 0.69, 0.03), rrect(0.55, 0.31, 0.65, 0.69, 0.03))
PLAY_PAUSE = union(tri((0.22, 0.30), (0.22, 0.70), (0.50, 0.50)),
                   rrect(0.58, 0.31, 0.66, 0.69, 0.025), rrect(0.72, 0.31, 0.80, 0.69, 0.025))
NEXT = union(tri((0.30, 0.31), (0.30, 0.69), (0.60, 0.50)), rrect(0.61, 0.31, 0.69, 0.69, 0.025))
PREV = mirror(NEXT)
SPEAKER = union(rrect(0.22, 0.41, 0.36, 0.59, 0.02), tri((0.30, 0.50), (0.50, 0.27), (0.50, 0.73)),
                rrect(0.30, 0.41, 0.50, 0.59, 0.0))
VOL_DOWN = union(SPEAKER, arc(0.50, 0.50, 0.11, 0.035, 310, 50))
VOL_UP = union(SPEAKER, arc(0.50, 0.50, 0.11, 0.035, 310, 50), arc(0.50, 0.50, 0.22, 0.035, 310, 50))
CHEVRON_UP = stroke([(0.2, 0.68), (0.5, 0.36), (0.8, 0.68)], 0.09)
CHEVRON_RIGHT = stroke([(0.36, 0.2), (0.66, 0.5), (0.36, 0.8)], 0.09)
# Thinner chevrons for big buttons.
UP = stroke([(0.22, 0.64), (0.5, 0.36), (0.78, 0.64)], 0.06)
DOWN = flip(UP)
RIGHT = stroke([(0.38, 0.2), (0.64, 0.5), (0.38, 0.8)], 0.06)
LEFT = mirror(RIGHT)
MINUS = stroke([(0.28, 0.5), (0.72, 0.5)], 0.06)
PLUS = union(MINUS, stroke([(0.5, 0.28), (0.5, 0.72)], 0.06))


def heart(u, v):
    x = (u - 0.5) / 0.30
    y = (0.47 - v) / 0.30
    return (x * x + y * y - 1) ** 3 - x * x * y ** 3 <= 0


# Restart: a ring open at the top right, arrowhead on its upper end.
RESET = union(arc(0.5, 0.52, 0.24, 0.05, 330, 270),
              tri((0.47, 0.14), (0.47, 0.42), (0.66, 0.28)))


# ---------------------------------------------------------------- render

def render(w, h, radius, bg, icon=None, fg=WHITE, box=None, ss=4):
    """RGBA rows for a w x h button: rounded bg (or none) with the icon centred
    in a box x box square (unit coordinates of the shapes)."""
    box = box or min(w, h)
    ox, oy = (w - box) / 2, (h - box) / 2
    back = rrect(0, 0, w, h, radius) if bg else None
    acc = [[0, 0, 0, 0] for _ in range(w * h)]
    for py in range(h * ss):
        y = (py + 0.5) / ss
        for px in range(w * ss):
            x = (px + 0.5) / ss
            if icon and icon((x - ox) / box, (y - oy) / box):
                c = fg
            elif back and back(x, y):
                c = bg
            else:
                continue
            a = acc[(py // ss) * w + px // ss]
            a[0] += c[0]
            a[1] += c[1]
            a[2] += c[2]
            a[3] += 1
    k = ss * ss
    rows = b""
    for y in range(h):
        row = bytearray([0])
        for x in range(w):
            r, g, b, n = acc[y * w + x]
            row += bytes([round(r / n), round(g / n), round(b / n), round(255 * n / k)]) if n else bytes(4)
        rows += bytes(row)
    return rows


def write_png(path, w, h, data):
    def chunk(t, d):
        return struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d))
    with open(path, "wb") as f:
        f.write(b"\x89PNG\r\n\x1a\n"
                + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 6, 0, 0, 0))
                + chunk(b"IDAT", zlib.compress(data, 9))
                + chunk(b"IEND", b""))


# ---------------------------------------------------------------- apps
# Buttons: name -> (w, h, radius, icon, icon box, fg, bg, bg pressed)
# Glyphs (no background, no pressed state): name -> (size, icon, fg)

def round_btn(size, icon, fg, bg, bgp, box=None):
    return (size, size, size / 2, icon, box or size, fg, bg, bgp)


P_ACCENT, P_ACCENT_P = rgb(0xFC6950), rgb(0xFEB4A8)
P_BTN, P_BTN_P = rgb(0x2C2C2E), rgb(0x48484A)
BG, BG_P = rgb(0x1C1C1E), rgb(0x3A3A3C)

APPS = {
    "pulso": ({
        "play": round_btn(56, PLAY, BLACK, P_ACCENT, P_ACCENT_P),
        "pause": round_btn(56, PAUSE, BLACK, P_ACCENT, P_ACCENT_P),
        "prev": round_btn(48, PREV, WHITE, P_BTN, P_BTN_P),
        "next": round_btn(48, NEXT, WHITE, P_BTN, P_BTN_P),
        "vol_down": round_btn(36, VOL_DOWN, WHITE, P_BTN, P_BTN_P),
        "vol_up": round_btn(36, VOL_UP, WHITE, P_BTN, P_BTN_P),
    }, {
        "chevron_up": (14, CHEVRON_UP, GREY),
        "chevron_right": (14, CHEVRON_RIGHT, DIM),
    }),
    "palco": ({
        # timer row
        "minus": (30, 36, 10, MINUS, 26, WHITE, BG, BG_P),
        "play": (58, 36, 10, PLAY, 34, WHITE, BG, BG_P),
        "pause": (58, 36, 10, PAUSE, 34, WHITE, BG, BG_P),
        "reset": (48, 36, 10, RESET, 28, WHITE, BG, BG_P),
        "plus": (30, 36, 10, PLUS, 26, WHITE, BG, BG_P),
        # slides
        "next": (178, 94, 16, RIGHT, 64, WHITE, rgb(0xA064F0), rgb(0x7A46C0)),
        "prev": (86, 48, 12, LEFT, 40, WHITE, BG, BG_P),
    }, {}),
    "role": ({
        "prev": (174, 50, 14, UP, 40, WHITE, BG, BG_P),
        "pause": (174, 70, 14, PLAY_PAUSE, 46, WHITE, rgb(0xFF6F61), rgb(0xC8504A)),
        "next": (174, 50, 14, DOWN, 40, WHITE, BG, BG_P),
        "vol_down": (50, 44, 12, VOL_DOWN, 40, WHITE, BG, BG_P),
        "like": (62, 44, 12, heart, 30, rgb(0xFF6F61), BG, BG_P),
        "vol_up": (50, 44, 12, VOL_UP, 40, WHITE, BG, BG_P),
    }, {}),
}


def main(app, out_dir):
    buttons, glyphs = APPS[app]
    os.makedirs(out_dir, exist_ok=True)
    for name, (w, h, r, icon, box, fg, bg, bgp) in buttons.items():
        write_png(os.path.join(out_dir, name + ".png"), w, h, render(w, h, r, bg, icon, fg, box))
        write_png(os.path.join(out_dir, name + "_p.png"), w, h, render(w, h, r, bgp, icon, fg, box))
    for name, (size, icon, fg) in glyphs.items():
        write_png(os.path.join(out_dir, name + ".png"), size, size, render(size, size, 0, None, icon, fg))
    print("wrote", app, "buttons to", out_dir)


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
