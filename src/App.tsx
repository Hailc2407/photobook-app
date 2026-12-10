import { Suspense, lazy, useEffect, useState } from "react";
import { useBook } from "./store/useBook";
import { Home } from "./home/Home";
import { NewBook } from "./home/NewBook";

const EditorView = lazy(() => import("./editor/EditorView").then((m) => ({ default: m.EditorView })));
const ReaderView = lazy(() => import("./reader/ReaderView").then((m) => ({ default: m.ReaderView })));

function Notice() {
  const notice = useBook((s) => s.notice);
  const fresh = useBook((s) => s.book === s.notice?.book);          // "Hoàn tác" must not undo something done later
  const [gone, setGone] = useState(0);
  useEffect(() => { if (!notice?.text) return; const t = setTimeout(() => setGone(notice.seq), Math.min(12000, 3500 + notice.text.length * 45)); return () => clearTimeout(t); }, [notice]);
  return notice?.text && notice.seq !== gone ? <div className="toast" role="status" onClick={() => setGone(notice.seq)}>{notice.text}{notice.act && fresh && <button onClick={notice.act.run}>{notice.act.label}</button>}</div> : null;
}

/** #/  the shelf · #/new · #/b/<id> read · #/b/<id>/edit */
async function route() {
  const s = useBook.getState(), m = /^#\/b\/([\w-]+)(\/edit)?$/.exec(location.hash);
  if (m) return s.open(m[1], m[2] ? "edit" : "read");
  await s.flush();
  useBook.setState({ screen: location.hash === "#/new" ? "new" : "home", projectId: null, selection: null });
}

export function App() {
  const screen = useBook((s) => s.screen), mode = useBook((s) => s.mode), id = useBook((s) => s.projectId), title = useBook((s) => s.book.title);
  useEffect(() => { void route(); const on = () => void route(); window.addEventListener("hashchange", on); return () => window.removeEventListener("hashchange", on); }, []);
  useEffect(() => { document.title = screen === "book" && title ? `${title} · Photobook Studio` : "Photobook Studio"; window.scrollTo(0, 0); }, [screen, title]);
  const wait = <div className="wait-screen solid"><span className="spin" /><b>Đang mở…</b></div>;
  return (
    <>
      {screen === "home" ? <Home /> : screen === "new" ? <NewBook /> : screen === "loading" ? wait
        : <Suspense fallback={wait}>{mode === "read" ? <ReaderView key={`r${id}`} /> : <EditorView key={`e${id}`} />}</Suspense>}
      <Notice />
    </>
  );
}
