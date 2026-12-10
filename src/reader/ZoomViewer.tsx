import { useCallback, useEffect, useRef, useState, type PointerEvent as PtrEvent } from "react";
import type { Asset, Book } from "../data/types";
import { PAGE_H } from "../data/types";
import { images } from "../design/images";
import { detailStatus, renderToCanvas, type Job } from "../design/render";
import { Icon } from "./icons";
import { SpreadCanvas, sheetFor, type View } from "./SpreadCanvas";

const MAX_ZOOM = 8;
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const TOUCH = typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches;

/**
 * Spread viewer with wheel/pinch zoom and drag to pan.
 *
 * Two layers: the whole spread drawn once at screen size (instant, used while you move), and a "detail" layer that is
 * redrawn once you stop — only the part of the spread that is on screen, at exactly the screen's pixel density, from the
 * largest photo available (your untouched original when this run can read it). So at any zoom the picture is as sharp as
 * the screen and the file allow, instead of a small bitmap stretched by CSS.
 */
export function ZoomViewer({ book, assets, view, title, canPrev, canNext, onPrev, onNext, onClose }: {
  book: Book; assets: Record<string, Asset>; view: View; title: string;
  canPrev: boolean; canNext: boolean; onPrev(): void; onNext(): void; onClose(): void;
}) {
  const { sheet, w: regionW } = sheetFor(book, view);
  const ratio = regionW / PAGE_H;
  const [box, setBox] = useState({ w: window.innerWidth, h: window.innerHeight });
  const [t, setT] = useState({ s: 1, x: 0, y: 0 });
  const [note, setNote] = useState("");
  const drag = useRef<{ x: number; y: number; ox: number; oy: number } | null>(null);
  const fingers = useRef(new Map<number, { x: number; y: number }>());     // pointers touching the screen, for the two-finger pinch
  const pinch = useRef<{ d: number; mx: number; my: number } | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const detail = useRef<HTMLCanvasElement>(null);
  const scratch = useRef<HTMLCanvasElement | null>(null);
  const token = useRef(0);
  const timer = useRef(0);

  const dpr = Math.min(window.devicePixelRatio || 1, 3);
  const fitW = Math.min(box.w * 0.94, (box.h - 90) * ratio), fitH = fitW / ratio;
  const live = useRef({ t, box, sheet, assets, fitW, fitH, regionW, dpr });
  live.current = { t, box, sheet, assets, fitW, fitH, regionW, dpr };

  useEffect(() => { const on = () => setBox({ w: window.innerWidth, h: window.innerHeight }); window.addEventListener("resize", on); return () => window.removeEventListener("resize", on); }, []);
  useEffect(() => setT({ s: 1, x: 0, y: 0 }), [view]);

  const clampPan = useCallback((v: { s: number; x: number; y: number }) => {
    const { box: b, fitW: fw, fitH: fh } = live.current;
    const mx = Math.max(0, (fw * v.s - b.w) / 2 + 60), my = Math.max(0, (fh * v.s - b.h) / 2 + 60);
    return { s: v.s, x: clamp(v.x, -mx, mx), y: clamp(v.y, -my, my) };
  }, []);

  /** Zoom by `factor` keeping the point under (clientX, clientY) where it is. */
  const zoomAt = useCallback((clientX: number, clientY: number, factor: number) => {
    setT((p) => {
      const s = clamp(p.s * factor, 1, MAX_ZOOM);
      if (s === p.s) return p;
      const b = live.current.box, cx = clientX - b.w / 2, cy = clientY - b.h / 2, k = s / p.s;
      return clampPan({ s, x: cx - (cx - p.x) * k, y: cy - (cy - p.y) * k });
    });
  }, [clampPan]);

  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const on = (e: WheelEvent) => { e.preventDefault(); zoomAt(e.clientX, e.clientY, Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0018))); };
    el.addEventListener("wheel", on, { passive: false });
    return () => el.removeEventListener("wheel", on);
  }, [zoomAt]);

  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (e.key === "+" || e.key === "=") zoomAt(live.current.box.w / 2, live.current.box.h / 2, 1.4);
      else if (e.key === "-" || e.key === "_") zoomAt(live.current.box.w / 2, live.current.box.h / 2, 1 / 1.4);
      else if (e.key === "0") setT({ s: 1, x: 0, y: 0 });
    };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, [zoomAt]);

  /** Draw what is on screen at the screen's own pixel density, then again once the originals have arrived. */
  const run = useCallback(async (mine: number) => {
    const P = live.current, cv = detail.current;
    if (!cv) return;
    if (P.t.s < 1.04) { cv.dataset.on = "false"; setNote(""); return; }
    const d = P.dpr, sw = P.fitW * P.t.s, sh = P.fitH * P.t.s;
    const L = Math.round((P.box.w / 2 + P.t.x - sw / 2) * d), T = Math.round((P.box.h / 2 + P.t.y - sh / 2) * d);   // spread origin on the device pixel grid
    const SW = sw * d, SH = sh * d;
    const X0 = Math.floor(Math.max(0, -L)), Y0 = Math.floor(Math.max(0, -T));
    const X1 = Math.ceil(Math.min(SW, P.box.w * d - L)), Y1 = Math.ceil(Math.min(SH, P.box.h * d - T));
    if (X1 - X0 < 2 || Y1 - Y0 < 2) return;
    const px = SW / P.regionW;
    const job: Job = { sheet: P.sheet, region: { x: X0 / px, y: Y0 / px, w: (X1 - X0) / px, h: (Y1 - Y0) / px }, px, assets: P.assets };
    const tmp = (scratch.current ??= document.createElement("canvas"));
    const show = () => {
      if (cv.width !== tmp.width || cv.height !== tmp.height) { cv.width = tmp.width; cv.height = tmp.height; }
      cv.getContext("2d")!.drawImage(tmp, 0, 0);
      Object.assign(cv.style, { left: `${(L + X0) / d}px`, top: `${(T + Y0) / d}px`, width: `${tmp.width / d}px`, height: `${tmp.height / d}px` });
      cv.dataset.on = "true";
    };
    await renderToCanvas(tmp, job);                                // web sizes first: quick
    if (mine !== token.current) return;
    show();
    const full = { ...job, detail: true };
    if (detailStatus(full).original + detailStatus(full).waiting === 0) { setNote(""); return; }
    setNote("Đang nạp ảnh gốc…");
    await renderToCanvas(tmp, full);                               // then the originals
    if (mine !== token.current) return;
    show();
    setNote(detailStatus(full).waiting ? "Đang nạp ảnh gốc…" : "Ảnh gốc, độ phân giải đầy đủ");
  }, []);

  const schedule = useCallback((hide: boolean, delay = 140) => {
    const mine = ++token.current;                                   // cancels a render in flight
    if (hide && detail.current) detail.current.dataset.on = "false";
    clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void run(mine), delay);
  }, [run]);
  useEffect(() => { schedule(true); return () => clearTimeout(timer.current); }, [t, box, sheet, assets, schedule]);
  useEffect(() => images.onLoad(() => { if (live.current.t.s >= 1.04) schedule(false, 60); }), [schedule]);

  /** Distance between two fingers and the point halfway between them. */
  const spread = () => { const [a, b] = [...fingers.current.values()]; return { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2 }; };
  const down = (e: PtrEvent) => {
    fingers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    try { (e.target as HTMLElement).setPointerCapture(e.pointerId); } catch { /* not an active pointer */ }
    if (fingers.current.size === 2) { drag.current = null; pinch.current = spread(); }
    else if (fingers.current.size === 1) drag.current = { x: e.clientX, y: e.clientY, ox: t.x, oy: t.y };
  };
  const move = (e: PtrEvent) => {
    if (fingers.current.has(e.pointerId)) fingers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pinch.current && fingers.current.size === 2) {              // two fingers: zoom about the point between them, and follow it
      const now = spread(), before = pinch.current;
      zoomAt(now.mx, now.my, now.d / before.d);
      setT((v) => clampPan({ s: v.s, x: v.x + now.mx - before.mx, y: v.y + now.my - before.my }));
      pinch.current = now;
      return;
    }
    if (drag.current && t.s > 1) setT((p) => clampPan({ s: p.s, x: drag.current!.ox + e.clientX - drag.current!.x, y: drag.current!.oy + e.clientY - drag.current!.y }));
  };
  const up = (e: PtrEvent) => {
    fingers.current.delete(e.pointerId);
    pinch.current = null;
    const rest = [...fingers.current.values()][0];                  // one finger left after a pinch: carry on dragging from where it is, without a jump
    drag.current = rest ? { x: rest.x, y: rest.y, ox: live.current.t.x, oy: live.current.t.y } : null;
  };

  const pct = Math.round(t.s * 100);
  return (
    <div className="zoom" ref={root}
      onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}
      onDoubleClick={(e) => zoomAt(e.clientX, e.clientY, t.s > 1 ? 1 / t.s : 2.5)}>
      <div className="zoom-bar" onPointerDown={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
        <button className="ibtn" onClick={onPrev} disabled={!canPrev} aria-label="Trước"><Icon n="left" /></button>
        <span>{title}</span>
        <button className="ibtn" onClick={() => zoomAt(box.w / 2, box.h / 2, 1 / 1.4)} disabled={t.s <= 1} aria-label="Thu nhỏ" title="Thu nhỏ (−)"><Icon n="minus" /></button>
        <button className="zoom-pct" onClick={() => setT({ s: 1, x: 0, y: 0 })} title="Về vừa khung (0)">{pct}%</button>
        <button className="ibtn" onClick={() => zoomAt(box.w / 2, box.h / 2, 1.4)} disabled={t.s >= MAX_ZOOM} aria-label="Phóng to" title="Phóng to (+)"><Icon n="plus" /></button>
        <button className="ibtn" onClick={onNext} disabled={!canNext} aria-label="Sau"><Icon n="right" /></button>
        <button className="ibtn" onClick={onClose} aria-label="Đóng"><Icon n="close" /></button>
      </div>
      <p className="zoom-note" aria-live="polite">{note || (TOUCH ? "chụm hai ngón để phóng · kéo để di chuyển · bấm đúp để phóng nhanh" : "cuộn để phóng · kéo để di chuyển · bấm đúp để phóng nhanh")}</p>
      <div className="zoom-stage" style={{ transform: `translate(${t.x}px, ${t.y}px) scale(${t.s})` }}>
        <SpreadCanvas book={book} assets={assets} view={view} width={fitW} dpr={Math.min(2, dpr)} />
      </div>
      <canvas ref={detail} className="zoom-detail" data-on="false" />
    </div>
  );
}
