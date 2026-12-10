/**
 * Book → PDF.  Front cover: one portrait page. Every spread: one landscape page holding both pages. Back cover: one portrait page.
 *
 * Quality rule: photographs go into the PDF as the original files, untouched (see jpeg.ts): same pixels, no recompression,
 * no downsizing — the page only says where each one sits, how it is cropped and which shape clips it. Everything that is
 * not a photograph (lettering, gradients, soft shadows) is drawn by the same engine as the screen and stored losslessly at
 * print resolution; solid shapes, masks and backgrounds are vector.
 */
import type { Asset, Book, Element, ImageEl, Mask, Sheet, ShapeEl, TextEl } from "../../data/types";
import { PAGE_H, PAGE_W } from "../../data/types";
import { adjustedCanvas, isNeutral } from "../../design/adjust";
import { PATHS } from "../../design/paths";
import { ensureFont, spoken } from "../../design/fonts";
import { images } from "../../design/images";
import { heightOf, layoutText, maskPath, plateRect, renderToCanvas, shapeMask, sourceRect } from "../../design/render";
import { parseColor, type RGBA } from "./color";
import { iccFits, scanJpeg, type JpegInfo } from "./jpeg";
import { loadSource } from "./sources";
import { PdfWriter, num } from "./writer";

export interface PdfProgress { page: number; pages: number; label: string; step: string; fraction: number }
export interface PdfReport {
  pages: number; bytes: number; seconds: number;
  photos: number; original: number; converted: number;
  /** Photos that could only be taken from the 2800 px web copy. */
  web: string[];
  /** Photos placed in the design whose asset is gone. */
  missing: string[];
}
export interface PdfOptions {
  book: Book;
  assets: Record<string, Asset>;
  trimMm: [number, number];
  signal: AbortSignal;
  onProgress?: (p: PdfProgress) => void;
}

const TEXT_DPI = 600, SOFT_DPI = 200, SHADOW_DPI = 150;
const MAX_RASTER_PX = 16e6;
const MM_PT = 72 / 25.4;
const BLEND: Record<string, string> = {
  normal: "Normal", multiply: "Multiply", screen: "Screen", overlay: "Overlay", "soft-light": "SoftLight", darken: "Darken", lighten: "Lighten",
};

/** EXIF orientation: stored (u,v) → upright (u',v') as u' = a·u + b·v + c, v' = d·u + e·v + f (unit square, y down). */
const FWD: Record<number, number[]> = {
  1: [1, 0, 0, 0, 1, 0], 2: [-1, 0, 1, 0, 1, 0], 3: [-1, 0, 1, 0, -1, 1], 4: [1, 0, 0, 0, -1, 1],
  5: [0, 1, 0, 1, 0, 0], 6: [0, -1, 1, 1, 0, 0], 7: [0, -1, 1, -1, 0, 1], 8: [0, 1, 0, -1, 0, 1],
};
/** …and the way back: upright → stored. */
const INV: Record<number, number[]> = {
  1: [1, 0, 0, 0, 1, 0], 2: [-1, 0, 1, 0, 1, 0], 3: [-1, 0, 1, 0, -1, 1], 4: [1, 0, 0, 0, -1, 1],
  5: [0, 1, 0, 1, 0, 0], 6: [0, 1, 0, -1, 0, 1], 7: [0, -1, 1, -1, 0, 1], 8: [0, -1, 1, 1, 0, 0],
};

const K = 0.5522847498;

/** Path operators for a mask shape in design units (y down: the page's base matrix flips it). */
export function maskOps(mask: Mask | { kind: "rect" } | undefined, x: number, y: number, w: number, h: number): string {
  const f = num;
  const kind = mask?.kind ?? "rect";
  if (kind === "round" || kind === "pill") {
    const rr = Math.min(kind === "pill" ? Math.min(w, h) / 2 : (mask as { r: number }).r, w / 2, h / 2);
    if (!(rr > 0)) return `${f(x)} ${f(y)} ${f(w)} ${f(h)} re`;
    const k = K * rr;
    return [
      `${f(x + rr)} ${f(y)} m`, `${f(x + w - rr)} ${f(y)} l`,
      `${f(x + w - rr + k)} ${f(y)} ${f(x + w)} ${f(y + rr - k)} ${f(x + w)} ${f(y + rr)} c`, `${f(x + w)} ${f(y + h - rr)} l`,
      `${f(x + w)} ${f(y + h - rr + k)} ${f(x + w - rr + k)} ${f(y + h)} ${f(x + w - rr)} ${f(y + h)} c`, `${f(x + rr)} ${f(y + h)} l`,
      `${f(x + rr - k)} ${f(y + h)} ${f(x)} ${f(y + h - rr + k)} ${f(x)} ${f(y + h - rr)} c`, `${f(x)} ${f(y + rr)} l`,
      `${f(x)} ${f(y + rr - k)} ${f(x + rr - k)} ${f(y)} ${f(x + rr)} ${f(y)} c h`,
    ].join(" ");
  }
  if (kind === "ellipse") {
    const rx = w / 2, ry = h / 2, cx = x + rx, cy = y + ry;
    return [
      `${f(cx + rx)} ${f(cy)} m`,
      `${f(cx + rx)} ${f(cy + K * ry)} ${f(cx + K * rx)} ${f(cy + ry)} ${f(cx)} ${f(cy + ry)} c`,
      `${f(cx - K * rx)} ${f(cy + ry)} ${f(cx - rx)} ${f(cy + K * ry)} ${f(cx - rx)} ${f(cy)} c`,
      `${f(cx - rx)} ${f(cy - K * ry)} ${f(cx - K * rx)} ${f(cy - ry)} ${f(cx)} ${f(cy - ry)} c`,
      `${f(cx + K * rx)} ${f(cy - ry)} ${f(cx + rx)} ${f(cy - K * ry)} ${f(cx + rx)} ${f(cy)} c h`,
    ].join(" ");
  }
  if (PATHS[kind]) {
    return PATHS[kind].map((o) => o[0] === "C"
      ? `${f(x + o[1] * w)} ${f(y + o[2] * h)} ${f(x + o[3] * w)} ${f(y + o[4] * h)} ${f(x + o[5] * w)} ${f(y + o[6] * h)} c`
      : `${f(x + o[1] * w)} ${f(y + o[2] * h)} ${o[0] === "M" ? "m" : "l"}`).join(" ") + " h";
  }
  if (kind === "arch") {
    const r = Math.min(w / 2, h), rx = w / 2;
    return [
      `${f(x)} ${f(y + h)} m`, `${f(x)} ${f(y + r)} l`,
      `${f(x)} ${f(y + r - K * r)} ${f(x + rx - K * rx)} ${f(y)} ${f(x + rx)} ${f(y)} c`,
      `${f(x + rx + K * rx)} ${f(y)} ${f(x + w)} ${f(y + r - K * r)} ${f(x + w)} ${f(y + r)} c`,
      `${f(x + w)} ${f(y + h)} l h`,
    ].join(" ");
  }
  return `${f(x)} ${f(y)} ${f(w)} ${f(h)} re`;
}

const rgb = (c: RGBA, stroke = false) => `${num(c.r)} ${num(c.g)} ${num(c.b)} ${stroke ? "RG" : "rg"}`;

/** What one PDF page collects while its elements are drawn. */
class PageCtx {
  xo = new Map<number, string>();
  private gsm = new Map<string, [string, string]>();
  name(id: number) { let n = this.xo.get(id); if (!n) { n = `I${this.xo.size + 1}`; this.xo.set(id, n); } return n; }
  /** Graphics state for an opacity and blend mode; every paint op sets one so nothing leaks into the next. */
  gs(alpha: number, blend = "Normal") {
    const a = Math.min(1, Math.max(0, alpha)), key = `${a.toFixed(4)}|${blend}`;
    let e = this.gsm.get(key);
    if (!e) { e = [`G${this.gsm.size + 1}`, `/Type /ExtGState /ca ${num(a)} /CA ${num(a)} /BM /${blend}`]; this.gsm.set(key, e); }
    return `/${e[0]} gs`;
  }
  get gstates() { return [...this.gsm.values()]; }
}

interface Photo { id: number; w: number; h: number; orient: number }

const aborted = () => new DOMException("Đã huỷ", "AbortError");

class Exporter {
  w = new PdfWriter();
  private photos = new Map<string, Photo | null>();
  private icc = new Map<string, number>();
  private seen = new Set<string>();
  report: PdfReport = { pages: 0, bytes: 0, seconds: 0, photos: 0, original: 0, converted: 0, web: [], missing: [] };
  private page = 0; private pages = 0; private label = ""; private done = 0; private total = 1;
  private textPx: number; private softPx: number; private shadowPx: number;

  constructor(private o: PdfOptions) {
    const unit = o.trimMm[0] / PAGE_W / 25.4;                    // inches per design unit
    this.textPx = TEXT_DPI * unit; this.softPx = SOFT_DPI * unit; this.shadowPx = SHADOW_DPI * unit;
  }

  private check() { if (this.o.signal.aborted) throw aborted(); }
  private emit(step: string) {
    this.o.onProgress?.({ page: this.page, pages: this.pages, label: this.label, step, fraction: Math.min(0.99, (this.page - 1 + this.done / Math.max(1, this.total)) / this.pages) });
  }

  async run(): Promise<{ blob: Blob; report: PdfReport }> {
    const t0 = performance.now();
    const { book } = this.o;
    const items: { label: string; sheet: Sheet; units: number }[] = [
      { label: "Bìa trước", sheet: book.cover.front, units: PAGE_W },
      ...book.spreads.map((s) => ({ label: spreadLabel(s.left, s.right), sheet: s as Sheet, units: 2 * PAGE_W })),
      { label: "Bìa sau", sheet: book.cover.back, units: PAGE_W },
    ];
    this.pages = items.length;
    const trimW = this.o.trimMm[0] * MM_PT, trimH = this.o.trimMm[1] * MM_PT;
    const s = trimW / PAGE_W;
    for (let i = 0; i < items.length; i++) {
      this.check();
      const it = items[i];
      this.page = i + 1; this.label = it.label; this.done = 0;
      const els = it.sheet.elements.map((e, k) => ({ e, k })).sort((a, b) => a.e.z - b.e.z || a.k - b.k).map(({ e }) => e);
      this.total = Math.max(1, els.length);
      this.emit("Đang dựng trang");
      const pc = new PageCtx();
      const pageH = trimH, pageW = s * it.units;
      const ops: string[] = [`${num(s)} 0 0 ${num(-s)} 0 ${num(pageH)} cm`];
      const split = it.sheet.bgRight !== undefined ? PAGE_W : Infinity;
      ops.push(`${rgb(parseColor(it.sheet.bg))} 0 0 ${num(Math.min(split, it.units))} ${PAGE_H} re f`);
      if (it.sheet.bgRight !== undefined && it.units > split) ops.push(`${rgb(parseColor(it.sheet.bgRight))} ${split} 0 ${it.units - split} ${PAGE_H} re f`);
      for (const el of els) {
        this.check();
        const body = await this.element(pc, el);
        if (body.length) ops.push("q", ...wrapRot(el), ...body, "Q");
        this.done++;
        this.emit(el.type === "image" ? "Đang nhúng ảnh" : "Đang dựng trang");
      }
      await this.w.addPage({ w: pageW, h: pageH, content: new TextEncoder().encode(ops.join("\n")), xobjects: [...pc.xo].map(([id, n]) => [n, id] as [string, number]), gstates: pc.gstates });
    }
    this.page = this.pages; this.done = this.total;
    this.o.onProgress?.({ page: this.pages, pages: this.pages, label: "Ghi tệp PDF", step: "Đang ghép tệp", fraction: 0.995 });
    const blob = this.w.finish({ title: book.title, author: book.author, subject: book.subtitle, creator: "Photobook Studio" });
    this.report = { ...this.report, pages: this.pages, bytes: blob.size, seconds: (performance.now() - t0) / 1000, photos: this.seen.size };
    return { blob, report: this.report };
  }

  private async element(pc: PageCtx, el: Element): Promise<string[]> {
    if (el.type === "image") return this.image(pc, el);
    if (el.type === "text") return this.text(pc, el);
    return this.shape(pc, el);
  }

  /* ───────────── photographs ───────────── */

  private async photo(a: Asset, cut: boolean, el?: ImageEl): Promise<Photo | null> {
    const edited = !!el && (!isNeutral(el.adjust) || !!el.flipX);
    const key = `${a.id}|${cut ? "c" : "p"}${edited ? JSON.stringify(el!.adjust ?? {}) + (el!.flipX ? "f" : "") : ""}`;
    if (this.photos.has(key)) return this.photos.get(key)!;
    this.emit(`Đang nhúng ảnh gốc: ${a.name}`);
    const src = await loadSource(a, this.o.signal);
    this.check();
    if (!this.seen.has(a.id)) {
      this.seen.add(a.id);
      if (src.kind === "web") this.report.web.push(a.name); else if (src.kind === "converted") this.report.converted++; else this.report.original++;
    }
    let p: Photo | null = null;
    if (edited) src.blob = await this.edited(src.blob, el!);      // colours changed or mirrored in the editor: a new full-size JPEG
    const jpg = await scanJpeg(src.blob);
    if (jpg && (jpg.comps === 1 || jpg.comps === 3)) {
      const o = jpg.orientation !== 1 ? jpg.orientation : a.orient ?? 1, [ow, oh] = o >= 5 ? [jpg.height, jpg.width] : [jpg.width, jpg.height];
      const smask = cut ? await this.cutMask(a, o, jpg.width, jpg.height) : null;
      const id = this.w.add(`/Type /XObject /Subtype /Image /Width ${jpg.width} /Height ${jpg.height} /ColorSpace ${await this.colorSpace(jpg)} /BitsPerComponent 8 /Filter /DCTDecode /Interpolate true${smask ? ` /SMask ${smask} 0 R` : ""}`, jpg.clean);
      p = { id, w: ow, h: oh, orient: o };
    } else {
      p = await this.decoded(src.blob, a, cut);          // PNG, WebP, or a JPEG variant PDF cannot hold: every decoded pixel, losslessly
    }
    this.photos.set(key, p);
    return p;
  }

  private async colorSpace(j: JpegInfo): Promise<string> {
    if (j.icc && iccFits(j.icc, j.comps)) {
      let key = `${j.icc.length}`;
      try { key = [...new Uint8Array(await crypto.subtle.digest("SHA-1", j.icc as BufferSource))].map((v) => v.toString(16).padStart(2, "0")).join(""); } catch { /* insecure context: length is enough to tell the usual profiles apart */ }
      let id = this.icc.get(key);
      if (!id) { id = await this.w.addFlate(`/N ${j.comps} /Alternate ${j.comps === 1 ? "/DeviceGray" : "/DeviceRGB"}`, j.icc); this.icc.set(key, id); }
      return `[/ICCBased ${id} 0 R]`;
    }
    return j.comps === 1 ? "/DeviceGray" : "/DeviceRGB";
  }

  private async decoded(blob: Blob, a: Asset, cut: boolean): Promise<Photo | null> {
    const bm = await createImageBitmap(blob, { colorSpaceConversion: "default" });
    const o = a.orient ?? 1;                              // a file that is sideways without a tag: turn it upright while copying the pixels
    const cv = document.createElement("canvas");
    cv.width = o >= 5 ? bm.height : bm.width; cv.height = o >= 5 ? bm.width : bm.height;
    const g = cv.getContext("2d", { willReadFrequently: true })!;
    const [fa, fb, fc, fd, fe, ff] = FWD[o];
    g.setTransform((cv.width * fa) / bm.width, (cv.height * fd) / bm.width, (cv.width * fb) / bm.height, (cv.height * fe) / bm.height, cv.width * fc, cv.height * ff);
    g.drawImage(bm, 0, 0);
    g.setTransform(1, 0, 0, 1, 0, 0);
    bm.close();
    const d = g.getImageData(0, 0, cv.width, cv.height).data;
    const n = cv.width * cv.height, rgbPlane = new Uint8Array(n * 3), alpha = new Uint8Array(n);
    let translucent = false;
    for (let i = 0, j = 0, k = 0; i < n; i++, j += 4, k += 3) { rgbPlane[k] = d[j]; rgbPlane[k + 1] = d[j + 1]; rgbPlane[k + 2] = d[j + 2]; const al = d[j + 3]; alpha[i] = al; if (al !== 255) translucent = true; }
    let smask: number | null = null;
    if (cut) smask = await this.cutMask(a, 1, cv.width, cv.height);
    else if (translucent) smask = await this.w.addFlate(`/Type /XObject /Subtype /Image /Width ${cv.width} /Height ${cv.height} /ColorSpace /DeviceGray /BitsPerComponent 8 /Interpolate true`, alpha);
    const id = await this.w.addFlate(`/Type /XObject /Subtype /Image /Width ${cv.width} /Height ${cv.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Interpolate true${smask ? ` /SMask ${smask} 0 R` : ""}`, rgbPlane);
    return { id, w: cv.width, h: cv.height, orient: 1 };
  }

  /** The cut-out's transparency, rotated into the stored frame of the photo it is laid over. */
  private async cutMask(a: Asset, orient: number, _ws: number, _hs: number): Promise<number | null> {
    if (!a.cutout) return null;
    const pm = await images.load(a.cutout.url);
    if (!pm) return null;
    const [cw, ch] = orient >= 5 ? [pm.h, pm.w] : [pm.w, pm.h];
    const cv = document.createElement("canvas");
    cv.width = cw; cv.height = ch;
    const g = cv.getContext("2d", { willReadFrequently: true })!;
    const [ia, ib, ic, id, ie, iff] = INV[orient];
    g.setTransform((cw * ia) / pm.w, (ch * id) / pm.w, (cw * ib) / pm.h, (ch * ie) / pm.h, cw * ic, ch * iff);
    g.drawImage(pm.bitmap, 0, 0);
    return this.w.addFlate(`/Type /XObject /Subtype /Image /Width ${cw} /Height ${ch} /ColorSpace /DeviceGray /BitsPerComponent 8 /Interpolate true`, alphaOf(cv));
  }

  private async image(pc: PageCtx, el: ImageEl): Promise<string[]> {
    const a = this.o.assets[el.asset];
    if (!a) { this.report.missing.push(el.asset); return []; }
    const cut = !!(el.cutout && a.cutout);
    const ph = await this.photo(a, cut, el);
    if (!ph) return [];
    const blend = BLEND[el.blend ?? "normal"], op = el.opacity ?? 1;
    const o: string[] = [];
    if (el.shadow) o.push(...(await this.shadow(pc, el, cut)));
    // the visible part of the photo sits in the element's box; the whole photo is placed and the box (or mask) clips it
    const sr = sourceRect(ph.w, ph.h, el.w, el.h, el.flipX ? { ...el.crop, fx: 1 - el.crop.fx } : el.crop);
    const kx = el.w / sr.w, ky = el.h / sr.h;
    const x0 = el.x - sr.x * kx, y0 = el.y - sr.y * ky, wd = ph.w * kx, hd = ph.h * ky;
    const [fa, fb, fc, fd, fe, ff] = FWD[ph.orient];
    const m = [wd * fa, hd * fd, -wd * fb, -hd * fe, x0 + wd * (fb + fc), y0 + hd * (fe + ff)];
    o.push("q", `${maskOps(cut ? undefined : el.mask, el.x, el.y, el.w, el.h)} W n`, pc.gs(op, blend), `q ${m.map(num).join(" ")} cm /${pc.name(ph.id)} Do Q`);
    if (el.tint && el.tint.amount > 0 && !cut) {
      const t = parseColor(el.tint.color);
      o.push(pc.gs(op * el.tint.amount * t.a, "Multiply"), rgb(t), `${num(el.x)} ${num(el.y)} ${num(el.w)} ${num(el.h)} re f`);
    }
    o.push("Q");
    if (el.border && el.border.w > 0 && !cut) {
      const b = parseColor(el.border.color), path = maskOps(el.mask, el.x, el.y, el.w, el.h);
      o.push("q", `${path} W n`, pc.gs(op * b.a, blend), `${rgb(b, true)} ${num(el.border.w * 2)} w`, `${path} S`, "Q");
    }
    return o;
  }

  private async edited(blob: Blob, el: ImageEl): Promise<Blob> {
    const bm = await createImageBitmap(blob, { imageOrientation: "from-image" });
    const c = adjustedCanvas(bm, bm.width, bm.height, el.adjust, el.flipX);
    bm.close();
    const out = await new Promise<Blob | null>((r) => c.toBlob(r, "image/jpeg", 0.95));
    c.width = c.height = 0;
    return out ?? blob;
  }

  /** The soft shadow, alone, as a transparency mask (the blur cannot be vector). */
  private async shadow(pc: PageCtx, el: ImageEl, cut: boolean): Promise<string[]> {
    const sh = el.shadow!;
    const pad = sh.blur * 2 + 4;
    const reg = { x: el.x + Math.min(0, sh.dx) - pad, y: el.y + Math.min(0, sh.dy) - pad, w: el.w + Math.abs(sh.dx) + 2 * pad, h: el.h + Math.abs(sh.dy) + 2 * pad };
    const px = Math.min(this.shadowPx, Math.sqrt(MAX_RASTER_PX / (reg.w * reg.h)));
    const cv = document.createElement("canvas");
    cv.width = Math.max(1, Math.ceil(reg.w * px)); cv.height = Math.max(1, Math.ceil(reg.h * px));
    const g = cv.getContext("2d", { willReadFrequently: true })!;
    const far = cv.width + 4 * sh.blur * px + 64;                // draw the shape off to the left and let only its shadow land on the canvas
    g.setTransform(px, 0, 0, px, -reg.x * px, -reg.y * px);
    g.shadowColor = "#000"; g.shadowBlur = sh.blur * px; g.shadowOffsetX = sh.dx * px + far; g.shadowOffsetY = sh.dy * px;
    g.translate(-far / px, 0);
    const a = this.o.assets[el.asset];
    if (cut && a?.cutout) {
      const pm = await images.load(a.cutout.url);
      if (!pm) return [];
      const b = sourceRect(pm.w, pm.h, el.w, el.h, el.crop);
      g.drawImage(pm.bitmap, b.x, b.y, b.w, b.h, el.x, el.y, el.w, el.h);
    } else {
      maskPath(g, el.mask, el.x, el.y, el.w, el.h);
      g.fillStyle = "#000"; g.fill();
    }
    const c = parseColor(sh.color);
    const id = await this.alphaRaster(alphaOf(cv), cv.width, cv.height, c);
    return this.placeOps(pc, id, reg.x, reg.y, cv.width / px, cv.height / px, (el.opacity ?? 1) * c.a, BLEND[el.blend ?? "normal"]);
  }

  /* ───────────── lettering and shapes ───────────── */

  private async text(pc: PageCtx, el: TextEl): Promise<string[]> {
    const raw = spoken(el.text, el.upper);
    if (!raw.trim()) return [];
    await ensureFont(el.font, el.weight, el.italic, raw);
    const lay = layoutText(el);
    const pad = el.size * 0.5 + (el.outline?.w ?? 0);
    const xs = lay.lines.flatMap((l) => [l.x, l.x + l.w]);
    const reg = { x: Math.min(el.x, ...xs) - pad, y: el.y - pad, w: 0, h: lay.h + 2 * pad };
    reg.w = Math.max(el.x + el.w, ...xs) + pad - reg.x;
    const px = Math.min(this.textPx, Math.sqrt(MAX_RASTER_PX / (reg.w * reg.h)));
    const cv = document.createElement("canvas");
    // black on transparent: the alpha is the lettering, the colour is applied by the PDF
    const solid: TextEl = { ...el, plate: undefined, shadow: undefined, color: "#000", outline: el.outline ? { ...el.outline, color: "#000" } : undefined, rot: 0, opacity: 1, blend: "normal" };
    await renderToCanvas(cv, { sheet: { bg: "rgba(0,0,0,0)", elements: [solid] }, region: reg, px, assets: {} });
    const c = parseColor(el.outline ? el.outline.color : el.color);
    const id = await this.alphaRaster(alphaOf(cv), cv.width, cv.height, c);
    const under: string[] = [];
    if (el.plate) {
      const p = plateRect(el, lay), pc0 = parseColor(el.plate.color);
      under.push(pc.gs((el.opacity ?? 1) * pc0.a, BLEND[el.blend ?? "normal"]), rgb(pc0), `${maskOps({ kind: "round", r: el.plate.r }, p.x, p.y, p.w, p.h)} f`);
    }
    if (el.shadow && !el.outline) {
      // soft, so print resolution for it is low: the lettering drawn with it is hidden under the real one
      const sp = el.shadow.blur * 2 + Math.hypot(el.shadow.dx, el.shadow.dy) + pad, sr = { x: reg.x - sp, y: reg.y - sp, w: reg.w + 2 * sp, h: reg.h + 2 * sp };
      const spx = Math.min(this.softPx, Math.sqrt(MAX_RASTER_PX / (sr.w * sr.h))), sc = document.createElement("canvas");
      await renderToCanvas(sc, { sheet: { bg: "rgba(0,0,0,0)", elements: [{ ...solid, plate: undefined, color: "#000", shadow: { ...el.shadow, color: "#000" } }] }, region: sr, px: spx, assets: {} });
      const col = parseColor(el.shadow.color);
      under.push(...this.placeOps(pc, await this.alphaRaster(alphaOf(sc), sc.width, sc.height, col), sr.x, sr.y, sc.width / spx, sc.height / spx, (el.opacity ?? 1) * col.a, "Normal"));
    }
    return under.concat(this.placeOps(pc, id, reg.x, reg.y, cv.width / px, cv.height / px, (el.opacity ?? 1) * c.a, BLEND[el.blend ?? "normal"]));
  }

  private async shape(pc: PageCtx, el: ShapeEl): Promise<string[]> {
    const blend = BLEND[el.blend ?? "normal"], op = el.opacity ?? 1;
    const o: string[] = [];
    if (el.shape === "line") {
      const c = parseColor(el.stroke ?? el.fill ?? "#000");
      o.push(pc.gs(op * c.a, blend), rgb(c, true), `${num(el.strokeW ?? 2)} w 1 J`, `${num(el.x)} ${num(el.y)} m ${num(el.x + el.w)} ${num(el.y + el.h)} l S`);
      return o;
    }
    if (el.grad) {
      const pad = (el.strokeW ?? 0) + 2;
      const reg = { x: el.x - pad, y: el.y - pad, w: el.w + 2 * pad, h: el.h + 2 * pad };
      const px = Math.min(this.softPx, Math.sqrt(MAX_RASTER_PX / (reg.w * reg.h)));
      const cv = document.createElement("canvas");
      await renderToCanvas(cv, { sheet: { bg: "rgba(0,0,0,0)", elements: [{ ...el, rot: 0, opacity: 1, blend: "normal" }] }, region: reg, px, assets: {} });
      return this.placeOps(pc, await this.rgbaRaster(cv), reg.x, reg.y, cv.width / px, cv.height / px, op, blend);
    }
    const path = maskOps(shapeMask(el), el.x, el.y, el.w, el.h);
    if (el.fill) { const c = parseColor(el.fill); o.push(pc.gs(op * c.a, blend), rgb(c), `${path} f`); }
    if (el.stroke) { const c = parseColor(el.stroke); o.push(pc.gs(op * c.a, blend), rgb(c, true), `${num(el.strokeW ?? 2)} w`, `${path} S`); }
    return o;
  }

  /* ───────────── rasters ───────────── */

  /** One colour + a transparency mask: a 1-bit palette image (all zeros) under an 8-bit soft mask. */
  private async alphaRaster(alpha: Uint8Array, w: number, h: number, c: RGBA): Promise<number> {
    const mask = await this.w.addFlate(`/Type /XObject /Subtype /Image /Width ${w} /Height ${h} /ColorSpace /DeviceGray /BitsPerComponent 8 /Interpolate true`, alpha);
    const hex = [c.r, c.g, c.b].map((v) => Math.round(v * 255).toString(16).padStart(2, "0")).join("");
    return this.w.addFlate(`/Type /XObject /Subtype /Image /Width ${w} /Height ${h} /ColorSpace [/Indexed /DeviceRGB 0 <${hex}>] /BitsPerComponent 1 /SMask ${mask} 0 R`, new Uint8Array(((w + 7) >> 3) * h));
  }

  private async rgbaRaster(cv: HTMLCanvasElement): Promise<number> {
    const g = cv.getContext("2d", { willReadFrequently: true })!;
    const d = g.getImageData(0, 0, cv.width, cv.height).data, n = cv.width * cv.height;
    const rgbPlane = new Uint8Array(n * 3), alpha = new Uint8Array(n);
    for (let i = 0, j = 0, k = 0; i < n; i++, j += 4, k += 3) { rgbPlane[k] = d[j]; rgbPlane[k + 1] = d[j + 1]; rgbPlane[k + 2] = d[j + 2]; alpha[i] = d[j + 3]; }
    const mask = await this.w.addFlate(`/Type /XObject /Subtype /Image /Width ${cv.width} /Height ${cv.height} /ColorSpace /DeviceGray /BitsPerComponent 8 /Interpolate true`, alpha);
    return this.w.addFlate(`/Type /XObject /Subtype /Image /Width ${cv.width} /Height ${cv.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Interpolate true /SMask ${mask} 0 R`, rgbPlane);
  }

  private placeOps(pc: PageCtx, id: number, x: number, y: number, w: number, h: number, alpha: number, blend: string): string[] {
    return ["q", pc.gs(alpha, blend), `${num(w)} 0 0 ${num(-h)} ${num(x)} ${num(y + h)} cm /${pc.name(id)} Do`, "Q"];
  }
}

/** Rotation about the element's centre, the way the canvas renderer turns it. */
function wrapRot(el: Element): string[] {
  if (!el.rot) return [];
  const cx = el.x + el.w / 2, cy = el.y + heightOf(el) / 2, t = (el.rot * Math.PI) / 180, c = Math.cos(t), s = Math.sin(t);
  return [`1 0 0 1 ${num(cx)} ${num(cy)} cm ${num(c)} ${num(s)} ${num(-s)} ${num(c)} 0 0 cm 1 0 0 1 ${num(-cx)} ${num(-cy)} cm`];
}

function alphaOf(cv: HTMLCanvasElement): Uint8Array {
  const d = cv.getContext("2d", { willReadFrequently: true })!.getImageData(0, 0, cv.width, cv.height).data;
  const n = cv.width * cv.height, a = new Uint8Array(n);
  for (let i = 0, j = 3; i < n; i++, j += 4) a[i] = d[j];
  return a;
}

const spreadLabel = (l: number | "endpaper", r: number | "endpaper") =>
  l === "endpaper" ? `Trang ${r}` : r === "endpaper" ? `Trang ${l}` : `Trang ${l}–${r}`;

export async function buildBookPdf(o: PdfOptions): Promise<{ blob: Blob; report: PdfReport }> {
  return new Exporter(o).run();
}
