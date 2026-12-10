/**
 * Print readiness. The design lives in resolution-independent units, so the same book data can be proofed
 * on screen today and rendered for a press later. Nothing here fixes a paper size: the owner picks the trim
 * (or the printer dictates it) and every figure follows.
 *
 * What exists now:  geometry of trim / bleed / safe area / spine, a resolution preflight, the render job for a
 *                   print master (bleed included), and a plan that lists the original files each page needs.
 * The PDF writer is in print/pdf/.
 */
import type { Asset, Book, ImageEl, Sheet } from "../data/types";
import { PAGE_H, PAGE_W } from "../data/types";
import { ppiOf } from "../design/critic";
import type { Job } from "../design/render";

export interface TrimPreset { id: string; label: string; mm: [number, number] }
const SIZES: [number, number][] = [
  [150, 200], [180, 240], [210, 280], [240, 320], [300, 400],                      // 3:4
  [148, 210], [210, 297], [297, 420],                                             // A5, A4, A3
  [150, 210], [130, 180], [200, 300],                                             // 5:7, 2:3
  [150, 150], [200, 200], [250, 250], [300, 300],                                 // square
  [200, 150], [240, 180], [280, 210], [320, 240], [297, 210], [420, 297],         // landscape
];
/** Paper sizes with the same proportions as this book's pages, so every page prints exactly as designed. */
export function trimsFor(book: Book): TrimPreset[] {
  const r = book.page.w / book.page.h;
  return SIZES.filter(([w, h]) => Math.abs(w / h - r) < 0.012).map(([w, h]) => ({ id: `${w}x${h}`, label: `${w / 10} × ${h / 10} cm`, mm: [w, h] }));
}
/** The size to assume until one is chosen. */
export const defaultTrim = (book: Book): [number, number] => book.print.trimMm ?? [210, Math.round((210 * book.page.h) / book.page.w)];

export interface PrintGeometry {
  trimMm: [number, number];
  mmPerUnit: number;
  bleedMm: number;
  safeMm: number;
  gutterSafeMm: number;
  /** One page, trimmed, and with bleed — in pixels at the book's dpi. */
  pagePx: { trim: [number, number]; bleed: [number, number] };
  spreadPx: { trim: [number, number]; bleed: [number, number] };
  /** Design units of bleed: how far edge-touching images must be extended. */
  bleedUnits: number;
  /** Outside cover laid flat: back + spine + front, with the wrap (turn-in) on every side. */
  cover: { widthMm: number; heightMm: number; spineMm: number; wrapMm: number };
  spineEstimated: boolean;
}

const px = (mm: number, dpi: number) => Math.round((mm / 25.4) * dpi);

/** Rough spine width: stack of leaves + hinge allowance. A starting point — the printer confirms it. */
export function estimateSpineMm(pages: number, gsm = 170): number {
  const leaves = pages / 2;
  return +(leaves * (gsm / 1000) * 1.05 + 6).toFixed(1);
}

export function printGeometry(book: Book, trim: [number, number] = defaultTrim(book)): PrintGeometry {
  const { bleedMm, safeMm, gutterSafeMm, dpi } = book.print;
  const mmPerUnit = trim[0] / PAGE_W;
  const spine = book.print.spineMm ?? estimateSpineMm(book.pageCount);
  const wrap = 15;
  return {
    trimMm: trim, mmPerUnit, bleedMm, safeMm, gutterSafeMm,
    pagePx: { trim: [px(trim[0], dpi), px(trim[1], dpi)], bleed: [px(trim[0] + bleedMm, dpi), px(trim[1] + 2 * bleedMm, dpi)] },
    spreadPx: { trim: [px(2 * trim[0], dpi), px(trim[1], dpi)], bleed: [px(2 * trim[0] + 2 * bleedMm, dpi), px(trim[1] + 2 * bleedMm, dpi)] },
    bleedUnits: bleedMm / mmPerUnit,
    cover: { widthMm: 2 * trim[0] + spine + 2 * wrap, heightMm: trim[1] + 2 * wrap, spineMm: spine, wrapMm: wrap },
    spineEstimated: book.print.spineMm == null,
  };
}

export interface PreflightRow { where: string; asset: string; ppi: number; level: "ok" | "low" | "poor" }

/** Effective resolution of every placed photograph at the chosen trim. */
export function preflight(book: Book, assets: Record<string, Asset>, trim: [number, number] = defaultTrim(book)): { rows: PreflightRow[]; minPpi: number; poor: number; low: number } {
  const rows: PreflightRow[] = [];
  const sheets: [string, Sheet][] = [["Bìa trước", book.cover.front], ...book.spreads.map((s, i): [string, Sheet] => [`Spread ${i} (tr. ${s.left === "endpaper" ? "lót" : s.left}–${s.right === "endpaper" ? "lót" : s.right})`, s]), ["Bìa sau", book.cover.back]];
  for (const [where, sheet] of sheets) for (const e of sheet.elements) {
    if (e.type !== "image") continue;
    const a = assets[(e as ImageEl).asset];
    if (!a) continue;
    const ppi = ppiOf(e as ImageEl, a, trim[0]);
    rows.push({ where, asset: a.name, ppi: Math.round(ppi), level: ppi >= 220 ? "ok" : ppi >= 150 ? "low" : "poor" });
  }
  const bad = rows.filter((r) => r.level !== "ok");
  return { rows: bad.sort((a, b) => a.ppi - b.ppi), minPpi: Math.min(...rows.map((r) => r.ppi)), poor: rows.filter((r) => r.level === "poor").length, low: rows.filter((r) => r.level === "low").length };
}

/**
 * The render job for one page (or spread) of a print master: region grown by the bleed, px chosen from the dpi,
 * edge-touching photos extended into the bleed. Feed it to renderToCanvas with *original-resolution* images.
 */
export function printJob(book: Book, assets: Record<string, Asset>, sheet: Sheet, region: { x: number; y: number; w: number; h: number }, geo = printGeometry(book)): Job {
  const b = geo.bleedUnits;
  const grown = { x: region.x - b, y: region.y - b, w: region.w + 2 * b, h: region.h + 2 * b };
  return { sheet, region: grown, trim: region, bleed: b, assets, px: (geo.pagePx.trim[0] / PAGE_W) };
}

/** Which original files a press run needs, per page. Written to JSON for the print-master script. */
export function printPlan(book: Book, assets: Record<string, Asset>) {
  const geo = printGeometry(book);
  const pages = [
    { face: "cover-front", sheet: book.cover.front },
    ...book.spreads.flatMap((s, i) => [
      { face: `page-${s.left === "endpaper" ? "endpaper-front" : s.left}`, sheet: s, spread: i, side: "left" as const },
      { face: `page-${s.right === "endpaper" ? "endpaper-back" : s.right}`, sheet: s, spread: i, side: "right" as const },
    ]),
    { face: "cover-back", sheet: book.cover.back },
  ];
  return {
    schema: "photobook-print-plan/1", book: book.id, geometry: geo, dpi: book.print.dpi, colorProfile: book.print.colorProfile,
    pages: pages.map((p) => ({
      face: p.face,
      sources: [...new Set(p.sheet.elements.filter((e) => e.type === "image").map((e) => assets[(e as ImageEl).asset]?.source).filter(Boolean))],
    })),
    note: "Print from the original photo files, at full resolution.",
    pageSizeUnits: { w: PAGE_W, h: PAGE_H },
  };
}
