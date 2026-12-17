#!/usr/bin/env python3
"""Generate Android launcher icon densities from the PWA maskable icon.

Usage:
    make-icons.py <source-512x512.png> <res-output-dir>

The maskable PWA icon is used so launcher masks (circle, squircle, ...)
crop it inside its safe zone instead of clipping the artwork.
"""

import os
import sys

from PIL import Image

DENSITIES = {
    "mipmap-mdpi": 48,
    "mipmap-hdpi": 72,
    "mipmap-xhdpi": 96,
    "mipmap-xxhdpi": 144,
    "mipmap-xxxhdpi": 192,
}


def main(argv):
    if len(argv) != 3:
        print(__doc__, file=sys.stderr)
        return 2
    src, res_dir = argv[1], argv[2]
    image = Image.open(src).convert("RGBA")
    if image.size != (512, 512):
        # Center-crop to square, then scale to 512 so densities stay crisp.
        side = min(image.size)
        left = (image.size[0] - side) // 2
        top = (image.size[1] - side) // 2
        image = image.crop((left, top, left + side, top + side)).resize(
            (512, 512), Image.LANCZOS)
    for folder, size in DENSITIES.items():
        out_dir = os.path.join(res_dir, folder)
        os.makedirs(out_dir, exist_ok=True)
        resized = image.resize((size, size), Image.LANCZOS)
        resized.save(os.path.join(out_dir, "ic_launcher.png"))
        resized.save(os.path.join(out_dir, "ic_launcher_round.png"))
        print(f"icon: {folder}/ic_launcher.png ({size}x{size})")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
