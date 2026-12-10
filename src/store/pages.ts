/**
 * Adding and removing pages.
 *
 * A sheet of paper has two faces, so pages always come in pairs — one spread (left + right) at a time. The first
 * spread holds the front endpaper (page 1 on its right) and the last one the back endpaper, so those two cannot be
 * removed. After every change the pages are renumbered 1…N, chapter page ranges follow, and a chapter whose last spread is
 * gone disappears.
 */
import type { Asset, Book, Element, ImageEl, PageRef, Spread, Theme } from "../data/types";

const uid = (p: string) => `${p}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;

/** Renumber pages, fix the endpapers, recompute each theme's page range. Spreads that did not change keep their identity. */
export function normalize(book: Book): Book {
  const n = book.spreads.length;
  const spreads = book.spreads.map((s, i) => {
    const left: PageRef = i === 0 ? "endpaper" : 2 * i;
    const right: PageRef = i === n - 1 ? "endpaper" : 2 * i + 1;
    return s.left === left && s.right === right ? s : { ...s, left, right };
  });
  const themes = book.themes.filter((t) => spreads.some((s) => s.themeId === t.id)).map((old, k): Theme => {
    const t = old.index === k + 1 ? old : { ...old, index: k + 1 };
    const pages = spreads.filter((s) => s.themeId === t.id).flatMap((s) => [s.left, s.right]).filter((p): p is number => typeof p === "number");
    if (!pages.length) return t;
    const range: [number, number] = [Math.min(...pages), Math.max(...pages)];
    return range[0] === t.pages[0] && range[1] === t.pages[1] ? t : { ...t, pages: range };
  });
  return { ...book, spreads, themes, pageCount: (n - 1) * 2 };
}

export type Refusal = string | null;

/** New pages go between two spreads, so not after the last one (it carries the back endpaper). */
export function whyNotInsert(book: Book, after: number): Refusal {
  if (after < 0 || after > book.spreads.length - 2) return "Không thêm được sau trang cuối: nó nằm cạnh bìa lót sau.";
  return null;
}

export function whyNotRemove(book: Book, index: number): Refusal {
  const n = book.spreads.length;
  if (index <= 0) return "Trang 1 nằm cạnh bìa lót trước nên không xoá được (bạn vẫn sửa nội dung được).";
  if (index >= n - 1) return "Trang cuối nằm cạnh bìa lót sau nên không xoá được (bạn vẫn sửa nội dung được).";
  return null;
}

export function blankSpread(book: Book, themeId: Spread["themeId"]): Spread {
  const theme = book.themes.find((t) => t.id === themeId);
  return { id: uid("s"), themeId, left: 0, right: 0, role: "quiet", bg: theme?.paper ?? book.style.paper, elements: [] };
}

/** A copy of a spread with fresh ids, so both can be edited independently. */
export function copySpread(s: Spread): Spread {
  const elements = (structuredClone(s.elements) as Element[]).map((e) => ({ ...e, id: uid(e.type[0]) }));
  return { ...structuredClone(s), id: uid("s"), elements };
}

export function insertSpreadAfter(book: Book, after: number, spread: Spread): Book {
  const spreads = [...book.spreads];
  spreads.splice(after + 1, 0, spread);
  return normalize({ ...book, spreads });
}

export function removeSpreadAt(book: Book, index: number): Book {
  return normalize({ ...book, spreads: book.spreads.filter((_, i) => i !== index) });
}

/** Photographs that would no longer appear anywhere in the book if this spread were removed. */
export function orphansIfRemoved(book: Book, index: number, assets: Record<string, Asset>): string[] {
  const used = (s: { elements: Element[] }) => new Set(s.elements.filter((e): e is ImageEl => e.type === "image").map((e) => e.asset));
  const elsewhere = new Set<string>();
  [book.cover.front, book.cover.back, ...book.spreads.filter((_, i) => i !== index)].forEach((s) => used(s).forEach((a) => elsewhere.add(a)));
  return [...used(book.spreads[index])].filter((a) => !elsewhere.has(a)).map((a) => assets[a]?.name ?? a);
}

/** Swap a spread with its neighbour. The first and last spreads (beside the covers) stay where they are. */
export function moveSpread(book: Book, index: number, dir: -1 | 1): Book | null {
  const to = index + dir;
  if (index <= 0 || index >= book.spreads.length - 1 || to <= 0 || to >= book.spreads.length - 1) return null;
  const spreads = [...book.spreads];
  const [a, b] = [spreads[index], spreads[to]];
  if (a.themeId !== b.themeId) spreads[index] = { ...a, themeId: b.themeId };          // into the next chapter: only the chapter changes
  else { spreads[index] = b; spreads[to] = a; }
  return normalize({ ...book, spreads });
}

/** Put spread `from` so that it ends up at position `to`, in the chapter of the pages it lands behind. The two beside the covers stay put. */
export function moveSpreadTo(book: Book, from: number, to: number): Book | null {
  const n = book.spreads.length;
  if (from <= 0 || from >= n - 1) return null;
  to = Math.min(n - 2, Math.max(1, to));
  if (to === from) return null;
  const spreads = [...book.spreads], [s] = spreads.splice(from, 1);
  spreads.splice(to, 0, { ...s, themeId: spreads[to - 1].themeId });
  return normalize({ ...book, spreads });
}

/** Start a new chapter at this spread: it and the rest of its chapter move to the new one. */
export function splitChapter(book: Book, index: number, title: string): Book {
  const id = uid("c"), from = book.spreads[index].themeId, at = book.themes.findIndex((t) => t.id === from);
  const spreads = book.spreads.map((s, i) => (i >= index && s.themeId === from ? { ...s, themeId: id } : s));
  const themes = [...book.themes];
  themes.splice(at + 1, 0, { ...themes[at], id, title, kicker: "" });
  return normalize({ ...book, spreads, themes });
}
/** Join a chapter to the one before it. */
export function mergeChapter(book: Book, themeId: string): Book {
  const at = book.themes.findIndex((t) => t.id === themeId);
  if (at <= 0) return book;
  return normalize({ ...book, spreads: book.spreads.map((s) => (s.themeId === themeId ? { ...s, themeId: book.themes[at - 1].id } : s)) });
}
/** Change the page proportions: what is on the pages stretches with them, photos keep their own proportions (only the crop changes). */
export function reshape(book: Book, h: number, trimMm: [number, number]): Book {
  const k = h / book.page.h;
  const el = (e: Element): Element => (e.type === "text" ? { ...e, y: Math.round(e.y * k) } : { ...e, y: Math.round(e.y * k), h: Math.round(e.h * k) });
  const sheet = <T extends { elements: Element[] }>(s: T): T => ({ ...s, elements: s.elements.map(el) });
  return { ...book, page: { ...book.page, h }, print: { ...book.print, trimMm }, spreads: book.spreads.map(sheet), cover: { front: sheet(book.cover.front), back: sheet(book.cover.back) } };
}
