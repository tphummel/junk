#!/usr/bin/env python3
"""Writes icons/16.png ... 128.png from the Mac app's icon design (needs Pillow)."""
import os
import sys

here = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(here, "..", "..", "stamp-shot", "tools"))
from make_icon import make_master  # noqa: E402
from PIL import Image  # noqa: E402

master = make_master()
# Crop to the paper (not its shadow) so the stamp fills the small toolbar sizes.
paper = master.getchannel("A").point(lambda a: 255 if a > 200 else 0).getbbox()
side = max(paper[2] - paper[0], paper[3] - paper[1])
cx, cy = (paper[0] + paper[2]) // 2, (paper[1] + paper[3]) // 2
box = (cx - side // 2, cy - side // 2, cx - side // 2 + side, cy - side // 2 + side)
master = master.crop(box)
for size in (16, 32, 48, 128):
    master.resize((size, size), Image.LANCZOS).save(os.path.join(here, "..", "icons", f"{size}.png"), optimize=True)
print("wrote icons")
