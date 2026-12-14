#!/usr/bin/env python3
"""Draws the app icon and writes bundle/AppIcon.icns (needs Pillow)."""
import io
import os
import struct

from PIL import Image, ImageChops, ImageDraw, ImageFilter

SS = 2          # supersampling factor
CANVAS = 1024 * SS


def stamp_mask(w, h, radius, pitch):
    """Paper silhouette: rectangle with semicircular perforation notches."""
    mask = Image.new("L", (w, h), 0)
    d = ImageDraw.Draw(mask)
    d.rectangle([0, 0, w - 1, h - 1], fill=255)
    for length, horizontal in ((w, True), (h, False)):
        count = max(1, round(length / pitch))
        step = length / count
        for k in range(count):
            c = (k + 0.5) * step
            if horizontal:
                for y in (0, h - 1):
                    d.ellipse([c - radius, y - radius, c + radius, y + radius], fill=0)
            else:
                for x in (0, w - 1):
                    d.ellipse([x - radius, c - radius, x + radius, c + radius], fill=0)
    return mask


def picture(w, h):
    """Sky gradient with a sun and two hills."""
    img = Image.new("RGB", (w, h))
    px = ImageDraw.Draw(img)
    top, bottom = (84, 158, 224), (252, 196, 140)
    for y in range(h):
        t = y / (h - 1)
        px.line([(0, y), (w, y)], fill=tuple(round(a + (b - a) * t) for a, b in zip(top, bottom)))
    px.ellipse([w * 0.58, h * 0.16, w * 0.58 + w * 0.26, h * 0.16 + w * 0.26], fill=(255, 238, 190))
    px.ellipse([-w * 0.3, h * 0.62, w * 0.8, h * 1.5], fill=(60, 120, 96))
    px.ellipse([w * 0.3, h * 0.72, w * 1.4, h * 1.6], fill=(36, 88, 74))
    return img


def make_master():
    # 4:5 stamp inside the standard icon safe area.
    sw, sh = 640 * SS, 800 * SS
    margin = 52 * SS
    r, pitch = 15 * SS, 46 * SS

    paper_mask = stamp_mask(sw, sh, r, pitch)
    paper = Image.new("RGBA", (sw, sh), (252, 250, 245, 255))
    pw, ph = sw - 2 * margin, sh - 2 * margin
    paper.paste(picture(pw, ph), (margin, margin))
    ImageDraw.Draw(paper).rectangle([margin, margin, margin + pw - 1, margin + ph - 1],
                                    outline=(205, 203, 196, 255), width=2 * SS)
    paper.putalpha(paper_mask)

    ox, oy = (CANVAS - sw) // 2, (CANVAS - sh) // 2
    canvas = Image.new("RGBA", (CANVAS, CANVAS), (0, 0, 0, 0))

    shadow = Image.new("L", (CANVAS, CANVAS), 0)
    shadow.paste(paper_mask, (ox, oy + 16 * SS))
    shadow = shadow.filter(ImageFilter.GaussianBlur(18 * SS))
    shadow = shadow.point(lambda v: int(v * 0.35))
    black = Image.new("RGBA", (CANVAS, CANVAS), (0, 0, 0, 255))
    black.putalpha(shadow)
    canvas = Image.alpha_composite(canvas, black)

    layer = Image.new("RGBA", (CANVAS, CANVAS), (0, 0, 0, 0))
    layer.paste(paper, (ox, oy))
    canvas = Image.alpha_composite(canvas, layer)
    return canvas.resize((1024, 1024), Image.LANCZOS)


# (icns type, pixel size)
ENTRIES = [("icp4", 16), ("icp5", 32), ("ic11", 32), ("ic12", 64), ("ic07", 128),
           ("ic13", 256), ("ic08", 256), ("ic14", 512), ("ic09", 512), ("ic10", 1024)]


def write_icns(master, path):
    chunks = []
    for kind, size in ENTRIES:
        buf = io.BytesIO()
        master.resize((size, size), Image.LANCZOS).save(buf, "PNG", optimize=True)
        data = buf.getvalue()
        chunks.append(kind.encode() + struct.pack(">I", len(data) + 8) + data)
    body = b"".join(chunks)
    with open(path, "wb") as f:
        f.write(b"icns" + struct.pack(">I", len(body) + 8) + body)


if __name__ == "__main__":
    here = os.path.dirname(os.path.abspath(__file__))
    out = os.path.join(here, "..", "bundle", "AppIcon.icns")
    master = make_master()
    write_icns(master, out)
    master.save(os.path.join(here, "icon-preview.png"))
    print("wrote", os.path.normpath(out))
