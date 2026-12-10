import type { Book } from "./types";

/**
 * Is this a photobook document we can open? The page count is not fixed: a book is a front endpaper + pairs of pages +
 * a back endpaper, so N pages make N/2 + 1 spreads. (A sheet has two faces, which is why pages come in twos.)
 */
export function isBookDoc(x: unknown): x is Book {
  const b = x as Partial<Book> | null;
  return !!b && b.schema === "photobook/1" && Array.isArray(b.spreads) && b.spreads.length >= 2
    && b.pageCount === (b.spreads.length - 1) * 2
    && b.spreads[0].left === "endpaper" && b.spreads[b.spreads.length - 1].right === "endpaper"
    && !!b.page && b.page.w === 1200 && b.page.h > 0 && Array.isArray(b.themes) && b.themes.length > 0 && !!b.cover?.front && !!b.cover?.back;
}
