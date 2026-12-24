"""Draws the app icons; the styles are listed at the bottom."""
import struct, sys, zlib

def render_bars(size, ss=4):
    n = size * ss
    top, bottom = (255, 122, 89), (232, 69, 60)          # gradient around #FC6950
    bars_h = [0.30, 0.52, 0.70, 0.46, 0.26]             # fraction of diameter
    bar_w, gap = 0.085, 0.055                            # fraction of diameter
    total_w = len(bars_h) * bar_w + (len(bars_h) - 1) * gap
    x0 = 0.5 - total_w / 2
    acc = [[0, 0, 0, 0] for _ in range(size * size)]
    for py in range(n):
        v = (py + 0.5) / n
        for px in range(n):
            u = (px + 0.5) / n
            dx, dy = u - 0.5, v - 0.5
            if dx * dx + dy * dy > 0.25:
                continue
            t = v
            col = [top[i] + (bottom[i] - top[i]) * t for i in range(3)]
            # bars: rounded rectangles centred vertically
            for i, h in enumerate(bars_h):
                bx = x0 + i * (bar_w + gap)
                r = bar_w / 2
                y_top, y_bot = 0.5 - h / 2, 0.5 + h / 2
                if bx <= u <= bx + bar_w:
                    cy = min(max(v, y_top + r), y_bot - r)
                    cx = bx + r
                    if (u - cx) ** 2 + (v - cy) ** 2 <= r * r:
                        col = [255, 255, 255]
                        break
            a = acc[(py // ss) * size + px // ss]
            a[0] += col[0]; a[1] += col[1]; a[2] += col[2]; a[3] += 1
    k = ss * ss
    rows = b""
    for y in range(size):
        row = bytearray([0])
        for x in range(size):
            r, g, b, c = acc[y * size + x]
            if c:
                row += bytes([round(r / c), round(g / c), round(b / c), round(255 * c / k)])
            else:
                row += bytes([0, 0, 0, 0])
        rows += bytes(row)
    return rows

def seg_dist(px, py, ax, ay, bx, by):
    vx, vy = bx - ax, by - ay
    t = max(0.0, min(1.0, ((px - ax) * vx + (py - ay) * vy) / (vx * vx + vy * vy)))
    dx, dy = px - (ax + t * vx), py - (ay + t * vy)
    return (dx * dx + dy * dy) ** 0.5


def render_prompt(size, ss=4):
    """Dark disc with an orange terminal prompt '>_'."""
    n = size * ss
    top, bottom = (58, 58, 60), (28, 28, 30)
    orange = (217, 119, 87)
    stroke = 0.075
    chevron = [(0.30, 0.34, 0.47, 0.50), (0.47, 0.50, 0.30, 0.66)]
    under = (0.54, 0.66, 0.72, 0.66)
    acc = [[0, 0, 0, 0] for _ in range(size * size)]
    for py in range(n):
        v = (py + 0.5) / n
        for px in range(n):
            u = (px + 0.5) / n
            if (u - 0.5) ** 2 + (v - 0.5) ** 2 > 0.25:
                continue
            col = [top[i] + (bottom[i] - top[i]) * v for i in range(3)]
            d = min([seg_dist(u, v, *c) for c in chevron] + [seg_dist(u, v, *under)])
            if d <= stroke / 2:
                col = list(orange)
            a = acc[(py // ss) * size + px // ss]
            a[0] += col[0]; a[1] += col[1]; a[2] += col[2]; a[3] += 1
    return finish(acc, size, ss)


# "Bip": an original pixel robot mascot for the Claude band app.
BOT = [
    "......TT......",
    "......TT......",
    ".......S......",
    "...BBBBBBBB...",
    "..BBBBBBBBBB..",
    "..BBEEBBEEBB..",
    "..BBEEBBEEBB..",
    "..BBBBBBBBBB..",
    "..BBBMMMMBBB..",
    "...BBBBBBBB...",
    ".HH.BBBBBB.HH.",
    "..HBBBBBBBBH..",
    "...BB....BB...",
    "...BB....BB...",
]
BOT_COLORS = {"T": (79, 209, 197), "S": (150, 150, 150), "B": (240, 178, 60),
              "E": (28, 28, 30), "M": (176, 112, 30), "H": (214, 150, 46)}


def render_bot(size, ss=4):
    """Dark disc with the pixel robot centred on it."""
    n = size * ss
    top, bottom = (58, 58, 60), (28, 28, 30)
    grid = len(BOT)
    cell = 0.56 / grid  # robot spans 56% of the icon
    x0 = y0 = 0.5 - cell * grid / 2
    acc = [[0, 0, 0, 0] for _ in range(size * size)]
    for py in range(n):
        v = (py + 0.5) / n
        for px in range(n):
            u = (px + 0.5) / n
            if (u - 0.5) ** 2 + (v - 0.5) ** 2 > 0.25:
                continue
            col = [top[i] + (bottom[i] - top[i]) * v for i in range(3)]
            gx, gy = int((u - x0) / cell), int((v - y0) / cell)
            if 0 <= gx < grid and 0 <= gy < grid and u >= x0 and v >= y0:
                ch = BOT[gy][gx]
                if ch in BOT_COLORS:
                    col = list(BOT_COLORS[ch])
            a = acc[(py // ss) * size + px // ss]
            a[0] += col[0]; a[1] += col[1]; a[2] += col[2]; a[3] += 1
    return finish(acc, size, ss)


def render_hub(size, ss=4):
    """'Elo' (the phone bridge): teal disc, a centre node linked to three satellites."""
    n = size * ss
    top, bottom = (38, 196, 170), (20, 110, 140)
    white = (255, 255, 255)
    import math
    cx = cy = 0.5
    sats = [(cx + 0.27 * math.cos(math.radians(a)), cy + 0.27 * math.sin(math.radians(a)))
            for a in (-90, 30, 150)]
    acc = [[0, 0, 0, 0] for _ in range(size * size)]
    for py in range(n):
        v = (py + 0.5) / n
        for px in range(n):
            u = (px + 0.5) / n
            if (u - 0.5) ** 2 + (v - 0.5) ** 2 > 0.25:
                continue
            col = [top[i] + (bottom[i] - top[i]) * (u + v) / 2 for i in range(3)]
            d_centre = ((u - cx) ** 2 + (v - cy) ** 2) ** 0.5
            hit = d_centre <= 0.11
            for sx, sy in sats:
                if ((u - sx) ** 2 + (v - sy) ** 2) ** 0.5 <= 0.075:
                    hit = True
                elif seg_dist(u, v, cx, cy, sx, sy) <= 0.028:
                    hit = True
            if hit:
                col = list(white)
            a = acc[(py // ss) * size + px // ss]
            a[0] += col[0]; a[1] += col[1]; a[2] += col[2]; a[3] += 1
    return finish(acc, size, ss)


def render_bubble(size, ss=4):
    """'Recado': indigo disc with a white speech bubble holding three dots."""
    n = size * ss
    top, bottom = (110, 120, 255), (70, 60, 200)
    white, ink = (255, 255, 255), (90, 90, 230)
    acc = [[0, 0, 0, 0] for _ in range(size * size)]
    bx0, by0, bx1, by1, r = 0.24, 0.28, 0.76, 0.64, 0.12
    for py in range(n):
        v = (py + 0.5) / n
        for px in range(n):
            u = (px + 0.5) / n
            if (u - 0.5) ** 2 + (v - 0.5) ** 2 > 0.25:
                continue
            col = [top[i] + (bottom[i] - top[i]) * v for i in range(3)]
            # rounded rectangle
            cx = min(max(u, bx0 + r), bx1 - r)
            cy = min(max(v, by0 + r), by1 - r)
            inside = (u - cx) ** 2 + (v - cy) ** 2 <= r * r
            # tail at the bottom left
            if 0.64 <= v <= 0.76 and 0.32 <= u <= 0.32 + (0.76 - v) * 1.2:
                inside = True
            if inside:
                col = list(white)
                for dx in (0.38, 0.50, 0.62):
                    if (u - dx) ** 2 + (v - 0.46) ** 2 <= 0.045 ** 2:
                        col = list(ink)
            a = acc[(py // ss) * size + px // ss]
            a[0] += col[0]; a[1] += col[1]; a[2] += col[2]; a[3] += 1
    return finish(acc, size, ss)


def render_reels(size, ss=4):
    """'Rolê': coral disc, a tall white video card over a faded one behind it,
    and a coral play triangle in the card."""
    n = size * ss
    top, bottom = (255, 120, 100), (225, 60, 110)
    white, faded = (255, 255, 255), (255, 200, 200)
    acc = [[0, 0, 0, 0] for _ in range(size * size)]

    def rrect(u, v, x0, y0, x1, y1, r):
        cx = min(max(u, x0 + r), x1 - r)
        cy = min(max(v, y0 + r), y1 - r)
        return (u - cx) ** 2 + (v - cy) ** 2 <= r * r

    for py in range(n):
        v = (py + 0.5) / n
        for px in range(n):
            u = (px + 0.5) / n
            if (u - 0.5) ** 2 + (v - 0.5) ** 2 > 0.25:
                continue
            col = [top[i] + (bottom[i] - top[i]) * v for i in range(3)]
            if rrect(u, v, 0.40, 0.20, 0.70, 0.70, 0.06):
                col = list(faded)
            if rrect(u, v, 0.30, 0.28, 0.62, 0.80, 0.07):
                col = list(white)
                # play triangle, pointing right
                tx0, tx1, ty = 0.40, 0.54, 0.54
                if tx0 <= u <= tx1 and abs(v - ty) <= (tx1 - u) * 0.62:
                    col = [top[i] + (bottom[i] - top[i]) * v for i in range(3)]
            a = acc[(py // ss) * size + px // ss]
            a[0] += col[0]; a[1] += col[1]; a[2] += col[2]; a[3] += 1
    return finish(acc, size, ss)


def render_arrow(size, ss=4):
    """'Rumo': green disc with a white navigation arrowhead pointing up-right."""
    import math
    n = size * ss
    top, bottom = (60, 210, 140), (20, 150, 110)
    white = (255, 255, 255)
    acc = [[0, 0, 0, 0] for _ in range(size * size)]
    # arrowhead in local coords (pointing up), then rotated 45 degrees
    tip, left, notch, right = (0, -0.26), (-0.18, 0.20), (0, 0.10), (0.18, 0.20)
    ang = math.radians(40)
    def rot(p):
        x, y = p
        return (0.5 + x * math.cos(ang) - y * math.sin(ang), 0.52 + x * math.sin(ang) + y * math.cos(ang))
    tri1 = [rot(tip), rot(left), rot(notch)]
    tri2 = [rot(tip), rot(notch), rot(right)]
    def inside(u, v, t):
        (x1, y1), (x2, y2), (x3, y3) = t
        d1 = (u - x2) * (y1 - y2) - (x1 - x2) * (v - y2)
        d2 = (u - x3) * (y2 - y3) - (x2 - x3) * (v - y3)
        d3 = (u - x1) * (y3 - y1) - (x3 - x1) * (v - y1)
        neg = d1 < 0 or d2 < 0 or d3 < 0
        pos = d1 > 0 or d2 > 0 or d3 > 0
        return not (neg and pos)
    for py in range(n):
        v = (py + 0.5) / n
        for px in range(n):
            u = (px + 0.5) / n
            if (u - 0.5) ** 2 + (v - 0.5) ** 2 > 0.25:
                continue
            col = [top[i] + (bottom[i] - top[i]) * v for i in range(3)]
            if inside(u, v, tri1) or inside(u, v, tri2):
                col = list(white)
            a = acc[(py // ss) * size + px // ss]
            a[0] += col[0]; a[1] += col[1]; a[2] += col[2]; a[3] += 1
    return finish(acc, size, ss)


def render_bag(size, ss=4):
    """'Pedido': amber disc with a white delivery bag (handle on top) and an amber check on it."""
    n = size * ss
    top, bottom = (255, 190, 60), (240, 130, 30)
    white = (255, 255, 255)
    acc = [[0, 0, 0, 0] for _ in range(size * size)]
    bx0, by0, bx1, by1, r = 0.27, 0.37, 0.73, 0.76, 0.05
    check = [(0.39, 0.57, 0.47, 0.65), (0.47, 0.65, 0.62, 0.49)]
    for py in range(n):
        v = (py + 0.5) / n
        for px in range(n):
            u = (px + 0.5) / n
            if (u - 0.5) ** 2 + (v - 0.5) ** 2 > 0.25:
                continue
            col = [top[i] + (bottom[i] - top[i]) * v for i in range(3)]
            cx = min(max(u, bx0 + r), bx1 - r)
            cy = min(max(v, by0 + r), by1 - r)
            body = (u - cx) ** 2 + (v - cy) ** 2 <= r * r
            # handle: a ring's upper half above the bag
            d = ((u - 0.5) ** 2 + (v - 0.37) ** 2) ** 0.5
            handle = v <= 0.38 and 0.10 <= d <= 0.145
            if body or handle:
                col = list(white)
            if body and min(seg_dist(u, v, *c) for c in check) <= 0.035:
                col = [top[i] + (bottom[i] - top[i]) * v for i in range(3)]
            a = acc[(py // ss) * size + px // ss]
            a[0] += col[0]; a[1] += col[1]; a[2] += col[2]; a[3] += 1
    return finish(acc, size, ss)


def render_stage(size, ss=4):
    """'Palco': purple disc with a white presentation screen on a stand, three bars rising on it."""
    n = size * ss
    top, bottom = (160, 100, 240), (100, 50, 190)
    white = (255, 255, 255)
    acc = [[0, 0, 0, 0] for _ in range(size * size)]

    def rrect(u, v, x0, y0, x1, y1, r):
        cx = min(max(u, x0 + r), x1 - r)
        cy = min(max(v, y0 + r), y1 - r)
        return (u - cx) ** 2 + (v - cy) ** 2 <= r * r

    bars = [(0.36, 0.50), (0.46, 0.44), (0.56, 0.37)]  # (left x, top y); bottom at 0.55
    for py in range(n):
        v = (py + 0.5) / n
        for px in range(n):
            u = (px + 0.5) / n
            if (u - 0.5) ** 2 + (v - 0.5) ** 2 > 0.25:
                continue
            bg = [top[i] + (bottom[i] - top[i]) * v for i in range(3)]
            col = bg
            screen = rrect(u, v, 0.25, 0.27, 0.75, 0.62, 0.04)
            stand = seg_dist(u, v, 0.5, 0.62, 0.5, 0.74) <= 0.025
            legs = seg_dist(u, v, 0.5, 0.70, 0.40, 0.77) <= 0.025 or seg_dist(u, v, 0.5, 0.70, 0.60, 0.77) <= 0.025
            if screen or stand or legs:
                col = list(white)
            if screen and any(bx <= u <= bx + 0.07 and by <= v <= 0.55 for bx, by in bars):
                col = bg
            a = acc[(py // ss) * size + px // ss]
            a[0] += col[0]; a[1] += col[1]; a[2] += col[2]; a[3] += 1
    return finish(acc, size, ss)


def render_bell(size, ss=4):
    """'Avisos': rose disc with a white bell (knob, dome, flared body, rim, clapper)."""
    n = size * ss
    top, bottom = (255, 100, 135), (210, 45, 95)
    white = (255, 255, 255)
    acc = [[0, 0, 0, 0] for _ in range(size * size)]
    for py in range(n):
        v = (py + 0.5) / n
        for px in range(n):
            u = (px + 0.5) / n
            if (u - 0.5) ** 2 + (v - 0.5) ** 2 > 0.25:
                continue
            col = [top[i] + (bottom[i] - top[i]) * v for i in range(3)]
            dx = abs(u - 0.5)
            knob = dx ** 2 + (v - 0.255) ** 2 <= 0.035 ** 2
            dome = v <= 0.42 and dx ** 2 + (v - 0.42) ** 2 <= 0.145 ** 2
            body = 0.42 <= v <= 0.63 and dx <= 0.145 + (v - 0.42) * 0.45
            rim = 0.62 <= v <= 0.67 and dx <= 0.25
            clapper = dx ** 2 + (v - 0.715) ** 2 <= 0.05 ** 2 and v > 0.67
            if knob or dome or body or rim or clapper:
                col = list(white)
            a = acc[(py // ss) * size + px // ss]
            a[0] += col[0]; a[1] += col[1]; a[2] += col[2]; a[3] += 1
    return finish(acc, size, ss)


def finish(acc, size, ss):
    k = ss * ss
    rows = b""
    for y in range(size):
        row = bytearray([0])
        for x in range(size):
            r, g, b, c = acc[y * size + x]
            row += bytes([round(r / c), round(g / c), round(b / c), round(255 * c / k)]) if c else bytes(4)
        rows += bytes(row)
    return rows


STYLES = {"bars": lambda s: render_bars(s), "prompt": lambda s: render_prompt(s),
          "bot": lambda s: render_bot(s), "hub": lambda s: render_hub(s),
          "bubble": lambda s: render_bubble(s), "reels": lambda s: render_reels(s),
          "arrow": lambda s: render_arrow(s), "bag": lambda s: render_bag(s),
          "stage": lambda s: render_stage(s), "bell": lambda s: render_bell(s)}


def write_png(path, size, style="bars"):
    def chunk(t, d):
        return struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d))
    data = (b"\x89PNG\r\n\x1a\n"
            + chunk(b"IHDR", struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0))
            + chunk(b"IDAT", zlib.compress(STYLES[style](size), 9))
            + chunk(b"IEND", b""))
    open(path, "wb").write(data)

# usage: make_icon.py out.png:96[:style] ...   (styles: bars = Pulso, hub = Elo bridge, bubble = Recado, reels = Rolê, arrow = Rumo, bag = Pedido, stage = Palco, bell = Avisos, bot / prompt = unused alternatives)
for arg in sys.argv[1:]:
    parts = arg.split(":")
    path, size = parts[0], int(parts[1])
    style = parts[2] if len(parts) > 2 else "bars"
    write_png(path, size, style)
    print("wrote", path, size, style)
