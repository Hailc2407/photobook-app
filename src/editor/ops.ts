import { useEffect, useState } from "react";
import { get as idbGet } from "../store/db";
import type { Asset, Element, ImageEl, ShapeEl, TextEl } from "../data/types";
import { assetUrl } from "../design/images";

export const newId = (p: string) => `${p}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;

export const maxZ = (els: Element[]) => els.reduce((m, e) => Math.max(m, e.z), 0);

export function makeText(x: number, y: number, z: number, onDark = false): TextEl {
  return { type: "text", id: newId("t"), x, y, w: 700, h: 90, z, text: "Nhấp đúp để sửa chữ", font: "display", size: 64, weight: 400, color: onDark ? "#FBF8F1" : "#1b1a18", align: "left", leading: 1.15, label: "Chữ mới" };
}
export function makeShape(kind: ShapeEl["shape"], x: number, y: number, z: number, color: string): ShapeEl {
  const base = { type: "shape", id: newId("s"), z, shape: kind, x, y } as const;
  if (kind === "line") return { ...base, w: 600, h: 0, stroke: color, strokeW: 4, label: "Đường kẻ" };
  if (kind === "rect" || kind === "round") return { ...base, w: 520, h: 360, fill: color, label: "Hình" };
  if (kind === "arch") return { ...base, w: 420, h: 560, fill: color, label: "Hình" };
  return { ...base, w: 380, h: 380, fill: color, label: "Hình" };
}
export function makePhoto(a: Asset, x: number, y: number, w: number, h: number, z: number): ImageEl {
  return { type: "image", id: newId("i"), asset: a.id, x, y, w, h, z, crop: { fx: a.focus.x, fy: a.focus.y, zoom: 1 }, label: a.name };
}

/** New z for every element after moving `id` — only the order matters, so renumber sequentially. */
export function reorderZ(els: Element[], id: string, dir: "front" | "back" | "up" | "down"): Record<string, number> {
  const order = els.map((e, i) => ({ e, i })).sort((a, b) => a.e.z - b.e.z || a.i - b.i).map((x) => x.e.id);
  const at = order.indexOf(id);
  if (at < 0) return {};
  order.splice(at, 1);
  const to = dir === "front" ? order.length : dir === "back" ? 0 : dir === "up" ? Math.min(order.length, at + 1) : Math.max(0, at - 1);
  order.splice(to, 0, id);
  return Object.fromEntries(order.map((k, i) => [k, i + 1]));
}

/** <img> source for a variant URL, including photos stored in IndexedDB. */
export function useImageSrc(url: string | undefined): string | undefined {
  const [src, setSrc] = useState<string | undefined>(() => (url && !url.startsWith("idb:") ? assetUrl(url) : undefined));
  useEffect(() => {
    if (!url) return setSrc(undefined);
    if (!url.startsWith("idb:")) return setSrc(assetUrl(url));
    let obj: string | undefined, alive = true;
    void idbGet<Blob>(url).then((b) => { if (b && alive) { obj = URL.createObjectURL(b); setSrc(obj); } });
    return () => { alive = false; if (obj) URL.revokeObjectURL(obj); };
  }, [url]);
  return src;
}
