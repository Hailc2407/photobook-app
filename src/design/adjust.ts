/**
 * Photo adjustments (light, contrast, colour…). Computed on the pixels here rather than with canvas filters, which Safari lacks,
 * so every browser and the PDF give the same picture. The original file is never touched: only these numbers are saved.
 */
import type { Adjust } from "../data/types";

export const PRESETS: { id: string; name: string; adjust?: Adjust }[] = [
  { id: "none", name: "Gốc" },
  { id: "fresh", name: "Tươi", adjust: { light: 0.08, contrast: 0.12, color: 0.22 } },
  { id: "bright", name: "Sáng", adjust: { light: 0.22, contrast: 0.02, color: 0.06 } },
  { id: "warm", name: "Ấm", adjust: { warm: 0.3, color: 0.08, light: 0.04 } },
  { id: "cool", name: "Lạnh", adjust: { warm: -0.28, contrast: 0.06 } },
  { id: "film", name: "Phim", adjust: { fade: 0.4, contrast: 0.06, color: -0.14, warm: 0.12 } },
  { id: "vintage", name: "Cổ điển", adjust: { fade: 0.5, color: -0.38, warm: 0.42, vignette: 0.4 } },
  { id: "soft", name: "Dịu", adjust: { contrast: -0.16, light: 0.1, color: -0.1, fade: 0.15 } },
  { id: "mono", name: "Đen trắng", adjust: { mono: 1, contrast: 0.08 } },
  { id: "noir", name: "Đậm nét", adjust: { mono: 1, contrast: 0.45, vignette: 0.35 } },
];

export const isNeutral = (a: Adjust | undefined): boolean => !a || Object.values(a).every((v) => !v);

/** Apply in place to RGBA pixels of a w×h picture. */
export function adjustPixels(d: Uint8ClampedArray, w: number, h: number, a: Adjust) {
  const light = a.light ?? 0, con = a.contrast ?? 0, fade = a.fade ?? 0, warm = a.warm ?? 0;
  const gamma = Math.pow(2, -light * 1.1), k = con >= 0 ? 1 + con * 1.1 : 1 + con * 0.75;
  const curve = (gain: number) => {
    const t = new Uint8ClampedArray(256);
    for (let i = 0; i < 256; i++) {
      let v = Math.min(1, (i / 255) * gain);
      v = Math.pow(v, gamma);
      v = (v - 0.5) * k + 0.5;
      v = v * (1 - fade * 0.22) + fade * 0.14;                 // lifted blacks, softened whites
      t[i] = v * 255;
    }
    return t;
  };
  const R = curve(1 + warm * 0.16), G = curve(1 + warm * 0.02), B = curve(1 - warm * 0.2);
  const sat = Math.max(0, 1 + (a.color ?? 0) * (1.0)) * (1 - (a.mono ?? 0));
  const vig = a.vignette ?? 0;
  for (let y = 0, i = 0; y < h; y++) {
    const ny = (2 * y) / h - 1;
    for (let x = 0; x < w; x++, i += 4) {
      let r = R[d[i]], g = G[d[i + 1]], b = B[d[i + 2]];
      if (sat !== 1) { const l = 0.2126 * r + 0.7152 * g + 0.0722 * b; r = l + (r - l) * sat; g = l + (g - l) * sat; b = l + (b - l) * sat; }
      if (vig) { const nx = (2 * x) / w - 1, q = nx * nx + ny * ny, m = 1 - vig * 0.55 * Math.max(0, (q - 0.35) / 1.65); r *= m; g *= m; b *= m; }
      d[i] = r; d[i + 1] = g; d[i + 2] = b;
    }
  }
}

/** A canvas with the adjusted (and possibly mirrored) picture. */
export function adjustedCanvas(src: CanvasImageSource, w: number, h: number, a: Adjust | undefined, flip: boolean | undefined): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = w; c.height = h;
  const g = c.getContext("2d", { willReadFrequently: true })!;
  if (flip) { g.translate(w, 0); g.scale(-1, 1); }
  g.drawImage(src, 0, 0, w, h);
  if (a && !isNeutral(a)) { const px = g.getImageData(0, 0, w, h); adjustPixels(px.data, w, h, a); g.putImageData(px, 0, 0); }
  return c;
}

/* results kept for the photos on screen: at most ~160 MB of pixels */
const cache = new Map<ImageBitmap, Map<string, HTMLCanvasElement>>();
const order: { bm: ImageBitmap; key: string; bytes: number }[] = [];
let bytes = 0;

export function adjusted(bm: ImageBitmap, a: Adjust | undefined, flip: boolean | undefined): CanvasImageSource {
  if (isNeutral(a) && !flip) return bm;
  const key = JSON.stringify(a ?? {}) + (flip ? "f" : "");
  const hit = cache.get(bm)?.get(key);
  if (hit) return hit;
  const c = adjustedCanvas(bm, bm.width, bm.height, a, flip);
  if (!cache.has(bm)) cache.set(bm, new Map());
  cache.get(bm)!.set(key, c);
  order.push({ bm, key, bytes: c.width * c.height * 4 });
  bytes += c.width * c.height * 4;
  while (bytes > 160e6 && order.length > 1) {
    const o = order.shift()!;
    const m = cache.get(o.bm), old = m?.get(o.key);
    m?.delete(o.key); if (m && !m.size) cache.delete(o.bm);
    if (old) old.width = old.height = 0;
    bytes -= o.bytes;
  }
  return c;
}
