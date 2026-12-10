import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Asset, Element, ImageEl, ShapeEl, Sheet, Spread, TextEl } from "../data/types";
import { PAGE_H, PAGE_W } from "../data/types";
import { goHome, sheetOf, useBook, type Target } from "../store/useBook";
import { fromDrop, fromFiles } from "../store/photos";
import { SheetCanvas } from "../reader/SpreadCanvas";
import { Icon } from "../reader/icons";
import { Inspector } from "./Inspector";
import { PhotoTray } from "./PhotoTray";
import { SelBar, type BarActions } from "./SelBar";
import { TextEdit } from "./TextEdit";
import { Help } from "./Help";
import { HANDLES, boxOf, handlePos, hitTest, outerBox, resizeBox, snapBox, snapResize, unionBox, type Handle } from "./geometry";
import { alignPatches, holding, makePhoto, makeShape, makeText, maxZ, newId, reorderZ, type AlignTo } from "./ops";
import { addPagesWith, fillSpread } from "../design/auto";
import { blankSpread, copySpread, insertSpreadAfter, moveSpread, moveSpreadTo, orphansIfRemoved, removeSpreadAt, whyNotInsert, whyNotRemove } from "../store/pages";
import { PdfDialog } from "../print/PdfDialog";
import { ShareDialog } from "../share/ShareDialog";
import { sourceRect, type Rect } from "../design/render";
import { nearWeight } from "../design/fonts";
import "./editor.css";

const same = (a: Target, b: Target) => JSON.stringify(a) === JSON.stringify(b);
const isDark = (hex: string) => { const m = /^#?([\da-f]{2})([\da-f]{2})([\da-f]{2})/i.exec(hex); return !!m && 0.299 * parseInt(m[1], 16) + 0.587 * parseInt(m[2], 16) + 0.114 * parseInt(m[3], 16) < 110; };
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const rotate = (x: number, y: number, deg: number) => { const r = (deg * Math.PI) / 180; return { x: x * Math.cos(r) - y * Math.sin(r), y: x * Math.sin(r) + y * Math.cos(r) }; };
const pagesOf = (sp: Spread) => `${sp.left === "endpaper" ? "bìa lót" : sp.left}–${sp.right === "endpaper" ? "bìa lót" : sp.right}`;

const SHAPES: [ShapeEl["shape"], string, string][] = [
  ["rect", "Chữ nhật", "▬"], ["round", "Bo góc", "▢"], ["ellipse", "Tròn", "●"], ["arch", "Vòm", "⌓"], ["heart", "Tim", "♥"], ["star", "Sao", "★"], ["hex", "Lục giác", "⬢"], ["diamond", "Thoi", "◆"], ["line", "Đường kẻ", "╱"],
];

const Thumb = memo(function Thumb({ sheet, regionW, assets, width, on, label, tag, onClick }: {
  sheet: Sheet; regionW: number; assets: Record<string, Asset>; width: number; on: boolean; label: string; tag?: string; onClick(): void;
}) {
  return (
    <button className="thumb" data-on={on} onClick={onClick} title={label}>
      <SheetCanvas sheet={sheet} regionW={regionW} assets={assets} width={width} dpr={1.25} />
      <span>{tag && <i style={{ background: tag }} />}{label}</span>
    </button>
  );
});

type Drag = { kind: "move" | "resize" | "rotate" | "crop" | "end"; id: string; p0: { x: number; y: number }; box0: Rect; handle?: Handle; end?: 1 | 2; el0: Element; group?: Element[]; wasMulti?: boolean }
  | { kind: "marquee"; p0: { x: number; y: number }; keep: string[] };
type Place = { target: Target; id: string };
/** Copied elements, kept while the page is open so they can be pasted on another spread or in another book. */
let clipboard: Element[] = [];

export function EditorView() {
  const book = useBook((s) => s.book);
  const assets = useBook((s) => s.assets);
  const selection = useBook((s) => s.selection);
  const canUndo = useBook((s) => s.past.length > 0);
  const canRedo = useBook((s) => s.future.length > 0);
  const save = useBook((s) => s.save);
  const { select, patchElement: patch, addElement, removeElements: remove, undo, redo, setMode, setReaderState, replaceBook, commit, say, addPhotos, patchMany } = useBook.getState();

  const [rawTarget, setTarget] = useState<Target>({ kind: "spread", index: clamp(useBook.getState().readerState - 1, 0, book.spreads.length - 1) });
  const target: Target = useMemo(() => (rawTarget.kind === "spread" && rawTarget.index >= book.spreads.length ? { kind: "spread", index: book.spreads.length - 1 } : rawTarget), [rawTarget, book.spreads.length]);
  const [menu, setMenu] = useState<null | { kind: "page" | "text" | "shape" | "ctx"; x: number; y: number; at?: { x: number; y: number } }>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [guides, setGuides] = useState(true);
  const [snapLines, setSnapLines] = useState<{ axis: "x" | "y"; at: number }[]>([]);
  const [hover, setHover] = useState<string | null>(null);
  const [draft, setDraft] = useState<Record<string, Partial<Element>> | null>(null);
  const [marquee, setMarquee] = useState<Rect | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [swapping, setSwapping] = useState<Place | null>(null);
  const [help, setHelp] = useState(false);
  const [hello, setHello] = useState(() => !localStorage.getItem("photobook-studio:hello"));
  const [dragPage, setDragPage] = useState<{ from: number; to: number } | null>(null);
  const [left, setLeft] = useState<"pages" | "photos">(book.spreads.some((s) => s.elements.some((e) => e.type === "image")) ? "pages" : "photos");
  const [replacing, setReplacing] = useState<string | null>(null);
  const [cropping, setCropping] = useState<string | null>(null);
  const [dropping, setDropping] = useState(false);
  const [box, setBox] = useState({ w: 900, h: 640 });
  const [pdfOpen, setPdfOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const area = useRef<HTMLDivElement>(null);
  const svg = useRef<SVGSVGElement>(null);
  const drag = useRef<Drag | null>(null);

  const isSpread = target.kind === "spread";
  const regionW = isSpread ? 2 * PAGE_W : PAGE_W;
  const sheet = sheetOf(book, target);

  useEffect(() => {
    const el = area.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setBox({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const ratio = regionW / PAGE_H;
  const fit = Math.max(220, Math.min(box.w - 48, (box.h - 48) * ratio));
  const W = fit * zoom, H = W / ratio, k = W / regionW;       // k: screen px per design unit

  const ids = useMemo(() => (selection && same(selection.target, target) ? selection.ids.filter((id) => sheet.elements.some((e) => e.id === id)) : []), [selection, target, sheet]);
  const els = useMemo(() => sheet.elements.filter((e) => ids.includes(e.id)), [sheet, ids]);
  const el = els.length === 1 ? els[0] : undefined, sid = el?.id;
  useEffect(() => { if (cropping && cropping !== sid) setCropping(null); }, [cropping, sid]);
  useEffect(() => { if (editing && editing !== sid) setEditing(null); }, [editing, sid]);

  // the sheet shown on the stage carries the in-flight drag, so the canvas follows the pointer without touching history;
  // lettering being typed is shown by the text box over it
  const shown = useMemo(() => (draft || editing ? { ...sheet, elements: sheet.elements.map((e) => ({ ...e, ...draft?.[e.id], ...(e.id === editing ? { opacity: 0 } : {}) }) as Element) } : sheet), [sheet, draft, editing]);
  const live = useMemo(() => els.map((e) => ({ ...e, ...draft?.[e.id] }) as Element), [els, draft]);
  const shownEl = live.length === 1 ? live[0] : undefined;

  const toDesign = (e: { clientX: number; clientY: number }) => {
    const r = svg.current!.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * regionW, y: ((e.clientY - r.top) / r.height) * PAGE_H };
  };
  /** Screen size of the whole photo behind a frame, in design units. */
  const photoSize = (e: ImageEl, a: Asset) => { const s = sourceRect(a.w, a.h, e.w, e.h, e.crop); return { w: (a.w / s.w) * e.w, h: (a.h / s.h) * e.h, s }; };

  const swap = (a: Place, b: Place) => {
    if (a.id === b.id) return;
    const find = (p: Place) => sheetOf(book, p.target).elements.find((e) => e.id === p.id);
    const A = find(a), B = find(b);
    if (A?.type !== "image" || B?.type !== "image") return;
    const both = [a.target, b.target];
    commit((d) => {
      for (const [p, from] of [[a, B], [b, A]] as [Place, ImageEl][]) Object.assign(sheetOf(d, p.target).elements.find((e) => e.id === p.id)!, holding(from));
    }, { spreads: [...new Set(both.flatMap((t) => (t.kind === "spread" ? [t.index] : [])))], cover: both.some((t) => t.kind === "cover") });
  };

  const onDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    (document.activeElement as HTMLElement | null)?.blur?.();
    const p = toDesign(e), more = e.shiftKey || e.metaKey || e.ctrlKey;
    const handle = (e.target as SVGElement).dataset?.handle;
    if (handle && el) {
      drag.current = handle === "rot" ? { kind: "rotate", id: el.id, p0: p, box0: boxOf(el), el0: el }
        : handle === "l1" || handle === "l2" ? { kind: "end", id: el.id, p0: p, box0: boxOf(el), el0: el, end: handle === "l1" ? 1 : 2 }
        : { kind: "resize", id: el.id, p0: p, box0: boxOf(el), handle: handle as Handle, el0: el };
    } else {
      const hit = hitTest(sheet.elements, p.x, p.y);
      if (swapping) {
        if (hit?.type === "image") { swap(swapping, { target, id: hit.id }); select({ target, ids: [hit.id] }); }
        else say("Chưa đổi: chỗ đó không có ảnh.");
        setSwapping(null);
        return;
      }
      if (!hit) { if (!more) select(null); drag.current = { kind: "marquee", p0: p, keep: more ? ids : [] }; }
      else if (cropping && hit.id === cropping && hit.type === "image") drag.current = { kind: "crop", id: hit.id, p0: p, box0: boxOf(hit), el0: hit };
      else if (more) { select({ target, ids: ids.includes(hit.id) ? ids.filter((x) => x !== hit.id) : [...ids, hit.id] }); return; }
      else {
        const multi = ids.length > 1 && ids.includes(hit.id), group = multi ? els.filter((x) => !x.locked) : [hit];
        if (!multi) select({ target, ids: [hit.id] });
        drag.current = { kind: "move", id: hit.id, p0: p, box0: multi ? unionBox(group.map(outerBox)) : boxOf(hit), el0: hit, group, wasMulti: multi };
      }
    }
    svg.current!.setPointerCapture(e.pointerId);
  };

  const onMove = (e: React.PointerEvent) => {
    const p = toDesign(e);
    const d = drag.current;
    if (!d) { if (e.pointerType === "mouse") setHover(hitTest(sheet.elements, p.x, p.y)?.id ?? null); return; }
    const dx = p.x - d.p0.x, dy = p.y - d.p0.y;
    if (Math.hypot(dx, dy) < 3 / k && !draft && !marquee) return;
    if (d.kind === "marquee") { setMarquee({ x: Math.min(p.x, d.p0.x), y: Math.min(p.y, d.p0.y), w: Math.abs(dx), h: Math.abs(dy) }); return; }
    if (d.kind === "crop") {
      const im = d.el0 as ImageEl, a = assets[im.asset];
      if (!a) return;
      const { w, h, s } = photoSize(im, a), r = rotate(dx, dy, -(im.rot ?? 0));
      // keep the centre inside what can be shown, so dragging never "sticks" past the edge
      const mx = s.w / a.w / 2, my = s.h / a.h / 2;
      one(d.id, { crop: { ...im.crop, fx: clamp(clamp(im.crop.fx, mx, 1 - mx) - (im.flipX ? -r.x : r.x) / w, mx, 1 - mx), fy: clamp(clamp(im.crop.fy, my, 1 - my) - r.y / h, my, 1 - my) } } as Partial<Element>);
    } else if (d.kind === "move") {
      let b: Rect = { ...d.box0, x: d.box0.x + dx, y: d.box0.y + dy };
      const others = sheet.elements.filter((x) => !d.group!.some((g) => g.id === x.id) && x.type !== "shape").map(boxOf);
      if (!e.altKey) { const s = snapBox(b, others, regionW, PAGE_H, 10 / k); b = s.box; setSnapLines(s.guides); } else setSnapLines([]);
      setDraft(Object.fromEntries(d.group!.map((g) => [g.id, { x: Math.round(g.x + b.x - d.box0.x), y: Math.round(g.y + b.y - d.box0.y) }])));
    } else if (d.kind === "rotate") {
      const cx = d.box0.x + d.box0.w / 2, cy = d.box0.y + d.box0.h / 2;
      let deg = (Math.atan2(p.y - cy, p.x - cx) * 180) / Math.PI + 90;
      deg = ((deg + 540) % 360) - 180;
      const near = Math.round(deg / 45) * 45;
      if (e.shiftKey) deg = Math.round(deg / 15) * 15; else if (Math.abs(deg - near) < 3) deg = near;
      one(d.id, { rot: Math.round(deg * 10) / 10 || undefined });
    } else if (d.kind === "end") {
      const l = d.el0, x2 = l.x + l.w, y2 = l.y + l.h, q = { x: Math.round(p.x), y: Math.round(p.y) };
      if (d.end === 2) { if (e.shiftKey) Math.abs(q.x - l.x) > Math.abs(q.y - l.y) ? (q.y = l.y) : (q.x = l.x); one(d.id, { w: q.x - l.x, h: q.y - l.y }); }
      else { if (e.shiftKey) Math.abs(q.x - x2) > Math.abs(q.y - y2) ? (q.y = y2) : (q.x = x2); one(d.id, { x: q.x, y: q.y, w: x2 - q.x, h: y2 - q.y }); }
    } else if (d.handle) {
      const rot = d.el0.rot ?? 0, l = rotate(dx, dy, -rot), corner = d.handle.length === 2;
      // a corner keeps the proportions (Shift: free), except on a plain rectangle where it is the other way round
      const free = d.el0.type === "shape" && (d.el0.shape === "rect" || d.el0.shape === "round");
      const keep = corner && (d.el0.type === "text" || e.shiftKey === free);
      let nb = resizeBox(d.box0, d.handle, l.x, l.y, keep);
      if (rot) {                                            // the opposite side stays put on a turned element
        const c0 = { x: d.box0.x + d.box0.w / 2, y: d.box0.y + d.box0.h / 2 };
        const off = rotate(nb.x + nb.w / 2 - c0.x, nb.y + nb.h / 2 - c0.y, rot);
        nb = { ...nb, x: c0.x + off.x - nb.w / 2, y: c0.y + off.y - nb.h / 2 };
      }
      else if (!e.altKey && d.el0.type !== "text") {
        const s = snapResize(nb, d.handle, keep, sheet.elements.filter((x) => x.id !== d.id && x.type === "image").map(boxOf), regionW, PAGE_H, 8 / k);
        nb = s.box; setSnapLines(s.guides);
      }
      const r = { x: Math.round(nb.x), y: Math.round(nb.y), w: Math.round(nb.w), h: Math.round(nb.h) };
      if (d.el0.type === "text") one(d.id, corner ? { x: r.x, y: r.y, w: r.w, size: Math.max(8, Math.round((d.el0 as TextEl).size * (nb.w / d.box0.w))) } as Partial<Element> : { x: r.x, w: r.w });
      else one(d.id, r);
    }
  };

  const onUp = () => {
    const d = drag.current;
    drag.current = null;
    setSnapLines([]);
    if (d?.kind === "marquee") {
      if (marquee) {
        const inside = sheet.elements.filter((x) => { if (x.locked) return false; const b = outerBox(x), cx = b.x + b.w / 2, cy = b.y + b.h / 2; return cx >= marquee.x && cx <= marquee.x + marquee.w && cy >= marquee.y && cy <= marquee.y + marquee.h; }).map((x) => x.id);
        const all = [...new Set([...d.keep, ...inside])];
        select(all.length ? { target, ids: all } : null);
      }
      setMarquee(null);
    } else if (d && draft) patchMany(target, draft);
    else if (d?.kind === "move" && d.wasMulti) select({ target, ids: [d.id] });       // a click on one of several: just that one
    setDraft(null);
  };
  const one = (id: string, p: Partial<Element>) => setDraft({ [id]: p });

  // wheel: zoom the photo inside its frame while cropping; ctrl/⌘ + wheel: zoom the page
  useEffect(() => {
    const a = area.current!;
    const on = (e: WheelEvent) => {
      if (cropping && el?.type === "image") { e.preventDefault(); patch(target, el.id, { crop: { ...el.crop, zoom: clamp(el.crop.zoom * Math.exp(-e.deltaY * 0.002), 1, 6) } } as Partial<Element>, `cz:${el.id}`); }
      else if (e.ctrlKey || e.metaKey) { e.preventDefault(); setZoom((z) => clamp(z * Math.exp(-e.deltaY * 0.004), 0.4, 4)); }
    };
    a.addEventListener("wheel", on, { passive: false });
    return () => a.removeEventListener("wheel", on);
  }, [cropping, el, target, patch]);

  const nudge = useCallback((dx: number, dy: number) => patchMany(target, Object.fromEntries(els.filter((e) => !e.locked).map((e) => [e.id, { x: e.x + dx, y: e.y + dy }])), `nudge:${els.map((e) => e.id)}`), [els, target, patchMany]);
  /** Covers count as the place before the first and after the last spread. */
  const here = isSpread ? target.index : target.side === "front" ? -1 : book.spreads.length;
  const go = useCallback((i: number) => { const n = book.spreads.length, j = clamp(i, -1, n); setTarget(j < 0 ? { kind: "cover", side: "front" } : j >= n ? { kind: "cover", side: "back" } : { kind: "spread", index: j }); select(null); }, [book.spreads.length, select]);
  const drop = useCallback((what: Element[]) => { if (!what.length) return; remove(target, what.map((e) => e.id)); say(what.length > 1 ? `Đã xoá ${what.length} mục.` : "Đã xoá.", { label: "Hoàn tác", run: undo }); }, [remove, target, say, undo]);
  const paste = useCallback((els: Element[], shift: number) => {
    const z = maxZ(sheet.elements);
    const fresh = els.map((e, i) => ({ ...structuredClone(e), id: newId(e.type[0]), x: e.x + shift, y: e.y + shift, z: z + 1 + i }) as Element);
    commit((b) => { sheetOf(b, target).elements.push(...fresh); }, target.kind === "spread" ? { spreads: [target.index] } : { cover: true });
    select({ target, ids: fresh.map((e) => e.id) });
  }, [sheet, target, commit, select]);

  /* keyboard */
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (pdfOpen || shareOpen || confirmRemove || help || t.closest("input, textarea, select, [contenteditable=true]")) return;
      const mod = e.metaKey || e.ctrlKey, key = e.key.toLowerCase();
      if (mod && key === "z") { e.preventDefault(); (e.shiftKey ? redo : undo)(); }
      else if (mod && key === "y") { e.preventDefault(); redo(); }
      else if (mod && key === "s") { e.preventDefault(); void useBook.getState().flush().then(() => say("Đã lưu trên máy này.")); }
      else if (mod && key === "c" && els.length) clipboard = structuredClone(els);
      else if (mod && key === "x" && els.length) { clipboard = structuredClone(els); drop(els); }
      else if (mod && key === "a") { e.preventDefault(); select({ target, ids: sheet.elements.filter((x) => !x.locked).map((x) => x.id) }); }
      else if (mod && key === "d" && els.length) { e.preventDefault(); paste(els, 40); }
      else if (e.key === "Escape" || (e.key === "Enter" && cropping)) { if (cropping) setCropping(null); else if (swapping) setSwapping(null); else select(null); }
      else if ((e.key === "Delete" || e.key === "Backspace") && els.length) { e.preventDefault(); drop(els); }
      else if (e.key.startsWith("Arrow") && !mod) {
        e.preventDefault();
        const s = e.shiftKey ? 10 : 1;
        if (els.length) nudge(e.key === "ArrowLeft" ? -s : e.key === "ArrowRight" ? s : 0, e.key === "ArrowUp" ? -s : e.key === "ArrowDown" ? s : 0);
        else if (!e.repeat || e.key === "ArrowLeft" || e.key === "ArrowRight") go(here + (e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 1));
      } else if (e.key === "PageDown" || e.key === "PageUp") { e.preventDefault(); go(here + (e.key === "PageUp" ? -1 : 1)); }
    };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, [els, target, nudge, undo, redo, drop, select, paste, sheet, cropping, swapping, go, here, say, pdfOpen, shareOpen, confirmRemove, help]);

  useEffect(() => {
    if (!menu) return;
    const close = (e: Event) => { if (!(e.target as HTMLElement).closest?.(".popmenu, [data-menubtn]")) setMenu(null); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setMenu(null); };
    window.addEventListener("pointerdown", close); window.addEventListener("keydown", esc);
    return () => { window.removeEventListener("pointerdown", close); window.removeEventListener("keydown", esc); };
  }, [menu]);
  const openMenu = (kind: "page" | "text" | "shape") => (e: React.MouseEvent) => { const r = e.currentTarget.getBoundingClientRect(); setMenu(menu?.kind === kind ? null : { kind, x: Math.min(r.left, window.innerWidth - 330), y: r.bottom + 360 > window.innerHeight ? Math.max(8, r.top - 366) : r.bottom + 6 }); };

  const jump = (t: Target, id?: string) => { setTarget(t); select(id ? { target: t, ids: [id] } : null); };
  const cx = regionW / 2, cy = PAGE_H / 2;

  /* ───────── adding things ───────── */
  const addPhoto = (a: Asset, at?: { x: number; y: number }) => {
    // a frame with the photo's own proportions, about two thirds of a page
    const r = a.w / a.h, w = Math.min(PAGE_W * 0.62, PAGE_H * 0.62 * r), h = w / r;
    // without a place given: the page (left or right) that has fewer photos
    const onLeft = sheet.elements.filter((e) => e.type === "image" && e.x + e.w / 2 < PAGE_W).length, onRight = sheet.elements.filter((e) => e.type === "image").length - onLeft;
    const c = at ?? (isSpread ? { x: (onLeft <= onRight && target.index > 0) || target.index === book.spreads.length - 1 ? PAGE_W / 2 : PAGE_W * 1.5, y: cy } : { x: cx, y: cy });
    const p = makePhoto(a, Math.round(c.x - w / 2), Math.round(c.y - h / 2), Math.round(w), Math.round(h), maxZ(sheet.elements) + 1);
    addElement(target, p);
    select({ target, ids: [p.id] });
  };
  useEffect(() => {
    const on = (e: ClipboardEvent) => {
      if (pdfOpen || shareOpen || confirmRemove || help || (e.target as HTMLElement).closest?.("input, textarea, select")) return;
      const files = [...(e.clipboardData?.files ?? [])];
      if (files.length) { e.preventDefault(); void addPhotos(fromFiles(files)).then((list) => list.forEach((a) => addPhoto(a))); }
      else if (clipboard.length) { e.preventDefault(); paste(clipboard, sheet.elements.some((x) => x.x === clipboard[0].x && x.y === clipboard[0].y) ? 40 : 0); }
    };
    window.addEventListener("paste", on);
    return () => window.removeEventListener("paste", on);
  });
  const swapPhoto = (id: string, a: Asset) => patch(target, id, { asset: a.id, crop: { fx: a.focus.x, fy: a.focus.y, zoom: 1 }, label: a.name, cutout: false } as Partial<Element>);
  const pick = (a: Asset) => { if (replacing) { swapPhoto(replacing, a); setReplacing(null); } else addPhoto(a); };

  const onDrop = async (e: React.DragEvent) => {
    e.preventDefault(); setDropping(false);
    const p = svg.current ? toDesign(e) : null;
    const id = e.dataTransfer.getData("text/x-photo");
    const place = (a: Asset, first: boolean) => {
      const under = p && hitTest(sheetOf(useBook.getState().book, target).elements, p.x, p.y);
      if (first && under?.type === "image") { swapPhoto(under.id, a); select({ target, ids: [under.id] }); }
      else if (p && p.x >= 0 && p.x <= regionW && p.y >= 0 && p.y <= PAGE_H) addPhoto(a, p); else addPhoto(a);
    };
    if (id) { const a = assets[id]; if (a) place(a, true); return; }
    const { photos, dirs } = await fromDrop(e.dataTransfer);
    if (dirs.length) { for (const d of dirs) await useBook.getState().addFolder(d); setLeft("photos"); return; }
    const added = await addPhotos(photos);
    if (added.length === 1) place(added[0], true); else if (added.length) setLeft("photos");
  };

  const textKinds: [string, string, Partial<TextEl>][] = [
    ["Tiêu đề", "Chữ lớn, phông tiêu đề", { text: "Tiêu đề", size: 130, font: book.style.fonts.display, w: 1000 }],
    ["Phụ đề", "Cỡ vừa", { text: "Phụ đề", size: 56, font: book.style.fonts.display, w: 900 }],
    ["Đoạn văn", "Chữ nhỏ để kể chuyện", { text: "Viết câu chuyện của bạn ở đây.", size: 32, font: book.style.fonts.sans, w: 760, leading: 1.5 }],
    ["Chú thích", "Chữ in hoa nhỏ, thưa", { text: "Nơi chốn · ngày tháng", size: 22, font: book.style.fonts.sans, w: 600, upper: true, track: 0.25 }],
    ["Chữ ký", "Nét viết tay", { text: "Thân thương", size: 110, font: "great-vibes", w: 900 }],
  ];
  const addText = (o: Partial<TextEl>, at?: { x: number; y: number }) => {
    // on the right page, or the left one when the right is the inside of the back cover
    const side = at ? (at.x >= PAGE_W ? 1 : 0) : isSpread && target.index < book.spreads.length - 1 ? 1 : 0;
    const x0 = isSpread ? PAGE_W * (side + 0.5) : cx;
    const onPhoto = hitTest(sheet.elements, at?.x ?? x0, at?.y ?? cy)?.type === "image";
    const paper = side && "bgRight" in sheet && sheet.bgRight ? sheet.bgRight : sheet.bg;
    const t: TextEl = { ...makeText(0, 0, maxZ(sheet.elements) + 1), ...o, color: onPhoto || isDark(paper) ? "#FFFFFF" : isDark(book.style.ink) ? book.style.ink : "#1A1A1A" };
    t.weight = nearWeight(t.font, 400); t.label = undefined;
    const w = Math.min(t.w, PAGE_W - 160);
    t.w = w; t.x = Math.round((at?.x ?? x0) - w / 2); t.y = Math.round((at?.y ?? cy) - t.size);
    addElement(target, t); select({ target, ids: [t.id] }); setEditing(t.id); setMenu(null);
  };
  const addShape = (s: ShapeEl["shape"]) => { const e = makeShape(s, (isSpread && target.index < book.spreads.length - 1 ? PAGE_W * 1.5 : PAGE_W / 2) - 200, cy - 200, maxZ(sheet.elements) + 1, book.style.accent); addElement(target, e); select({ target, ids: [e.id] }); setMenu(null); };

  /* ───────── pages: always two at a time (a sheet has two faces) ───────── */
  const insertWhy = !isSpread ? "Chọn một trang đôi (không phải bìa) trước." : whyNotInsert(book, target.index);
  const removeWhy = !isSpread ? "Bìa không phải là trang để xoá." : whyNotRemove(book, target.index);
  const addPages = (copy: boolean) => {
    if (!isSpread || insertWhy) return say(insertWhy ?? "");
    const at = target.index, src = book.spreads[at];
    const made = copy ? { ...copySpread(src), ...(at === 0 ? { bg: src.bgRight ?? src.bg } : {}) } : blankSpread(book, src.themeId);
    const next = insertSpreadAfter(book, at, made);
    replaceBook(next); setTarget({ kind: "spread", index: at + 1 }); select(null); setMenu(null);
    say(`Đã thêm 2 trang (${pagesOf(next.spreads[at + 1])}). Sách có ${next.pageCount} trang.`);
  };
  const removePages = () => {
    if (!isSpread || removeWhy) return;
    const next = removeSpreadAt(book, target.index);
    replaceBook(next); setTarget({ kind: "spread", index: Math.min(target.index, next.spreads.length - 2) }); select(null); setConfirmRemove(false);
  };
  const movePages = (d: -1 | 1) => {
    if (!isSpread) return;
    const next = moveSpread(book, target.index, d);
    if (!next) return say("Trang đôi đầu và cuối nằm cạnh bìa nên không đổi chỗ được.");
    const id = book.spreads[target.index].id;
    replaceBook(next); setTarget({ kind: "spread", index: next.spreads.findIndex((s) => s.id === id) }); setMenu(null);
  };

  /* ───────── several photos at once (from the photo column) ───────── */
  const photosHere = (list: Asset[]) => {
    if (!isSpread || target.index === 0 || target.index === book.spreads.length - 1) { list.forEach((a) => addPhoto(a)); return; }
    commit((b) => { b.spreads[target.index] = fillSpread(b.spreads[target.index], list, assets); }, { spreads: [target.index] });
    select(null);
    say(`Đã dàn ${list.length} ảnh vào trang này.`, { label: "Hoàn tác", run: undo });
  };
  const photosOnNewPages = (list: Asset[]) => {
    const r = addPagesWith(book, list, isSpread ? target.index : target.side === "front" ? 0 : book.spreads.length);
    replaceBook(r.book); setTarget({ kind: "spread", index: r.at }); select(null); setLeft("pages");
    say(`Đã thêm ${r.count * 2} trang cho ${list.length} ảnh.`, { label: "Hoàn tác", run: undo });
  };

  const act: BarActions = {
    crop: () => el && setCropping(el.id),
    replace: () => { if (el) { setReplacing(el.id); setLeft("photos"); } },
    swap: () => { if (els.length === 2) swap({ target, id: els[0].id }, { target, id: els[1].id }); else if (el) setSwapping({ target, id: el.id }); },
    background: () => {
      if (el?.type !== "image") return;
      const a = assets[el.asset], wide = isSpread && a && (a.w / a.h) > (PAGE_W / PAGE_H) * 1.35, right = isSpread && el.x + el.w / 2 >= PAGE_W;
      commit((b) => {
        const s = sheetOf(b, target), x = s.elements.find((e) => e.id === el.id)!, z = reorderZ(s.elements, el.id, "back");
        Object.assign(x, { x: wide ? 0 : right ? PAGE_W : 0, y: 0, w: wide ? 2 * PAGE_W : PAGE_W, h: PAGE_H, rot: undefined, mask: undefined, border: undefined, shadow: undefined });
        s.elements.forEach((e) => { e.z = z[e.id]; });
      }, isSpread ? { spreads: [target.index] } : { cover: true });
    },
    duplicate: () => paste(els, 40),
    remove: () => drop(els),
    order: (d) => el && commit((b) => { const s = sheetOf(b, target), z = reorderZ(s.elements, el.id, d); s.elements.forEach((e) => { e.z = z[e.id]; }); }, isSpread ? { spreads: [target.index] } : { cover: true }),
    edit: () => el && setEditing(el.id),
    align: (a: AlignTo) => patchMany(target, alignPatches(els, a, { x: 0, y: 0, w: regionW, h: PAGE_H })),
  };
  const bye = () => { localStorage.setItem("photobook-studio:hello", "1"); setHello(false); };

  const dropPage = () => {
    if (dragPage) {
      const to = dragPage.to > dragPage.from ? dragPage.to - 1 : dragPage.to, next = moveSpreadTo(book, dragPage.from, to);
      if (next) { const id = book.spreads[dragPage.from].id; replaceBook(next); setTarget({ kind: "spread", index: next.spreads.findIndex((x) => x.id === id) }); }
    }
    setDragPage(null);
  };
  const pageMenu = (i: number) => (e: React.MouseEvent) => { e.preventDefault(); jump({ kind: "spread", index: i }); setMenu({ kind: "page", x: Math.min(e.clientX, innerWidth - 330), y: Math.min(e.clientY, innerHeight - 360) }); };

  const open3D = () => { setReaderState(isSpread ? target.index + 1 : target.side === "front" ? 0 : book.spreads.length + 1); setMode("read"); };
  const dropOver = (e: React.DragEvent) => { if (e.dataTransfer.types.includes("Files") || e.dataTransfer.types.includes("text/x-photo")) { e.preventDefault(); e.dataTransfer.dropEffect = "copy"; if (!dropping) setDropping(true); } };

  return (
    <div className="editor" data-cropping={!!cropping} onDragOver={dropOver} onDrop={(e) => void onDrop(e)} onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setDropping(false); }}>
      <header className="ebar">
        <button className="tbtn compact" title="Về danh sách photobook" onClick={goHome}><Icon n="left" /><span>Sách của tôi</span></button>
        <b className="booktitle" title={book.title}>{book.title}</b>
        <span className="saved" data-s={save === "saved" ? "ok" : save}>{{ saved: "Đã lưu trên máy", saving: "Đang lưu…", error: "Lỗi lưu" }[save]}</span>
        <div className="sep" />
        <button className="ibtn" onClick={undo} disabled={!canUndo} title="Hoàn tác (Ctrl/⌘+Z)" aria-label="Hoàn tác"><Icon n="undo" /></button>
        <button className="ibtn" onClick={redo} disabled={!canRedo} title="Làm lại (Shift+Ctrl/⌘+Z)" aria-label="Làm lại"><Icon n="redo" /></button>
        <div className="sep" />
        <button className="tbtn" onClick={() => setLeft("photos")}><Icon n="image" /><span>Ảnh</span></button>
        <button className="tbtn" data-menubtn onClick={openMenu("text")}><Icon n="text" /><span>Chữ</span></button>
        <button className="tbtn" data-menubtn onClick={openMenu("shape")}><Icon n="shape" /><span>Hình</span></button>
        <button className="tbtn" data-menubtn onClick={openMenu("page")}><Icon n="plus" /><span>Trang</span></button>
        <div className="spacer" />
        <button className="ibtn" onClick={() => setHelp(true)} title="Hướng dẫn và phím tắt" aria-label="Hướng dẫn"><Icon n="help" /></button>
        <button className="ibtn" aria-pressed={guides} onClick={() => setGuides(!guides)} title="Đường chỉ dẫn: gáy, vùng an toàn" aria-label="Đường chỉ dẫn"><Icon n="eye" /></button>
        <button className="zoomer ibtn" onClick={() => setZoom(clamp(zoom - 0.25, 0.4, 4))} aria-label="Thu nhỏ">−</button>
        <button className="zoomer ibtn wide" onClick={() => setZoom(1)} title="Vừa khung">{Math.round(zoom * 100)}%</button>
        <button className="zoomer ibtn" onClick={() => setZoom(clamp(zoom + 0.25, 0.4, 4))} aria-label="Phóng to">+</button>
        <div className="sep" />
        <button className="tbtn" onClick={() => setShareOpen(true)} title="Chia sẻ cuốn sách lật được này cho người khác"><Icon n="share" /><span>Chia sẻ</span></button>
        <button className="tbtn" onClick={() => setPdfOpen(true)} title="Tải PDF để in hoặc chia sẻ"><Icon n="download" /><span>PDF</span></button>
        <button className="tbtn accent" onClick={open3D} title="Xem trang này trên cuốn sách 3D"><Icon n="flip" /><span>Sách 3D</span></button>
      </header>

      {help && <Help onClose={() => setHelp(false)} />}
      {pdfOpen && <PdfDialog onClose={() => setPdfOpen(false)} />}
      {shareOpen && <ShareDialog onClose={() => setShareOpen(false)} />}

      <nav className="rail" aria-label="Trang và ảnh">
        <div className="tabs">
          <button data-on={left === "pages"} onClick={() => setLeft("pages")}>Trang · {book.pageCount}</button>
          <button data-on={left === "photos"} onClick={() => setLeft("photos")}>Ảnh · {Object.keys(assets).length}</button>
        </div>
        {left === "photos" ? <PhotoTray onPick={pick} replacing={!!replacing} onCancelReplace={() => setReplacing(null)} onHere={photosHere} onNewPages={photosOnNewPages} /> : (
          <div className="pagelist">
            <Thumb sheet={book.cover.front} regionW={PAGE_W} assets={assets} width={84} on={same(target, { kind: "cover", side: "front" })} label="Bìa trước" onClick={() => jump({ kind: "cover", side: "front" })} />
            {book.spreads.map((s, i) => {
              const th = book.themes.find((t) => t.id === s.themeId);
              const first = i === 0 || book.spreads[i - 1].themeId !== s.themeId;
              return (
                <div key={s.id} className="grp" data-drop={dragPage?.to === i && dragPage.from !== i ? "before" : undefined} draggable={i > 0 && i < book.spreads.length - 1}
                  onDragStart={(e) => { e.dataTransfer.setData("text/x-page", String(i)); e.dataTransfer.effectAllowed = "move"; setDragPage({ from: i, to: i }); }} onDragEnd={() => setDragPage(null)}
                  onDragOver={(e) => { if (!dragPage) return; e.preventDefault(); const r = e.currentTarget.getBoundingClientRect(), to = clamp(e.clientY > r.top + r.height / 2 ? i + 1 : i, 1, book.spreads.length - 1); if (to !== dragPage.to) setDragPage({ ...dragPage, to }); }}
                  onDrop={(e) => { if (dragPage) { e.preventDefault(); e.stopPropagation(); dropPage(); } }} onContextMenu={pageMenu(i)}>
                  {first && th && book.themes.length > 1 && <h6 style={{ color: isDark(th.accent) ? undefined : th.accent }}>{String(th.index).padStart(2, "0")} · {th.title}</h6>}
                  <Thumb sheet={s} regionW={2 * PAGE_W} assets={assets} width={176} on={same(target, { kind: "spread", index: i })} label={pagesOf(s)} tag={book.themes.length > 1 ? th?.accent : undefined} onClick={() => jump({ kind: "spread", index: i })} />
                  <button className="pmore" data-menubtn aria-label={`Thêm, chép, xoá trang ${pagesOf(s)}`} title="Thêm, chép, dời, xoá" onClick={pageMenu(i)}><Icon n="more" size={16} /></button>
                </div>
              );
            })}
            <Thumb sheet={book.cover.back} regionW={PAGE_W} assets={assets} width={84} on={same(target, { kind: "cover", side: "back" })} label="Bìa sau" onClick={() => jump({ kind: "cover", side: "back" })} />
          </div>
        )}
      </nav>

      <main className="stage">
      <div className="stage-area" ref={area} data-dropping={dropping} onPointerDown={(e) => { if (e.target === e.currentTarget) select(null); }}>
        <div className="paper" style={{ width: W, height: H }}>
          <SheetCanvas sheet={shown} regionW={regionW} assets={assets} width={W} dpr={Math.min(2, (window.devicePixelRatio || 1) * 1.1)} />
          <svg ref={svg} className="overlay" width={W} height={H} viewBox={`0 0 ${regionW} ${PAGE_H}`}
            onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp} onPointerLeave={() => setHover(null)} data-swap={!!swapping}
            onContextMenu={(e) => { e.preventDefault(); const p = toDesign(e), h = hitTest(sheet.elements, p.x, p.y) ?? hitTest(sheet.elements, p.x, p.y, true); if (h && !ids.includes(h.id)) select({ target, ids: [h.id] }); else if (!h) select(null); setMenu({ kind: "ctx", x: Math.min(e.clientX, innerWidth - 240), y: Math.min(e.clientY, innerHeight - 340), at: p }); }}
            onDoubleClick={(e) => { const p = toDesign(e); const h = hitTest(sheet.elements, p.x, p.y); if (!h) return; select({ target, ids: [h.id] }); if (h.type === "text") setEditing(h.id); else if (h.type === "image") setCropping(h.id); }}>
            {guides && (
              <g className="guides" pointerEvents="none">
                {isSpread && <line x1={PAGE_W} y1={0} x2={PAGE_W} y2={PAGE_H} className="gutter" strokeWidth={1.5 / k} />}
                {(isSpread ? [0, PAGE_W] : [0]).map((x0) => <rect key={x0} x={x0 + 50} y={50} width={PAGE_W - 100} height={PAGE_H - 100} className="safe" strokeWidth={1 / k} strokeDasharray={`${6 / k} ${6 / k}`} />)}
                {isSpread && target.index === 0 && !sheet.elements.some((e) => e.type === "image" && e.x < PAGE_W / 2) && <text x={PAGE_W / 2} y={PAGE_H / 2} className="endlabel" fontSize={15 / k} fill={isDark(sheet.bg) ? "#fff" : "#000"}>Mặt trong bìa trước</text>}
                {isSpread && target.index === book.spreads.length - 1 && !sheet.elements.some((e) => e.type === "image" && e.x + e.w > PAGE_W * 1.5) && <text x={PAGE_W * 1.5} y={PAGE_H / 2} className="endlabel" fontSize={15 / k} fill={isDark(sheet.bgRight ?? sheet.bg) ? "#fff" : "#000"}>Mặt trong bìa sau</text>}
              </g>
            )}
            {hover && !ids.includes(hover) && !marquee && (() => { const h = sheet.elements.find((x) => x.id === hover); if (!h) return null; const b = boxOf(h); return <rect x={b.x} y={b.y} width={Math.abs(b.w)} height={Math.abs(b.h)} className="hover" strokeWidth={1.5 / k} pointerEvents="none" transform={h.rot ? `rotate(${h.rot} ${b.x + b.w / 2} ${b.y + b.h / 2})` : undefined} />; })()}
            {snapLines.map((g, i) => g.axis === "x" ? <line key={i} x1={g.at} y1={0} x2={g.at} y2={PAGE_H} className="snap" strokeWidth={1 / k} pointerEvents="none" /> : <line key={i} x1={0} y1={g.at} x2={regionW} y2={g.at} className="snap" strokeWidth={1 / k} pointerEvents="none" />)}
            {marquee && <rect x={marquee.x} y={marquee.y} width={marquee.w} height={marquee.h} className="marquee" strokeWidth={1.2 / k} pointerEvents="none" />}
            {live.length > 1 && live.map((e) => { const b = boxOf(e); return <rect key={e.id} x={Math.min(b.x, b.x + b.w)} y={Math.min(b.y, b.y + b.h)} width={Math.abs(b.w)} height={Math.abs(b.h)} className="selected" strokeWidth={2 / k} pointerEvents="none" transform={e.rot ? `rotate(${e.rot} ${b.x + b.w / 2} ${b.y + b.h / 2})` : undefined} />; })}
            {shownEl && !editing && (() => {
              const b = boxOf(shownEl), r = 6.5 / k;
              if (shownEl.type === "shape" && shownEl.shape === "line") return (
                <g>
                  <line x1={shownEl.x} y1={shownEl.y} x2={shownEl.x + shownEl.w} y2={shownEl.y + shownEl.h} className="selected-line" strokeWidth={3 / k} pointerEvents="none" />
                  {!shownEl.locked && [1, 2].map((n) => <circle key={n} data-handle={`l${n}`} cx={shownEl.x + (n === 2 ? shownEl.w : 0)} cy={shownEl.y + (n === 2 ? shownEl.h : 0)} r={r} className="handle" strokeWidth={1.5 / k} style={{ cursor: "move" }} />)}
                </g>
              );
              const hs = HANDLES.filter((h) => !shownEl.locked && !cropping && (shownEl.type !== "text" || (h !== "n" && h !== "s")));
              const below = b.y < 46 / k, ry = below ? b.y + b.h + 28 / k : b.y - 28 / k;
              return (
                <g transform={shownEl.rot ? `rotate(${shownEl.rot} ${b.x + b.w / 2} ${b.y + b.h / 2})` : undefined}>
                  <rect x={b.x} y={b.y} width={b.w} height={b.h} className={cropping ? "selected cropping" : "selected"} strokeWidth={2 / k} pointerEvents="none" />
                  {hs.map((h) => { const p = handlePos(b, h); return <rect key={h} data-handle={h} x={p.x - r} y={p.y - r} width={r * 2} height={r * 2} className="handle" strokeWidth={1.5 / k} style={{ cursor: `${h}-resize` }} />; })}
                  {!shownEl.locked && !cropping && <circle data-handle="rot" cx={b.x + b.w / 2} cy={Math.min(ry, PAGE_H - 14 / k)} r={r * 1.1} className="handle rot" strokeWidth={1.5 / k} style={{ cursor: "grab" }}><title>Kéo để xoay</title></circle>}
                </g>
              );
            })()}
          </svg>
          {editing && el?.type === "text" && <TextEdit key={el.id} el={el} k={k} onText={(text) => patch(target, el.id, { text } as Partial<Element>, `txt:${el.id}`)}
            onDone={(text) => { setEditing(null); if (!text.trim()) remove(target, [el.id]); }} />}
          {live.length > 0 && !draft && !marquee && !editing && !cropping && !swapping && <SelBar els={live} target={target} box={unionBox(live.map(outerBox))} k={k} W={W} H={H} pad={Math.max(18, (box.h - H) / 2)} act={act} />}
          {cropping && <div className="cropnote">Kéo để dời ảnh trong khung · lăn chuột để phóng · Esc để xong</div>}
        </div>
        {!sheet.elements.length && <p className="emptynote">Trang trống. Kéo ảnh từ cột Ảnh bên trái thả vào đây.</p>}
      </div>
      {swapping && <div className="swapnote">Bấm vào ảnh muốn đổi chỗ (ở trang khác cũng được) <button className="ghost sm" onClick={() => setSwapping(null)}>Huỷ</button></div>}
      {hello && !swapping && <div className="hello"><span><b>Mẹo nhanh:</b> nhấp đúp vào chữ để sửa, vào ảnh để cắt. Bấm vào thứ gì, các nút hay dùng hiện ngay cạnh đó.</span><button className="ghost sm" onClick={() => { bye(); setHelp(true); }}>Xem hướng dẫn</button><button className="ghost sm" onClick={bye}>Đã hiểu</button></div>}
      <div className="pager">
        <button className="ibtn" onClick={() => go(here - 1)} disabled={here < 0} title="Trang trước (mũi tên trái)" aria-label="Trang trước"><Icon n="left" /></button>
        <b>{isSpread ? pagesOf(book.spreads[target.index]).replace(/^(?=\d)/, "Trang ").replace(/^b/, "B") : target.side === "front" ? "Bìa trước" : "Bìa sau"}</b>
        <button className="ibtn" onClick={() => go(here + 1)} disabled={here >= book.spreads.length} title="Trang sau (mũi tên phải)" aria-label="Trang sau"><Icon n="right" /></button>
      </div>
      </main>

      <Inspector target={target} jump={jump} act={act} onReplace={(id) => { setReplacing(id); setLeft("photos"); }} cropping={!!cropping} onCrop={(id) => setCropping(id)} />

      {menu && (
        <div className="popmenu" data-kind={menu.kind} role="menu" style={{ left: menu.x, top: menu.y }}>
          {menu.kind === "ctx" && (() => {
            const it = (n: string, go: () => void, off = false) => <button key={n} role="menuitem" className="mi" disabled={off} onClick={() => { setMenu(null); go(); }}>{n}</button>;
            return els.length ? <>
              {el?.type === "image" && !el.locked && [it("Cắt khung", act.crop), it("Thay ảnh khác", act.replace), it("Đổi chỗ với ảnh khác", act.swap), it("Làm nền trang", act.background), <hr key="h" />]}
              {el?.type === "text" && !el.locked && [it("Sửa chữ", act.edit), <hr key="h" />]}
              {it("Chép", () => { clipboard = structuredClone(els); })}{it("Dán", () => paste(clipboard, 40), !clipboard.length)}{it("Nhân bản", act.duplicate)}<hr />
              {el && [it("Đưa lên trên cùng", () => act.order("front")), it("Đưa xuống dưới cùng", () => act.order("back")), it(el.locked ? "Mở khoá" : "Khoá vị trí", () => patch(target, el.id, { locked: !el.locked })), <hr key="h" />]}
              {it("Xoá", act.remove)}
            </> : <>
              {it("Dán", () => paste(clipboard, 40), !clipboard.length)}{it("Thêm chữ ở đây", () => addText({ ...textKinds[1][2], w: 600 }, menu.at))}{it("Thêm ảnh", () => setLeft("photos"))}<hr />
              {it("Chọn hết", () => select({ target, ids: sheet.elements.filter((x) => !x.locked).map((x) => x.id) }), !sheet.elements.length)}
            </>;
          })()}
          {menu.kind === "text" && textKinds.map(([n, hint, o]) => <button key={n} role="menuitem" onClick={() => addText(o)}><b>{n}</b><small>{hint}</small></button>)}
          {menu.kind === "shape" && <div className="shapegrid">{SHAPES.map(([s, n, g]) => <button key={s} role="menuitem" title={n} onClick={() => addShape(s)}><b>{g}</b><small>{n}</small></button>)}</div>}
          {menu.kind === "page" && (
            <>
              <p>Một tờ giấy có hai mặt, nên trang luôn được thêm hoặc xoá theo cặp.</p>
              <button role="menuitem" aria-disabled={!!insertWhy} onClick={() => addPages(false)}><b>Thêm 2 trang trống</b><small>{insertWhy ?? "Ngay sau trang đang mở"}</small></button>
              <button role="menuitem" aria-disabled={!!insertWhy} onClick={() => addPages(true)}><b>Nhân bản trang này</b><small>{insertWhy ?? "Chép cả ảnh và chữ"}</small></button>
              <button role="menuitem" onClick={() => movePages(-1)}><b>Dời lên trước</b><small>Đổi chỗ với trang liền trước</small></button>
              <button role="menuitem" onClick={() => movePages(1)}><b>Dời ra sau</b><small>Đổi chỗ với trang liền sau</small></button>
              <button role="menuitem" aria-disabled={!!removeWhy} onClick={() => { setMenu(null); if (removeWhy) say(removeWhy); else setConfirmRemove(true); }}><b>Xoá 2 trang này</b><small>{removeWhy ?? "Ảnh vẫn còn trong cột Ảnh"}</small></button>
            </>
          )}
        </div>
      )}
      {confirmRemove && isSpread && (() => {
        const orphans = orphansIfRemoved(book, target.index, assets);
        return (
          <div className="modal" role="dialog" aria-label="Xoá trang" onPointerDown={(e) => { if (e.target === e.currentTarget) setConfirmRemove(false); }}>
            <div className="sheet narrow">
              <header><h3>Xoá trang {pagesOf(book.spreads[target.index])}?</h3></header>
              <div className="body">
                <p>Sách sẽ còn <b>{book.pageCount - 2} trang</b>. {orphans.length > 0 ? `${orphans.length} ảnh sẽ không còn trên sách, nhưng vẫn ở cột Ảnh.` : ""} Hoàn tác được bằng Ctrl/⌘+Z.</p>
              </div>
              <footer className="actions">
                <button className="ghost" onClick={() => setConfirmRemove(false)}>Huỷ</button>
                <button className="ghost danger" autoFocus onClick={removePages}><Icon n="trash" size={15} /> Xoá 2 trang</button>
              </footer>
            </div>
          </div>
        );
      })()}
    </div>
  );
}
