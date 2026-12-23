"""Draws the 'Pulso' app icon: orange gradient disc with five white rounded bars."""
import struct, sys, zlib

def render(size, ss=4):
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

def write_png(path, size):
    def chunk(t, d):
        return struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d))
    data = (b"\x89PNG\r\n\x1a\n"
            + chunk(b"IHDR", struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0))
            + chunk(b"IDAT", zlib.compress(render(size), 9))
            + chunk(b"IEND", b""))
    open(path, "wb").write(data)

for arg in sys.argv[1:]:
    path, size = arg.rsplit(":", 1)
    write_png(path, int(size))
    print("wrote", path, size)
