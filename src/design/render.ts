/**
 * Design Engine renderer.
 *
 * One function paints any rectangular region of a Sheet (cover face or spread) onto a 2D canvas.
 * The 3D reader's page textures, the editor canvas, the thumbnails and the future print renderer
 * all go through here, so what you edit is exactly what ends up on the paper.
 */
import type { Asset, Blend, Crop, Element, ImageEl, Mask, Sheet, ShapeEl, TextEl } from "../data/types";
import { PAGE_W } from "../data/types";
import { ensureFont, fontShorthand, spoken } from "./fonts";
import { adjusted } from "./adjust";
import { PATHS, type PathOp } from "./paths";
import { images, origUrl, pickVariant, sourceUrl, type Pixmap } from "./images";

export interface Rect { x: number; y: number; w: number; h: number }
export interface Job {
  sheet: Sheet;
  region: Rect;                       // what to paint, in design units
  px: number;                         // output pixels per design unit
  assets: Record<string, Asset>;
  /** Print: grow images that touch the page edge outward by this many design units. */
  bleed?: number;
  /** Rect of the trimmed page(s); defaults to `region`. Used to decide which edges an image touches. */
  trim?: Rect;
  /** Zoom viewer: photos may be read from the untouched original when the web sizes are not enough for this scale. */
  detail?: boolean;
}

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const BLEND: Record<Blend, GlobalCompositeOperation> = {
  normal: "source-over", multiply: "multiply", screen: "screen", overlay: "overlay",
  "soft-light": "soft-light", darken: "darken", lighten: "lighten",
};

/* ───────────── text layout (also used by the editor for selection boxes) ───────────── */

let _m: CanvasRenderingContext2D | null = null;
const mctx = () => (_m ||= document.createElement("canvas").getContext("2d")!);

const cutter = typeof Intl !== "undefined" && "Segmenter" in Intl ? new Intl.Segmenter("vi", { granularity: "grapheme" }) : null;
/** Letters as a reader counts them: a letter and its accents are one. */
const letters = (s: string): string[] => (cutter ? Array.from(cutter.segment(s), (x) => x.segment) : Array.from(s));

export interface TextLayout { lines: { text: string; x: number; y: number; w: number }[]; w: number; h: number; lineH: number }

export function layoutText(el: TextEl): TextLayout {
  const ctx = mctx();
  ctx.font = fontShorthand(el.font, el.size, el.weight, el.italic);
  const track = (el.track ?? 0) * el.size;
  const raw = spoken(el.text, el.upper);
  const width = (s: string) => ctx.measureText(s).width + track * Math.max(0, letters(s).length - 1);
  const rows: string[] = [];
  for (const para of raw.split("\n")) {
    if (!para) { rows.push(""); continue; }
    let cur = "";
    for (const word of para.split(" ")) {
      const t = cur ? `${cur} ${word}` : word;
      if (cur && width(t) > el.w) { rows.push(cur); cur = word; } else cur = t;
    }
    rows.push(cur);
  }
  const lineH = el.size * (el.leading ?? 1.2);
  let maxW = 0;
  const lines = rows.map((text, i) => {
    const w = width(text);
    maxW = Math.max(maxW, w);
    const x = el.align === "left" ? el.x : el.align === "right" ? el.x + el.w - w : el.x + (el.w - w) / 2;
    return { text, x, y: el.y + i * lineH + lineH / 2, w };
  });
  return { lines, w: maxW, h: rows.length * lineH, lineH };
}

function drawText(ctx: CanvasRenderingContext2D, el: TextEl) {
  const lay = layoutText(el);
  ctx.font = fontShorthand(el.font, el.size, el.weight, el.italic);
  ctx.textBaseline = "middle";
  ctx.textAlign = "left";
  const track = (el.track ?? 0) * el.size;
  const paint = (s: string, x: number, y: number) => {
    if (!s) return;
    if (!track) {
      if (el.outline) { ctx.strokeStyle = el.outline.color; ctx.lineWidth = el.outline.w; ctx.lineJoin = "round"; ctx.strokeText(s, x, y); }
      else { ctx.fillStyle = el.color; ctx.fillText(s, x, y); }
      return;
    }
    let cx = x;
    for (const ch of letters(s)) {
      if (el.outline) { ctx.strokeStyle = el.outline.color; ctx.lineWidth = el.outline.w; ctx.strokeText(ch, cx, y); }
      else { ctx.fillStyle = el.color; ctx.fillText(ch, cx, y); }
      cx += ctx.measureText(ch).width + track;
    }
  };
  if (el.plate && lay.lines.some((l) => l.text)) {
    const p = plateRect(el, lay);
    ctx.save(); ctx.fillStyle = el.plate.color; ctx.beginPath(); roundRectPath(ctx, p.x, p.y, p.w, p.h, el.plate.r); ctx.fill(); ctx.restore();
  }
  if (el.shadow) {
    const k = pxScale(ctx);
    ctx.shadowColor = el.shadow.color; ctx.shadowBlur = el.shadow.blur * k; ctx.shadowOffsetX = el.shadow.dx * k; ctx.shadowOffsetY = el.shadow.dy * k;
  }
  for (const l of lay.lines) paint(l.text, l.x, l.y);
}

/** The coloured patch behind a piece of text. */
export function plateRect(el: TextEl, lay = layoutText(el)): Rect {
  const xs = lay.lines.flatMap((l) => (l.text ? [l.x, l.x + l.w] : [])), px = el.size * 0.45, py = el.size * 0.22;
  const x = Math.min(...xs) - px;
  return { x, y: el.y - py, w: Math.max(...xs) + px - x, h: lay.h + 2 * py };
}

/* ───────────── shapes & masks ───────────── */

function roundRectPath(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

export function maskPath(ctx: CanvasRenderingContext2D, mask: Mask | undefined, x: number, y: number, w: number, h: number) {
  ctx.beginPath();
  switch (mask?.kind) {
    case "round": roundRectPath(ctx, x, y, w, h, mask.r); break;
    case "pill": roundRectPath(ctx, x, y, w, h, Math.min(w, h) / 2); break;
    case "ellipse": ctx.ellipse(x + w / 2, y + h / 2, w / 2, h / 2, 0, 0, Math.PI * 2); break;
    case "arch": {
      const r = Math.min(w / 2, h);
      ctx.moveTo(x, y + h); ctx.lineTo(x, y + r);
      ctx.ellipse(x + w / 2, y + r, w / 2, r, 0, Math.PI, 0);
      ctx.lineTo(x + w, y + h); ctx.closePath();
      break;
    }
    default: {
      const ops = PATHS[mask?.kind ?? ""] as PathOp[] | undefined;
      if (!ops) { ctx.rect(x, y, w, h); break; }
      for (const o of ops) {
        if (o[0] === "M") ctx.moveTo(x + o[1] * w, y + o[2] * h);
        else if (o[0] !== "C") ctx.lineTo(x + o[1] * w, y + o[2] * h);
        else ctx.bezierCurveTo(x + o[1] * w, y + o[2] * h, x + o[3] * w, y + o[4] * h, x + o[5] * w, y + o[6] * h);
      }
      ctx.closePath();
    }
  }
}

/** The outline a shape element has, as a mask. */
export const shapeMask = (el: ShapeEl): Mask => (el.shape === "round" ? { kind: "round", r: Math.min(el.w, el.h) * 0.14 } : el.shape === "line" ? { kind: "rect" } : { kind: el.shape } as Mask);

function drawShape(ctx: CanvasRenderingContext2D, el: ShapeEl) {
  if (el.shape === "line") {
    ctx.beginPath(); ctx.moveTo(el.x, el.y); ctx.lineTo(el.x + el.w, el.y + el.h);
    ctx.strokeStyle = el.stroke ?? el.fill ?? "#000"; ctx.lineWidth = el.strokeW ?? 2; ctx.lineCap = "round"; ctx.stroke();
    return;
  }
  maskPath(ctx, shapeMask(el), el.x, el.y, el.w, el.h);
  if (el.grad) {
    const { from, to, dir } = el.grad;
    const [x0, y0, x1, y1] =
      dir === "down" ? [el.x, el.y, el.x, el.y + el.h] : dir === "up" ? [el.x, el.y + el.h, el.x, el.y]
      : dir === "right" ? [el.x, el.y, el.x + el.w, el.y] : [el.x + el.w, el.y, el.x, el.y];
    const g = ctx.createLinearGradient(x0, y0, x1, y1);
    g.addColorStop(0, from); g.addColorStop(1, to);
    ctx.fillStyle = g; ctx.fill();
  } else if (el.fill) { ctx.fillStyle = el.fill; ctx.fill(); }
  if (el.stroke) { ctx.strokeStyle = el.stroke; ctx.lineWidth = el.strokeW ?? 2; ctx.stroke(); }
}

/* ───────────── images ───────────── */

/** Which part of the photo is visible in a box of boxW×boxH, given the crop. All in photo pixels. */
export function sourceRect(imgW: number, imgH: number, boxW: number, boxH: number, c: Crop): Rect {
  const ir = imgW / imgH, br = boxW / boxH;
  let sw: number, sh: number;
  if (ir > br) { sh = imgH / c.zoom; sw = sh * br; } else { sw = imgW / c.zoom; sh = sw / br; }
  return { x: clamp(c.fx * imgW - sw / 2, 0, imgW - sw), y: clamp(c.fy * imgH - sh / 2, 0, imgH - sh), w: sw, h: sh };
}

const imageUrl = (el: ImageEl, a: Asset, need: number, detail: boolean) =>
  el.cutout && a.cutout ? a.cutout.url : sourceUrl(a, pickVariant(a, need, detail));

/** Variant URL needed for crisp output of this element. `detail`: allow the untouched original (zoom viewer). */
export function imageNeed(el: ImageEl, a: Asset, px: number, detail = false): string {
  const s = sourceRect(a.w, a.h, el.w, el.h, el.crop);
  return imageUrl(el, a, (el.w * px) * (a.w / s.w), detail);
}

function pixmapFor(el: ImageEl, a: Asset, px: number, detail: boolean): Pixmap | null {
  const wanted = imageNeed(el, a, px, detail);
  const hit = images.peek(wanted);
  if (hit) return hit;
  // Fall back to any variant that is already decoded so the page never flashes empty.
  for (const v of ["xl", "md", "thumb"] as const) {
    const alt = images.peek(a.variants[v].url);
    if (alt) return alt;
  }
  void images.load(wanted);
  return null;
}

/** How many photos in view want the untouched original at this scale, and how many of those have arrived. */
export function detailStatus(job: Job): { original: number; waiting: number } {
  let original = 0, waiting = 0;
  for (const e of visible(job.sheet, job.region)) {
    if (e.type !== "image") continue;
    const a = job.assets[e.asset];
    if (!a || (e.cutout && a.cutout)) continue;
    const url = imageNeed(e, a, job.px, true);
    if (url !== origUrl(a)) continue;
    if (images.peek(url)) original++; else waiting++;
  }
  return { original, waiting };
}

function drawImageEl(ctx: CanvasRenderingContext2D, el: ImageEl, a: Asset, pm: Pixmap, trim: Rect, bleed: number) {
  // Orientation of the pixmap may differ from the asset when a smaller variant is used: work in normalised terms.
  const base = sourceRect(pm.w, pm.h, el.w, el.h, el.flipX ? { ...el.crop, fx: 1 - el.crop.fx } : el.crop);
  let { x: dx, y: dy, w: dw, h: dh } = el;
  let sx = base.x, sy = base.y, sw = base.w, sh = base.h;

  if (bleed > 0 && !el.rot) {
    // Edge-touching photos continue into the bleed at the same scale instead of leaving a white sliver.
    const k = sw / dw;                       // source px per design unit
    const tol = 1.5;
    const grow = { l: 0, t: 0, r: 0, b: 0 };
    if (Math.abs(dx - trim.x) <= tol) grow.l = Math.min(bleed, (sx) / k);
    if (Math.abs(dy - trim.y) <= tol) grow.t = Math.min(bleed, (sy) / k);
    if (Math.abs(dx + dw - (trim.x + trim.w)) <= tol) grow.r = Math.min(bleed, (pm.w - (sx + sw)) / k);
    if (Math.abs(dy + dh - (trim.y + trim.h)) <= tol) grow.b = Math.min(bleed, (pm.h - (sy + sh)) / k);
    dx -= grow.l; dy -= grow.t; dw += grow.l + grow.r; dh += grow.t + grow.b;
    sx -= grow.l * k; sy -= grow.t * k; sw += (grow.l + grow.r) * k; sh += (grow.t + grow.b) * k;
  }

  ctx.save();
  if (el.shadow) {
    ctx.shadowColor = el.shadow.color; ctx.shadowBlur = el.shadow.blur * pxScale(ctx);
    ctx.shadowOffsetX = el.shadow.dx * pxScale(ctx); ctx.shadowOffsetY = el.shadow.dy * pxScale(ctx);
  }
  if (el.mask && el.mask.kind !== "rect" && !el.cutout) {
    // The shadow belongs to the silhouette, so paint it with a solid fill first, then clip the photo.
    if (el.shadow) { maskPath(ctx, el.mask, dx, dy, dw, dh); ctx.fillStyle = "#000"; ctx.fill(); ctx.shadowColor = "transparent"; }
    maskPath(ctx, el.mask, dx, dy, dw, dh);
    ctx.clip();
  }
  // Bilinear is the sharpest way to resample near 1:1, but a big shrink needs the mip-mapped "high" filter or it aliases.
  ctx.imageSmoothingQuality = sw / (dw * pxScale(ctx)) > 1.6 ? "high" : "low";
  ctx.drawImage(adjusted(pm.bitmap, el.adjust, el.flipX), sx, sy, sw, sh, dx, dy, dw, dh);
  ctx.restore();

  if (el.tint && el.tint.amount > 0 && !el.cutout) {
    ctx.save();
    maskPath(ctx, el.mask, dx, dy, dw, dh);
    ctx.clip();
    ctx.globalCompositeOperation = "multiply";
    ctx.globalAlpha *= el.tint.amount;
    ctx.fillStyle = el.tint.color;
    ctx.fillRect(dx, dy, dw, dh);
    ctx.restore();
  }
  if (el.border && el.border.w > 0 && !el.cutout) {
    const b = el.border;                                    // drawn inside the frame, so the photo keeps its size on the page
    maskPath(ctx, el.mask, dx, dy, dw, dh);
    ctx.save(); ctx.clip();
    ctx.strokeStyle = b.color; ctx.lineWidth = b.w * 2; ctx.lineJoin = "miter"; ctx.stroke();
    ctx.restore();
  }
}

const pxScale = (ctx: CanvasRenderingContext2D) => { const t = ctx.getTransform(); return Math.hypot(t.a, t.b); };

/* ───────────── element dispatch ───────────── */

/** Height an element really has (a text's follows from its words). */
export const heightOf = (e: Element): number => (e.type === "text" ? Math.max(layoutText(e).h, e.size) : e.h);
export const elementRect = (e: Element): Rect => ({ x: e.x, y: e.y, w: e.w, h: e.h });

/** Conservative bounds (rotation included) for culling. */
function bounds(e: Element): Rect {
  const r = e.type === "text" ? (e.plate ? plateRect(e) : { x: e.x, y: e.y, w: e.w, h: layoutText(e).h }) : elementRect(e);
  const pad = e.rot ? Math.hypot(r.w, r.h) / 2 : 0;
  const cx = r.x + r.w / 2, cy = r.y + r.h / 2;
  return pad ? { x: cx - pad, y: cy - pad, w: pad * 2, h: pad * 2 } : r;
}
const intersects = (a: Rect, b: Rect) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;

function visible(sheet: Sheet, region: Rect): Element[] {
  return sheet.elements
    .map((e, i) => ({ e, i }))
    .filter(({ e }) => intersects(bounds(e), region))
    .sort((a, b) => a.e.z - b.e.z || a.i - b.i)
    .map(({ e }) => e);
}

/** Load every font subset and photo this region will need, so the synchronous draw is complete. */
export async function prepare(job: Job): Promise<void> {
  const els = visible(job.sheet, job.region);
  const jobs: Promise<unknown>[] = [];
  for (const e of els) {
    if (e.type === "text") jobs.push(ensureFont(e.font, e.weight, e.italic, spoken(e.text, e.upper)));
    if (e.type === "image") {
      const a = job.assets[e.asset];
      if (a) jobs.push(images.load(imageNeed(e, a, job.px, job.detail)));
    }
  }
  await Promise.all(jobs);
}

/** Synchronous paint with whatever is decoded. Returns how many photos were still missing. */
export function draw(ctx: CanvasRenderingContext2D, job: Job): number {
  const { sheet, region, px } = job;
  const trim = job.trim ?? region;
  const bleed = job.bleed ?? 0;
  let missing = 0;
  ctx.save();
  ctx.setTransform(px, 0, 0, px, -region.x * px, -region.y * px);

  const split = sheet.bgRight !== undefined ? PAGE_W : Infinity;
  ctx.fillStyle = sheet.bg;
  ctx.fillRect(region.x - 1, region.y - 1, Math.min(split, region.x + region.w + 1) - region.x + 1, region.h + 2);
  if (sheet.bgRight !== undefined && region.x + region.w > split) {
    ctx.fillStyle = sheet.bgRight;
    ctx.fillRect(split, region.y - 1, region.x + region.w + 1 - split, region.h + 2);
  }

  for (const e of visible(sheet, region)) {
    ctx.save();
    ctx.globalAlpha = e.opacity ?? 1;
    ctx.globalCompositeOperation = BLEND[e.blend ?? "normal"];
    if (e.rot) {
      const cx = e.x + e.w / 2, cy = e.y + heightOf(e) / 2;
      ctx.translate(cx, cy); ctx.rotate((e.rot * Math.PI) / 180); ctx.translate(-cx, -cy);
    }
    if (e.type === "text") drawText(ctx, e);
    else if (e.type === "shape") drawShape(ctx, e);
    else {
      const a = job.assets[e.asset];
      const pm = a ? pixmapFor(e, a, px, !!job.detail) : null;
      if (a && pm) drawImageEl(ctx, e, a, pm, trim, bleed);
      else missing++;
    }
    ctx.restore();
  }
  ctx.restore();
  return missing;
}

export async function renderToCanvas(canvas: HTMLCanvasElement, job: Job): Promise<void> {
  const w = Math.round(job.region.w * job.px), h = Math.round(job.region.h * job.px);
  if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
  await prepare(job);
  const ctx = canvas.getContext("2d")!;
  ctx.clearRect(0, 0, w, h);
  draw(ctx, job);
}
