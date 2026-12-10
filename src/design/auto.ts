/**
 * Automatic layout. Photos on a page are tiled by trying every way to cut the page into side-by-side / stacked blocks and
 * keeping the one that crops the photos least, so a page of mixed portrait and landscape pictures comes out full without
 * cutting much off any of them. Everything it makes is ordinary page content the user can then change.
 */
import type { Asset, Book, Element, ImageEl, ShapeEl, Sheet, Spread, TextEl, Theme } from "../data/types";
import { PAGE_H, PAGE_W, setPageHeight } from "../data/types";
import { tokensOf, type StylePreset } from "./styles";
import { nearWeight } from "./fonts";
import { normalize, reshape } from "../store/pages";

export interface Box { x: number; y: number; w: number; h: number }
let seq = 0;
const uid = (p: string) => `${p}${Date.now().toString(36)}${(++seq).toString(36)}`;

/* ───────────── tiling ───────────── */

type Tree = { ar: number; i: number } | { ar: number; dir: "h" | "v"; a: Tree; b: Tree };
function trees(ars: number[], from: number, to: number): Tree[] {
  if (to - from === 1) return [{ ar: ars[from], i: from }];
  const out: Tree[] = [];
  for (let m = from + 1; m < to; m++) for (const a of trees(ars, from, m)) for (const b of trees(ars, m, to)) {
    out.push({ ar: a.ar + b.ar, dir: "h", a, b });
    out.push({ ar: 1 / (1 / a.ar + 1 / b.ar), dir: "v", a, b });
  }
  return out;
}
function place(t: Tree, r: Box, gap: number, out: Box[]) {
  if ("i" in t) { out[t.i] = r; return; }
  if (t.dir === "h") {
    const w = (r.w - gap) * (t.a.ar / (t.a.ar + t.b.ar));
    place(t.a, { ...r, w }, gap, out); place(t.b, { ...r, x: r.x + w + gap, w: r.w - gap - w }, gap, out);
  } else {
    const ia = 1 / t.a.ar, ib = 1 / t.b.ar, h = (r.h - gap) * (ia / (ia + ib));
    place(t.a, { ...r, h }, gap, out); place(t.b, { ...r, y: r.y + h + gap, h: r.h - gap - h }, gap, out);
  }
}
export interface Tiling { boxes: Box[]; loss: number; sig: string }
const sigOf = (t: Tree): string => ("i" in t ? "." : `(${sigOf(t.a)}${t.dir}${sigOf(t.b)})`);

/** The best ways to fill `r` with photos of these proportions, best first. */
export function tilings(ars: number[], r: Box, gap = 0, keep = 4): Tiling[] {
  if (!ars.length) return [];
  if (ars.length > 5) {                                             // too many to try every cut: halve the box
    const m = Math.ceil(ars.length / 2), wide = r.w >= r.h;
    const A = wide ? { ...r, w: (r.w - gap) / 2 } : { ...r, h: (r.h - gap) / 2 };
    const B = wide ? { ...r, x: r.x + (r.w + gap) / 2, w: (r.w - gap) / 2 } : { ...r, y: r.y + (r.h + gap) / 2, h: (r.h - gap) / 2 };
    const a = tilings(ars.slice(0, m), A, gap, 1)[0], b = tilings(ars.slice(m), B, gap, 1)[0];
    return [{ boxes: [...a.boxes, ...b.boxes], loss: Math.max(a.loss, b.loss), sig: `${a.sig}|${b.sig}` }];
  }
  return trees(ars, 0, ars.length).map((t) => {
    const boxes: Box[] = [];
    place(t, r, gap, boxes);
    let worst = 0, tiny = 0;
    boxes.forEach((b, i) => {
      const ar = b.w / b.h;
      worst = Math.max(worst, 1 - Math.min(ar / ars[i], ars[i] / ar));
      const share = (b.w * b.h) / (r.w * r.h);
      tiny = Math.max(tiny, Math.max(0, 0.55 / ars.length - share) * ars.length);
    });
    return { boxes, sig: sigOf(t), loss: worst + tiny * 0.5 };
  }).sort((a, b) => a.loss - b.loss).slice(0, keep);
}

/* ───────────── pieces ───────────── */

const ar = (a: Asset | undefined) => (a ? a.w / a.h : 1);
export const pageBox = (side: 0 | 1, m = 0): Box => ({ x: side * PAGE_W + m, y: m, w: PAGE_W - 2 * m, h: PAGE_H - 2 * m });
const spreadBox = (m = 0): Box => ({ x: m, y: m, w: 2 * PAGE_W - 2 * m, h: PAGE_H - 2 * m });

const img = (a: Asset, b: Box, o: Partial<ImageEl> = {}): ImageEl => ({
  type: "image", id: uid("i"), asset: a.id, x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.x + b.w) - Math.round(b.x), h: Math.round(b.y + b.h) - Math.round(b.y),
  z: 10, crop: { fx: a.focus.x, fy: a.focus.y, zoom: 1 }, label: a.name, ...o,
});
const text = (s: StylePreset, str: string, x: number, y: number, w: number, o: Partial<TextEl> = {}): TextEl => {
  const font = o.font ?? s.display, size = o.size ?? 90;
  return { type: "text", id: uid("t"), text: str, x, y, w, h: size * 1.3, z: 20, font, size, weight: nearWeight(font, o.weight ?? s.weight), color: s.ink, align: "center", leading: 1.12, label: str.slice(0, 24), ...o };
};
const rect = (x: number, y: number, w: number, h: number, o: Partial<ShapeEl>): ShapeEl => ({ type: "shape", id: uid("s"), shape: "rect", x, y, w, h, z: 8, label: "Hình", ...o });

/** A size at which a title fits on one or two lines. */
const fitSize = (str: string, max: number, w = PAGE_W - 240) => Math.round(Math.max(44, Math.min(max, (w * 1.75) / Math.max(6, str.length) * (str.length > 16 ? 1.5 : 1))));

/** Put photos on the two pages of a spread. `avoid`: structures used on the spreads just before. */
export function layOut(photos: Asset[], look: "bleed" | "gap" | "margin", avoid: string[] = []): { elements: ImageEl[]; sig: string; loss: number } {
  const n = photos.length, m = look === "margin" ? 90 : look === "gap" ? 22 : 0, gap = look === "margin" ? 28 : look === "gap" ? 22 : 0;
  const A = photos.map(ar);
  type Cand = { boxes: Box[]; loss: number; sig: string };
  const cands: Cand[] = [];
  for (let l = 1; l < n; l++) {
    if (Math.max(l, n - l) > 5 && n <= 8) continue;
    const Ls = tilings(A.slice(0, l), pageBox(0, m), gap, 2), Rs = tilings(A.slice(l), pageBox(1, m), gap, 2);
    for (const L of Ls) for (const R of Rs) cands.push({ boxes: [...L.boxes, ...R.boxes], loss: Math.max(L.loss, R.loss) + Math.abs(2 * l - n) * 0.035, sig: `${L.sig}/${R.sig}` });
  }
  if (n === 1) {
    if (A[0] > (PAGE_W / PAGE_H) * 1.35) tilings(A, spreadBox(m), gap).forEach((t) => cands.push({ ...t, sig: "S" }));
    else cands.push({ boxes: tilings(A, pageBox(1, m), gap)[0].boxes, loss: 0.1, sig: "R" });
  } else if (n >= 3 && n <= 5 && look !== "margin") tilings(A, spreadBox(m), gap, 2).forEach((t) => {
    // across the fold: only when no picture has its middle in the gutter
    if (t.boxes.every((b) => b.x >= PAGE_W - 1 || b.x + b.w <= PAGE_W + 1 || Math.abs(b.x + b.w / 2 - PAGE_W) > PAGE_W * 0.2)) cands.push({ ...t, loss: t.loss + 0.12, sig: `S${t.sig}` });
  });
  cands.forEach((c) => { const k = avoid.lastIndexOf(c.sig); if (k >= 0) c.loss += 0.12 + 0.06 * (k / Math.max(1, avoid.length)); });
  cands.sort((a, b) => a.loss - b.loss);
  const best = cands[0];
  return { elements: best.boxes.map((b, i) => img(photos[i], b)), sig: best.sig, loss: best.loss };
}

/* ───────────── covers, openers ───────────── */

export type CoverKind = "photo" | "arch" | "plain";
export function coverFront(s: StylePreset, title: string, subtitle: string, a: Asset | undefined, kind: CoverKind): Sheet {
  const size = fitSize(title, 150);
  if (a && kind === "photo") return {
    bg: s.end,
    elements: [
      img(a, pageBox(0), { label: "Ảnh bìa" }),
      rect(0, PAGE_H * 0.45, PAGE_W, PAGE_H * 0.55, { grad: { from: "rgba(8,10,16,.72)", to: "rgba(8,10,16,0)", dir: "up" }, z: 12, label: "Lớp tối nhẹ" }),
      text(s, title, 90, PAGE_H - 150 - size * 2.3, PAGE_W - 180, { size, color: "#FFFFFF", align: "left", label: "Tên sách" }),
      ...(subtitle ? [text(s, subtitle, 94, PAGE_H - 128, PAGE_W - 180, { font: s.sans, size: 30, weight: 500, color: "#FFFFFF", align: "left" })] : []),
    ],
  };
  if (a && kind === "arch") {
    const h = PAGE_H * 0.58, w = Math.min(PAGE_W * 0.66, h * 0.82);
    return {
      bg: s.paper,
      elements: [
        img(a, { x: (PAGE_W - w) / 2, y: PAGE_H * 0.1, w, h }, { mask: { kind: "arch" }, label: "Ảnh bìa" }),
        text(s, title, 90, PAGE_H * 0.74, PAGE_W - 180, { size: Math.min(size, 110), label: "Tên sách" }),
        ...(subtitle ? [text(s, subtitle, 90, PAGE_H * 0.91, PAGE_W - 180, { font: s.sans, size: 28, weight: 500, color: s.accent })] : []),
      ],
    };
  }
  return {
    bg: s.paper,
    elements: [
      text(s, title, 110, PAGE_H * 0.4, PAGE_W - 220, { size, label: "Tên sách" }),
      rect(PAGE_W / 2 - 60, PAGE_H * 0.36, 120, 6, { fill: s.accent }),
      ...(subtitle ? [text(s, subtitle, 110, PAGE_H * 0.4 + size * 2.6, PAGE_W - 220, { font: s.sans, size: 30, weight: 500, color: s.accent })] : []),
    ],
  };
}

/** Ways to rearrange the photos already on a spread (the "Gợi ý" tab). */
export function suggestions(photos: Asset[]): { id: string; name: string; elements: ImageEl[] }[] {
  const n = photos.length;
  if (!n) return [];
  const out: { id: string; name: string; elements: ImageEl[] }[] = [];
  const seen = new Set<string>();
  const add = (id: string, name: string, elements: ImageEl[]) => {
    const key = elements.map((e) => [e.x, e.y, e.w, e.h, e.mask?.kind ?? ""].map(String).join()).join(";");
    if (!seen.has(key)) { seen.add(key); out.push({ id, name, elements }); }
  };
  const used: string[] = [];
  for (const [look, name] of [["bleed", "Tràn trang"], ["gap", "Khe mảnh"], ["margin", "Có lề"]] as const) {
    const l = layOut(photos, look, used); used.push(l.sig);
    add(look, name, l.elements);
    const l2 = layOut(photos, look, [...used, l.sig]);
    add(`${look}2`, `${name} 2`, l2.elements);
  }
  const heroL = (side: 0 | 1) => [img(photos[0], pageBox(side)), ...(n > 1 ? tilings(photos.slice(1).map(ar), pageBox(side ? 0 : 1), 0, 1)[0].boxes.map((b, i) => img(photos[i + 1], b)) : [])];
  add("heroL", "Ảnh chính bên trái", heroL(0));
  add("heroR", "Ảnh chính bên phải", heroL(1));
  if (n <= 6) {
    const d = Math.min(n > 4 ? 250 : 330, PAGE_H * 0.3);
    add("circles", "Ảnh lớn và khung tròn", [img(photos[0], spreadBox()), ...photos.slice(1).map((a, i) => img(a, { x: 80 + i * (d + 36), y: PAGE_H - 80 - d, w: d, h: d }, { mask: { kind: "ellipse" }, z: 12, border: { color: "#FFFFFF", w: 8 } }))]);
    const h = PAGE_H * 0.72, w = Math.min(900, h * 0.78), rest = photos.slice(1);
    add("arch", "Khung vòm", [img(photos[0], { x: PAGE_W + (PAGE_W - w) / 2, y: (PAGE_H - h) / 2, w, h }, { mask: { kind: "arch" } }), ...(rest.length ? tilings(rest.map(ar), pageBox(0, 110), 28, 1)[0].boxes.map((b, i) => img(rest[i], b)) : [])]);
  }
  if (n >= 3 && n <= 7) add("strips", "Dải đứng", photos.map((a, i) => img(a, { x: (i * 2 * PAGE_W) / n, y: 0, w: (2 * PAGE_W) / n, h: PAGE_H })));
  if (n >= 2 && n <= 6) {
    // loose prints: one row for two or three, two rows beyond that, each print as big as its cell allows
    const rows = n <= 3 ? 1 : 2, cols = Math.ceil(n / rows), cw = (2 * PAGE_W - 160) / cols, ch = (PAGE_H - 160) / rows;
    add("scatter", "Ảnh rải tự do", photos.map((a, i) => {
      const r = ar(a), row = Math.floor(i / cols), inRow = row === rows - 1 ? n - cols * (rows - 1) : cols;
      const bw = Math.min(cw * 0.92, ch * 0.94 * r), bh = bw / r;
      const x = 80 + (2 * PAGE_W - 160 - cw * inRow) / 2 + (i % cols) * cw + (cw - bw) / 2, y = 80 + row * ch + (ch - bh) * (i % 2 ? 0.75 : 0.25);
      return img(a, { x, y, w: bw, h: bh }, { rot: [-4, 3, -2, 5, -3, 2][i % 6], border: { color: "#FFFFFF", w: 16 }, shadow: { blur: 40, dx: 0, dy: 14, color: "rgba(10,10,14,.35)" }, z: 10 + i });
    }));
  }
  return out;
}

/** Put these photos on a spread next to what is there already: all its photos are laid out afresh, words and shapes stay on top. */
export function fillSpread(s: Spread, add: Asset[], assets: Record<string, Asset>): Spread {
  const old = s.elements.filter((e): e is ImageEl => e.type === "image" && !!assets[e.asset]), rest = s.elements.filter((e) => e.type !== "image");
  const all = [...old.map((e) => assets[e.asset]), ...add];
  const boxes = layOut(all, "bleed").elements;
  const lift = Math.max(0, 11 - Math.min(Infinity, ...rest.map((e) => e.z)));
  return { ...s, elements: [...boxes.map((b, i) => (i < old.length ? { ...b, id: old[i].id, adjust: old[i].adjust, flipX: old[i].flipX } : b)), ...rest.map((e) => ({ ...e, z: e.z + lift }))] };
}

/** New pages after spread `after` (never past the last one) holding these photos, about four to a spread. Returns the book and where the new pages start. */
export function addPagesWith(book: Book, photos: Asset[], after: number): { book: Book; at: number; count: number } {
  const at = Math.min(Math.max(after, 0), book.spreads.length - 2) + 1, themeId = book.spreads[at - 1].themeId, theme = book.themes.find((t) => t.id === themeId);
  const n = Math.ceil(photos.length / 4.5), avoid: string[] = [], made: Spread[] = [];
  for (let k = 0, i = 0; k < n; k++) {
    const take = Math.round(((k + 1) * photos.length) / n) - i, l = layOut(photos.slice(i, i + take), "bleed", avoid);
    i += take; avoid.push(l.sig);
    made.push({ id: uid("p"), themeId, left: 0, right: 0, role: "collage", bg: theme?.paper ?? book.style.paper, elements: l.elements });
  }
  const spreads = [...book.spreads];
  spreads.splice(at, 0, ...made);
  return { book: normalize({ ...book, spreads }), at, count: made.length };
}

/** Change the page proportions. Spreads that are only photos filling both pages are tiled anew for the new shape, so none of
 *  them ends up as a thin slice; everything else keeps its place and stretches with the page. */
export function reformat(book: Book, assets: Record<string, Asset>, h: number, trimMm: [number, number]): Book {
  const full = 2 * PAGE_W * book.page.h, next = reshape(book, h, trimMm);
  const before = PAGE_H;
  setPageHeight(h);
  try {
    const spreads = next.spreads.map((s, i) => {
      const els = book.spreads[i].elements;
      const pics = els.filter((e): e is ImageEl => e.type === "image" && !e.rot && (!e.mask || e.mask.kind === "rect") && !!assets[e.asset]);
      if (pics.length < 2 || pics.length !== els.length || pics.reduce((a, e) => a + e.w * e.h, 0) < full * 0.97) return s;
      return { ...s, elements: layOut(pics.map((e) => assets[e.asset]), "bleed").elements.map((e, k) => ({ ...pics[k], x: e.x, y: e.y, w: e.w, h: e.h })) };
    });
    return { ...next, spreads };
  } finally { setPageHeight(before); }
}

/* ───────────── a whole book ───────────── */

export interface ChapterIn { title: string; photos: Asset[] }
export interface BuildInput {
  id: string; title: string; subtitle: string; author: string;
  style: StylePreset;
  page: { w: number; h: number }; trimMm: [number, number];
  chapters: ChapterIn[];
  /** Photos per spread, on average. */
  density: number;
  cover: CoverKind;
  /** Blank book: this many pages, no automatic layout. */
  blankPages?: number;
}

const titleOf = (s: string) => s.normalize("NFC").replace(/^\s*\d+\s*[.\-_)]\s*/, "").trim() || s;

export function buildBook(i: BuildInput): Book {
  setPageHeight(i.page.h);
  const s = i.style;
  const chapters = i.chapters.length ? i.chapters : [{ title: i.title, photos: [] }];
  const themes: Theme[] = chapters.map((c, k) => ({ id: uid("c"), index: k + 1, title: titleOf(c.title), kicker: "", pages: [1, 1], accent: s.accent, paper: s.paper, ink: s.ink }));
  const spreads: Spread[] = [];
  const mk = (themeId: string, elements: Element[], o: Partial<Spread> = {}): Spread => ({ id: uid("p"), themeId, left: 0, right: 0, role: "quiet", bg: s.paper, elements, ...o });

  const all = chapters.flatMap((c) => c.photos);
  const coverPhoto = [...all].sort((a, b) => Math.abs(Math.log(ar(a) / (PAGE_W / PAGE_H))) - Math.abs(Math.log(ar(b) / (PAGE_W / PAGE_H))))[0];

  // page 1: the title page, beside the front endpaper
  spreads.push(mk(themes[0].id, i.blankPages ? [] : [
    text(s, i.title, PAGE_W + 120, PAGE_H * 0.4, PAGE_W - 240, { size: fitSize(i.title, 120), label: "Tên sách" }),
    ...(i.subtitle ? [text(s, i.subtitle, PAGE_W + 120, PAGE_H * 0.62, PAGE_W - 240, { font: s.sans, size: 30, weight: 400, color: s.accent })] : []),
  ], { bg: s.end, bgRight: s.paper, role: "opener" }));

  if (i.blankPages) {
    for (let k = 0; k < i.blankPages / 2 - 1; k++) spreads.push(mk(themes[0].id, []));
  } else {
    const avoid: string[] = [];
    const last = all.length > 3 ? all[all.length - 1] : undefined;         // kept for the last page
    chapters.forEach((c, k) => {
      let rest = c.photos.filter((a) => a !== last);
      const th = themes[k];
      if (chapters.length > 1) {
        // a chapter opens with its name on the left and one photo on the right
        const hero = rest.slice(0, 6).sort((a, b) => Math.abs(Math.log(ar(a) / (PAGE_W / PAGE_H))) - Math.abs(Math.log(ar(b) / (PAGE_W / PAGE_H))))[0];
        rest = rest.filter((a) => a !== hero);
        spreads.push(mk(th.id, [
          text(s, String(k + 1).padStart(2, "0"), 120, PAGE_H * 0.36, PAGE_W - 240, { font: s.sans, size: 34, weight: 500, color: s.accent, track: 0.2, label: "Số chương" }),
          text(s, th.title, 120, PAGE_H * 0.36 + 80, PAGE_W - 240, { size: fitSize(th.title, 130), label: "Tên chương" }),
          ...(hero ? [img(hero, pageBox(1))] : []),
        ], { role: "opener" }));
      }
      const spreadsHere = Math.max(rest.length ? 1 : 0, Math.round(rest.length / i.density));
      // vary how many photos each spread has around the average: a busy one, then a calm one
      const wave = [0, 1, -1, 2, -2, 0, 1, -1];
      const sizes = Array.from({ length: spreadsHere }, (_, q) => Math.max(1, Math.min(8, Math.round(rest.length / spreadsHere) + (i.density >= 3 ? wave[q % wave.length] : wave[q % wave.length] > 0 ? 1 : 0))));
      for (let diff = rest.length - sizes.reduce((a, b) => a + b, 0), g = 0; diff !== 0 && g < 2000 && sizes.length; g++) {
        const q = g % sizes.length;
        if (diff > 0 && (sizes[q] < 8 || g > sizes.length * 8)) { sizes[q]++; diff--; } else if (diff < 0 && sizes[q] > 1) { sizes[q]--; diff++; }
      }
      sizes.forEach((n, q) => {
        const pics = rest.splice(0, n);
        const look = s.look === "mix" ? (q % 4 === 3 ? "margin" : "bleed") : s.look;
        const l = layOut(pics, look, avoid);
        avoid.push(l.sig); if (avoid.length > 4) avoid.shift();
        spreads.push(mk(th.id, l.elements, { role: n === 1 ? "hero" : "collage" }));
      });
    });
    const endTheme = themes[themes.length - 1].id;
    if (spreads[spreads.length - 1].themeId !== endTheme && !chapters[chapters.length - 1].photos.length) spreads.push(mk(endTheme, []));
    spreads.push(mk(endTheme, last ? [img(last, pageBox(0, s.look === "margin" ? 90 : 0))] : [], { role: "closing" }));
  }
  if (i.blankPages) spreads.push(mk(themes[0].id, []));
  const tail = spreads[spreads.length - 1];
  tail.bgRight = s.end;

  const usedThemes = themes.filter((t) => spreads.some((x) => x.themeId === t.id)).map((t, k) => ({ ...t, index: k + 1 }));
  return normalize({
    schema: "photobook/1", id: i.id, title: i.title, subtitle: i.subtitle, author: i.author, version: 1, updated: new Date().toISOString(),
    page: i.page, pageCount: 0, style: tokensOf(s),
    print: { trimMm: i.trimMm, bleedMm: 3, safeMm: 8, gutterSafeMm: 12, dpi: 300, colorProfile: "sRGB IEC61966-2.1", spineMm: null },
    themes: usedThemes,
    cover: {
      front: coverFront(s, i.title, i.subtitle, coverPhoto, coverPhoto ? i.cover : "plain"),
      back: { bg: s.end, elements: i.subtitle || i.title ? [text(s, i.title, 120, PAGE_H - 180, PAGE_W - 240, { font: s.sans, size: 26, weight: 500, color: s.look === "margin" && s.id === "clean" ? s.ink : "#FFFFFF", opacity: 0.8, track: 0.1 })] : [] },
    },
    spreads,
  });
}
