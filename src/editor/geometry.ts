import type { Element, ImageEl, TextEl } from "../data/types";
import { layoutText, type Rect } from "../design/render";

export type Handle = "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w";
export const HANDLES: Handle[] = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];

/** Visual bounds of an element in design units (text uses its measured height). */
export function boxOf(e: Element): Rect {
  if (e.type === "text") { const l = layoutText(e as TextEl); return { x: e.x, y: e.y, w: e.w, h: Math.max(l.h, e.size) }; }
  return { x: e.x, y: e.y, w: e.w, h: e.h };
}

const rot = (px: number, py: number, cx: number, cy: number, deg: number) => {
  const r = (deg * Math.PI) / 180, c = Math.cos(r), s = Math.sin(r);
  return { x: cx + (px - cx) * c - (py - cy) * s, y: cy + (px - cx) * s + (py - cy) * c };
};

/** Topmost element under a point (rotation aware), skipping locked ones unless asked. */
export function hitTest(elements: Element[], x: number, y: number, includeLocked = false): Element | null {
  const order = elements.map((e, i) => ({ e, i })).sort((a, b) => b.e.z - a.e.z || b.i - a.i);
  for (const { e } of order) {
    if (e.locked && !includeLocked) continue;
    const b = boxOf(e);
    const p = e.rot ? rot(x, y, b.x + b.w / 2, b.y + b.h / 2, -e.rot) : { x, y };
    const pad = e.type === "shape" && e.shape === "line" ? 14 : 0;
    if (e.type === "shape" && e.shape === "line") {
      // distance to the segment
      const x2 = e.x + e.w, y2 = e.y + e.h, dx = x2 - e.x, dy = y2 - e.y;
      const t = Math.max(0, Math.min(1, ((x - e.x) * dx + (y - e.y) * dy) / (dx * dx + dy * dy || 1)));
      if (Math.hypot(x - (e.x + t * dx), y - (e.y + t * dy)) <= pad) return e;
      continue;
    }
    if (p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h) {
      if (e.type === "image" && (e as ImageEl).mask?.kind === "ellipse") {
        const nx = (p.x - (b.x + b.w / 2)) / (b.w / 2), ny = (p.y - (b.y + b.h / 2)) / (b.h / 2);
        if (nx * nx + ny * ny > 1) continue;
      }
      return e;
    }
  }
  return null;
}

export function handlePos(b: Rect, h: Handle): { x: number; y: number } {
  const xs = { w: b.x, e: b.x + b.w, n: b.x + b.w / 2, s: b.x + b.w / 2, nw: b.x, sw: b.x, ne: b.x + b.w, se: b.x + b.w };
  const ys = { n: b.y, s: b.y + b.h, w: b.y + b.h / 2, e: b.y + b.h / 2, nw: b.y, ne: b.y, sw: b.y + b.h, se: b.y + b.h };
  return { x: xs[h], y: ys[h] };
}

/** Resize `b` by dragging `h` by (dx,dy). Corner drags keep the aspect when `keep`. */
export function resizeBox(b: Rect, h: Handle, dx: number, dy: number, keep: boolean, min = 40): Rect {
  let { x, y, w, h: hh } = b;
  const east = h.includes("e"), west = h.includes("w"), north = h.includes("n"), south = h.includes("s");
  if (keep && h.length === 2) {
    const ratio = b.w / b.h;
    const sx = east ? 1 : -1, sy = south ? 1 : -1;
    const grow = Math.max((sx * dx) / b.w, (sy * dy) / b.h);
    const nw = Math.max(min, b.w * (1 + grow)), nh = nw / ratio;
    return { x: west ? b.x + b.w - nw : b.x, y: north ? b.y + b.h - nh : b.y, w: nw, h: nh };
  }
  if (east) w = Math.max(min, b.w + dx);
  if (west) { w = Math.max(min, b.w - dx); x = b.x + b.w - w; }
  if (south) hh = Math.max(min, b.h + dy);
  if (north) { hh = Math.max(min, b.h - dy); y = b.y + b.h - hh; }
  return { x, y, w, h: hh };
}

/** Snap a moving box to page structure (edges, gutter, centres) and to other elements. */
export function snapBox(b: Rect, others: Rect[], width: number, height: number, tol: number): { box: Rect; guides: { axis: "x" | "y"; at: number }[] } {
  const xs = [0, width / 4, width / 2, (3 * width) / 4, width, ...others.flatMap((o) => [o.x, o.x + o.w, o.x + o.w / 2])];
  const ys = [0, height / 2, height, ...others.flatMap((o) => [o.y, o.y + o.h, o.y + o.h / 2])];
  const guides: { axis: "x" | "y"; at: number }[] = [];
  let { x, y } = b;
  let best = tol + 1;
  for (const cand of [b.x, b.x + b.w / 2, b.x + b.w]) for (const t of xs) {
    const d = Math.abs(cand - t);
    if (d < best) { best = d; x = b.x + (t - cand); }
  }
  if (best <= tol) guides.push({ axis: "x", at: x === b.x ? b.x : x + (b.x + b.w / 2 - b.x) * 0 });
  best = tol + 1;
  for (const cand of [b.y, b.y + b.h / 2, b.y + b.h]) for (const t of ys) {
    const d = Math.abs(cand - t);
    if (d < best) { best = d; y = b.y + (t - cand); }
  }
  if (best <= tol) guides.push({ axis: "y", at: y });
  return { box: { ...b, x, y }, guides: guides.filter((g) => (g.axis === "x" ? x !== b.x : y !== b.y)) };
}

/** Box around an element as it lies on the page, turned or not. */
export function outerBox(e: Element): Rect {
  const b = boxOf(e);
  let { x, y, w, h } = b;
  if (w < 0) { x += w; w = -w; }                             // a line may run leftwards or upwards
  if (h < 0) { y += h; h = -h; }
  if (!e.rot) return { x, y, w, h };
  const t = (e.rot * Math.PI) / 180, c = Math.abs(Math.cos(t)), s = Math.abs(Math.sin(t)), W = w * c + h * s, H = w * s + h * c;
  return { x: x + (w - W) / 2, y: y + (h - H) / 2, w: W, h: H };
}
export function unionBox(list: Rect[]): Rect {
  const x = Math.min(...list.map((b) => b.x)), y = Math.min(...list.map((b) => b.y));
  return { x, y, w: Math.max(...list.map((b) => b.x + b.w)) - x, h: Math.max(...list.map((b) => b.y + b.h)) - y };
}

/** While resizing: pull the edges being dragged onto page edges, centres and the edges of other things. */
export function snapResize(b: Rect, h: Handle, keep: boolean, others: Rect[], width: number, height: number, tol: number): { box: Rect; guides: { axis: "x" | "y"; at: number }[] } {
  const xs = [0, width / 4, width / 2, (3 * width) / 4, width, ...others.flatMap((o) => [o.x, o.x + o.w])], ys = [0, height / 2, height, ...others.flatMap((o) => [o.y, o.y + o.h])];
  const near = (v: number, list: number[]) => list.reduce<number | null>((m, t) => (Math.abs(t - v) <= tol && (m === null || Math.abs(t - v) < Math.abs(m - v)) ? t : m), null);
  const guides: { axis: "x" | "y"; at: number }[] = [], east = h.includes("e"), west = h.includes("w"), south = h.includes("s"), north = h.includes("n");
  const r = b.w / b.h;
  let { x, y, w, h: hh } = b;
  const tx = east ? near(x + w, xs) : west ? near(x, xs) : null;
  if (tx !== null) {
    if (east) w = tx - x; else { w = x + w - tx; x = tx; }
    if (keep) { const nh = w / r; if (north) y = y + hh - nh; hh = nh; }
    guides.push({ axis: "x", at: tx });
  }
  const ty = keep && tx !== null ? null : south ? near(y + hh, ys) : north ? near(y, ys) : null;
  if (ty !== null) {
    if (south) hh = ty - y; else { hh = y + hh - ty; y = ty; }
    if (keep) { const nw = hh * r; if (west) x = x + w - nw; w = nw; }
    guides.push({ axis: "y", at: ty });
  }
  return w < 20 || hh < 20 ? { box: b, guides: [] } : { box: { x, y, w, h: hh }, guides };
}
