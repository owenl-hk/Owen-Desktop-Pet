"""Cut a cat out of a neon-green background and remove green spill from the fur.
Usage: uv run --with pillow --with numpy python tools/cutout.py in.png out.png [max_size]"""
import sys
import numpy as np
from PIL import Image

src, dst = sys.argv[1], sys.argv[2]
max_size = int(sys.argv[3]) if len(sys.argv) > 3 else 900

im = Image.open(src).convert("RGB")
im.thumbnail((max_size, max_size), Image.LANCZOS)
a = np.asarray(im).astype(np.float32)
r, g, b = a[..., 0], a[..., 1], a[..., 2]

# Matte: each pixel C = alpha*F + (1-alpha)*G, where G is the pure green background.
# Green dominance of G is 255; fur has a dominance near FUR_DOM (slightly negative).
FUR_DOM = -20.0
dom = g - np.maximum(r, b)
alpha = np.clip((255.0 - dom) / (255.0 - FUR_DOM), 0.0, 1.0)
alpha[alpha < 0.10] = 0.0

# Unmix: remove the green that bled into edge pixels, so the hairs keep their own colour.
a_safe = np.maximum(alpha, 0.05)[..., None]
bg = np.array([0.0, 255.0, 0.0])
rgb = (a - (1.0 - alpha)[..., None] * bg) / a_safe
rgb = np.clip(rgb, 0, 255)
# any green left over may not exceed the stronger of red and blue
rgb[..., 1] = np.minimum(rgb[..., 1], np.maximum(rgb[..., 0], rgb[..., 2]) + 4.0)

# Thin hairs keep a trace of the green. Pull their colour toward a fur brown of the same brightness.
lum = (0.3 * rgb[..., 0] + 0.59 * rgb[..., 1] + 0.11 * rgb[..., 2])[..., None]
brown = np.minimum(lum, 110.0) * np.array([0.95, 0.75, 0.6])
w = np.clip((1.0 - alpha) * 2.4, 0.0, 1.0)[..., None]
rgb = np.clip(rgb * (1.0 - w) + brown * w, 0, 255)

out = np.dstack([rgb, alpha * 255.0]).clip(0, 255).astype(np.uint8)
Image.fromarray(out, "RGBA").save(dst, optimize=True)
print("saved", dst, Image.open(dst).size)
