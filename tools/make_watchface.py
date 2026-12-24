"""Images for the Trama watchface (band/trama): a quiet face in pearl and
silver, with one accent colour, made to be worn with a pearl-grey nylon
strap and a polished silver frame.

usage: python3 -I tools/make_watchface.py band/trama/assets/band7 [accent]
       accent: lilas (default), gelo, rose, prata
       python3 -I tools/make_watchface.py --compare out.png
           renders the face once per accent, side by side

Needs numpy and ImageMagick (magick), which renders the glyphs. Writes:
  hour/0..9, min/0..9     big digits (pearl hours, silver minutes)
  aod/0..9                outlined digits for the always-on display
  small/0..9, small/x, small/pct   steps, heart rate, battery
  day/0..9, week/1..7, month/1..12 date
  goal/0..10              steps-goal line, one image per tenth
  ic_steps, ic_heart, ic_batt      accent icons
  preview.png             the face at 10:08, used as the watchface icon
The coordinates in G must match watchface/index.js.
"""
import os
import struct
import subprocess
import sys
import tempfile
import zlib

import numpy as np

W, H = 194, 368
LIGHT = '/usr/share/fonts/noto/NotoSans-Light.ttf'
MEDIUM = '/usr/share/fonts/noto/NotoSans-Medium.ttf'

PEARL = np.array([0xEE, 0xED, 0xEC], float)
SILVER = np.array([0xB4, 0xB2, 0xB5], float)
GREY = np.array([0x7C, 0x7A, 0x7F], float)
DIM = np.array([0x2C, 0x2B, 0x2E], float)

ACCENTS = {
    'lilas': (0xB7, 0xA6, 0xD8),
    'gelo': (0x9F, 0xC8, 0xDE),
    'rose': (0xE0, 0xA9, 0x9E),
    'prata': (0xD8, 0xD6, 0xD7),
}

G = {
    'date_y': 58,
    'hour_y': 86,
    'min_y': 188,
    'goal_y': 293,
    'icon_y': 306,
    'num_y': 320,
    'cols': (40, 97, 154),   # centres of steps, heart, battery
    'col_w': 56,
}


# ---------------------------------------------------------------- png io

def write_png(path, rgba):
    rgba = np.clip(rgba, 0, 255).astype(np.uint8)
    h, w, _ = rgba.shape
    raw = b''.join(b'\x00' + rgba[y].tobytes() for y in range(h))

    def chunk(tag, data):
        c = tag + data
        return struct.pack('>I', len(data)) + c + struct.pack('>I', zlib.crc32(c) & 0xFFFFFFFF)

    os.makedirs(os.path.dirname(path) or '.', exist_ok=True)
    with open(path, 'wb') as f:
        f.write(b'\x89PNG\r\n\x1a\n')
        f.write(chunk(b'IHDR', struct.pack('>IIBBBBB', w, h, 8, 6, 0, 0, 0)))
        f.write(chunk(b'IDAT', zlib.compress(raw, 9)))
        f.write(chunk(b'IEND', b''))


def rgba_of(color, alpha):
    out = np.zeros(alpha.shape + (4,))
    out[..., :3] = color
    out[..., 3] = alpha * 255
    return out


# ---------------------------------------------------------------- glyphs

def raster(text, font, size, kerning=0.0, cw=400, ch=300):
    """Grayscale coverage (0..1) of text drawn on a baseline at y=ch*0.75."""
    cmd = ['magick', '-size', f'{cw}x{ch}', 'xc:black', '-font', font,
           '-pointsize', str(size), '-kerning', str(kerning), '-fill', 'white',
           '-draw', f"text 20,{int(ch * 0.75)} '{text}'", '-depth', '8', 'gray:-']
    data = subprocess.run(cmd, check=True, capture_output=True).stdout
    return np.frombuffer(data, np.uint8).reshape(ch, cw) / 255.0


def ink_rows(chars, font, size, kerning=0.0):
    masks = [raster(c, font, size, kerning) for c in chars]
    rows = np.where(np.any(np.stack(masks) > 0.02, axis=(0, 2)))[0]
    return rows[0], rows[-1] + 1


def glyph_set(chars, font, size, kerning=0.0, cell_w=None, pad=1, rows=None, tight=False):
    """Masks for several strings sharing one baseline and one height. Each is
    centred in a cell of cell_w, or cropped to its own ink when tight.
    Pass rows (from ink_rows) to share the baseline with another set."""
    masks = [raster(c, font, size, kerning) for c in chars]
    if rows is None:
        rows = ink_rows(chars, font, size, kerning)
    y0, y1 = rows[0] - pad, rows[1] + pad
    out = []
    for m in masks:
        cols = np.where(np.any(m > 0.02, axis=0))[0]
        a, b = cols[0], cols[-1] + 1
        w = (b - a + 2 * pad) if tight else cell_w
        cell = np.zeros((y1 - y0, w))
        off = (w - (b - a)) // 2
        cell[:, off:off + (b - a)] = m[y0:y1, a:b]
        out.append(cell)
    return out


def vgrad(h, stops):
    ts = np.linspace(0, 1, h)
    out = np.zeros((h, 3))
    for i in range(3):
        out[:, i] = np.interp(ts, [s[0] for s in stops], [s[1][i] for s in stops])
    return out


def shaded(mask, top, bottom):
    out = np.zeros(mask.shape + (4,))
    out[..., :3] = vgrad(mask.shape[0], [(0, top), (1, bottom)])[:, None, :]
    out[..., 3] = mask * 255
    return out


def outline(mask, width=1):
    er = mask.copy()
    for _ in range(width + 1):
        p = np.pad(er, 1)
        er = np.minimum.reduce([p[1:-1, 1:-1], p[:-2, 1:-1], p[2:, 1:-1], p[1:-1, :-2], p[1:-1, 2:]])
    return np.clip(mask - er, 0, 1)


# ---------------------------------------------------------------- icons

def icon(shape, size, color):
    n = 4
    yy, xx = np.mgrid[0:size * n, 0:size * n] / (size * n)
    m = shape(xx, yy).astype(float).reshape(size, n, size, n).mean(axis=(1, 3))
    return rgba_of(color, m)


def heart(u, v):
    x, y = (u - 0.5) * 2.4, (0.42 - v) * 2.4
    return (x * x + y * y - 1) ** 3 - x * x * y ** 3 <= 0


def steps(u, v):
    a = ((u - 0.34) / 0.17) ** 2 + ((v - 0.40) / 0.30) ** 2 <= 1
    b = ((u - 0.68) / 0.15) ** 2 + ((v - 0.62) / 0.26) ** 2 <= 1
    return a | b


def batt(u, v):
    body = (0.06 <= u) & (u <= 0.84) & (0.26 <= v) & (v <= 0.74)
    hole = (0.16 <= u) & (u <= 0.74) & (0.36 <= v) & (v <= 0.64)
    fill = (0.22 <= u) & (u <= 0.56) & (0.42 <= v) & (v <= 0.58)
    nub = (0.86 <= u) & (u <= 0.94) & (0.40 <= v) & (v <= 0.60)
    return (body & ~hole) | fill | nub


# ---------------------------------------------------------------- main

def main(out, accent_name='lilas'):
    accent = np.array(ACCENTS[accent_name], float)
    p = lambda *a: os.path.join(out, *a)
    digits = [str(i) for i in range(10)]
    geo = dict(G)

    # big digits: pearl hours over silver minutes
    big = glyph_set(digits, LIGHT, 124, cell_w=68)
    for d, m in zip(digits, big):
        write_png(p('hour', d + '.png'), shaded(m, PEARL, PEARL * 0.9))
        write_png(p('min', d + '.png'), shaded(m, SILVER, SILVER * 0.82))
        write_png(p('aod', d + '.png'), rgba_of(SILVER * 0.85, outline(m, 1)))
    geo['digit_w'] = big[0].shape[1]
    geo['time_x'] = (W - 2 * geo['digit_w']) // 2

    # small digits, "-" for no reading, "%" for battery
    rows = ink_rows(digits + ['%'], MEDIUM, 16)
    small = glyph_set(digits + ['-'], MEDIUM, 16, cell_w=10, rows=rows)
    for d, m in zip(digits + ['x'], small):
        write_png(p('small', d + '.png'), rgba_of(SILVER, m))
    pct = glyph_set(['%'], MEDIUM, 12, rows=ink_rows(['%'], MEDIUM, 12), tight=True)[0]
    sh = small[0].shape[0]
    pct = np.pad(pct, ((max(0, sh - pct.shape[0] - 1), 1), (0, 0)))[-sh:]
    write_png(p('small', 'pct.png'), rgba_of(GREY, pct))
    geo['small_h'] = sh

    # date: weekday in accent, day in pearl, month in silver
    weeks = ['SEG', 'TER', 'QUA', 'QUI', 'SEX', 'SÁB', 'DOM']
    months = ['JAN', 'FEV', 'MAR', 'ABR', 'MAI', 'JUN', 'JUL', 'AGO', 'SET', 'OUT', 'NOV', 'DEZ']
    a, b = ink_rows(digits, MEDIUM, 16), ink_rows(weeks + months, MEDIUM, 13, 1.6)
    rows = (min(a[0], b[0]), max(a[1], b[1]))
    day = glyph_set(digits, MEDIUM, 16, cell_w=10, rows=rows)
    words = glyph_set(weeks + months, MEDIUM, 13, kerning=1.6, cell_w=38, rows=rows)
    for d, m in zip(digits, day):
        write_png(p('day', d + '.png'), rgba_of(PEARL, m))
    for i, m in enumerate(words[:7]):
        write_png(p('week', f'{i + 1}.png'), rgba_of(accent, m))
    for i, m in enumerate(words[7:]):
        write_png(p('month', f'{i + 1}.png'), rgba_of(SILVER, m))
    ww, dw, gap = 38, 20, 6
    x0 = (W - (ww + gap + dw + gap + ww)) // 2
    geo.update(week_x=x0, day_x=x0 + ww + gap, month_x=x0 + ww + gap + dw + gap)

    # steps goal: a hairline under the time, filled in accent
    gw = 2 * geo['digit_w'] - 8
    for lvl in range(11):
        img = np.zeros((3, gw, 4))
        img[1, :, :3] = DIM
        img[1, :, 3] = 255
        fill = round(gw * lvl / 10)
        if fill:
            img[0:3, :fill, :3] = accent
            img[0, :fill, 3] = 90
            img[1, :fill, 3] = 255
            img[2, :fill, 3] = 90
        write_png(p('goal', f'{lvl}.png'), img)
    geo.update(goal_x=(W - gw) // 2, goal_w=gw)

    for name, shape in (('ic_steps', steps), ('ic_heart', heart), ('ic_batt', batt)):
        write_png(p(name + '.png'), icon(shape, 11, accent))

    face = render(out, geo)
    write_png(p('preview_full.png'), face)
    subprocess.run(['magick', p('preview_full.png'), '-resize', '120x', p('preview.png')], check=True)
    os.remove(p('preview_full.png'))
    return geo, face


def load_png(path):
    out = subprocess.run(['magick', path, '-depth', '8', 'rgba:-'], check=True, capture_output=True).stdout
    w, h = map(int, subprocess.run(['magick', 'identify', '-format', '%w %h', path],
                                   check=True, capture_output=True, text=True).stdout.split())
    return np.frombuffer(out, np.uint8).reshape(h, w, 4).astype(float)


def paste(canvas, rgba, x, y):
    h, w = rgba.shape[:2]
    a = rgba[..., 3:4] / 255
    canvas[y:y + h, x:x + w, :3] = canvas[y:y + h, x:x + w, :3] * (1 - a) + rgba[..., :3] * a


def render(out, g):
    """The face at SEG 24 DEZ 10:08, 6.204 steps (60% of goal), 68 bpm, 72%."""
    L = lambda *a: load_png(os.path.join(out, *a))
    c = np.zeros((H, W, 4))
    c[..., 3] = 255
    paste(c, L('week', '1.png'), g['week_x'], g['date_y'])
    paste(c, L('day', '2.png'), g['day_x'], g['date_y'])
    paste(c, L('day', '4.png'), g['day_x'] + 10, g['date_y'])
    paste(c, L('month', '12.png'), g['month_x'], g['date_y'])
    for i, d in enumerate('10'):
        paste(c, L('hour', d + '.png'), g['time_x'] + i * g['digit_w'], g['hour_y'])
    for i, d in enumerate('08'):
        paste(c, L('min', d + '.png'), g['time_x'] + i * g['digit_w'], g['min_y'])
    paste(c, L('goal', '6.png'), g['goal_x'], g['goal_y'])
    for cx, ic, text in zip(g['cols'], ('ic_steps', 'ic_heart', 'ic_batt'), ('6204', '68', '72%')):
        paste(c, L(ic + '.png'), cx - 5, g['icon_y'])
        imgs = [L('small', ('pct' if ch == '%' else ch) + '.png') for ch in text]
        x = cx - sum(i.shape[1] for i in imgs) // 2
        for i in imgs:
            paste(c, i, x, g['num_y'])
            x += i.shape[1]
    return c


if __name__ == '__main__':
    if sys.argv[1] == '--compare':
        faces = []
        for name in ACCENTS:
            with tempfile.TemporaryDirectory() as tmp:
                faces.append(main(tmp, name)[1])
        gap = np.full((H, 16, 4), 40.0)
        gap[..., 3] = 255
        row = faces[0]
        for f in faces[1:]:
            row = np.concatenate([row, gap, f], axis=1)
        write_png(sys.argv[2], row)
        print('order:', ', '.join(ACCENTS))
    else:
        geo, face = main(sys.argv[1], sys.argv[2] if len(sys.argv) > 2 else 'lilas')
        write_png(os.path.join(os.path.dirname(os.path.dirname(sys.argv[1])), 'preview.png'), face)
        for k, v in sorted(geo.items()):
            print(f'{k} = {v}')
