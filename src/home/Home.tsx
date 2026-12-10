import { useEffect, useState } from "react";
import { get as dbGet } from "../store/db";
import { unpackProject, useBook, type ProjectMeta } from "../store/useBook";
import { Icon } from "../reader/icons";
import { downloadPack } from "./pack";
import "./home.css";

function Cover({ p }: { p: ProjectMeta }) {
  const [src, setSrc] = useState<string>();
  useEffect(() => {
    let url: string | undefined, alive = true;
    void dbGet<Blob>(`cover:${p.id}`).then((b) => { if (b && alive) { url = URL.createObjectURL(b); setSrc(url); } });
    return () => { alive = false; if (url) URL.revokeObjectURL(url); };
  }, [p]);                                                     // the shelf list is read again once a new cover picture is ready
  return <span className="cover" style={{ aspectRatio: `${p.w} / ${p.h}` }}>{src && <img src={src} alt="" />}</span>;
}

export function Home() {
  const shelf = useBook((s) => s.shelf);
  const { loadShelf, remove, duplicate, say } = useBook.getState();
  const [menu, setMenu] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [room, setRoom] = useState<string | null>(null);
  useEffect(() => { void loadShelf(); }, []);
  useEffect(() => { void navigator.storage?.estimate?.().then((e) => { if (e.usage && e.usage > 1e6) setRoom(`${(e.usage / 1e9).toFixed(e.usage > 1e10 ? 0 : 2)} GB`); }); }, [shelf]);
  useEffect(() => {
    if (!menu) return;
    const off = (e: Event) => { if (!(e.target as HTMLElement).closest?.(".cardmenu, .more")) setMenu(null); };
    window.addEventListener("pointerdown", off);
    return () => window.removeEventListener("pointerdown", off);
  }, [menu]);

  const openPack = async (f: File | undefined) => {
    if (!f) return;
    setBusy("Đang mở gói…");
    try { location.hash = `#/b/${await unpackProject(f)}/edit`; } catch (e) { say(e instanceof Error ? e.message : String(e)); }
    setBusy(null);
  };
  const run = (label: string, job: () => Promise<unknown>) => { setMenu(null); setBusy(label); void job().catch((e) => say(e instanceof Error ? e.message : String(e))).finally(() => setBusy(null)); };

  return (
    <div className="home">
      <header>
        <h1>Photobook Studio</h1>
        <div className="acts">
          <label className="hbtn filelike"><Icon n="upload" size={16} /> Mở gói đã xuất<input type="file" hidden accept=".photobook,.zip" onChange={(e) => { void openPack(e.target.files?.[0]); e.target.value = ""; }} /></label>
          {!!shelf?.length && <a className="hbtn primary" href="#/new"><Icon n="plus" size={16} /> Tạo photobook</a>}
        </div>
      </header>

      {shelf && !shelf.length && (
        <section className="first">
          <h2>Biến một thư mục ảnh thành cuốn sách</h2>
          <p>Chọn thư mục trên máy, sách được dàn sẵn. Sau đó bạn đổi gì cũng được.</p>
          <a className="hbtn primary big" href="#/new">Tạo photobook đầu tiên</a>
        </section>
      )}
      {!!shelf?.length && (
        <ul className="shelf">
          {shelf.map((p) => (
            <li key={p.id}>
              <a className="book" href={`#/b/${p.id}/edit`}><Cover p={p} /></a>
              <div className="meta">
                <a href={`#/b/${p.id}/edit`}><b>{p.title || "Chưa đặt tên"}</b><small>{p.pages} trang · {p.photos} ảnh · {new Date(p.updated).toLocaleDateString("vi-VN")}</small></a>
                <button className="more" aria-label={`Tuỳ chọn cho ${p.title}`} aria-expanded={menu === p.id} onClick={() => setMenu(menu === p.id ? null : p.id)}>⋯</button>
              </div>
              {menu === p.id && (
                <div className="cardmenu" role="menu">
                  <a role="menuitem" href={`#/b/${p.id}`}>Xem sách 3D</a>
                  <button role="menuitem" onClick={() => run("Đang nhân bản…", () => duplicate(p.id))}>Nhân bản</button>
                  <button role="menuitem" onClick={() => run("Đang gói sách…", () => downloadPack({ id: p.id, title: p.title }, true))}>Xuất gói kèm ảnh gốc</button>
                  <button role="menuitem" className="danger" onClick={() => { if (confirm(`Xoá “${p.title}” khỏi trình duyệt này?\nẢnh gốc trên máy bạn vẫn còn nguyên, nhưng cuốn sách thì không lấy lại được.`)) run("Đang xoá…", () => remove(p.id)); else setMenu(null); }}>Xoá sách</button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      <footer>
        <p>Ảnh và sách chỉ nằm trên máy bạn. Trang web này không có máy chủ, không tài khoản, và được khoá để không gửi được dữ liệu ra ngoài.{room && ` Đang dùng ${room} bộ nhớ của trình duyệt.`}</p>
      </footer>
      {busy && <div className="wait-screen"><span className="spin" /><b>{busy}</b></div>}
    </div>
  );
}
