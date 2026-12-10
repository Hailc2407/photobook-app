import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { PAPER_STOCKS, STRAIGHT_VIEW, createBookEngine, type BookEngine } from "../engine/BookEngine";
import { TextureManager, isSmallDevice, type Sharpness } from "../design/textures";
import { goHome, useBook } from "../store/useBook";
import type { Book } from "../data/types";
import { SpreadCanvas, type View } from "./SpreadCanvas";
import { ZoomViewer } from "./ZoomViewer";
import { PdfDialog } from "../print/PdfDialog";
import { ShareDialog } from "../share/ShareDialog";
import { Icon } from "./icons";
import "./reader.css";

/** In a one-file book the textures are inside the page itself. */
const paperUrl = (n: string) => window.__paper?.[n] ?? `${import.meta.env.BASE_URL}paper/${n}.webp`;

/* View settings live in this browser only. Tilt: camera angle above the table in radians (null = the default tilt). */
const TILT_KEY = "photobook-studio:tilt", SHARP_KEY = "photobook-studio:sharp", LOOK_KEY = "photobook-studio:look", PAGES_KEY = "photobook-studio:pages";
const HIGH_TILT = 1.31;                                   // "Cao": 75°
/** "both": the two pages of a spread side by side, on every screen (the default, phones included). "one": one page at a time, larger. */
type Pages = "both" | "one";
const readPages = (): Pages => { try { return localStorage.getItem(PAGES_KEY) === "one" ? "one" : "both"; } catch { return "both"; } };
/** A phone held upright: the spread is only as wide as the screen, so it comes out small; turned sideways it is much larger. */
const isUpright = () => window.matchMedia("(max-width: 640px) and (orientation: portrait)").matches;
const isTouch = () => window.matchMedia("(pointer: coarse)").matches;
const readTilt = (): number | null => {
  try {
    const v = localStorage.getItem(TILT_KEY);
    const n = v == null || v === "auto" ? NaN : Number(v);
    return Number.isFinite(n) ? Math.min(STRAIGHT_VIEW, Math.max(0.2, n)) : null;
  } catch { return null; }
};
const readSharp = (): Sharpness => {
  try { const v = localStorage.getItem(SHARP_KEY); if (v === "std" || v === "max") return v; } catch { /* private mode */ }
  return isSmallDevice() ? "std" : "max";
};
/** true = the photo's colours as in the file; lit = the brighter, warmer look of a book under a desk lamp. */
const readTrueColor = (): boolean => { try { return localStorage.getItem(LOOK_KEY) !== "lit"; } catch { return true; } };
const save = (key: string, v: string) => { try { localStorage.setItem(key, v); } catch { /* private mode */ } };
/** "Nét nhất" draws the 3D canvas at 2× or more, so photos stay crisp even on a standard-density screen. */
const ratioFor = (s: Sharpness) => (s === "max" ? Math.min(3, Math.max(2, window.devicePixelRatio || 1)) : null);
const straightTilt = (t: number | null) => t != null && t >= STRAIGHT_VIEW - 0.01;
const defaultTilt = () => (window.innerWidth / window.innerHeight < 0.85 ? 1.2 : 1.0);

/** Reader state (0 closed front … N+1 closed back) that shows a given page. */
export function stateOfPage(book: Book, page: number): number {
  const i = book.spreads.findIndex((s) => s.left === page || s.right === page);
  return i < 0 ? 0 : i + 1;
}

export function labelOf(book: Book, k: number, single?: "left" | "right") {
  const N = book.spreads.length;
  if (k <= 0) return { main: "Bìa trước", sub: book.title, theme: null as string | null };
  if (k > N) return { main: "Bìa sau", sub: book.title, theme: null };
  const s = book.spreads[k - 1];
  const th = book.themes.find((t) => t.id === s.themeId);
  const l = s.left === "endpaper" ? null : s.left, r = s.right === "endpaper" ? null : s.right;
  if (single) { const p = single === "left" ? l : r; return { main: p ? `Trang ${p}` : "Bìa lót", sub: th ? `${String(th.index).padStart(2, "0")} · ${th.title}` : "", theme: th?.id ?? null }; }
  const main = l && r ? `Trang ${l}–${r}` : `Trang ${l ?? r}`;
  return { main, sub: th ? `${String(th.index).padStart(2, "0")} · ${th.title}` : "", theme: th?.id ?? null };
}

const viewOfState = (k: number, N: number): View => (k <= 0 ? "cover-front" : k > N ? "cover-back" : k - 1);

export function ReaderView() {
  const book = useBook((s) => s.book);
  const assets = useBook((s) => s.assets);
  const revision = useBook((s) => s.revision);
  const changed = useBook((s) => s.changed);
  const setMode = useBook((s) => s.setMode);
  const k = useBook((s) => s.readerState);
  const setK = useBook((s) => s.setReaderState);
  const N = book.spreads.length;

  const host = useRef<HTMLDivElement>(null);
  const engine = useRef<BookEngine | null>(null);
  const tex = useRef<TextureManager | null>(null);
  const bookRef = useRef(book); bookRef.current = book;
  const assetsRef = useRef(assets); assetsRef.current = assets;

  const [ready, setReady] = useState(false);
  const [progress, setProgress] = useState(0);
  const [failure, setFailure] = useState<string | null>(null);
  const [panel, setPanel] = useState<null | "toc" | "thumbs" | "paper" | "view">(null);
  const [tilt, setTiltState] = useState<number | null>(readTilt);
  const [sharp, setSharpState] = useState<Sharpness>(readSharp);
  const [trueColor, setTrueColorState] = useState<boolean>(readTrueColor);
  const lastTilt = useRef<number | null>(null);          // what "V" returns to after looking straight down
  const setTilt = (v: number | null) => { setTiltState(v); save(TILT_KEY, v == null ? "auto" : String(v)); };
  const setSharp = (v: Sharpness) => { setSharpState(v); save(SHARP_KEY, v); };
  const setTrueColor = (v: boolean) => { setTrueColorState(v); save(LOOK_KEY, v ? "true" : "lit"); };
  const toggleStraight = () => { if (straightTilt(tilt)) setTilt(lastTilt.current); else { lastTilt.current = tilt; setTilt(STRAIGHT_VIEW); } };
  const [zoom, setZoom] = useState(false);
  const [pdf, setPdf] = useState(false);
  const [share, setShare] = useState(false);
  const [hint, setHint] = useState(true);
  const [sound, setSound] = useState(() => localStorage.getItem("photobook-studio:sound") !== "off");
  const [stock, setStock] = useState(() => localStorage.getItem("photobook-studio:paper") ?? "matte");
  const [full, setFull] = useState(false);
  // both pages of the spread by default, on phones too; "1 trang" in the view panel reads one page at a time, larger, still on the 3D book
  const [pages, setPagesState] = useState<Pages>(readPages);
  const compact = pages === "one";
  const setPages = (v: Pages) => { setPagesState(v); save(PAGES_KEY, v); };
  const [upright, setUpright] = useState(isUpright);
  const [side, setSide] = useState<"left" | "right">("right");
  const prevK = useRef(k);
  useEffect(() => { const on = () => setUpright(isUpright()); window.addEventListener("resize", on); return () => window.removeEventListener("resize", on); }, []);
  useEffect(() => {
    if (k > prevK.current && k > 0 && k <= N) setSide(k === 1 ? "right" : "left");
    else if (k < prevK.current && k > 0 && k <= N) setSide("right");
    prevK.current = k;
  }, [k]);
  useEffect(() => { engine.current?.setFocus(compact ? side : "both"); }, [compact, side, ready, k]);

  /* engine lifecycle */
  useEffect(() => {
    const el = host.current;
    if (!el) return;
    let eng: BookEngine;
    try {
      if (new URLSearchParams(location.search).has("nogl")) throw new Error("WebGL đã bị tắt (thử nghiệm ?nogl)");
      eng = createBookEngine({
        container: el,
        pageAspect: bookRef.current.page.w / bookRef.current.page.h,
        spreadCount: N,
        paperUrl,
        stock, sound,
        spineColor: bookRef.current.style.spine,
        elevation: readTilt(),
        trueColor: readTrueColor(),
        pixelRatio: ratioFor(readSharp()),
        onLayout: () => tex.current?.retarget(),
        initialState: useBook.getState().readerState,
        placeholder: (f) => (f === 0 || f === 2 * N + 1 || f === 1 || f === 2 * N ? "#16244a" : "#ece6da"),
        onState: (s) => { setK(s); tex.current?.focus(s); },
        onProgress: (d, t) => setProgress(d / Math.max(1, t)),
        onReady: () => setReady(true),
        onError: (m) => setFailure(m),
        onInteract: () => setHint(false),
      });
    } catch (e) {
      setFailure(e instanceof Error ? e.message : "WebGL không khả dụng");
      return;
    }
    engine.current = eng;
    if (import.meta.env.DEV) Object.assign(window, { __engine: eng });
    const tm = new TextureManager({ target: eng, getBook: () => bookRef.current, getAssets: () => assetsRef.current, pagePx: () => eng.pagePixels(), sharpness: readSharp() });
    tex.current = tm;
    if (import.meta.env.DEV) Object.assign(window, { __tex: tm });
    tm.focus(useBook.getState().readerState);
    return () => { tm.dispose(); eng.dispose(); engine.current = null; tex.current = null; };
  }, []);

  // the design changed (edit mode returned, undo, AI suggestion applied…): redraw exactly what moved
  useEffect(() => {
    const tm = tex.current;
    if (!tm) return;
    if (changed.all) tm.invalidateAll();
    else { changed.spreads.forEach((i) => tm.invalidateSpread(i)); if (changed.cover) tm.invalidateCovers(); }
  }, [revision]);

  // room kept free for the top bar and the dock; a short screen (a phone held sideways) gets smaller bars (reader.css) and so more book
  useEffect(() => {
    const fit = () => { const short = window.matchMedia("(max-height: 520px)").matches; engine.current?.setInsets(short ? 48 : 64, short ? 80 : 128); };
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, [ready]);
  useEffect(() => { engine.current?.setInteractive(!zoom && !panel && !pdf && !share); }, [zoom, panel, pdf, share]);
  useEffect(() => { engine.current?.setElevation(tilt); }, [tilt]);
  useEffect(() => { engine.current?.setTrueColor(trueColor); }, [trueColor]);
  useEffect(() => { engine.current?.setPixelRatio(ratioFor(sharp)); tex.current?.setSharpness(sharp); }, [sharp]);

  const goTo = useCallback((s: number) => { const e = engine.current; if (e) e.goTo(s); else setK(Math.max(0, Math.min(N + 1, s))); }, [N]);
  const next = () => {
    if (compact && k > 0 && k <= N && side === "left" && book.spreads[k - 1].right !== "endpaper") return setSide("right");
    return engine.current ? engine.current.next() : setK(Math.min(N + 1, k + 1));
  };
  const prev = () => {
    if (compact && k > 0 && k <= N && side === "right" && book.spreads[k - 1].left !== "endpaper") return setSide("left");
    return engine.current ? engine.current.prev() : setK(Math.max(0, k - 1));
  };

  /* keyboard */
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (pdf || share || t.closest?.("input, textarea, select, [contenteditable=true]")) return;
      if (e.key === "Escape") { if (zoom) setZoom(false); else if (panel) setPanel(null); return; }
      if (e.key === "ArrowRight" || e.key === "PageDown" || (e.key === " " && !t.closest("button"))) { e.preventDefault(); next(); }
      else if (e.key === "ArrowLeft" || e.key === "PageUp") { e.preventDefault(); prev(); }
      else if (e.key === "Home") { e.preventDefault(); goTo(0); }
      else if (e.key === "End") { e.preventDefault(); goTo(N + 1); }
      else if (e.key === "f" || e.key === "F") toggleFull();
      else if (e.key === "z" || e.key === "Z") setZoom((z) => !z);
      else if (e.key === "t" || e.key === "T") setPanel((p) => (p === "toc" ? null : "toc"));
      else if (e.key === "g" || e.key === "G") setPanel((p) => (p === "thumbs" ? null : "thumbs"));
      else if (e.key === "v" || e.key === "V") toggleStraight();
    };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  });
  useEffect(() => {
    const on = () => setFull(!!document.fullscreenElement);
    document.addEventListener("fullscreenchange", on);
    return () => document.removeEventListener("fullscreenchange", on);
  }, []);
  const toggleFull = () => { if (document.fullscreenElement) void document.exitFullscreen(); else void document.documentElement.requestFullscreen?.(); };

  const lab = labelOf(book, k, compact && k > 0 && k <= N ? side : undefined);
  const total = book.pageCount;
  const pageNow = k <= 0 ? 0 : k > N ? total : (() => { const s = book.spreads[k - 1]; const pick = compact ? (side === "left" ? s.left : s.right) : s.right; return typeof pick === "number" ? pick : typeof s.right === "number" ? s.right : (s.left as number); })();

  const segments = useMemo(() => book.themes.map((t) => ({ t, w: t.pages[1] - t.pages[0] + 1 })), [book]);

  return (
    <div className="reader" data-state={k}>
      <div className="stage" ref={host} aria-label={`${book.title}. ${lab.main}`} role="img" />
      <div className="vignette" />

      {failure && <FlatReader book={book} assets={assets} k={k} setK={setK} message={failure} />}

      <header className="topbar">
        <div className="brand">{!__VIEWER__ && <button className="tbtn" onClick={goHome} title="Về danh sách photobook"><Icon n="left" /><span>Sách của tôi</span></button>}<span className="t">{book.title}</span><span className="s">{book.subtitle}</span></div>
        <nav className="tools" aria-label="Công cụ">
          <button className="tbtn" onClick={() => setPanel(panel === "toc" ? null : "toc")} aria-pressed={panel === "toc"} title="Mục lục (T)"><Icon n="list" /><span>Mục lục</span></button>
          <button className="tbtn" onClick={() => setPanel(panel === "thumbs" ? null : "thumbs")} aria-pressed={panel === "thumbs"} title="Các trang (G)"><Icon n="grid" /><span>Các trang</span></button>
          <button className="tbtn rare" onClick={() => setPanel(panel === "paper" ? null : "paper")} aria-pressed={panel === "paper"} title="Chất liệu giấy"><Icon n="paper" /><span>Giấy</span></button>
          <button className="tbtn" onClick={() => setPanel(panel === "view" ? null : "view")} aria-pressed={panel === "view"} title="Góc nhìn và độ nét (V: nhìn thẳng)"><Icon n="angle" /><span>Góc nhìn</span></button>
          <button className="ibtn" onClick={() => setZoom(true)} title="Phóng to trang (Z)" aria-label="Phóng to"><Icon n="zoom" /></button>
          <button className="ibtn" aria-pressed={sound} onClick={() => { const v = !sound; setSound(v); localStorage.setItem("photobook-studio:sound", v ? "on" : "off"); engine.current?.setSound(v); }} title="Âm thanh lật trang" aria-label="Âm thanh"><Icon n={sound ? "sound" : "mute"} /></button>
          <button className="ibtn rare" onClick={toggleFull} title="Toàn màn hình (F)" aria-label="Toàn màn hình"><Icon n={full ? "shrink" : "expand"} /></button>
          {!__VIEWER__ && <><button className="ibtn" onClick={() => setShare(true)} title="Chia sẻ cuốn sách lật được này" aria-label="Chia sẻ"><Icon n="share" /></button>
          <button className="ibtn" onClick={() => setPdf(true)} title="Tải PDF: bìa, từng spread, bìa sau" aria-label="Tải PDF"><Icon n="download" /></button>
          <button className="tbtn accent" onClick={() => setMode("edit")} title="Chế độ chỉnh sửa"><Icon n="edit" /><span>Chỉnh sửa</span></button></>}
        </nav>
      </header>

      <footer className="dock">
        <div className="row">
          <button className="ibtn big" onClick={prev} disabled={k === 0} aria-label="Trang trước"><Icon n="left" /></button>
          <div className="where" aria-live="polite">
            <b>{lab.main}</b>
            <span>{lab.sub}</span>
          </div>
          <button className="ibtn big" onClick={next} disabled={k === N + 1} aria-label="Trang sau"><Icon n="right" /></button>
        </div>
        <div className="progress" role="group" aria-label="Tiến độ theo chủ đề">
          {segments.map(({ t, w }) => {
            const within = pageNow >= t.pages[0] && pageNow <= t.pages[1];
            const frac = within ? (pageNow - t.pages[0] + 1) / w : pageNow > t.pages[1] ? 1 : 0;
            return (
              <button key={t.id} className="seg" style={{ flexGrow: w }} data-on={within} onClick={() => goTo(stateOfPage(book, t.pages[0]))} title={`${String(t.index).padStart(2, "0")} · ${t.title}`}>
                <i style={{ width: `${frac * 100}%`, background: t.accent }} />
                <em>{t.title}</em>
              </button>
            );
          })}
        </div>
        {hint && ready && <p className="hint">{isTouch()
          ? `Bấm vào trang hoặc kéo góc trang để lật · bấm kính lúp để phóng to${upright && !compact ? " · xoay ngang để trang to hơn" : ""}`
          : "Kéo góc trang để lật · hoặc bấm vào trang · phím ← → · Z phóng to · V nhìn thẳng"}</p>}
      </footer>

      {panel === "toc" && (
        <aside className="panel toc" aria-label="Mục lục">
          <h2>Mục lục</h2>
          <button className="row-btn" onClick={() => { goTo(0); setPanel(null); }}><span className="no">—</span><span className="tt">Bìa trước</span></button>
          {book.themes.map((t) => (
            <button key={t.id} className="row-btn" data-on={lab.theme === t.id} onClick={() => { goTo(stateOfPage(book, t.pages[0])); setPanel(null); }}>
              <span className="no" style={{ color: t.accent }}>{String(t.index).padStart(2, "0")}</span>
              <span className="tt">{t.title}<small>{t.kicker}</small></span>
              <span className="pg">tr. {t.pages[0]}–{t.pages[1]}</span>
            </button>
          ))}
          <button className="row-btn" onClick={() => { goTo(N + 1); setPanel(null); }}><span className="no">—</span><span className="tt">Bìa sau</span></button>
        </aside>
      )}

      {panel === "thumbs" && (
        <aside className="panel thumbs" aria-label="Các trang">
          <h2>Các trang <small>{N} trang đôi</small></h2>
          <div className="grid">
            <button className="th" data-on={k === 0} onClick={() => { goTo(0); setPanel(null); }}>
              <SpreadCanvas book={book} assets={assets} view="cover-front" width={96} dpr={1.5} /><span>Bìa</span>
            </button>
            {book.spreads.map((s, i) => (
              <button key={s.id} className="th" data-on={k === i + 1} onClick={() => { goTo(i + 1); setPanel(null); }}>
                <SpreadCanvas book={book} assets={assets} view={i} width={192} dpr={1.25} />
                <span>{labelOf(book, i + 1).main.replace("Trang ", "")}</span>
              </button>
            ))}
            <button className="th" data-on={k === N + 1} onClick={() => { goTo(N + 1); setPanel(null); }}>
              <SpreadCanvas book={book} assets={assets} view="cover-back" width={96} dpr={1.5} /><span>Bìa sau</span>
            </button>
          </div>
        </aside>
      )}

      {panel === "paper" && (
        <aside className="panel paper" aria-label="Chất liệu giấy">
          <h2>Chất liệu giấy</h2>
          {PAPER_STOCKS.map((p) => (
            <button key={p.id} className="row-btn" data-on={stock === p.id} onClick={() => { setStock(p.id); localStorage.setItem("photobook-studio:paper", p.id); void engine.current?.setStock(p.id); }}>
              <span className="sw" style={{ backgroundColor: p.base, backgroundImage: `url(${paperUrl(p.map ?? p.swatch!)})` }} />
              <span className="tt">{p.name}<small>{p.spec}</small></span>
            </button>
          ))}
        </aside>
      )}

      {panel === "view" && (
        <aside className="panel view" aria-label="Góc nhìn và độ nét">
          <h2>Góc nhìn</h2>
          <div className="seg3" role="group" aria-label="Kiểu nhìn">
            <button aria-pressed={tilt == null} onClick={() => setTilt(null)}>Nghiêng<small>mặc định</small></button>
            <button aria-pressed={tilt != null && Math.abs(tilt - HIGH_TILT) < 0.02} onClick={() => setTilt(HIGH_TILT)}>Cao<small>75°</small></button>
            <button aria-pressed={straightTilt(tilt)} onClick={() => setTilt(STRAIGHT_VIEW)}>Thẳng<small>90° · từ trên xuống</small></button>
          </div>
          <label className="slider">
            <span>Độ nghiêng <b>{Math.round(((tilt ?? defaultTilt()) * 180) / Math.PI)}°</b></span>
            <input type="range" min={25} max={90} step={1} value={Math.round(((tilt ?? defaultTilt()) * 180) / Math.PI)}
              onChange={(e) => { const d = Number(e.target.value); setTilt(d >= 90 ? STRAIGHT_VIEW : (d * Math.PI) / 180); }} aria-label="Độ nghiêng của góc nhìn" />
          </label>
          <p className="note">Nhìn thẳng từ trên xuống thì trang không bị phối cảnh làm méo, sách không lắc theo chuột và ảnh nét nhất. Phím <kbd>V</kbd> đổi qua lại nhanh.</p>
          <h3>Số trang hiển thị</h3>
          <div className="seg3" role="group" aria-label="Số trang hiển thị">
            <button aria-pressed={!compact} onClick={() => setPages("both")}>2 trang<small>cả hai trang cạnh nhau</small></button>
            <button aria-pressed={compact} onClick={() => setPages("one")}>1 trang<small>từng trang, to hơn</small></button>
          </div>
          <h3>Độ nét ảnh</h3>
          <div className="seg3" role="group" aria-label="Độ nét ảnh">
            <button aria-pressed={sharp === "max"} onClick={() => setSharp("max")}>Nét nhất<small>theo kích thước màn hình</small></button>
            <button aria-pressed={sharp === "std"} onClick={() => setSharp("std")}>Nhẹ<small>ít bộ nhớ hơn</small></button>
          </div>
          <h3>Màu ảnh</h3>
          <div className="seg3" role="group" aria-label="Màu ảnh">
            <button aria-pressed={trueColor} onClick={() => setTrueColor(true)}>Trung thực<small>đúng màu trong tệp ảnh</small></button>
            <button aria-pressed={!trueColor} onClick={() => setTrueColor(false)}>Ánh sáng sách<small>sáng, ấm, có bóng</small></button>
          </div>
          <p className="note">Ảnh trên sách không thể có nhiều điểm ảnh hơn màn hình đang hiển thị. Muốn xem đủ chi tiết của ảnh gốc, bấm <kbd>Z</kbd> rồi cuộn để phóng to: sách sẽ nạp ảnh gốc.</p>
        </aside>
      )}

      {pdf && <PdfDialog onClose={() => setPdf(false)} />}
      {share && <ShareDialog onClose={() => setShare(false)} />}

      {zoom && <ZoomViewer book={book} assets={assets} view={viewOfState(k, N)} title={labelOf(book, k).main}
        canPrev={k > 0} canNext={k < N + 1} onPrev={() => goTo(k - 1)} onNext={() => goTo(k + 1)} onClose={() => setZoom(false)} />}

      {!ready && !failure && (
        <div className="loader" role="status"><div><b>{book.title}</b><div className="bar"><i style={{ width: `${progress * 100}%` }} /></div><p>Đang mở sách…</p></div></div>
      )}
    </div>
  );
}

/** No WebGL (or it failed): still a book — spreads one at a time, same designs, same navigation. */
function FlatReader({ book, assets, k, setK, message }: { book: Book; assets: Record<string, import("../data/types").Asset>; k: number; setK(k: number): void; message: string }) {
  const N = book.spreads.length;
  const view = viewOfState(k, N);
  const single = view === "cover-front" || view === "cover-back";
  const w = Math.min(window.innerWidth - 32, (window.innerHeight - 220) * (single ? 0.75 : 1.5));
  return (
    <div className="flat" role="region" aria-label="Chế độ đọc đơn giản">
      <p className="note">{message} — đang dùng chế độ đọc đơn giản.</p>
      <SpreadCanvas book={book} assets={assets} view={view} width={Math.max(260, w)} />
    </div>
  );
}
