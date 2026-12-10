import { get as idbGet } from "../store/db";
import { readOriginal } from "../store/originals";
import type { Asset, AssetVariant } from "../data/types";

export type VariantName = "thumb" | "md" | "xl";
/** The three web sizes, or the untouched original file (only the zoom viewer asks for that). */
export type SourceName = VariantName | "orig";
export interface Pixmap { bitmap: ImageBitmap; w: number; h: number }

const VARIANTS: VariantName[] = ["thumb", "md", "xl"];

/** Resolve a variant URL against Vite's base so a built copy works from any folder. */
export const assetUrl = (url: string) =>
  /^(https?:|blob:|data:|idb:)/.test(url) ? url : import.meta.env.BASE_URL + url.replace(/^\//, "");

/** Where the full-resolution file of a photo can be read from: the folder on disk, or the copy kept in this browser. */
export const origUrl = (asset: Asset): string => `idb:${asset.userKey}:orig`;

/** The original is only worth reading when it really has more pixels than the largest web size. */
export function hasBetterOriginal(asset: Asset): boolean {
  if (asset.orient && asset.orient !== 1) return false;               // a sideways file: the web sizes carry the fix, the zoom viewer does not
  if (Math.max(asset.w, asset.h) <= Math.max(asset.variants.xl.w, asset.variants.xl.h) * 1.1) return false;
  const u = origUrl(asset);
  return !images.bad(u);
}

export const sourceUrl = (asset: Asset, name: SourceName): string => (name === "orig" ? origUrl(asset)! : asset.variants[name].url);

/**
 * Pick the smallest variant that still gives ≥1 source pixel per output pixel.
 * `needW` is the width, in source pixels, the visible part of the photo must have.
 * `detail`: the caller is the zoom viewer, which may go past the web sizes and read the original.
 */
export function pickVariant(asset: Asset, needW: number, detail = false): SourceName {
  for (const v of VARIANTS) if (asset.variants[v].w >= needW) return v;
  return detail && needW > asset.variants.xl.w && hasBetterOriginal(asset) ? "orig" : "xl";
}

/**
 * Decoded images are large (a 2800 px photo is ~30 MB of bitmap), so keep a byte budget,
 * evict least-recently-used bitmaps and close() them to hand memory back immediately.
 */
export class ImageCache {
  private cache = new Map<string, Pixmap & { last: number }>();
  private pending = new Map<string, Promise<Pixmap | null>>();
  private listeners = new Set<() => void>();
  private failed = new Set<string>();
  private bytes = 0;
  private tick = 0;
  constructor(private budget = 420 * 1024 * 1024) {}

  onLoad(fn: () => void) { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; }

  /** This URL could not be read or decoded (e.g. a HEIC original in a browser without HEIC): do not keep asking. */
  bad(url: string) { return this.failed.has(url); }

  peek(url: string): Pixmap | null {
    const hit = this.cache.get(url);
    if (!hit) return null;
    hit.last = ++this.tick;
    return hit;
  }

  async load(url: string): Promise<Pixmap | null> {
    const hit = this.peek(url);
    if (hit) return hit;
    let p = this.pending.get(url);
    if (!p) {
      p = this.fetchBitmap(url).then((bm) => {
        this.pending.delete(url);
        if (!bm) { if (url.endsWith(":orig")) this.failed.add(url); return null; }   // web sizes are retried; originals are optional extras
        const px = { bitmap: bm, w: bm.width, h: bm.height };
        this.cache.set(url, { ...px, last: ++this.tick });
        this.bytes += bm.width * bm.height * 4;
        this.evict(url);
        this.listeners.forEach((f) => f());
        return px;
      });
      this.pending.set(url, p);
    }
    return p;
  }

  private async fetchBitmap(url: string): Promise<ImageBitmap | null> {
    try {
      let blob: Blob | undefined;
      if (url.endsWith(":orig")) blob = (await readOriginal(url.slice(4, -5)))?.blob;
      else if (url.startsWith("idb:")) blob = await idbGet<Blob>(url);
      else blob = await (await fetch(assetUrl(url))).blob();
      if (!blob) return null;
      return await createImageBitmap(blob, { colorSpaceConversion: "default" });
    } catch {
      return null;
    }
  }

  private evict(keep: string) {
    if (this.bytes <= this.budget) return;
    const order = [...this.cache.entries()].sort((a, b) => a[1].last - b[1].last);
    for (const [url, px] of order) {
      if (this.bytes <= this.budget * 0.8) break;
      if (url === keep) continue;
      px.bitmap.close();
      this.bytes -= px.w * px.h * 4;
      this.cache.delete(url);
    }
  }

  /** Forget a picture (its file changed). */
  drop(url: string) { const h = this.cache.get(url); if (h) { this.bytes -= h.w * h.h * 4; this.cache.delete(url); } }
  /** A photo on disk became readable again: ask once more. */
  forgive() { this.failed.clear(); }

  stats() { return { images: this.cache.size, mb: Math.round(this.bytes / 1048576) }; }
}

export const variantOf = (asset: Asset, name: VariantName): AssetVariant => asset.variants[name];
export const images = new ImageCache();
