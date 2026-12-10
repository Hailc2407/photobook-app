import { memo, useEffect, useRef } from "react";
import type { Asset, Book, Sheet } from "../data/types";
import { PAGE_H, PAGE_W } from "../data/types";
import { renderToCanvas } from "../design/render";

export type View = number | "cover-front" | "cover-back";

export function sheetFor(book: Book, v: View): { sheet: Sheet; w: number } {
  if (v === "cover-front") return { sheet: book.cover.front, w: PAGE_W };
  if (v === "cover-back") return { sheet: book.cover.back, w: PAGE_W };
  return { sheet: book.spreads[v], w: 2 * PAGE_W };
}

/** A sheet drawn by the Design Engine at a CSS width. Used for thumbnails, the editor stage, zoom and the no-WebGL reader. */
export const SheetCanvas = memo(function SheetCanvas({ sheet, regionW, assets, width, dpr = Math.min(2, window.devicePixelRatio || 1), className, onDrawn }: {
  sheet: Sheet; regionW: number; assets: Record<string, Asset>; width: number; dpr?: number; className?: string; onDrawn?: () => void;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const token = useRef(0);
  useEffect(() => {
    const my = ++token.current;
    const tmp = document.createElement("canvas");
    void renderToCanvas(tmp, { sheet, region: { x: 0, y: 0, w: regionW, h: PAGE_H }, px: (width * dpr) / regionW, assets }).then(() => {
      const t = ref.current;
      if (my !== token.current || !t) return;
      if (t.width !== tmp.width || t.height !== tmp.height) { t.width = tmp.width; t.height = tmp.height; }
      t.getContext("2d")!.drawImage(tmp, 0, 0);
      onDrawn?.();
    });
  }, [sheet, regionW, assets, width, dpr]);
  return <canvas ref={ref} className={className} style={{ width, height: (width * PAGE_H) / regionW }} />;
});

export function SpreadCanvas({ book, assets, view, width, dpr, className, onDrawn }: {
  book: Book; assets: Record<string, Asset>; view: View; width: number; dpr?: number; className?: string; onDrawn?: () => void;
}) {
  const { sheet, w } = sheetFor(book, view);
  return <SheetCanvas sheet={sheet} regionW={w} assets={assets} width={width} dpr={dpr} className={className} onDrawn={onDrawn} />;
}
