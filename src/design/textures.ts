/**
 * Asset Manager for the 3D reader: turns design data into page textures on demand.
 *
 * Every face of the book is drawn by the same renderer the editor uses. Resolution follows attention:
 *   high  → the two faces being read       (as wide as the page is on screen, see below)
 *   near  → the spreads either side        (what a page turn reveals; never blurrier than the page you were reading)
 *   mid   → two turns away
 *   low   → everything else                (256–384 px, built from thumbnails, always present)
 * So a 50-page book with 100 MB of photographs never needs more than a handful of full-size textures on the GPU,
 * and editing one page only re-renders that page's faces.
 *
 * Sharpness: the GPU samples a texture through a mip pyramid. If the texture is 2–3× wider than the page appears on screen
 * it blends two mip levels and the picture ends up softer than the screen could show; if it is narrower it is magnified and
 * soft as well. So in "max" mode the high/near tiers are sized to 1.5× the page's real on-screen width (measured on the straight
 * view: that, with a sharper mip bias in the shader, reproduces the original within a few percent), re-measured when the
 * window, camera angle or open/closed state changes. "std" keeps fixed widths (1536 / 1024 / 256) and uses less memory.
 */
import type { Asset, Book, Sheet } from "../data/types";
import type { Rect } from "./render";
import { PAGE_H, PAGE_W } from "../data/types";
import { images } from "./images";
import { renderToCanvas } from "./render";

export type Tier = "low" | "mid" | "near" | "high";
export type Sharpness = "std" | "max";
const RANK: Record<Tier, number> = { low: 0, mid: 1, near: 2, high: 3 };

export interface TextureTarget { setFaceCanvas(face: number, canvas: HTMLCanvasElement): void }

export interface TextureManagerOptions {
  target: TextureTarget;
  getBook: () => Book;
  getAssets: () => Record<string, Asset>;
  /** Fixed pixel widths per tier ("std" mode, and until the page size is known). */
  widths?: Record<Tier, number>;
  /** On-screen width of one page, in canvas pixels, when the reader is at rest. */
  pagePx?: () => number;
  sharpness?: Sharpness;
}

/** A phone, or a machine with little memory: smaller textures by default. */
export const isSmallDevice = () => {
  const mem = (navigator as unknown as { deviceMemory?: number }).deviceMemory ?? 8;
  return Math.min(screen.width, screen.height) < 700 || mem <= 4;
};
const SMALL = isSmallDevice;

export const deviceWidths = (): Record<Tier, number> =>
  SMALL() ? { low: 224, mid: 768, near: 768, high: 1024 } : { low: 256, mid: 1024, near: 1024, high: 1536 };

/** Largest textures "max" mode will build (a 2560 px page texture is ~35 MB of canvas plus its mip chain on the GPU). */
const CAPS = (): Record<Tier, number> => (SMALL() ? { low: 256, mid: 768, near: 1024, high: 1280 } : { low: 384, mid: 1024, near: 1536, high: 2560 });
const OVERSAMPLE = 1.5;

export function faceJob(book: Book, face: number): { sheet: Sheet; region: Rect } {
  const page = { x: 0, y: 0, w: PAGE_W, h: PAGE_H };
  const lastFace = 2 * book.spreads.length + 1;
  if (face === 0) return { sheet: book.cover.front, region: page };
  if (face === lastFace) return { sheet: book.cover.back, region: page };
  const idx = Math.floor((face - 1) / 2);
  const left = (face - 1) % 2 === 0;
  return { sheet: book.spreads[idx], region: { x: left ? 0 : PAGE_W, y: 0, w: PAGE_W, h: PAGE_H } };
}

/** Faces visible in reader state k (0 = front closed … N+1 = back closed). */
export function visibleFaces(k: number, spreadCount: number): number[] {
  if (k <= 0) return [0];
  if (k > spreadCount) return [2 * spreadCount + 1];
  return [2 * k - 1, 2 * k];
}

export class TextureManager {
  private canvases = new Map<number, { canvas: HTMLCanvasElement; tier: Tier; w: number }>();
  private desired = new Map<number, Tier>();
  private dirty = new Set<number>();
  private running = false;
  private dead = false;
  private widths: Record<Tier, number>;
  private faceCount: number;
  private mode: Sharpness;
  private retimer = 0;
  /** Texture pixels per on-screen page pixel in "max" mode (dev aid: tune and call retarget()). */
  oversample = OVERSAMPLE;

  constructor(private o: TextureManagerOptions) {
    this.widths = o.widths ?? deviceWidths();
    this.mode = o.sharpness ?? "std";
    this.faceCount = 2 * o.getBook().spreads.length + 2;
    for (let f = 0; f < this.faceCount; f++) this.desired.set(f, "low");
  }

  /** Pixel width a face of this tier should have right now. */
  widthOf(tier: Tier): number {
    if (this.mode === "std") return this.widths[tier];
    const caps = CAPS();
    const page = this.o.pagePx?.() ?? 0;
    if (!(page > 0)) return Math.min(this.widths[tier], caps[tier]);
    const px = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, Math.round(v / 16) * 16));
    switch (tier) {
      case "high": return px(page * this.oversample, 768, caps.high);
      case "near": return px(page * this.oversample, 768, caps.near);
      case "mid": return px(page * this.oversample * 0.66, 512, caps.mid);
      default: return caps.low;
    }
  }

  setSharpness(mode: Sharpness) {
    if (mode === this.mode) return;
    this.mode = mode;
    this.retarget(0);
  }

  /** The page changed size on screen (window, camera angle, open/closed): rebuild whatever is now the wrong resolution. */
  retarget(delay = 200) {
    clearTimeout(this.retimer);
    this.retimer = window.setTimeout(() => this.pump(), delay);
  }

  /** Reader moved to state k: raise what is near, lower what is far. */
  focus(k: number) {
    const N = this.faceCount / 2 - 1;
    this.desired.forEach((_, f) => this.desired.set(f, "low"));
    for (const dk of [-2, 2]) for (const f of visibleFaces(clampK(k + dk, N), N)) this.raise(f, "mid");
    for (const dk of [-1, 1]) for (const f of visibleFaces(clampK(k + dk, N), N)) this.raise(f, "near");
    for (const f of visibleFaces(k, N)) this.raise(f, "high");
    this.pump();
  }

  private raise(face: number, tier: Tier) {
    if (RANK[tier] > RANK[this.desired.get(face) ?? "low"]) this.desired.set(face, tier);
  }

  /** The design changed: re-render these faces (and only these). */
  invalidate(faces: number[]) {
    faces.forEach((f) => this.dirty.add(f));
    this.pump();
  }
  invalidateSpread(index: number) { this.invalidate([2 * index + 1, 2 * index + 2]); }
  invalidateAll() { for (let f = 0; f < this.faceCount; f++) this.dirty.add(f); this.pump(); }
  invalidateCovers() { this.invalidate([0, this.faceCount - 1]); }

  /** Called once a photo arrives late (e.g. a user upload): everything that shows it should be redrawn. */
  refresh(faces: number[]) { this.invalidate(faces); }

  /** Is the canvas we hold for this face the wrong resolution for its tier? (A few percent off is fine.) */
  private stale(face: number, want: Tier): boolean {
    const have = this.canvases.get(face);
    if (!have) return true;
    if (have.tier !== want) return true;
    const w = this.widthOf(want);
    return Math.abs(have.w - w) / w > 0.12;
  }

  private next(): number | null {
    let best: number | null = null, bestScore = -1;
    for (const [face, want] of this.desired) {
      const have = this.canvases.get(face);
      const need = this.stale(face, want) || this.dirty.has(face);
      if (!need) continue;
      // visible faces first, then nearer tiers; low-res backfill last
      const score = RANK[want] * 100 + (have ? 0 : 10) + (this.dirty.has(face) ? 5 : 0);
      if (score > bestScore) { best = face; bestScore = score; }
    }
    return best;
  }

  private async pump() {
    if (this.running || this.dead) return;
    this.running = true;
    try {
      for (let guard = 0; guard < 400 && !this.dead; guard++) {
        const face = this.next();
        if (face === null) break;
        await this.render(face, this.desired.get(face) ?? "low");
        await new Promise<void>((r) => requestAnimationFrame(() => r()));   // keep the page turn smooth between renders
      }
    } finally {
      this.running = false;
    }
  }

  private async render(face: number, tier: Tier) {
    const book = this.o.getBook();
    if (!book.spreads.length) return;
    const { sheet, region } = faceJob(book, face);
    const have = this.canvases.get(face);
    const target = this.widthOf(tier);
    const reuse = !!have && have.tier === tier && Math.abs(have.w - target) / target <= 0.12;
    const w = reuse ? have!.w : target, px = w / PAGE_W;
    const canvas = reuse ? have!.canvas : document.createElement("canvas");
    this.dirty.delete(face);
    await renderToCanvas(canvas, { sheet, region, px, assets: this.o.getAssets() });
    if (this.dead) return;
    // release the big canvas we are replacing, if any
    if (have && have.canvas !== canvas) { have.canvas.width = have.canvas.height = 0; }
    this.canvases.set(face, { canvas, tier, w });
    this.o.target.setFaceCanvas(face, canvas);
  }

  stats() {
    const per: Record<Tier, number> = { low: 0, mid: 0, near: 0, high: 0 };
    const px: Record<Tier, number> = { low: 0, mid: 0, near: 0, high: 0 };
    this.canvases.forEach((c) => { per[c.tier]++; px[c.tier] = c.canvas.width; });
    return { faces: this.canvases.size, mode: this.mode, ...per, widths: px, images: images.stats() };
  }

  dispose() {
    this.dead = true;
    clearTimeout(this.retimer);
    this.canvases.forEach((c) => { c.canvas.width = c.canvas.height = 0; });
    this.canvases.clear();
  }
}

const clampK = (k: number, N: number) => Math.max(0, Math.min(N + 1, k));
