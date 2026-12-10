import { useEffect, useMemo, useRef, useState } from "react";
import { useBook } from "../store/useBook";
import { Icon } from "../reader/icons";
import { newKey } from "./crypt";
import { estimate, loadRecord, saveRecord, toFolder, toHtml, toZip, type Quality, type ShareJob, type ShareRecord, type ShareResult, type Step } from "./share";
import "../print/pdf.css";
import "./share.css";

type Kind = "folder" | "html";
type State = { at: "idle" } | { at: "run"; s: Step } | { at: "done"; r: ShareResult; where: string; locked: boolean; kind: Kind } | { at: "fail"; why: string };

const QUALITY: [Quality, string][] = [["full", "Nguyên gốc"], ["sharp", "Nét"], ["small", "Gọn"]];
const ABOUT: Record<Quality, string> = { full: "Lật trang dùng bản nhẹ, phóng to mới tải ảnh đủ điểm ảnh như ảnh gốc.", sharp: "Cạnh dài 2400 điểm ảnh. Đẹp trên mọi màn hình, phóng to vừa phải.", small: "Cạnh dài 1400 điểm ảnh. Nhẹ nhất, hợp gửi nhanh qua tin nhắn." };
const mb = (n: number) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : n >= 1e7 ? `${Math.round(n / 1e6)} MB` : `${(n / 1e6).toFixed(1)} MB`);
const slug = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/đ/gi, "d").replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "").toLowerCase() || "photobook";
const canWriteFolder = "showDirectoryPicker" in window;
/** READER + PAPER: what every export carries besides the book, in bytes. */
const FIXED = 3.3e6;

function save(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob), a = document.createElement("a");
  a.href = url; a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 120_000);
}

/** "Chia sẻ": the finished, turnable book for other people. */
export function ShareDialog({ onClose }: { onClose(): void }) {
  const { book, assets, dirs } = useBook(), project = useBook((s) => s.projectId)!, say = useBook((s) => s.say);
  const [kind, setKind] = useState<Kind>("folder");
  const [quality, setQuality] = useState<Quality>("full");
  const [locked, setLocked] = useState(true);
  const [st, setSt] = useState<State>({ at: "idle" });
  const [rec, setRec] = useState<ShareRecord | null>(null);
  const [site, setSite] = useState("");
  const abort = useRef<AbortController | null>(null), card = useRef<HTMLElement>(null);
  const run = st.at === "run";
  const size = useMemo(() => Math.round((estimate(book, assets, quality) + FIXED) * (kind === "html" ? 4 / 3 : 1)), [book, assets, quality, kind]);
  const shut = dirs.filter((d) => !d.ok);

  useEffect(() => { void loadRecord(project).then((r) => { setRec(r); setSite(r.site ?? ""); setLocked(!r.open); }); }, [project]);
  useEffect(() => () => abort.current?.abort(), []);
  useEffect(() => { card.current?.focus(); }, []);
  useEffect(() => {
    const on = (e: KeyboardEvent) => { if (e.key === "Escape" && !abort.current) onClose(); e.stopPropagation(); };
    window.addEventListener("keydown", on, true);
    return () => window.removeEventListener("keydown", on, true);
  }, [onClose]);

  const pick = (k: Kind) => { setKind(k); setQuality(k === "folder" ? "full" : "sharp"); };

  const go = async (again: boolean) => {
    if (!rec) return;
    const name = `${slug(book.title)}-web`;
    let dir: FileSystemDirectoryHandle | undefined;
    try {
      if (kind === "folder" && canWriteFolder) {
        if (again && rec.dir && (await rec.dir.requestPermission({ mode: "readwrite" })) === "granted") dir = rec.dir;
        else dir = await (await window.showDirectoryPicker({ id: "share", mode: "readwrite" })).getDirectoryHandle(name, { create: true });
        // a folder that already holds something else is left alone
        for await (const h of dir.values()) if (!["index.html", "app", "paper", "book", ".git", ".nojekyll", ".DS_Store"].includes(h.name)) { say(`Thư mục “${dir.name}” ở đó đang chứa thứ khác (${h.name}). Bạn chọn chỗ khác nhé.`); return; }
      }
    } catch (e) {
      if (e instanceof DOMException && e.name === "AbortError") return;
      setSt({ at: "fail", why: e instanceof Error ? e.message : String(e) }); return;
    }
    const ac = (abort.current = new AbortController());
    setSt({ at: "run", s: { done: 0, total: 1, text: "Đang chuẩn bị" } });
    const job: ShareJob = { project, book, assets, quality, locked, signal: ac.signal, onStep: (s) => { if (!ac.signal.aborted) setSt({ at: "run", s }); } };
    const r0: ShareRecord = { ...rec, ...(kind === "folder" ? { open: !locked } : {}), names: { ...rec.names }, sigs: dir && rec.dir && (await rec.dir.isSameEntry(dir).catch(() => false)) ? { ...rec.sigs } : {}, ...(dir ? { dir } : {}) };
    try {
      if (dir) { const r = await toFolder(job, r0, dir); setSt({ at: "done", r, where: dir.name, locked, kind }); }
      else if (kind === "folder") { const r = await toZip(job, r0, name); save(r.blob, `${name}.zip`); setSt({ at: "done", r, where: `${name}.zip`, locked, kind }); }
      else { const r = await toHtml(job, r0), f = `${slug(book.title)}.html`; save(r.blob, f); setSt({ at: "done", r: { ...r, bytes: r.blob.size }, where: f, locked: job.locked, kind }); }
    } catch (e) {
      setSt(ac.signal.aborted ? { at: "idle" } : { at: "fail", why: e instanceof Error ? e.message : String(e) });
    } finally { abort.current = null; setRec(r0); }
  };

  const keep = (r: ShareRecord) => { setRec(r); void saveRecord(project, r); };
  const copy = async (t: string, what: string) => { try { await navigator.clipboard.writeText(t); say(`Đã chép ${what}.`); } catch { say("Không chép được, bạn bôi đen rồi chép tay nhé."); } };
  const address = /^https:\/\/\S+\.\S+/.test(site.trim()) ? site.trim().replace(/#.*$/, "") : "";
  const link = rec && (address ? `${/\.html?$|\/$/.test(address) ? address : `${address}/`}${locked ? `#k=${rec.key}` : ""}` : "");

  const keyBox = rec && (
    <div className="sh-key">
      {locked && <label className="pdf-field"><span>Khoá mở sách</span><div className="sh-line"><input readOnly value={rec.key} onFocus={(e) => e.target.select()} /><button className="pdf-btn" onClick={() => void copy(`#k=${rec.key}`, "khoá")}>Chép khoá</button></div></label>}
      <label className="pdf-field"><span>Đã đăng lên mạng? Dán địa chỉ trang để lấy link gửi đi</span><input value={site} placeholder="https://ten-ban.github.io/photo/" spellCheck={false} onChange={(e) => setSite(e.target.value)} onBlur={() => keep({ ...rec, site: address || undefined })} /></label>
      {link && <div className="sh-line"><input readOnly aria-label="Link gửi đi" value={link} onFocus={(e) => e.target.select()} /><button className="pdf-btn primary" onClick={() => void copy(link, "link")}><Icon n="copy" size={15} /> Chép link</button></div>}
    </div>
  );

  return (
    <div className="pdf-back" role="presentation" onPointerDown={(e) => { if (e.target === e.currentTarget && !run) onClose(); }}>
      <section ref={card} tabIndex={-1} className="pdf-card share" role="dialog" aria-modal="true" aria-labelledby="share-title">
        <header><h2 id="share-title">Chia sẻ</h2>{!run && <button className="pdf-x" onClick={onClose} aria-label="Đóng"><Icon n="close" /></button>}</header>

        {st.at === "idle" && <>
          <div className="sh-kinds" role="radiogroup" aria-label="Cách chia sẻ">
            <button role="radio" aria-checked={kind === "folder"} onClick={() => pick("folder")}><b>Đưa lên web</b><span>Một thư mục để đặt lên GitHub. Người xem bấm link là lật được, kể cả trên điện thoại.</span></button>
            <button role="radio" aria-checked={kind === "html"} onClick={() => pick("html")}><b>Gửi một tệp</b><span>Một tệp HTML chứa cả cuốn. Mở bằng trình duyệt trên máy tính, không cần mạng.</span></button>
          </div>
          <div className="sh-field"><span id="sh-q">Chất lượng ảnh</span>
            <div className="seg3" role="group" aria-labelledby="sh-q">{QUALITY.map(([q, n]) => <button key={q} aria-pressed={quality === q} onClick={() => setQuality(q)}>{n}<small>khoảng {mb(Math.round((estimate(book, assets, q) + FIXED) * (kind === "html" ? 4 / 3 : 1)))}</small></button>)}</div>
            <p className="pdf-note">{ABOUT[quality]} Vị trí chụp được gỡ bỏ.</p>
          </div>
          <div className="sh-field"><span id="sh-l">Ai xem được?</span>
            <div className="sh-kinds" role="radiogroup" aria-labelledby="sh-l">
              <button role="radio" aria-checked={locked} onClick={() => setLocked(true)}><b>Có khoá</b><span>Ảnh và chữ được mã hoá. Chỉ ai có {kind === "folder" ? "link kèm khoá" : "khoá"} mới xem được.</span></button>
              <button role="radio" aria-checked={!locked} onClick={() => setLocked(false)}><b>Không khoá</b><span>{kind === "folder" ? "Link ngắn, bấm là xem. Ai có link cũng xem được." : "Mở tệp là xem ngay, không hỏi khoá."}</span></button>
            </div>
            {!locked && <p className="pdf-note" data-level="low">{kind === "folder" ? "Đã đăng không khoá thì ai cũng xem và tải được ảnh, kể cả người tìm thấy repo trên GitHub. Sau này thêm khoá cũng không thu hồi được bản đã đăng." : "Ai có tệp này cũng xem được ảnh."}</p>}
          </div>
          {kind === "folder" && <p className="pdf-note">{canWriteFolder ? "Bấm nút dưới rồi chọn nơi đặt thư mục." : "Trình duyệt này không ghi thẳng ra thư mục được, nên bạn sẽ nhận một tệp .zip; nhấp đúp để bung ra thư mục."}</p>}
          {quality === "full" && shut.length > 0 && <div className="sh-warn"><p>Cần bạn cho phép đọc lại thư mục {shut.map((d) => d.name).join(", ")} để lấy ảnh gốc.</p><button className="pdf-btn" onClick={() => void useBook.getState().askRead()}>Cho phép đọc</button></div>}
          {kind === "html" && size > 60e6 && <p className="pdf-note" data-level="low">Tệp khá nặng nên sẽ mở chậm. Chọn “Nét” hoặc “Gọn”, hoặc dùng “Đưa lên web”.</p>}
          {kind === "folder" && rec && (rec.dir || rec.site) && <details className="sh-more"><summary>{locked ? "Khoá và link của cuốn này" : "Link của cuốn này"}</summary>{keyBox}
            {locked && <p className="pdf-note">Muốn link cũ không mở được bản mới nữa thì đổi khoá, rồi xuất và đăng lại. <button className="sh-link" onClick={() => { if (confirm("Đổi khoá? Sau khi đăng lại, link cũ sẽ không mở được sách nữa.")) { keep({ ...rec, key: newKey(), names: {}, sigs: {} }); say("Đã đổi khoá. Hãy xuất và đăng lại."); } }}>Đổi khoá</button></p>}</details>}
          <footer>
            {kind === "folder" && rec?.dir && <button className="pdf-btn" onClick={() => void go(false)}>Chọn nơi khác</button>}
            <button className="pdf-btn primary" disabled={!rec} onClick={() => void go(true)}><Icon n={kind === "folder" ? "save" : "download"} /> {kind === "html" ? "Tạo tệp HTML" : rec?.dir ? `Cập nhật “${rec.dir.name}”` : "Tạo thư mục"}</button>
          </footer>
        </>}

        {st.at === "run" && <>
          <div className="pdf-bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round((st.s.done / st.s.total) * 100)}><i style={{ width: `${(st.s.done / st.s.total) * 100}%` }} /></div>
          <p className="pdf-step" aria-live="polite">{st.s.text}</p>
          <p className="pdf-note">Ảnh HEIC phải đổi sang JPEG nên lần đầu có thể mất vài phút.</p>
          <footer><button className="pdf-btn danger" onClick={() => abort.current?.abort()}>Huỷ</button></footer>
        </>}

        {st.at === "done" && <>
          <p className="pdf-ok"><Icon n="check" /> Đã tạo <b>{st.where}</b></p>
          <p className="pdf-note">{st.r.photos} ảnh, ghi mới {mb(st.r.bytes)}{st.r.kept > 0 ? `, giữ nguyên ${st.r.kept} tệp không đổi` : ""}.</p>
          {st.r.noOriginal.length > 0 && <p className="pdf-note" data-level="low">{st.r.noOriginal.length} ảnh không đọc được ảnh gốc nên dùng bản nét: {st.r.noOriginal.slice(0, 4).join(", ")}{st.r.noOriginal.length > 4 ? "…" : ""}.</p>}
          {(st.locked || st.kind === "folder") && <>
            {st.kind === "folder" && <p className="pdf-note">Trên máy Mac: {st.locked ? "bấm “Chép khoá”, rồi " : ""}nhấp đúp “Dang sach len GitHub” trong thư mục Photobook Studio và chọn thư mục này; cuối cùng bạn nhận được link. Nếu tự đăng thì dán địa chỉ trang vào ô dưới.</p>}
            {keyBox}
            {st.locked && <p className="pdf-note" data-level="low">Giữ kỹ khoá, và đừng đưa khoá hay link đầy đủ lên GitHub. Mất khoá thì phải xuất và đăng lại.</p>}
          </>}
          <footer><button className="pdf-btn" onClick={() => setSt({ at: "idle" })}>Quay lại</button><button className="pdf-btn primary" onClick={onClose}>Xong</button></footer>
        </>}

        {st.at === "fail" && <>
          <p className="pdf-note" data-level="poor"><b>Chưa tạo được.</b> {st.why}</p>
          <footer><button className="pdf-btn primary" onClick={() => setSt({ at: "idle" })}>Thử lại</button></footer>
        </>}
      </section>
    </div>
  );
}
