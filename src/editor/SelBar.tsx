import { useLayoutEffect, useRef, useState } from "react";
import type { Element, ImageEl, ShapeEl, TextEl } from "../data/types";
import { useBook, type Target } from "../store/useBook";
import { fontInfo } from "../design/fonts";
import type { Rect } from "../design/render";
import { Icon } from "../reader/icons";
import { FontPicker } from "./FontPicker";
import { Pop } from "./Pop";
import type { AlignTo } from "./ops";

export interface BarActions { crop(): void; replace(): void; swap(): void; background(): void; duplicate(): void; remove(): void; order(d: "front" | "back"): void; edit(): void; align(a: AlignTo): void }

const B = ({ n, t, on, go, word }: { n: string; t: string; on?: boolean; go(): void; word?: string }) => <button className="sb" title={t} aria-label={t} aria-pressed={on} onClick={go}><Icon n={n} size={16} />{word && <span>{word}</span>}</button>;

export function Swatches({ value, palette, onChange }: { value: string; palette: string[]; onChange(v: string): void }) {
  return (
    <div className="swatches">
      {palette.map((c) => <button key={c} style={{ background: c }} data-on={value.toLowerCase() === c.toLowerCase()} aria-label={c} onClick={() => onChange(c)} />)}
      <label>Màu khác <input type="color" value={/^#[\da-f]{6}$/i.test(value) ? value : "#000000"} onChange={(e) => onChange(e.target.value)} /></label>
    </div>
  );
}

/** The few things people do most with what is selected, right next to it. Everything else is in the panel on the right. */
export function SelBar({ els, target, box, k, W, H, pad, act }: { els: Element[]; target: Target; box: Rect; k: number; W: number; H: number; /** Empty space above and below the sheet on the stage, in screen px. */ pad: number; act: BarActions }) {
  const ref = useRef<HTMLDivElement>(null), [w, setW] = useState(360);
  const patch = useBook((s) => s.patchElement), style = useBook((s) => s.book.style);
  useLayoutEffect(() => { if (ref.current) setW(ref.current.offsetWidth); });
  const palette = [...new Set(Object.values(style.palette).map((c) => c.toUpperCase()))];
  const el = els.length === 1 ? els[0] : undefined, up = (p: Partial<Element>, key = "") => el && patch(target, el.id, p, `bar:${el.id}:${key || Object.keys(p)}`);

  // above the selection if there is room (clear of the turning handle), else below it, else just inside its top edge
  const t = box.y * k, b = (box.y + box.h) * k, room = 8 - pad;
  const top = t - 86 >= room ? t - 86 : b + 14 <= H + pad - 48 ? b + 14 : Math.max(t, 0) + 10;
  const left = Math.max(-16, Math.min(W - w + 16, (box.x + box.w / 2) * k - w / 2));
  const images = els.filter((e): e is ImageEl => e.type === "image");

  return (
    <div ref={ref} className="selbar" role="toolbar" aria-label="Chỉnh nhanh" style={{ top, left: W < w ? (W - w) / 2 : left }}>
      {el?.type === "image" && <>
        <B n="image" t="Thay ảnh khác" word="Thay" go={act.replace} /><B n="crop" t="Dời và phóng ảnh trong khung (hoặc nhấp đúp)" word="Cắt" go={act.crop} />
        <B n="swap" t="Đổi chỗ với một ảnh khác" word="Đổi chỗ" go={act.swap} /><B n="bg" t="Làm nền trang: phủ kín trang, nằm dưới cùng" word="Nền" go={act.background} /><i />
      </>}
      {el?.type === "text" && (() => {
        const x = el as TextEl, ws = fontInfo(x.font).weights, heavy = ws.filter((v) => v >= 600).at(0) ?? ws.at(-1)!, bold = x.weight >= 600;
        return <>
          <B n="edit" t="Sửa chữ (hoặc nhấp đúp)" word="Sửa" go={act.edit} />
          <FontPicker el={x} className="sb font" onPick={(p) => up(p as Partial<Element>)} />
          <button className="sb" title="Nhỏ hơn" aria-label="Chữ nhỏ hơn" onClick={() => up({ size: Math.max(8, Math.round(x.size / 1.1)) } as Partial<Element>)}>A−</button>
          <button className="sb" title="To hơn" aria-label="Chữ to hơn" onClick={() => up({ size: Math.round(x.size * 1.1) + 1 } as Partial<Element>)}>A+</button>
          {ws.length > 1 && <button className="sb" aria-pressed={bold} title="Đậm" aria-label="Đậm" onClick={() => up({ weight: bold ? ws.includes(400) ? 400 : ws[0] : heavy } as Partial<Element>)}><b>B</b></button>}
          <B n={`t${x.align}`} t="Canh lề" go={() => up({ align: ({ left: "center", center: "right", right: "left" } as const)[x.align] } as Partial<Element>)} />
          <Pop title="Màu chữ" className="sb" width={220} label={<em style={{ background: x.outline?.color ?? x.color }} />}>{() => <Swatches value={x.outline?.color ?? x.color} palette={palette} onChange={(v) => up((x.outline ? { outline: { ...x.outline, color: v } } : { color: v }) as Partial<Element>)} />}</Pop><i />
        </>;
      })()}
      {el?.type === "shape" && (() => {
        const s = el as ShapeEl, line = s.shape === "line";
        return <><Pop title="Màu" className="sb" width={220} label={<em style={{ background: (line ? s.stroke : s.fill) ?? s.stroke ?? "transparent" }} />}>{() => <Swatches value={(line ? s.stroke : s.fill) ?? ""} palette={palette} onChange={(v) => up((line || (!s.fill && !s.grad) ? { stroke: v } : { fill: v, grad: undefined }) as Partial<Element>)} />}</Pop><i /></>;
      })()}
      {els.length > 1 && <>
        <span className="n">{els.length} mục</span>
        {images.length === 2 && els.length === 2 && <B n="swap" t="Đổi chỗ hai ảnh" word="Đổi chỗ" go={act.swap} />}
        <B n="alL" t="Canh thẳng mép trái" go={() => act.align("left")} /><B n="alC" t="Canh giữa theo chiều ngang" go={() => act.align("center")} /><B n="alR" t="Canh thẳng mép phải" go={() => act.align("right")} />
        <B n="alT" t="Canh thẳng mép trên" go={() => act.align("top")} /><B n="alM" t="Canh giữa theo chiều dọc" go={() => act.align("middle")} /><B n="alB" t="Canh thẳng mép dưới" go={() => act.align("bottom")} />
        {els.length > 2 && <><B n="dsX" t="Chia đều theo chiều ngang" go={() => act.align("spreadX")} /><B n="dsY" t="Chia đều theo chiều dọc" go={() => act.align("spreadY")} /></>}<i />
      </>}
      {el && <><B n="front" t="Đưa lên trên cùng" go={() => act.order("front")} /><B n="layers" t="Đưa xuống dưới cùng" go={() => act.order("back")} /></>}
      <B n="copy" t="Nhân bản (Ctrl/⌘+D)" go={act.duplicate} /><B n="trash" t="Xoá (Delete)" go={act.remove} />
    </div>
  );
}
