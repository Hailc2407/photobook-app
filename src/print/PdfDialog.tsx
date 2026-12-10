import { useEffect, useMemo, useRef, useState } from "react";
import { useBook } from "../store/useBook";
import { Icon } from "../reader/icons";
import { defaultTrim, preflight, trimsFor } from "./spec";
import { buildBookPdf, type PdfProgress, type PdfReport } from "./pdf/export";
import "./pdf.css";

type State =
  | { kind: "idle" }
  | { kind: "running"; p: PdfProgress; started: number }
  | { kind: "done"; report: PdfReport; url: string; name: string }
  | { kind: "cancelled" }
  | { kind: "error"; message: string };

const mb = (bytes: number) => (bytes >= 1e9 ? `${(bytes / 1e9).toFixed(2)} GB` : `${Math.round(bytes / 1e6)} MB`);
const clock = (ms: number) => { const s = Math.round(ms / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };
const slug = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/đ/gi, "d").replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "") || "photobook";

function save(blob: Blob, name: string): string {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  return url;
}
const again = (url: string, name: string) => { const a = document.createElement("a"); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove(); };

/** "Tải PDF": cover, one landscape page per spread, back cover — photos embedded as the original files. */
export function PdfDialog({ onClose }: { onClose(): void }) {
  const book = useBook((s) => s.book);
  const assets = useBook((s) => s.assets);
  const bookTrim = defaultTrim(book);
  const trims = useMemo(() => trimsFor(book), [book]);
  const presets = useMemo(() => (trims.some((t) => t.mm[0] === bookTrim[0] && t.mm[1] === bookTrim[1]) ? trims : [{ id: "book", label: `${bookTrim[0] / 10} × ${bookTrim[1] / 10} cm (theo sách)`, mm: bookTrim as [number, number] }, ...trims]), [bookTrim[0], bookTrim[1]]);
  const [trimId, setTrimId] = useState(() => presets.find((t) => t.mm[0] === bookTrim[0] && t.mm[1] === bookTrim[1])!.id);
  const trim = presets.find((t) => t.id === trimId)!.mm;
  const [st, setSt] = useState<State>({ kind: "idle" });
  const [, tick] = useState(0);
  const abort = useRef<AbortController | null>(null);
  const url = useRef<string | null>(null);
  const primary = useRef<HTMLButtonElement>(null);
  const running = st.kind === "running";
  const N = book.spreads.length;

  const pre = useMemo(() => preflight(book, assets, trim), [book, assets, trim]);

  useEffect(() => { primary.current?.focus(); }, [st.kind]);
  useEffect(() => () => { abort.current?.abort(); if (url.current) URL.revokeObjectURL(url.current); }, []);
  useEffect(() => {
    if (!running) return;
    const t = window.setInterval(() => tick((n) => n + 1), 1000);
    return () => window.clearInterval(t);
  }, [running]);
  useEffect(() => {
    const on = (e: KeyboardEvent) => { if (e.key === "Escape" && !running) onClose(); e.stopPropagation(); };
    window.addEventListener("keydown", on, true);
    return () => window.removeEventListener("keydown", on, true);
  }, [running, onClose]);

  const start = async () => {
    await useBook.getState().askRead();                            // the PDF uses the original files: ask for them while the click still counts
    const ac = new AbortController();
    abort.current = ac;
    const started = performance.now();
    const first: PdfProgress = { page: 1, pages: N + 2, label: "Bìa trước", step: "Đang chuẩn bị", fraction: 0 };
    setSt({ kind: "running", p: first, started });
    try {
      const { book: b, assets: a } = useBook.getState();
      const res = await buildBookPdf({ book: b, assets: a, trimMm: trim, signal: ac.signal, onProgress: (p) => { if (!ac.signal.aborted) setSt({ kind: "running", p, started }); } });
      if (ac.signal.aborted) return;
      const name = `${slug(b.title)}-${trim[0] / 10}x${trim[1] / 10}cm.pdf`;
      if (url.current) URL.revokeObjectURL(url.current);
      url.current = save(res.blob, name);
      setSt({ kind: "done", report: res.report, url: url.current, name });
    } catch (e) {
      if (ac.signal.aborted || (e instanceof DOMException && e.name === "AbortError")) setSt({ kind: "cancelled" });
      else setSt({ kind: "error", message: e instanceof Error ? e.message : String(e) });
    } finally {
      abort.current = null;
    }
  };
  const cancel = () => abort.current?.abort();

  const pageW = trim[0], pageH = trim[1];
  return (
    <div className="pdf-back" role="presentation" onPointerDown={(e) => { if (e.target === e.currentTarget && !running) onClose(); }}>
      <section className="pdf-card" role="dialog" aria-modal="true" aria-labelledby="pdf-title">
        <header>
          <h2 id="pdf-title">Tải PDF</h2>
          {!running && <button className="pdf-x" onClick={onClose} aria-label="Đóng"><Icon n="close" /></button>}
        </header>

        {st.kind === "idle" && (
          <>
            <ul className="pdf-plan">
              <li><b>Bìa trước</b><span>1 trang · {pageW} × {pageH} mm</span></li>
              <li><b>{N} trang đôi ruột</b><span>mỗi trang PDF chứa 2 trang sách cạnh nhau · {pageW * 2} × {pageH} mm</span></li>
              <li><b>Bìa sau</b><span>1 trang · {pageW} × {pageH} mm</span></li>
            </ul>
            <p className="pdf-total">Tổng cộng <b>{N + 2} trang PDF</b>.</p>
            <label className="pdf-field">
              <span>Khổ một trang sách</span>
              <select value={trimId} onChange={(e) => setTrimId(e.target.value)}>
                {presets.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
              </select>
            </label>
            <p className="pdf-note"><b>Chất lượng:</b> mỗi ảnh được nhúng <b>nguyên tệp gốc</b>: không nén lại, không thu nhỏ, giữ hồ sơ màu (ảnh đã chỉnh màu, HEIC được đổi sang JPEG chất lượng cao nhất vì PDF không chứa HEIC). Vị trí GPS và dữ liệu EXIF được gỡ khỏi bản trong PDF. Chữ và bóng đổ lưu ở 600 dpi, nền và khung vẽ dạng vector.</p>
            <p className="pdf-note" data-level={pre.minPpi >= 220 ? "ok" : pre.minPpi >= 150 ? "low" : "poor"}>
              Ở khổ này, ảnh thấp nhất đạt khoảng <b>{Number.isFinite(pre.minPpi) ? pre.minPpi : "—"} ppi</b>
              {pre.poor + pre.low > 0 ? ` (${pre.poor + pre.low} ảnh dưới 220 ppi; xem tab Bố cục)` : " (đủ nét để in)"}.
            </p>
            <footer>
              <button ref={primary} className="pdf-btn primary" onClick={() => void start()}><Icon n="download" /> Tạo và tải PDF</button>
              <button className="pdf-btn" onClick={onClose}>Đóng</button>
            </footer>
          </>
        )}

        {st.kind === "running" && (
          <>
            <div className="pdf-bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(st.p.fraction * 100)}><i style={{ width: `${st.p.fraction * 100}%` }} /></div>
            <p className="pdf-pct"><b>{Math.round(st.p.fraction * 100)}%</b><span>trang {st.p.page}/{st.p.pages} · {st.p.label}</span></p>
            <p className="pdf-step" aria-live="polite">{st.p.step}</p>
            <p className="pdf-note">Đã chạy {clock(performance.now() - st.started)}. Lần đầu có thể lâu hơn vì ảnh HEIC phải đổi sang JPEG. Có thể huỷ bất cứ lúc nào; huỷ thì không có tệp nào được tạo.</p>
            <footer><button ref={primary} className="pdf-btn danger" onClick={cancel}>Huỷ</button></footer>
          </>
        )}

        {st.kind === "done" && (
          <>
            <p className="pdf-ok"><Icon n="check" /> Đã tạo xong: <b>{mb(st.report.bytes)}</b> · {st.report.pages} trang · {Math.round(st.report.seconds)} giây</p>
            <p className="pdf-note">
              {st.report.photos} ảnh: {st.report.original} nguyên tệp gốc{st.report.converted ? `, ${st.report.converted} từ HEIC (JPEG chất lượng cao nhất)` : ""}
              {st.report.web.length ? `, ${st.report.web.length} chỉ có bản thu nhỏ trong trình duyệt` : ""}.
            </p>
            {st.report.web.length > 0 && <p className="pdf-note" data-level="low">Không tìm thấy tệp gốc của: {st.report.web.slice(0, 6).join(", ")}{st.report.web.length > 6 ? "…" : ""}. Mở tab Ảnh, bấm “Quét lại” để cho phép đọc thư mục ảnh, rồi tạo lại PDF.</p>}
            {st.report.missing.length > 0 && <p className="pdf-note" data-level="poor">{st.report.missing.length} ảnh trong thiết kế không còn trong thư viện nên bị bỏ qua.</p>}
            <p className="pdf-note">Tệp <code>{st.name}</code> đã được tải về. Nếu trình duyệt không tự lưu, bấm “Tải lại”.</p>
            <footer>
              <button ref={primary} className="pdf-btn primary" onClick={() => again(st.url, st.name)}><Icon n="download" /> Tải lại</button>
              <button className="pdf-btn" onClick={onClose}>Đóng</button>
            </footer>
          </>
        )}

        {st.kind === "cancelled" && (
          <>
            <p className="pdf-note">Đã huỷ. Không có tệp nào được tạo.</p>
            <footer>
              <button ref={primary} className="pdf-btn primary" onClick={() => setSt({ kind: "idle" })}>Làm lại</button>
              <button className="pdf-btn" onClick={onClose}>Đóng</button>
            </footer>
          </>
        )}

        {st.kind === "error" && (
          <>
            <p className="pdf-note" data-level="poor"><b>Không tạo được PDF.</b> {st.message}</p>
            <footer>
              <button ref={primary} className="pdf-btn primary" onClick={() => setSt({ kind: "idle" })}>Thử lại</button>
              <button className="pdf-btn" onClick={onClose}>Đóng</button>
            </footer>
          </>
        )}
      </section>
    </div>
  );
}
