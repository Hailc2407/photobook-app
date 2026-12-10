/** The page of a shared book: find the key, open the book's files, hand them to the Studio's reader. */
import { createRoot } from "react-dom/client";
import "../styles.css";
import "./viewer.css";
import { ReaderView } from "../reader/ReaderView";
import { register } from "../design/fonts";
import { setPageHeight } from "../data/types";
import { START, type Start } from "../share/format";
import { keyIn, openKey, unseal } from "../share/crypt";
import { readFrom } from "./db";
import { useBook } from "./useBook";

type Bytes = Uint8Array<ArrayBuffer>;
const locked = document.documentElement.dataset.locked === "yes";
const root = createRoot(document.getElementById("root")!);

/* ───────── the files: inside this page (one-file book) or beside it ───────── */
const inside = new Map<string, HTMLScriptElement | Blob>();
document.querySelectorAll<HTMLScriptElement>("script[data-file]").forEach((s) => inside.set(s.dataset.file!, s));
function unpack(el: HTMLScriptElement): Blob {
  const s = atob(el.textContent!), u = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i);
  el.textContent = "";                                                    // the text form is no longer needed
  return new Blob([u]);
}
async function raw(name: string): Promise<Bytes> {
  let x = inside.get(name);
  if (x instanceof HTMLScriptElement) inside.set(name, (x = unpack(x)));
  if (x) return new Uint8Array(await x.arrayBuffer());
  const r = await fetch(`book/${name}.bin`, name === START ? { cache: "no-cache" } : undefined);
  if (!r.ok) throw new Error(String(r.status));
  return new Uint8Array(await r.arrayBuffer());
}
const paper: Record<string, string> = {};
for (const [n] of [...inside]) if (n.startsWith("paper/")) { paper[n.slice(6)] = URL.createObjectURL(new Blob([unpack(inside.get(n) as HTMLScriptElement)], { type: "image/webp" })); inside.delete(n); }
if (Object.keys(paper).length) window.__paper = paper;

class WrongKey extends Error {}

async function start(keyText: string | null) {
  wait();
  const first = await raw(START);
  let key: CryptoKey | null = null;
  const open = async (b: Bytes) => (key ? unseal(key, b) : b);
  let doc: Start;
  if (locked) {
    if (!keyText) return ask();
    try { key = await openKey(keyText); doc = JSON.parse(new TextDecoder().decode(await open(first))); } catch { throw new WrongKey(); }
  } else doc = JSON.parse(new TextDecoder().decode(first));

  readFrom(async (k) => { const f = doc.files[k]; return f ? new Blob([await open(await raw(f.n))], { type: f.t }) : undefined; });
  if (doc.fonts.length) {
    const pack = await open(await raw(doc.fontFile));
    await Promise.all(doc.fonts.map(async (f) => {
      const data = pack.slice(f.from, f.from + f.size);
      try {
        if (f.user) await register(f.family, new Blob([data]));
        else document.fonts.add(new FontFace(f.family, data, { weight: f.weight, style: f.style, ...(f.range ? { unicodeRange: f.range } : {}) }));
      } catch { /* the next font in line is used */ }
    }));
  }
  setPageHeight(doc.book.page.h);
  document.title = doc.book.title || "Photobook";
  useBook.setState({ book: doc.book, assets: doc.assets });
  root.render(<ReaderView />);
}

const wait = () => root.render(<div className="wait-screen solid"><span className="spin" /><b>Đang mở sách…</b></div>);
function ask(note?: string) {
  root.render(
    <form className="door" onSubmit={(e) => {
      e.preventDefault();
      const k = keyIn(String(new FormData(e.currentTarget).get("k")));
      if (!k) return ask("Khoá chưa đúng. Bạn chép lại toàn bộ link được gửi rồi dán vào đây nhé.");
      history.replaceState(null, "", `#k=${k}`);
      go();
    }}>
      <h1>Cuốn sách này có khoá</h1>
      <p>Dán link đầy đủ hoặc khoá mà người gửi đưa cho bạn.</p>
      <input name="k" aria-label="Link hoặc khoá" autoComplete="off" autoFocus spellCheck={false} />
      {note && <p className="bad" role="alert">{note}</p>}
      <button>Mở sách</button>
    </form>,
  );
}
function go() {
  start(keyIn(location.hash)).catch((e) => {
    if (e instanceof WrongKey) return ask("Khoá này không mở được cuốn sách.");
    root.render(<div className="door"><h1>Không mở được sách</h1><p>{location.protocol === "file:" ? "Thư mục này cần được đặt lên mạng (ví dụ GitHub Pages) mới xem được. Để mở thẳng trên máy, hãy dùng kiểu “một tệp HTML”." : "Không tải được cuốn sách. Bạn kiểm tra kết nối mạng rồi thử lại."}</p><button onClick={() => location.reload()}>Thử lại</button></div>);
  });
}
addEventListener("hashchange", () => { if (keyIn(location.hash)) location.reload(); });
go();
