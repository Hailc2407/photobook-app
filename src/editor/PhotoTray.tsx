import { useMemo, useState } from "react";
import type { Asset } from "../data/types";
import { usedIds, useBook, pickedFiles } from "../store/useBook";
import { canPickFolder, naturally } from "../store/photos";
import { Icon } from "../reader/icons";
import { Img } from "./Img";

const PAGE = 90;

/** Ask for a photo folder: the browser's folder window where there is one, else an ordinary "choose files" window. */
export async function pickFolder(): Promise<FileSystemDirectoryHandle | null> {
  try { return await window.showDirectoryPicker({ id: "photos", mode: "read", startIn: "pictures" }); }
  catch (e) { if (e instanceof DOMException && e.name === "AbortError") return null; throw e; }
}

export function PhotoTray({ onPick, replacing, onCancelReplace, onHere, onNewPages }: { onPick(a: Asset): void; replacing: boolean; onCancelReplace(): void; onHere(list: Asset[]): void; onNewPages(list: Asset[]): void }) {
  const assets = useBook((s) => s.assets);
  const book = useBook((s) => s.book);
  const dirs = useBook((s) => s.dirs);
  const importing = useBook((s) => s.importing);
  const { addPhotos, addFolder, rescan, removePhotos, say } = useBook.getState();
  const [folder, setFolder] = useState<string>("*");
  const [show, setShow] = useState(PAGE);
  /** Photos ticked for laying out together; null = not choosing. In the order they were ticked. */
  const [ticked, setTicked] = useState<string[] | null>(null);
  const used = useMemo(() => usedIds(book), [book]);
  const all = useMemo(() => Object.values(assets).sort((a, b) => (a.date ?? "").localeCompare(b.date ?? "") || naturally(a.source, b.source)), [assets]);
  const folders = useMemo(() => [...new Set(all.map((a) => a.folder))].sort(naturally), [all]);
  const unused = all.filter((a) => !used.has(a.id));
  const list = folder === "*" ? all : folder === "!" ? unused : all.filter((a) => a.folder === folder);
  const locked = dirs.filter((d) => !d.ok);

  return (
    <div className="tray">
      {replacing && <p className="replacing">Chọn ảnh để thay. <button className="ghost sm" onClick={onCancelReplace}>Huỷ</button></p>}
      {locked.length > 0 && (
        <div className="unlock">
          <p>Trình duyệt cần bạn cho phép đọc lại thư mục <b>{locked.map((d) => d.name).join(", ")}</b> để dùng ảnh gốc.</p>
          <button className="ghost" onClick={() => void rescan()}>Cho phép đọc</button>
        </div>
      )}
      <div className="row">
        {canPickFolder
          ? <button className="ghost" onClick={() => void pickFolder().then((d) => d && addFolder(d)).catch((e) => say(String(e?.message ?? e)))}><Icon n="plus" size={15} /> Thư mục</button>
          : <label className="ghost filelike"><Icon n="plus" size={15} /> Thư mục<input type="file" multiple hidden {...{ webkitdirectory: "" }} onChange={(e) => { void addPhotos(pickedFiles(e.target.files)); e.target.value = ""; }} /></label>}
        <label className="ghost filelike"><Icon n="image" size={15} /> Ảnh lẻ<input type="file" multiple accept="image/*,.heic,.heif" hidden onChange={(e) => { void addPhotos(pickedFiles(e.target.files)); e.target.value = ""; }} /></label>
        {dirs.length > 0 && <button className="ghost" title="Tìm ảnh mới trong các thư mục đã chọn" onClick={() => void rescan()}>Quét lại</button>}
      </div>
      {importing && <div className="pbar"><i style={{ width: `${(importing.done / Math.max(1, importing.total)) * 100}%` }} /><span>Đang đọc ảnh {importing.done}/{importing.total}</span></div>}
      {all.length > 0 && (
        <label className="sel"><select value={folder} onChange={(e) => { setFolder(e.target.value); setShow(PAGE); }}>
          <option value="*">Tất cả ({all.length})</option>
          <option value="!">Chưa dùng ({unused.length})</option>
          {folders.length > 1 && folders.map((f) => <option key={f} value={f}>{f || "Ảnh lẻ"} ({all.filter((a) => a.folder === f).length})</option>)}
        </select></label>
      )}
      {all.length > 0 && !replacing && (ticked
        ? <div className="pickbar">
            <b>{ticked.length ? `${ticked.length} ảnh đã chọn` : "Bấm vào các ảnh muốn dùng"}</b>
            <div className="row">
              <button className="ghost sm" disabled={!ticked.length} title="Dàn các ảnh này vào trang đang mở" onClick={() => { onHere(ticked.map((id) => assets[id]).filter(Boolean)); setTicked(null); }}>Vào trang này</button>
              <button className="ghost sm" disabled={!ticked.length} title="Thêm trang mới cho các ảnh này" onClick={() => { onNewPages(ticked.map((id) => assets[id]).filter(Boolean)); setTicked(null); }}>Thành trang mới</button>
              <button className="ghost sm" onClick={() => setTicked(list.every((a) => ticked.includes(a.id)) ? [] : list.map((a) => a.id))}>{list.every((a) => ticked.includes(a.id)) ? "Bỏ hết" : "Chọn hết"}</button>
              <button className="ghost sm" onClick={() => setTicked(null)}>Xong</button>
            </div>
          </div>
        : <button className="ghost" onClick={() => setTicked([])}><Icon n="check" size={15} /> Chọn nhiều</button>)}
      <div className="photos">
        {list.slice(0, show).map((a) => (
          <button key={a.id} className="ph" draggable title={`${a.name}\nKéo vào trang, hoặc bấm để đặt lên trang đang mở`} data-used={used.has(a.id)} data-tick={ticked?.includes(a.id)} aria-pressed={ticked ? ticked.includes(a.id) : undefined}
            onDragStart={(e) => { e.dataTransfer.setData("text/x-photo", a.id); e.dataTransfer.effectAllowed = "copy"; }} onClick={() => (ticked && !replacing ? setTicked(ticked.includes(a.id) ? ticked.filter((x) => x !== a.id) : [...ticked, a.id]) : onPick(a))}>
            <Img url={a.variants.thumb.url} alt={a.name} loading="lazy" draggable={false} />
            {ticked?.includes(a.id) && !replacing ? <i className="no">{ticked.indexOf(a.id) + 1}</i> : used.has(a.id) && <i aria-label="Đã dùng"><Icon n="check" size={11} /></i>}
          </button>
        ))}
      </div>
      {list.length > show && <button className="ghost" onClick={() => setShow(show + PAGE)}>Xem thêm {Math.min(PAGE, list.length - show)} ảnh</button>}
      {!all.length && !importing && <p className="tiny">Chưa có ảnh. Chọn một thư mục trên máy, hoặc kéo ảnh thả vào đây.</p>}
      {folder === "!" && unused.length > 0 && <button className="ghost danger sm" onClick={() => { if (confirm(`Bỏ ${unused.length} ảnh chưa dùng khỏi sách này? Tệp trên máy bạn vẫn còn nguyên.`)) removePhotos(unused.map((a) => a.id)); }}>Bỏ các ảnh chưa dùng khỏi danh sách</button>}
    </div>
  );
}
