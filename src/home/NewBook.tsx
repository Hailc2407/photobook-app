import { useMemo, useState } from "react";
import { buildBook, type CoverKind } from "../design/auto";
import { STYLES } from "../design/styles";
import { fontInfo } from "../design/fonts";
import { canPickFolder, fromDrop, fromFiles, listFolder, nameDir, naturally, type Incoming, type NamedDir } from "../store/photos";
import { failNote, importAll, newProjectId, useBook, type Importing } from "../store/useBook";
import { pickFolder } from "../editor/PhotoTray";
import { Icon } from "../reader/icons";
import { FORMATS } from "./formats";
import type { Asset } from "../data/types";
import "./home.css";

const leaf = (f: string) => f.normalize("NFC").split("/").pop() || "";
const clampMm = (v: number) => Math.min(500, Math.max(80, v || 200));

export function NewBook() {
  const say = useBook((s) => s.say);
  const [photos, setPhotos] = useState<Incoming[]>([]);
  const [dirs, setDirs] = useState<NamedDir[]>([]);
  const [looking, setLooking] = useState(false);
  const [over, setOver] = useState(false);
  const [title, setTitle] = useState("");
  const [subtitle, setSubtitle] = useState("");
  const [fmt, setFmt] = useState("p34");
  const [cm, setCm] = useState<[number, number]>([20, 25]);
  const [styleId, setStyleId] = useState("ivory");
  const [density, setDensity] = useState(4);
  const [cover, setCover] = useState<CoverKind>("photo");
  const [byFolder, setByFolder] = useState(true);
  const [order, setOrder] = useState<"date" | "name">("date");
  const [blank, setBlank] = useState(20);
  const [progress, setProgress] = useState<Importing | null>(null);

  const folders = useMemo(() => [...new Set(photos.map((p) => p.folder))].sort(naturally), [photos]);
  const style = STYLES.find((s) => s.id === styleId)!;
  const mm: [number, number] = fmt === "x" ? [clampMm(cm[0] * 10), clampMm(cm[1] * 10)] : FORMATS.find((f) => f.id === fmt)!.mm;

  const take = (list: Incoming[], newDirs: NamedDir[] = []) => {
    setPhotos((cur) => { const have = new Set(cur.map((p) => p.path)); return [...cur, ...list.filter((p) => !have.has(p.path))]; });
    if (newDirs.length) setDirs((cur) => [...cur.filter((d) => !newDirs.some((n) => n.name === d.name)), ...newDirs]);
    if (!list.length) say("Không thấy ảnh nào ở đó.");
    const from = newDirs[0]?.name ?? list[0]?.folder.split("/")[0];
    if (!title && from) setTitle(from.normalize("NFC"));
  };
  const takeDirs = async (picked: FileSystemDirectoryHandle[]) => {
    const known = [...dirs];
    for (const h of picked) { const d = await nameDir(h, known); known.push(d); take(await listFolder(h, d.name), [d]); }
  };
  const chooseFolder = async () => {
    try {
      const d = await pickFolder();
      if (!d) return;
      setLooking(true);
      await takeDirs([d]);
    } catch (e) { say(e instanceof Error ? e.message : String(e)); } finally { setLooking(false); }
  };
  const drop = async (e: React.DragEvent) => {
    e.preventDefault(); setOver(false); setLooking(true);
    try { const r = await fromDrop(e.dataTransfer); if (r.photos.length || !r.dirs.length) take(r.photos); await takeDirs(r.dirs); } finally { setLooking(false); }
  };

  const make = async () => {
    const id = newProjectId(), name = title.normalize("NFC").trim() || "Photobook của tôi";
    let r: Awaited<ReturnType<typeof importAll>> = { assets: [], failed: [] };
    if (photos.length) {
      r = await importAll(photos, setProgress);
      if (!r.assets.length) { setProgress(null); return say(failNote(r.failed) || "Không đọc được ảnh nào."); }
    }
    const sort = (a: Asset, b: Asset) => (order === "date" ? (a.date ?? "").localeCompare(b.date ?? "") : 0) || naturally(a.source, b.source);
    const sorted = [...r.assets].sort(sort);
    const chapters = byFolder && folders.length > 1 ? folders.map((f) => ({ title: leaf(f) || "Ảnh khác", photos: sorted.filter((a) => a.folder === f) })).filter((c) => c.photos.length) : [{ title: name, photos: sorted }];
    const h = Math.round((1200 * mm[1]) / mm[0]);
    const book = buildBook({ id, title: name, subtitle: subtitle.trim(), author: "", style, page: { w: 1200, h }, trimMm: mm, chapters, density, cover, blankPages: r.assets.length ? undefined : Math.max(4, Math.round(blank / 2) * 2) });
    try {
      await useBook.getState().create({ id, book, assets: Object.fromEntries(r.assets.map((a) => [a.id, a])), updated: new Date().toISOString() }, dirs);
      if (r.failed.length) say(failNote(r.failed));
    } catch { say("Không lưu được vào trình duyệt. Bộ nhớ có thể đã đầy, hoặc bạn đang ở cửa sổ ẩn danh."); }
    setProgress(null);
  };

  if (progress) return (
    <div className="home busy">
      <div className="making"><h2>Đang đọc ảnh</h2><div className="pbar"><i style={{ width: `${(progress.done / Math.max(1, progress.total)) * 100}%` }} /></div><p>{progress.done} / {progress.total} ảnh. Đừng đóng trang này.</p></div>
    </div>
  );

  return (
    <div className="home new">
      <header><a className="hbtn" href="#/"><Icon n="left" size={16} /> Sách của tôi</a></header>
      <h1>Photobook mới</h1>

      <section>
        <h2>Ảnh</h2>
        <div className="dropzone" data-over={over} onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={(e) => void drop(e)}>
          {!photos.length ? <p>{looking ? "Đang xem thư mục…" : "Chọn thư mục ảnh trên máy, hoặc kéo thả vào đây"}</p>
            : <p><b>{photos.length} ảnh</b>{folders.length > 1 ? ` trong ${folders.length} thư mục: ${folders.slice(0, 4).map((f) => leaf(f) || "ảnh lẻ").join(", ")}${folders.length > 4 ? "…" : ""}` : folders[0] ? ` từ “${leaf(folders[0])}”` : ""}</p>}
          <div className="acts">
            {canPickFolder ? <button className="hbtn primary" onClick={() => void chooseFolder()}>{photos.length ? "Thêm thư mục" : "Chọn thư mục"}</button>
              : <label className="hbtn primary filelike">{photos.length ? "Thêm thư mục" : "Chọn thư mục"}<input type="file" hidden multiple {...{ webkitdirectory: "" }} onChange={(e) => { take(fromFiles(e.target.files ?? [])); e.target.value = ""; }} /></label>}
            <label className="hbtn filelike">Chọn ảnh lẻ<input type="file" hidden multiple accept="image/*,.heic,.heif" onChange={(e) => { take(fromFiles(e.target.files ?? [])); e.target.value = ""; }} /></label>
            {photos.length > 0 && <button className="hbtn" onClick={() => { setPhotos([]); setDirs([]); }}>Bỏ hết</button>}
          </div>
        </div>
        {photos.length > 0 ? (
          <div className="opts">
            <label>Thứ tự<select value={order} onChange={(e) => setOrder(e.target.value as "date")}><option value="date">Theo ngày chụp</option><option value="name">Theo tên tệp</option></select></label>
            <label>Ảnh mỗi trang đôi<select value={density} onChange={(e) => setDensity(Number(e.target.value))}><option value={2}>Thoáng, khoảng 2 ảnh</option><option value={4}>Vừa, khoảng 4 ảnh</option><option value={6}>Dày, khoảng 6 ảnh</option></select></label>
            {folders.length > 1 && <label className="chk"><input type="checkbox" checked={byFolder} onChange={(e) => setByFolder(e.target.checked)} /> Mỗi thư mục là một chương</label>}
          </div>
        ) : <p className="hint">Chưa muốn chọn ảnh? Sách sẽ bắt đầu với <input type="number" min={4} max={300} step={2} value={blank} aria-label="Số trang trống" onChange={(e) => setBlank(Number(e.target.value))} /> trang trống.</p>}
      </section>

      <section>
        <h2>Tên sách</h2>
        <div className="fields">
          <input className="field big" placeholder="Ví dụ: Mùa hè ở Đà Lạt" aria-label="Tên sách" value={title} onChange={(e) => setTitle(e.target.value)} />
          <input className="field" placeholder="Dòng phụ: nơi chốn, năm tháng (không bắt buộc)" aria-label="Dòng phụ" value={subtitle} onChange={(e) => setSubtitle(e.target.value)} />
        </div>
      </section>

      <section>
        <h2>Khổ sách</h2>
        <div className="formats">
          {FORMATS.map((f) => { const s = 46 / Math.max(f.mm[0], f.mm[1]); return <button key={f.id} data-on={fmt === f.id} onClick={() => setFmt(f.id)}><i style={{ width: f.mm[0] * s, height: f.mm[1] * s }} /><b>{f.name}</b><small>{f.mm[0] / 10} × {f.mm[1] / 10} cm</small></button>; })}
          <button data-on={fmt === "x"} onClick={() => setFmt("x")}><i className="q">?</i><b>Tự nhập</b><small>khổ bất kỳ</small></button>
        </div>
        {fmt === "x" && <p className="hint">Một trang rộng <input type="number" min={8} max={50} step={0.5} value={cm[0]} aria-label="Rộng, cm" onChange={(e) => setCm([Number(e.target.value), cm[1]])} /> cm, cao <input type="number" min={8} max={50} step={0.5} value={cm[1]} aria-label="Cao, cm" onChange={(e) => setCm([cm[0], Number(e.target.value)])} /> cm.</p>}
      </section>

      <section>
        <h2>Phong cách</h2>
        <div className="styles">
          {STYLES.map((s) => <button key={s.id} data-on={styleId === s.id} onClick={() => setStyleId(s.id)} style={{ background: s.paper, color: s.ink }}><b style={{ fontFamily: fontInfo(s.display).css, fontWeight: s.weight }}>{s.name}</b><span><i style={{ background: s.ink }} /><i style={{ background: s.accent }} /><i style={{ background: s.end }} /></span></button>)}
        </div>
        {photos.length > 0 && <div className="opts"><label>Bìa<select value={cover} onChange={(e) => setCover(e.target.value as CoverKind)}><option value="photo">Ảnh tràn bìa</option><option value="arch">Ảnh trong khung vòm</option><option value="plain">Chỉ có chữ</option></select></label></div>}
      </section>

      <div className="go"><button className="hbtn primary big" onClick={() => void make()}>{photos.length ? `Tạo sách từ ${photos.length} ảnh` : "Tạo sách trống"}</button></div>
    </div>
  );
}
