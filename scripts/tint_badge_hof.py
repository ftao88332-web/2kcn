"""把 2K 原版金色徽章图案重着色为「名人堂紫」，输出到 public/img/badges/hof/。

只改色相落在金色区间(黄→橙)的像素，白字/黑色线稿/其他彩色元素保持原样，
因此图案细节和明暗层次不会丢失。生成映射表 data/badge_hof_icons.json。
"""
import colorsys
import json
import os
from pathlib import Path

from PIL import Image

SRC = Path(r"E:\wy\2k\site\public\img\badges")
DST = SRC / "hof"
MANIFEST = Path(r"E:\wy\2k\site\data\badge_hof_icons.json")

GOLD_LO, GOLD_HI = 18.0, 82.0      # 金色/黄色 hue 区间(度)
TARGET = 262.0                     # 目标紫 hue(#A78BFA ≈ 258)
GOLD_MID = 45.0                    # 金色的中心 hue，用于保持相对色相偏移
SAT_K = 0.92

DST.mkdir(parents=True, exist_ok=True)
out = {}
for p in sorted(SRC.glob("*.webp")):
    im = Image.open(p).convert("RGBA")
    px = im.load()
    w, h = im.size
    for y in range(h):
        for x in range(w):
            r, g, b, a = px[x, y]
            if a < 8:
                continue
            hh, s, v = colorsys.rgb_to_hsv(r / 255, g / 255, b / 255)
            hdeg = hh * 360
            if s < 0.12 or not (GOLD_LO <= hdeg <= GOLD_HI):
                continue
            nh = (TARGET + (hdeg - GOLD_MID)) % 360 / 360.0
            ns = min(1.0, s * SAT_K)
            nr, ng, nb = colorsys.hsv_to_rgb(nh, ns, v)
            px[x, y] = (round(nr * 255), round(ng * 255), round(nb * 255), a)
    target = DST / p.name
    im.save(target, "WEBP", quality=88, method=6)
    out[p.stem] = "/img/badges/hof/" + p.name

MANIFEST.write_text(json.dumps(out, ensure_ascii=False, indent=0, sort_keys=True), encoding="utf-8")
print("generated", len(out), "->", DST)
