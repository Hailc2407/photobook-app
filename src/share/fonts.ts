import type { Book } from "../data/types";
import { fontInfo, nearWeight, spoken } from "../design/fonts";
import { get } from "../store/db";
import type { SharedFont } from "./format";

const name = (css: string) => css.split(",")[0].trim().replace(/^["']|["']$/g, "");
const inRange = (range: string, chars: Set<number>) => !range || range.split(",").some((part) => {
  const m = /U\+([\da-f?]+)(?:-([\da-f]+))?/i.exec(part);
  if (!m) return false;
  const lo = parseInt(m[1].replace(/\?/g, "0"), 16), hi = parseInt(m[2] ?? m[1].replace(/\?/g, "F"), 16);
  for (const c of chars) if (c >= lo && c <= hi) return true;
  return false;
});

/** The font files this book (and the reader's own buttons) need, joined into one piece. */
export async function packFonts(book: Book): Promise<{ fonts: SharedFont[]; data: Blob }> {
  const fonts: SharedFont[] = [], parts: Blob[] = [];
  let at = 0;
  const add = (f: Omit<SharedFont, "from" | "size">, b: Blob) => { fonts.push({ ...f, from: at, size: b.size }); parts.push(b); at += b.size; };

  const want = new Map<string, Set<number>>();                             // "family|weight|style" → letters
  const need = (family: string, weight: number, italic: boolean | undefined, text: string) => {
    for (const style of italic ? ["italic", "normal"] : ["normal"]) {
      const k = `${family}|${weight}|${style}`, set = want.get(k) ?? new Set();
      for (const ch of text) set.add(ch.codePointAt(0)!);
      want.set(k, set);
    }
  };
  const ui = "Aăđơưạếổ·–" + [book.title, book.subtitle, ...book.themes.flatMap((t) => [t.title, t.kicker])].join("").normalize("NFC");
  for (const w of [400, 500, 600]) need("Be Vietnam Pro", w, false, ui);
  for (const w of [300, 400]) need("Fraunces", w, false, ui);
  const mine = new Set<string>();
  for (const s of [book.cover.front, book.cover.back, ...book.spreads]) for (const e of s.elements) if (e.type === "text") {
    const f = fontInfo(e.font);
    if (f.id.startsWith("u:")) mine.add(f.id.slice(2));
    else need(name(f.css), nearWeight(f.id, e.weight), e.italic, spoken(e.text, e.upper));
  }
  for (const n of mine) { const b = await get<Blob>(`font:${n}`); if (b) add({ family: n, weight: "400", style: "normal", user: true }, b); }

  for (const sheet of document.styleSheets) {
    let rules: CSSRuleList;
    try { rules = sheet.cssRules; } catch { continue; }
    for (const r of rules) if (r instanceof CSSFontFaceRule) {
      const g = (p: string) => r.style.getPropertyValue(p);
      const family = name(g("font-family")), weight = g("font-weight") || "400", style = g("font-style") || "normal", range = g("unicode-range");
      const chars = want.get(`${family}|${weight}|${style}`);
      if (!chars || !inRange(range, chars)) continue;
      const url = /url\(["']?([^"')]+\.woff2[^"')]*)/.exec(g("src"))?.[1];
      if (!url) continue;
      const res = await fetch(new URL(url, sheet.href ?? location.href));
      if (res.ok) add({ family, weight, style, range: range || undefined }, await res.blob());
    }
  }
  return { fonts, data: new Blob(parts) };
}
