import { useEffect, useMemo, useState, type ReactNode } from "react";
import type { Adjust, Asset, Book, Element, ImageEl, Mask, ShapeEl, TextEl } from "../data/types";
import { PAGE_W } from "../data/types";
import { sheetOf, useBook, usedIds, type Target } from "../store/useBook";
import { Icon } from "../reader/icons";
import { SheetCanvas } from "../reader/SpreadCanvas";
import { reviewBook, reviewContrast, type Issue } from "../design/critic";
import { reformat, suggestions } from "../design/auto";
import { PRESETS, isNeutral } from "../design/adjust";
import { fontInfo, nearWeight } from "../design/fonts";
import { STYLES, restyle } from "../design/styles";
import { mergeChapter, splitChapter } from "../store/pages";
import { reorderZ } from "./ops";
import { FontPicker } from "./FontPicker";
import type { BarActions } from "./SelBar";
import { printGeometry } from "../print/spec";
import { FORMATS } from "../home/formats";
import { downloadPack } from "../home/pack";

type Tab = "props" | "layers" | "assist" | "book";
const MASKS: { label: string; mask: Mask }[] = [
  { label: "Chữ nhật", mask: { kind: "rect" } }, { label: "Bo góc", mask: { kind: "round", r: 48 } }, { label: "Tròn", mask: { kind: "ellipse" } }, { label: "Vòm", mask: { kind: "arch" } },
  { label: "Viên thuốc", mask: { kind: "pill" } }, { label: "Tim", mask: { kind: "heart" } }, { label: "Lục giác", mask: { kind: "hex" } }, { label: "Thoi", mask: { kind: "diamond" } }, { label: "Sao", mask: { kind: "star" } },
];
const BLENDS: [NonNullable<Element["blend"]>, string][] = [["normal", "Bình thường"], ["multiply", "Nhân tối"], ["screen", "Sáng lên"], ["overlay", "Phủ"], ["soft-light", "Sáng dịu"], ["darken", "Giữ phần tối"], ["lighten", "Giữ phần sáng"]];

function Num({ label, value, onChange, step = 1, min, max, unit }: { label: string; value: number; onChange(v: number): void; step?: number; min?: number; max?: number; unit?: string }) {
  return (
    <label className="num"><span>{label}</span>
      <input type="number" value={Math.round(value * 100) / 100} step={step} min={min} max={max} onChange={(e) => { const v = parseFloat(e.target.value); if (!Number.isNaN(v)) onChange(v); }} />
      {unit && <em>{unit}</em>}
    </label>
  );
}
const hex6 = (v: string) => (/^#[0-9a-f]{6}$/i.test(v) ? v : "#000000");
function Color({ label, value, onChange, palette, onNone }: { label: string; value: string; onChange(v: string): void; palette: string[]; onNone?(): void }) {
  return (
    <div className="color"><span>{label}</span>
      <div className="sw">
        {onNone && <button className="none" data-on={!value} onClick={onNone} aria-label="Không màu" title="Không màu" />}
        {palette.map((c) => <button key={c} style={{ background: c }} data-on={value.toLowerCase() === c.toLowerCase()} onClick={() => onChange(c)} aria-label={c} />)}
        <input type="color" aria-label={`${label}: chọn màu bất kỳ`} title="Chọn màu bất kỳ" value={hex6(value)} onChange={(e) => onChange(e.target.value)} />
      </div>
    </div>
  );
}
function Slide({ label, value, min, max, step = 0.02, show, onChange }: { label: string; value: number; min: number; max: number; step?: number; show?: string; onChange(v: number): void }) {
  return <label className="rng"><span>{label}</span><input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(parseFloat(e.target.value))} onDoubleClick={() => onChange(min < 0 ? 0 : min)} /><em>{show ?? Math.round(value * 100)}</em></label>;
}

/** A part of the panel that folds away. Whether it is open is remembered while the editor is in use. */
const openSecs = new Map<string, boolean>();
function Sec({ name, start = true, children }: { name: string; start?: boolean; children: ReactNode }) {
  return <details className="sec" open={openSecs.get(name) ?? start} onToggle={(e) => openSecs.set(name, e.currentTarget.open)}><summary>{name}</summary><div>{children}</div></details>;
}

/** Small previews of every filter on the photo itself. */
function Filters({ el, asset, onPick }: { el: ImageEl; asset: Asset; onPick(a: Adjust | undefined): void }) {
  const assets = { [asset.id]: asset };
  return (
    <div className="filters">
      {PRESETS.map((p) => (
        <button key={p.id} data-on={JSON.stringify(el.adjust ?? null) === JSON.stringify(p.adjust ?? null)} onClick={() => onPick(p.adjust)}>
          <FilterThumb el={el} adjust={p.adjust} assets={assets} />
          <span>{p.name}</span>
        </button>
      ))}
    </div>
  );
}
function FilterThumb({ el, adjust, assets }: { el: ImageEl; adjust?: Adjust; assets: Record<string, Asset> }) {
  const sheet = useMemo(() => ({ bg: "#222", elements: [{ ...el, id: "f", x: 0, y: 0, w: PAGE_W, h: 2000, rot: 0, opacity: 1, blend: undefined, mask: undefined, border: undefined, shadow: undefined, tint: undefined, adjust, crop: el.crop }] }), [el.asset, el.flipX, adjust]);
  return <div className="fthumb"><SheetCanvas sheet={sheet} regionW={PAGE_W} assets={assets} width={58} dpr={1.5} /></div>;
}

export function Inspector({ target, onReplace, onCrop, cropping, jump, act }: {
  target: Target; onReplace(id: string): void; onCrop(id: string): void; cropping: boolean; act: BarActions; jump(t: Target, id?: string): void;
}) {
  const book = useBook((s) => s.book);
  const assets = useBook((s) => s.assets);
  const selection = useBook((s) => s.selection);
  const versions = useBook((s) => s.versions);
  const { select, patchElement: patch, commit, saveVersion, restoreVersion, deleteVersion, replaceBook, say } = useBook.getState();
  const [tab, setTab] = useState<Tab>("props");
  const [vname, setVname] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const t: Target = target;
  const sheet = sheetOf(book, target);
  const ids = selection && JSON.stringify(selection.target) === JSON.stringify(target) ? selection.ids.filter((id) => sheet.elements.some((e) => e.id === id)) : [];
  const many = ids.length > 1, sid = ids.length === 1 ? ids[0] : undefined;
  const el = sheet.elements.find((e) => e.id === sid);
  const palette = useMemo(() => [...new Set(Object.values(book.style.palette).map((c) => c.toUpperCase()))], [book.style]);
  const isSpread = t.kind === "spread";

  const touched = t.kind === "spread" ? { spreads: [t.index] } : { cover: true };

  useEffect(() => { if (ids.length && (tab === "assist" || tab === "book")) setTab("props"); }, [ids.join()]);

  const up = (p: Partial<Element>, key?: string) => el && patch(t, el.id, p, key ?? `i:${el.id}:${Object.keys(p).join()}`);

  const issues = useMemo(() => (tab === "assist" ? reviewBook(book, assets) : []), [book, assets, tab]);
  const [contrast, setContrast] = useState<Issue[]>([]);
  useEffect(() => {
    if (tab !== "assist") return;
    let alive = true;
    const id = setTimeout(() => { void reviewContrast(book, assets, target).then((r) => alive && setContrast(r)); }, 250);
    return () => { alive = false; clearTimeout(id); };
  }, [book, assets, target, tab]);
  const here = [...issues.filter((i) => JSON.stringify(i.target) === JSON.stringify(target)), ...contrast];

  const layouts = useMemo(() => {
    if (!isSpread || tab !== "assist") return [];
    const photos = sheet.elements.filter((e): e is ImageEl => e.type === "image");
    const list = photos.map((p) => assets[p.asset]).filter((a): a is Asset => !!a);
    const keep = sheet.elements.filter((e) => e.type !== "image");
    return list.length === photos.length ? suggestions(list).map((o) => {
      // words and shapes keep their order among themselves but end up above the rearranged photos
      const lift = Math.max(0, Math.max(...o.elements.map((e) => e.z)) + 1 - Math.min(Infinity, ...keep.map((e) => e.z)));
      return { ...o, elements: [...o.elements.map((e, i) => ({ ...e, id: photos[i % photos.length].id, adjust: photos[i]?.adjust, flipX: photos[i]?.flipX })), ...keep.map((e) => ({ ...e, z: e.z + lift }))] as Element[] };
    }) : [];
  }, [sheet, assets, isSpread, tab]);

  const shuffle = () => commit((b) => {
    const s = sheetOf(b, t), im = s.elements.filter((e): e is ImageEl => e.type === "image");
    if (im.length < 2) return;
    const first = { asset: im[0].asset, crop: im[0].crop, label: im[0].label, adjust: im[0].adjust, flipX: im[0].flipX };
    im.forEach((e, i) => { const n = im[i + 1]; Object.assign(e, n ? { asset: n.asset, crop: n.crop, label: n.label, adjust: n.adjust, flipX: n.flipX } : first); });
  }, touched);

  const ZBtn = ({ dir, label, icon }: { dir: "front" | "back" | "up" | "down"; label: string; icon: string }) => (
    <button className="ibtn sm" title={label} aria-label={label} onClick={() => el && commit((b) => {
      const s = sheetOf(b, t); const z = reorderZ(s.elements, el.id, dir); s.elements.forEach((e) => { if (z[e.id] !== undefined) e.z = z[e.id]; });
    }, touched)}><Icon n={icon} size={15} /></button>
  );
  const setBook = (p: Partial<Book>, key: string, all = false) => commit((b) => { Object.assign(b, p); }, { all }, key);
  const theme = isSpread ? book.themes.find((x) => x.id === book.spreads[t.index].themeId) : undefined;
  const setTheme = (p: { title?: string; kicker?: string; accent?: string }) => theme && commit((b) => { b.themes = b.themes.map((x) => (x.id === theme.id ? { ...x, ...p } : x)); }, {}, `th:${theme.id}:${Object.keys(p)}`);
  const firstOfTheme = isSpread && (t.index === 0 || book.spreads[t.index - 1].themeId !== book.spreads[t.index].themeId);
  const geo = printGeometry(book);
  const fmt = FORMATS.find((f) => Math.abs((1200 * f.mm[1]) / f.mm[0] - book.page.h) < 8 && f.mm[0] === book.print.trimMm?.[0]);

  return (
    <aside className="inspector" aria-label="Thuộc tính">
      <div className="tabs">
        {(["props", "layers", "assist", "book"] as Tab[]).map((k) => (
          <button key={k} data-on={tab === k} onClick={() => setTab(k)}>{{ props: many ? `${ids.length} mục` : el ? { image: "Ảnh", text: "Chữ", shape: "Hình" }[el.type] : "Trang", layers: "Lớp", assist: "Bố cục", book: "Sách" }[k]}</button>
        ))}
      </div>

      {tab === "props" && many && (
        <div className="pane">
          <h4>{ids.length} mục đang chọn</h4>
          <p className="tiny">Kéo để dời tất cả cùng lúc, hoặc dùng các nút dưới đây.</p>
          <h5>Canh thẳng</h5>
          <div className="btnrow">{([["alL", "left", "Mép trái"], ["alC", "center", "Giữa ngang"], ["alR", "right", "Mép phải"], ["alT", "top", "Mép trên"], ["alM", "middle", "Giữa dọc"], ["alB", "bottom", "Mép dưới"]] as const).map(([n, a, l]) => <button key={a} className="ibtn sm" title={l} aria-label={l} onClick={() => act.align(a)}><Icon n={n} size={15} /></button>)}</div>
          {ids.length > 2 && <div className="row"><button className="ghost sm" onClick={() => act.align("spreadX")}><Icon n="dsX" size={15} /> Chia đều ngang</button><button className="ghost sm" onClick={() => act.align("spreadY")}><Icon n="dsY" size={15} /> Chia đều dọc</button></div>}
          <div className="row"><button className="ghost" onClick={act.duplicate}><Icon n="copy" size={15} /> Nhân bản</button><button className="ghost danger" onClick={act.remove}><Icon n="trash" size={15} /> Xoá</button></div>
        </div>
      )}

      {tab === "props" && !el && !many && (
        <div className="pane">
          <h4>{isSpread ? "Trang đang mở" : t.side === "front" ? "Bìa trước" : "Bìa sau"}</h4>
          {isSpread && sheet.elements.some((e) => e.type === "image") && <button className="ghost" onClick={() => setTab("assist")}><Icon n="grid" size={15} /> Đổi bố cục trang này</button>}
          <Color label={isSpread ? "Nền trang trái" : "Màu nền"} value={sheet.bg} palette={palette} onChange={(v) => commit((b) => { sheetOf(b, t).bg = v; if (isSpread && sheet.bgRight === undefined) sheetOf(b, t).bgRight = sheet.bg; }, touched, `bg:${JSON.stringify(t)}`)} />
          {isSpread && <Color label="Nền trang phải" value={sheet.bgRight ?? sheet.bg} palette={palette} onChange={(v) => commit((b) => { sheetOf(b, t).bgRight = v; }, touched, `bgR:${JSON.stringify(t)}`)} />}
          {isSpread && theme && (
            <>
              <h5>Chương</h5>
              <input className="name" aria-label="Tên chương" value={theme.title} onChange={(e) => setTheme({ title: e.target.value })} />
              <input className="name" aria-label="Dòng phụ của chương" placeholder="Nơi chốn, thời gian (không bắt buộc)" value={theme.kicker} onChange={(e) => setTheme({ kicker: e.target.value })} />
              <div className="row">
                {!firstOfTheme && <button className="ghost sm" onClick={() => replaceBook(splitChapter(book, t.index, "Chương mới"))}>Tách chương mới từ trang này</button>}
                {theme.index > 1 && <button className="ghost sm" onClick={() => replaceBook(mergeChapter(book, theme.id))}>Gộp vào chương trước</button>}
              </div>
              <p className="tiny">Tên chương hiện ở mục lục của sách 3D.</p>
            </>
          )}
          <h5>Mẹo</h5>
          <p className="tiny">Kéo ảnh từ cột trái vào trang, thả lên một ảnh để thay. Nhấp đúp vào ảnh để cắt khung, vào chữ để sửa. Giữ Shift để chọn nhiều thứ.</p>
        </div>
      )}

      {tab === "props" && el && (
        <div className="pane">
          <div className="btnrow">
            <ZBtn dir="front" label="Đưa lên trên cùng" icon="front" /><ZBtn dir="up" label="Lên một lớp" icon="up" /><ZBtn dir="down" label="Xuống một lớp" icon="down" /><ZBtn dir="back" label="Đưa xuống dưới cùng" icon="layers" />
            <button className="ibtn sm" aria-pressed={!!el.locked} title="Khoá vị trí" aria-label="Khoá" onClick={() => up({ locked: !el.locked })}><Icon n="lock" size={15} /></button>
            <button className="ibtn sm" title="Nhân bản (Ctrl/⌘+D)" aria-label="Nhân bản" onClick={act.duplicate}><Icon n="copy" size={15} /></button>
            <button className="ibtn sm danger" title="Xoá (Delete)" aria-label="Xoá" onClick={act.remove}><Icon n="trash" size={15} /></button>
          </div>

          {el.type === "image" && (() => {
            const a = assets[el.asset], adj = el.adjust ?? {};
            const setAdj = (p: Adjust) => { const n = { ...adj, ...p }; up({ adjust: isNeutral(n) ? undefined : n }, `adj:${el.id}:${Object.keys(p)}`); };
            return (
              <>
                <div className="row">
                  <button className="ghost" onClick={() => onReplace(el.id)}><Icon n="image" size={15} /> Thay ảnh</button>
                  <button className="ghost" aria-pressed={cropping} onClick={() => onCrop(el.id)}>Cắt khung</button>
                  <button className="ghost" aria-pressed={!!el.flipX} onClick={() => up({ flipX: !el.flipX || undefined, crop: { ...el.crop, fx: el.crop.fx } })}>Lật</button>
                </div>
                {!a && <p className="tiny warn">Ảnh này không còn trong sách. Hãy thay bằng ảnh khác.</p>}
                {a && <p className="tiny">{a.name} · {a.w}×{a.h}</p>}
                <Slide label="Phóng" value={el.crop.zoom} min={1} max={5} step={0.02} show={`${el.crop.zoom.toFixed(2)}×`} onChange={(v) => up({ crop: { ...el.crop, zoom: v } }, `crop:${el.id}`)} />
                <div className="row">
                  <button className="ghost sm" onClick={() => up(isSpread ? { x: el.x + el.w / 2 < PAGE_W ? 0 : PAGE_W, y: 0, w: PAGE_W, h: book.page.h, rot: undefined } : { x: 0, y: 0, w: PAGE_W, h: book.page.h, rot: undefined })}>Tràn một trang</button>
                  {isSpread && <button className="ghost sm" onClick={() => up({ x: 0, y: 0, w: 2 * PAGE_W, h: book.page.h, rot: undefined })}>Tràn hai trang</button>}
                  {a && <button className="ghost sm" onClick={() => up({ h: Math.round((el.w * a.h) / a.w), crop: { fx: 0.5, fy: 0.5, zoom: 1 } })}>Hiện trọn ảnh</button>}
                </div>
                <Sec name="Bộ lọc">
                {a && <Filters el={el} asset={a} onPick={(x) => up({ adjust: x })} />}
                </Sec>
                <Sec name="Sáng, màu" start={false}>
                <Slide label="Sáng" value={adj.light ?? 0} min={-1} max={1} onChange={(v) => setAdj({ light: v })} />
                <Slide label="Tương phản" value={adj.contrast ?? 0} min={-1} max={1} onChange={(v) => setAdj({ contrast: v })} />
                <Slide label="Màu sắc" value={adj.color ?? 0} min={-1} max={1} onChange={(v) => setAdj({ color: v })} />
                <Slide label="Ấm / lạnh" value={adj.warm ?? 0} min={-1} max={1} onChange={(v) => setAdj({ warm: v })} />
                <Slide label="Phai" value={adj.fade ?? 0} min={0} max={1} onChange={(v) => setAdj({ fade: v })} />
                <Slide label="Tối góc" value={adj.vignette ?? 0} min={0} max={1} onChange={(v) => setAdj({ vignette: v })} />
                <div className="row"><button className="ghost sm" disabled={!el.adjust} onClick={() => up({ adjust: undefined })}>Về ảnh gốc</button>
                  <button className="ghost sm" onClick={() => commit((b) => { sheetOf(b, t).elements.forEach((e) => { if (e.type === "image") e.adjust = el.adjust; }); }, touched)}>Áp dụng cho cả trang</button></div>
                </Sec>
                <Sec name="Khung, viền" start={false}>
                <div className="chips">{MASKS.map((m) => <button key={m.label} data-on={(el.mask?.kind ?? "rect") === m.mask.kind} onClick={() => up({ mask: m.mask.kind === "rect" ? undefined : m.mask })}>{m.label}</button>)}</div>
                {el.mask?.kind === "round" && <Slide label="Bo góc" value={el.mask.r} min={0} max={400} step={4} show={String(el.mask.r)} onChange={(v) => up({ mask: { kind: "round", r: v } }, `r:${el.id}`)} />}
                <Slide label="Viền" value={el.border?.w ?? 0} min={0} max={60} step={1} show={String(el.border?.w ?? 0)} onChange={(v) => up({ border: v ? { color: el.border?.color ?? "#FFFFFF", w: v } : undefined }, `bd:${el.id}`)} />
                {el.border && <Color label="Màu viền" value={el.border.color} palette={palette} onChange={(v) => up({ border: { ...el.border!, color: v } })} />}
                <label className="chk"><input type="checkbox" checked={!!el.shadow} onChange={(e) => up({ shadow: e.target.checked ? { blur: 46, dx: 0, dy: 16, color: "rgba(8,10,20,.42)" } : undefined })} /> Bóng đổ</label>
                <Slide label="Phủ màu" value={el.tint?.amount ?? 0} min={0} max={1} onChange={(v) => up({ tint: v > 0 ? { color: el.tint?.color ?? book.style.accent, amount: v } : undefined }, `tint:${el.id}`)} />
                {el.tint && <Color label="Màu phủ" value={el.tint.color} palette={palette} onChange={(v) => up({ tint: { ...el.tint!, color: v } })} />}
                </Sec>
              </>
            );
          })()}

          {el.type === "text" && (() => {
            const tx = el as TextEl, info = fontInfo(tx.font);
            return (
              <>
                <textarea rows={3} aria-label="Nội dung chữ" value={tx.text} onChange={(e) => up({ text: e.target.value }, `txt:${tx.id}`)} />
                <div className="sel"><span>Phông chữ</span><FontPicker el={tx} onPick={(p) => up(p as Partial<Element>)} /></div>
                {info.lacks && <p className="tiny warn">Phông này thiếu {info.lacks.length} chữ có dấu: {[...info.lacks].slice(0, 12).join(" ")}{info.lacks.length > 12 ? "…" : ""}. Các chữ đó hiện bằng phông khác.</p>}
                <div className="grid2">
                  <Num label="Cỡ chữ" value={tx.size} min={8} step={2} onChange={(v) => up({ size: v })} />
                  <label className="sel"><span>Độ đậm</span><select value={nearWeight(tx.font, tx.weight)} onChange={(e) => up({ weight: parseInt(e.target.value, 10) })}>{info.weights.map((w) => <option key={w} value={w}>{{ 300: "Mảnh", 400: "Thường", 500: "Vừa", 600: "Đậm vừa", 700: "Đậm", 800: "Rất đậm" }[w] ?? w}</option>)}</select></label>
                  <Num label="Giãn dòng" value={tx.leading ?? 1.15} step={0.05} onChange={(v) => up({ leading: v })} />
                  <Num label="Giãn chữ" value={tx.track ?? 0} step={0.02} unit="em" onChange={(v) => up({ track: v || undefined })} />
                </div>
                <div className="chips">{(["left", "center", "right"] as const).map((x) => <button key={x} data-on={tx.align === x} onClick={() => up({ align: x })}>{{ left: "Trái", center: "Giữa", right: "Phải" }[x]}</button>)}
                  <button data-on={!!tx.italic} onClick={() => up({ italic: !tx.italic || undefined })}><i>Nghiêng</i></button>
                  <button data-on={!!tx.upper} onClick={() => up({ upper: !tx.upper || undefined })}>IN HOA</button>
                  <button data-on={!!tx.outline} onClick={() => up(!tx.outline ? { outline: { color: tx.color, w: 3 }, color: "transparent" } : { outline: undefined, color: tx.outline.color })}>Chữ rỗng</button></div>
                {!tx.outline ? <Color label="Màu chữ" value={tx.color} palette={palette} onChange={(v) => up({ color: v })} />
                  : <><Color label="Màu nét" value={tx.outline.color} palette={palette} onChange={(v) => up({ outline: { ...tx.outline!, color: v } })} /><Slide label="Độ dày nét" value={tx.outline.w} min={1} max={14} step={0.5} show={String(tx.outline.w)} onChange={(v) => up({ outline: { ...tx.outline!, w: v } })} /></>}
                <Sec name="Cho chữ nổi trên ảnh" start={!!(tx.shadow || tx.plate)}>
                  <div className="chips">
                    <button data-on={!tx.shadow && !tx.plate} onClick={() => up({ shadow: undefined, plate: undefined })}>Không</button>
                    <button data-on={!!tx.shadow} onClick={() => up({ shadow: tx.shadow ? undefined : { blur: Math.round(tx.size * 0.28), dx: 0, dy: Math.round(tx.size * 0.05), color: "rgba(0,0,0,.6)" } })}>Bóng mờ</button>
                    <button data-on={!!tx.plate} onClick={() => up({ plate: tx.plate ? undefined : { color: book.style.paper, r: 8 } })}>Nền màu</button>
                  </div>
                  {tx.plate && <><Color label="Màu nền chữ" value={tx.plate.color} palette={palette} onChange={(v) => up({ plate: { ...tx.plate!, color: v } })} />
                    <Slide label="Bo góc" value={tx.plate.r} min={0} max={80} step={2} show={String(tx.plate.r)} onChange={(v) => up({ plate: { ...tx.plate!, r: v } })} /></>}
                </Sec>
              </>
            );
          })()}

          {el.type === "shape" && (() => {
            const sh = el as ShapeEl;
            return (
              <>
                {sh.shape !== "line" && <div className="chips">{(["rect", "round", "ellipse", "arch", "heart", "star", "hex", "diamond"] as const).map((x) => <button key={x} data-on={sh.shape === x} onClick={() => up({ shape: x })}>{{ rect: "Chữ nhật", round: "Bo góc", ellipse: "Tròn", arch: "Vòm", heart: "Tim", star: "Sao", hex: "Lục giác", diamond: "Thoi" }[x]}</button>)}</div>}
                {sh.shape !== "line" && <Color label="Màu nền" value={sh.grad ? "" : sh.fill ?? ""} palette={palette} onNone={() => up({ fill: undefined, grad: undefined, ...(sh.stroke ? {} : { stroke: book.style.ink, strokeW: 4 }) })} onChange={(v) => up({ fill: v, grad: undefined })} />}
                <Color label={sh.shape === "line" ? "Màu nét" : "Màu viền"} value={sh.stroke ?? ""} palette={palette} onNone={sh.shape === "line" ? undefined : () => up({ stroke: undefined })} onChange={(v) => up({ stroke: v, strokeW: sh.strokeW ?? 4 })} />
                {sh.stroke && <Slide label="Độ dày nét" value={sh.strokeW ?? 2} min={0.5} max={40} step={0.5} show={String(sh.strokeW ?? 2)} onChange={(v) => up({ strokeW: v })} />}
              </>
            );
          })()}

          <Sec name="Vị trí, độ trong" start={false}>
          <Slide label="Độ hiện" value={el.opacity ?? 1} min={0} max={1} show={`${Math.round((el.opacity ?? 1) * 100)}%`} onChange={(v) => up({ opacity: v >= 1 ? undefined : v })} />
          <div className="grid2">
            <Num label="X" value={el.x} onChange={(v) => up({ x: v })} /><Num label="Y" value={el.y} onChange={(v) => up({ y: v })} />
            <Num label={el.type === "shape" && el.shape === "line" ? "Dài X" : "Rộng"} value={el.w} onChange={(v) => up({ w: v })} />{el.type !== "text" && <Num label={el.type === "shape" && el.shape === "line" ? "Dài Y" : "Cao"} value={el.h} onChange={(v) => up({ h: v })} />}
            <Num label="Xoay" value={el.rot ?? 0} unit="°" onChange={(v) => up({ rot: v || undefined })} />
          </div>
          <label className="sel"><span>Hoà trộn với phần bên dưới</span><select value={el.blend ?? "normal"} onChange={(e) => up({ blend: e.target.value === "normal" ? undefined : e.target.value as Element["blend"] })}>{BLENDS.map(([v, n]) => <option key={v} value={v}>{n}</option>)}</select></label>
          </Sec>
        </div>
      )}

      {tab === "layers" && (
        <div className="pane layers">
          <h4>Lớp trên trang này</h4>
          {!sheet.elements.length && <p className="tiny">Trang chưa có gì.</p>}
          {[...sheet.elements].sort((a, b) => b.z - a.z).map((e) => (
            <button key={e.id} className="layer" data-on={ids.includes(e.id)} onClick={(ev) => select({ target: t, ids: ev.shiftKey || ev.metaKey || ev.ctrlKey ? (ids.includes(e.id) ? ids.filter((x) => x !== e.id) : [...ids, e.id]) : [e.id] })}>
              <Icon n={e.type === "image" ? "image" : e.type === "text" ? "text" : "shape"} size={15} />
              <span>{e.type === "text" ? e.text.slice(0, 26) || "Chữ trống" : e.label || "Hình"}</span>
              {e.locked && <Icon n="lock" size={13} />}
            </button>
          ))}
        </div>
      )}

      {tab === "assist" && (
        <div className="pane">
          <h4>Bố cục</h4>
          {isSpread && layouts.length > 0 && (
            <>
              <p className="tiny">Bấm để xếp lại ảnh của trang này. Chữ giữ nguyên, hoàn tác được.</p>
              <button className="ghost" onClick={shuffle}>Đổi chỗ các ảnh</button>
              <div className="alts">
                {layouts.map((o) => (
                  <button key={o.id} className="alt" onClick={() => { commit((b) => { (sheetOf(b, t)).elements = structuredClone(o.elements); }, touched); select(null); }}>
                    <SheetCanvas sheet={{ ...sheet, elements: o.elements }} regionW={2 * PAGE_W} assets={assets} width={140} dpr={1} />
                    <span>{o.name}</span>
                  </button>
                ))}
              </div>
            </>
          )}
          {isSpread && !layouts.length && <p className="tiny">Đặt vài ảnh lên trang rồi quay lại đây để xem các cách xếp.</p>}
          {!isSpread && <p className="tiny">Gợi ý bố cục dành cho các trang ruột.</p>}
          <h5>Kiểm tra trang này</h5>
          {here.length === 0 && <p className="tiny ok">Không thấy vấn đề nào.</p>}
          {here.map((i) => <button key={i.id} className="issue" data-s={i.severity} onClick={() => i.elementId && select({ target: t, ids: [i.elementId] })}><Icon n="warn" size={15} /><span>{i.message}{i.hint && <small>{i.hint}</small>}</span></button>)}
          <h5>Cả cuốn</h5>
          {(() => { const list = issues.filter((i) => i.severity !== "info"); return list.length ? list.slice(0, 30).map((i) => <button key={i.id} className="issue" data-s={i.severity} onClick={() => jump(i.target, i.elementId)}><Icon n="warn" size={15} /><span>{i.target.kind === "spread" ? `Trang đôi ${i.target.index + 1}` : "Bìa"} · {i.message}</span></button>) : <p className="tiny ok">Không có điểm nào cần xử lý.</p>; })()}
        </div>
      )}

      {tab === "book" && (
        <div className="pane">
          <h4>Cuốn sách</h4>
          <label className="sel"><span>Tên sách</span><input className="name" value={book.title} onChange={(e) => setBook({ title: e.target.value }, "title")} /></label>
          <label className="sel"><span>Dòng phụ</span><input className="name" value={book.subtitle} onChange={(e) => setBook({ subtitle: e.target.value }, "subtitle")} /></label>
          <p className="tiny">Đây là tên trong danh sách và mục lục. Chữ in trên bìa thì sửa ngay trên bìa.</p>
          <h5>Phong cách</h5>
          <div className="stylegrid">{STYLES.map((s) => <button key={s.id} data-on={book.style.name === s.name} onClick={() => replaceBook(restyle(book, s))} style={{ background: s.paper, color: s.ink }}><b style={{ fontFamily: fontInfo(s.display).css, color: s.accent }}>Aa</b><span>{s.name}</span></button>)}</div>
          <p className="tiny">Đổi màu và phông cho cả sách. Chỗ bạn đã chọn màu riêng thì giữ nguyên.</p>
          <Color label="Màu gáy sách 3D" value={book.style.spine ?? "#161514"} palette={palette} onChange={(v) => commit((b) => { b.style = { ...b.style, spine: v }; }, {}, "spine")} />
          <h5>Khổ sách</h5>
          <label className="sel"><select aria-label="Khổ sách" value={fmt?.id ?? "x"} onChange={(e) => { const f = FORMATS.find((x) => x.id === e.target.value); if (f) replaceBook(reformat(book, assets, Math.round((1200 * f.mm[1]) / f.mm[0]), f.mm)); }}>
            {!fmt && <option value="x">Khổ riêng {geo.trimMm[0] / 10} × {geo.trimMm[1] / 10} cm</option>}
            {FORMATS.map((f) => <option key={f.id} value={f.id}>{f.name} · {f.mm[0] / 10} × {f.mm[1] / 10} cm</option>)}
          </select></label>
          <p className="tiny">{book.pageCount} trang · {usedIds(book).size} ảnh đang dùng · gáy khoảng {geo.cover.spineMm} mm (hỏi lại nhà in).</p>
          <h5>Giữ bản sao</h5>
          <p className="tiny">Sách chỉ nằm trong trình duyệt này. Xoá dữ liệu duyệt web là mất. Xuất gói để cất đi, hoặc mở trên máy khác.</p>
          <div className="row">
            <button className="ghost" disabled={!!busy} onClick={() => { setBusy("a"); void downloadPack(book, true).catch((e) => say(e.message)).finally(() => setBusy(null)); }}><Icon n="download" size={15} /> {busy === "a" ? "Đang gói…" : "Xuất gói kèm ảnh gốc"}</button>
            <button className="ghost" disabled={!!busy} onClick={() => { setBusy("b"); void downloadPack(book, false).catch((e) => say(e.message)).finally(() => setBusy(null)); }}><Icon n="download" size={15} /> {busy === "b" ? "Đang gói…" : "Gói nhẹ"}</button>
          </div>
          <h5>Mốc quay lại</h5>
          <div className="row"><input className="name" placeholder="Ví dụ: trước khi đổi bìa" value={vname} onChange={(e) => setVname(e.target.value)} />
            <button className="ghost" onClick={() => { void saveVersion(vname.trim() || `Bản ${new Date().toLocaleString("vi-VN")}`); setVname(""); }}><Icon n="save" size={15} /> Lưu mốc</button></div>
          {versions.map((v) => (
            <div key={v.id} className="ver"><div><b>{v.name}</b><small>{new Date(v.at).toLocaleString("vi-VN")}</small></div>
              <button className="ghost sm" onClick={() => void restoreVersion(v.id)}>Mở lại</button>
              <button className="ibtn sm danger" aria-label="Xoá mốc" onClick={() => void deleteVersion(v.id)}><Icon n="trash" size={14} /></button></div>
          ))}
        </div>
      )}
    </aside>
  );
}
