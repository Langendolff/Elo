"""Round app badges for the band apps, from the icons on the phone.

Elo serves each installed app's launcher icon at /app-icon?app=<id> (ids from
Messages.kt and Orders.kt). This fetches them through adb, crops them round and
writes <id>.png, plus a dim <id>_off.png with --dim. Apps that are not
installed are skipped and keep their letter badge on the band.

usage: adb forward tcp:18765 tcp:8765
       uv run --with pillow python -I tools/make_app_icons.py OUT_DIR SIZE [--dim] APP...

The band apps' badges:
  ... band/pedido/assets/band7/apps 28 --dim ifood rappi ueats uber 99 indrive meli shopee amazon ali
  ... band/recado/assets/band7/apps 22 wa tg ig dc
  ... band/avisos/assets/band7/apps 22 wa tg ig dc ifood rappi ueats uber 99 indrive meli shopee amazon ali
"""

import io
import os
import sys
import urllib.request

from PIL import Image, ImageDraw, ImageEnhance

BRIDGE = "http://127.0.0.1:18765"
SS = 8  # supersampling of the round mask


def fetch(app):
    try:
        with urllib.request.urlopen(f"{BRIDGE}/app-icon?app={app}&size=192", timeout=5) as r:
            return Image.open(io.BytesIO(r.read())).convert("RGBA")
    except Exception:
        return None


def badge(icon, size):
    # The launcher already masked it (squircle); a circle a bit inside its edge
    # drops the rounded corners and keeps the logo whole.
    big = size * SS
    src = icon.resize((big, big), Image.LANCZOS)
    mask = Image.new("L", (big, big), 0)
    inset = big // 24
    ImageDraw.Draw(mask).ellipse([inset, inset, big - inset - 1, big - inset - 1], fill=255)
    alpha = Image.composite(src.getchannel("A"), mask, mask)
    src.putalpha(alpha)
    return src.resize((size, size), Image.LANCZOS)


def dim(img):
    gray = ImageEnhance.Color(img).enhance(0.0)
    return ImageEnhance.Brightness(gray).enhance(0.45)


def main():
    args = sys.argv[1:]
    with_dim = "--dim" in args
    args = [a for a in args if a != "--dim"]
    if len(args) < 3 or not args[1].isdigit():
        sys.exit(__doc__)
    out, size, apps = args[0], int(args[1]), args[2:]
    os.makedirs(out, exist_ok=True)
    for app in apps:
        icon = fetch(app)
        if icon is None:
            print(f"{app}: not installed, keeps its letter")
            continue
        b = badge(icon, size)
        b.save(os.path.join(out, f"{app}.png"))
        if with_dim:
            dim(b).save(os.path.join(out, f"{app}_off.png"))
        print(f"{app}: ok")


if __name__ == "__main__":
    main()
