#!/usr/bin/env python3
"""Generate Medora AI icon/splash PNG assets (requires Pillow).

The PNGs are generated artifacts; run this once after cloning:
    python3 scripts/generate-assets.py
"""
from pathlib import Path

from PIL import Image, ImageDraw

TEAL = (14, 107, 92)
CREAM = (250, 250, 247)
OUT = Path(__file__).resolve().parent.parent / "apps" / "mobile" / "assets"


def icon(size: int, path: Path, pad_ratio: float = 0.0) -> None:
    img = Image.new("RGBA", (size, size), TEAL + (255,))
    d = ImageDraw.Draw(img)
    cy = size / 2
    w = max(4, int(size * 0.045))
    pts = [
        (size * 0.18, cy), (size * 0.36, cy), (size * 0.45, size * 0.32),
        (size * 0.56, size * 0.68), (size * 0.64, cy), (size * 0.82, cy),
    ]
    d.line(pts, fill=CREAM + (255,), width=w, joint="curve")
    for x, y in pts[2:4]:
        d.ellipse([x - w * 0.7, y - w * 0.7, x + w * 0.7, y + w * 0.7], fill=CREAM + (255,))
    img.save(path)


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    icon(1024, OUT / "icon.png")
    icon(1024, OUT / "adaptive-icon.png", pad_ratio=0.08)
    icon(48, OUT / "favicon.png")
    img = Image.new("RGBA", (1242, 2436), CREAM + (255,))
    d = ImageDraw.Draw(img)
    cx, cy, s = 621, 1218, 420
    d.rounded_rectangle([cx - s / 2, cy - s / 2, cx + s / 2, cy + s / 2], radius=96, fill=TEAL + (255,))
    pts = [(cx - 140, cy), (cx - 60, cy), (cx - 20, cy - 80), (cx + 30, cy + 80), (cx + 70, cy), (cx + 140, cy)]
    d.line(pts, fill=CREAM + (255,), width=22, joint="curve")
    img.save(OUT / "splash.png")
    print(f"Assets written to {OUT}")


if __name__ == "__main__":
    main()
