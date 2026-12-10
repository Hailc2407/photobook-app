/**
 * Design review ("trợ lý thiết kế"). Deterministic, explainable rules — no hidden model:
 * it measures what a careful designer would check on proofs and says where and why.
 *
 *   faces     a face under the gutter, too near the trim, or cropped out / masked away
 *   print     photographs that would print below a safe resolution at the planned trim
 *   crowding  too many photographs on one spread
 *   rhythm    the same page structure twice in a row
 *   contrast  lettering that would be hard to read against what is behind it (sampled from real pixels)
 *
 * It never changes the book. Fixes are proposals the person can preview and apply (and undo).
 */
import type { Asset, Book, Element, ImageEl, Sheet, TextEl } from "../data/types";
import { PAGE_H, PAGE_W } from "../data/types";
import { draw, layoutText, prepare, sourceRect, type Rect } from "./render";

export type Severity = "error" | "warn" | "info";
export interface Issue {
  id: string;
  severity: Severity;
  target: { kind: "spread"; index: number } | { kind: "cover"; side: "front" | "back" };
  elementId?: string;
  code: "face-gutter" | "face-trim" | "face-lost" | "low-res" | "crowded" | "repeat" | "contrast" | "balance";
  message: string;
  hint?: string;
}

const lum = (hex: string) => {
  const m = /^#?([\da-f]{2})([\da-f]{2})([\da-f]{2})/i.exec(hex);
  if (!m) return 0;
  const [r, g, b] = [1, 2, 3].map((i) => parseInt(m[i], 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
export const contrastRatio = (a: number, b: number) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);

/** Where a normalised point of the photo lands on the page, or null when cropped away. */
export function photoPointToDesign(el: ImageEl, a: Asset, nx: number, ny: number): { x: number; y: number; visible: boolean } {
  const s = sourceRect(a.w, a.h, el.w, el.h, el.crop);
  const px = nx * a.w, py = ny * a.h;
  let x = el.x + ((px - s.x) / s.w) * el.w, y = el.y + ((py - s.y) / s.h) * el.h;
  if (el.rot) {
    const r = (el.rot * Math.PI) / 180, cx = el.x + el.w / 2, cy = el.y + el.h / 2;
    const dx = x - cx, dy = y - cy;
    x = cx + dx * Math.cos(r) - dy * Math.sin(r); y = cy + dx * Math.sin(r) + dy * Math.cos(r);
  }
  const inside = px >= s.x && px <= s.x + s.w && py >= s.y && py <= s.y + s.h;
  let masked = true;
  const m = el.mask?.kind;
  if (m === "ellipse") { const u = (x - (el.x + el.w / 2)) / (el.w / 2), v = (y - (el.y + el.h / 2)) / (el.h / 2); masked = u * u + v * v <= 1; }
  if (m === "arch") {
    const r = el.w / 2, cx = el.x + r, cy = el.y + r;
    masked = y >= cy ? x >= el.x && x <= el.x + el.w : (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
  }
  return { x, y, visible: inside && masked };
}

const pageOf = (x: number) => (x < PAGE_W ? 0 : 1);

export function ppiOf(el: ImageEl, a: Asset, trimWmm: number) {
  const s = sourceRect(a.w, a.h, el.w, el.h, el.crop);
  const inches = (el.w * (trimWmm / PAGE_W)) / 25.4;
  return s.w / inches;
}

function structureSignature(s: Sheet): string {
  const imgs = s.elements.filter((e): e is ImageEl => e.type === "image");
  const spreadW = 2 * PAGE_W;
  const bleeding = imgs.filter((i) => [i.x <= 1, i.y <= 1, i.x + i.w >= spreadW - 1, i.y + i.h >= PAGE_H - 1].filter(Boolean).length >= 2).length;
  const cover = imgs.reduce((n, i) => n + i.w * i.h, 0) / (spreadW * PAGE_H);
  return [imgs.length, bleeding, Math.round(cover * 4)].join("/");
}

export function reviewBook(book: Book, assets: Record<string, Asset>): Issue[] {
  const out: Issue[] = [];
  const trimW = book.print.trimMm?.[0] ?? 210;
  const sheets: { target: Issue["target"]; sheet: Sheet; width: number; label: string }[] = [
    { target: { kind: "cover", side: "front" }, sheet: book.cover.front, width: PAGE_W, label: "Bìa trước" },
    ...book.spreads.map((s, i) => ({ target: { kind: "spread", index: i } as Issue["target"], sheet: s as Sheet, width: 2 * PAGE_W, label: `Spread ${i}` })),
    { target: { kind: "cover", side: "back" }, sheet: book.cover.back, width: PAGE_W, label: "Bìa sau" },
  ];

  sheets.forEach(({ target, sheet, width, label }) => {
    const imgs = sheet.elements.filter((e): e is ImageEl => e.type === "image");
    if (imgs.length > 6) out.push({ id: `${label}-crowd`, severity: "warn", target, code: "crowded", message: `${imgs.length} ảnh trên một spread — hơi dày.`, hint: "Cân nhắc tách bớt sang spread khác hoặc dùng ô nhỏ hơn." });

    for (const el of imgs) {
      const a = assets[el.asset];
      if (!a) continue;
      // resolution
      const ppi = ppiOf(el, a, trimW);
      if (ppi < 150) out.push({ id: `${label}-${el.id}-ppi`, severity: "warn", target, elementId: el.id, code: "low-res", message: `Ảnh ${a.name} chỉ khoảng ${Math.round(ppi)} ppi nếu in rộng ${trimW / 10} cm.`, hint: "Ổn khi xem trên web; khi in nên đặt nhỏ hơn hoặc dùng ảnh gốc lớn hơn." });
      // faces
      const main = a.faces.filter((f) => f.w * f.h > 0.002).slice(0, 8);
      const mapped = main.map((f) => ({ f, c: photoPointToDesign(el, a, f.x + f.w / 2, f.y + f.h / 2) }));
      // A deliberate close-up on one face is fine; the problem is a photo of people where nobody is left in the frame.
      if (mapped.length && !mapped.some((m) => m.c.visible)) {
        out.push({ id: `${label}-${el.id}-lost`, severity: "error", target, elementId: el.id, code: "face-lost", message: `Trong ${a.name} không còn gương mặt nào nằm trong khung (bị cắt hoặc bị hình dạng che).`, hint: "Dùng “Canh theo khuôn mặt” hoặc đổi hình dạng khung." });
        continue;
      }
      for (const { f, c } of mapped) {
        if (!c.visible) continue;
        const tl = photoPointToDesign(el, a, f.x, f.y), br = photoPointToDesign(el, a, f.x + f.w, f.y + f.h);
        if (width > PAGE_W && Math.abs(c.x - PAGE_W) < 85) out.push({ id: `${label}-${el.id}-gutter-${f.x}`, severity: "warn", target, elementId: el.id, code: "face-gutter", message: `Gương mặt trong ${a.name} nằm sát gáy sách (${Math.round(Math.abs(c.x - PAGE_W))} đơn vị).`, hint: "Dịch ảnh hoặc đổi điểm lấy nét để mặt không rơi vào nếp gáy." });
        const left = Math.min(tl.x, br.x), right = Math.max(tl.x, br.x), top = Math.min(tl.y, br.y), bottom = Math.max(tl.y, br.y);
        if (left < 36 || top < 36 || right > width - 36 || bottom > PAGE_H - 36) out.push({ id: `${label}-${el.id}-trim-${f.x}`, severity: "warn", target, elementId: el.id, code: "face-trim", message: `Gương mặt trong ${a.name} quá sát mép cắt.`, hint: "Khi in, mép trang có thể bị xén vài mm." });
      }
    }
  });

  // rhythm
  for (let i = 1; i < book.spreads.length; i++) {
    const a = structureSignature(book.spreads[i - 1]), b = structureSignature(book.spreads[i]);
    if (a === b && book.spreads[i].themeId === book.spreads[i - 1].themeId && book.spreads[i].elements.filter((e) => e.type === "image").length >= 3)
      out.push({ id: `rhythm-${i}`, severity: "info", target: { kind: "spread", index: i }, code: "repeat", message: "Cấu trúc trang giống spread liền trước.", hint: "Thử một bố cục khác để giữ nhịp." });
  }
  return out;
}

/** Contrast of lettering against whatever is painted under it, measured from real pixels. */
export async function reviewContrast(book: Book, assets: Record<string, Asset>, target: Issue["target"]): Promise<Issue[]> {
  const sheet: Sheet = target.kind === "spread" ? book.spreads[target.index] : book.cover[target.side];
  const width = target.kind === "spread" ? 2 * PAGE_W : PAGE_W;
  const texts = sheet.elements.filter((e): e is TextEl => e.type === "text" && !!e.text.trim() && e.color !== "transparent" && !e.outline);
  if (!texts.length) return [];
  const px = 0.3;
  const base: Sheet = { ...sheet, elements: sheet.elements.filter((e) => e.type !== "text") };
  const region: Rect = { x: 0, y: 0, w: width, h: PAGE_H };
  await prepare({ sheet: base, region, px, assets });
  const c = document.createElement("canvas");
  c.width = Math.round(width * px); c.height = Math.round(PAGE_H * px);
  const ctx = c.getContext("2d", { willReadFrequently: true })!;
  draw(ctx, { sheet: base, region, px, assets });
  const out: Issue[] = [];
  for (const t of texts) {
    const l = layoutText(t);
    const x = Math.max(0, Math.floor(t.x * px)), y = Math.max(0, Math.floor(t.y * px));
    const w = Math.min(c.width - x, Math.ceil(l.w * px)), h = Math.min(c.height - y, Math.ceil(l.h * px));
    if (w < 2 || h < 2) continue;
    const d = ctx.getImageData(x, y, w, h).data;
    let sum = 0, n = 0;
    for (let i = 0; i < d.length; i += 16) {
      const f = (v: number) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
      sum += 0.2126 * f(d[i]) + 0.7152 * f(d[i + 1]) + 0.0722 * f(d[i + 2]); n++;
    }
    const bg = sum / Math.max(1, n);
    const ratio = contrastRatio(lum(t.color), bg);
    const large = t.size >= 70;
    if (ratio < (large ? 2.2 : 3)) out.push({
      id: `contrast-${t.id}`, severity: "warn", target, elementId: t.id, code: "contrast",
      message: `Chữ “${t.text.slice(0, 22)}” khó đọc trên nền (tương phản ${ratio.toFixed(1)}:1).`,
      hint: "Đổi màu chữ, hoặc thêm lớp tối nhẹ phía sau.",
    });
  }
  return out;
}

/** Re-centre a crop on the faces so they sit inside the frame. */
export function cropToFaces(el: ImageEl, a: Asset): ImageEl["crop"] {
  const faces = a.faces.filter((f) => f.w * f.h > 0.002);
  if (!faces.length) return { fx: 0.5, fy: 0.45, zoom: 1 };
  const big = Math.max(...faces.map((f) => f.w * f.h));
  const main = faces.filter((f) => f.w * f.h >= 0.4 * big);
  const x0 = Math.min(...main.map((f) => f.x)), x1 = Math.max(...main.map((f) => f.x + f.w));
  const y0 = Math.min(...main.map((f) => f.y)), y1 = Math.max(...main.map((f) => f.y + f.h));
  const fx = (x0 + x1) / 2, fy = (y0 + y1) / 2 + (y1 - y0) * 0.6;   // aim a little below the faces so heads keep air above
  return { fx: Math.min(0.95, Math.max(0.05, fx)), fy: Math.min(0.95, Math.max(0.05, fy)), zoom: 1 };
}

export function scoreOf(issues: Issue[]): number {
  return Math.max(0, 100 - issues.reduce((n, i) => n + (i.severity === "error" ? 18 : i.severity === "warn" ? 6 : 1), 0));
}
export type { Element };
