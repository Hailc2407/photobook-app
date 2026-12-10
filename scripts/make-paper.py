#!/usr/bin/env python3
"""Paper, cloth and felt textures for the 3D book, made from noise (nothing here is taken from anyone else). Grey height maps, mean 128, tileable."""
import os
import numpy as np
from PIL import Image

OUT = os.path.join(os.path.dirname(__file__), "..", "public", "paper")
rng = np.random.default_rng(20261210)

def blur(n, sx, sy):
    """Gaussian blur by FFT, so the result tiles."""
    h, w = n.shape
    fy, fx = np.fft.fftfreq(h)[:, None], np.fft.fftfreq(w)[None, :]
    k = np.exp(-2 * np.pi**2 * ((fx * sx) ** 2 + (fy * sy) ** 2))
    return np.fft.ifft2(np.fft.fft2(n) * k).real

def unit(n):
    n = n - n.mean()
    return n / (n.std() + 1e-9)

def noise(w, h, sx, sy=None):
    return unit(blur(rng.standard_normal((h, w)), sx, sy if sy is not None else sx))

def save(name, n, amp):
    a = np.clip(128 + unit(n) * amp, 0, 255).astype(np.uint8)
    Image.fromarray(a, "L").convert("RGB").save(os.path.join(OUT, name + ".webp"), quality=82, method=6)

os.makedirs(OUT, exist_ok=True)
fibre = lambda w, h: noise(w, h, 1.2) + 0.8 * noise(w, h, 9, 1.1) + 0.8 * noise(w, h, 1.1, 9) + 0.5 * noise(w, h, 40)
for i in range(1, 9):
    save(f"leaf{i}", fibre(1024, 1366), 15)
for n in ("ep-front", "ep-back"):
    save(n, fibre(1024, 1366), 13)
save("matte", noise(1024, 1024, 1.4) + 0.4 * noise(1024, 1024, 20), 9)
save("gloss", noise(1024, 1024, 2.2), 5)
save("newsprint", noise(1024, 1024, 0.9) + 0.7 * noise(1024, 1024, 7, 1) + 0.5 * noise(1024, 1024, 30), 20)
save("coldpress", noise(1024, 1024, 5) + 0.6 * noise(1024, 1024, 2.2) + 0.3 * noise(1024, 1024, 18), 24)
y = np.arange(1024)[:, None] / 1024
laid = np.sin(2 * np.pi * 128 * y) * np.ones((1, 1024))
x = np.arange(1024)[None, :] / 1024
chain = np.clip(np.cos(2 * np.pi * 8 * x), 0.96, 1) * np.ones((1024, 1))
save("laid", unit(laid) + 0.9 * unit(chain) + 0.8 * noise(1024, 1024, 1.6), 16)
save("felt", noise(1024, 1024, 1) + noise(1024, 1024, 5, 1) + noise(1024, 1024, 1, 5) + 0.5 * noise(1024, 1024, 14), 24)
g = np.arange(256) / 256
warp = np.abs(np.sin(2 * np.pi * 16 * g))[None, :] * np.ones((256, 1))
weft = np.abs(np.sin(2 * np.pi * 16 * g))[:, None] * np.ones((1, 256))
check = (np.floor(g * 32)[None, :] + np.floor(g * 32)[:, None]) % 2
save("cloth", unit(np.where(check > 0, warp, weft)) + 0.4 * noise(256, 256, 1), 26)
