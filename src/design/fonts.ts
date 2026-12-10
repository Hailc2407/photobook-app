import "@fontsource/charm/400.css";
import "@fontsource/charm/700.css";
import "@fontsource/playpen-sans/400.css";
import "@fontsource/playpen-sans/700.css";
import "@fontsource/lobster/400.css";
import "@fontsource/josefin-sans/300.css";
import "@fontsource/josefin-sans/400.css";
import "@fontsource/josefin-sans/600.css";
import "@fontsource/yeseva-one/400.css";
import "@fontsource/nunito/400.css";
import "@fontsource/nunito/600.css";
import "@fontsource/nunito/800.css";
import "@fontsource/alfa-slab-one/400.css";
import "@fontsource/prata/400.css";
import "@fontsource/fraunces/300.css";
import "@fontsource/fraunces/400.css";
import "@fontsource/fraunces/600.css";
import "@fontsource/fraunces/800.css";
import "@fontsource/fraunces/300-italic.css";
import "@fontsource/fraunces/400-italic.css";
import "@fontsource/fraunces/600-italic.css";
import "@fontsource/playfair-display/400.css";
import "@fontsource/playfair-display/600.css";
import "@fontsource/playfair-display/800.css";
import "@fontsource/playfair-display/400-italic.css";
import "@fontsource/lora/400.css";
import "@fontsource/lora/600.css";
import "@fontsource/lora/400-italic.css";
import "@fontsource/cormorant-garamond/300.css";
import "@fontsource/cormorant-garamond/400.css";
import "@fontsource/cormorant-garamond/600.css";
import "@fontsource/cormorant-garamond/400-italic.css";
import "@fontsource/be-vietnam-pro/300.css";
import "@fontsource/be-vietnam-pro/400.css";
import "@fontsource/be-vietnam-pro/500.css";
import "@fontsource/be-vietnam-pro/600.css";
import "@fontsource/be-vietnam-pro/700.css";
import "@fontsource/montserrat/300.css";
import "@fontsource/montserrat/400.css";
import "@fontsource/montserrat/600.css";
import "@fontsource/montserrat/800.css";
import "@fontsource/quicksand/400.css";
import "@fontsource/quicksand/600.css";
import "@fontsource/oswald/300.css";
import "@fontsource/oswald/400.css";
import "@fontsource/oswald/600.css";
import "@fontsource/dancing-script/400.css";
import "@fontsource/dancing-script/700.css";
import "@fontsource/great-vibes/400.css";
import "@fontsource/pacifico/400.css";
import "@fontsource/patrick-hand/400.css";
import "@fontsource/bungee/400.css";
import type { FontRole } from "../data/types";
import { entries, set } from "../store/db";

export type FontKind = "serif" | "sans" | "hand" | "fun" | "mine";
export interface FontInfo { id: string; name: string; hint: string; kind: FontKind; weights: number[]; css: string; /** Vietnamese letters a font the user added does not have. */ lacks?: string }
export const FONT_KINDS: [FontKind, string][] = [["serif", "Có chân"], ["sans", "Không chân"], ["hand", "Viết tay"], ["fun", "Trang trí"], ["mine", "Phông của bạn"]];

/** Built-in fonts: all OFL, served with the app (nothing is fetched from elsewhere), all checked to have every Vietnamese letter. */
export const FONTS: FontInfo[] = [
  { id: "fraunces", name: "Fraunces", hint: "Mềm, ấm", kind: "serif", weights: [300, 400, 600, 800], css: '"Fraunces", Georgia, serif' },
  { id: "playfair-display", name: "Playfair Display", hint: "Sang", kind: "serif", weights: [400, 600, 800], css: '"Playfair Display", Georgia, serif' },
  { id: "lora", name: "Lora", hint: "Dễ đọc", kind: "serif", weights: [400, 600], css: '"Lora", Georgia, serif' },
  { id: "cormorant-garamond", name: "Cormorant Garamond", hint: "Mảnh", kind: "serif", weights: [300, 400, 600], css: '"Cormorant Garamond", Georgia, serif' },
  { id: "prata", name: "Prata", hint: "Cổ điển", kind: "serif", weights: [400], css: '"Prata", Georgia, serif' },
  { id: "yeseva-one", name: "Yeseva One", hint: "Đậm, mềm", kind: "serif", weights: [400], css: '"Yeseva One", Georgia, serif' },
  { id: "be-vietnam-pro", name: "Be Vietnam Pro", hint: "Rõ ràng", kind: "sans", weights: [300, 400, 500, 600, 700], css: '"Be Vietnam Pro", Arial, sans-serif' },
  { id: "montserrat", name: "Montserrat", hint: "Hiện đại", kind: "sans", weights: [300, 400, 600, 800], css: '"Montserrat", Arial, sans-serif' },
  { id: "nunito", name: "Nunito", hint: "Thân thiện", kind: "sans", weights: [400, 600, 800], css: '"Nunito", Arial, sans-serif' },
  { id: "quicksand", name: "Quicksand", hint: "Tròn", kind: "sans", weights: [400, 600], css: '"Quicksand", Arial, sans-serif' },
  { id: "josefin-sans", name: "Josefin Sans", hint: "Thanh, cổ", kind: "sans", weights: [300, 400, 600], css: '"Josefin Sans", Arial, sans-serif' },
  { id: "oswald", name: "Oswald", hint: "Hẹp, cao", kind: "sans", weights: [300, 400, 600], css: '"Oswald", Arial, sans-serif' },
  { id: "charm", name: "Charm", hint: "Thư pháp, rõ dấu", kind: "hand", weights: [400, 700], css: '"Charm", cursive' },
  { id: "playpen-sans", name: "Playpen Sans", hint: "Vở học trò", kind: "hand", weights: [400, 700], css: '"Playpen Sans", cursive' },
  { id: "patrick-hand", name: "Patrick Hand", hint: "Bút bi", kind: "hand", weights: [400], css: '"Patrick Hand", cursive' },
  { id: "pacifico", name: "Pacifico", hint: "Cọ tròn", kind: "hand", weights: [400], css: '"Pacifico", cursive' },
  { id: "dancing-script", name: "Dancing Script", hint: "Bay bướm, dấu ư ơ nhỏ", kind: "hand", weights: [400, 700], css: '"Dancing Script", cursive' },
  { id: "great-vibes", name: "Great Vibes", hint: "Chữ ký, dấu ư ơ nhỏ", kind: "hand", weights: [400], css: '"Great Vibes", cursive' },
  { id: "lobster", name: "Lobster", hint: "Bảng hiệu cũ", kind: "fun", weights: [400], css: '"Lobster", cursive' },
  { id: "alfa-slab-one", name: "Alfa Slab One", hint: "Rất đậm", kind: "fun", weights: [400], css: '"Alfa Slab One", Georgia, serif' },
  { id: "bungee", name: "Bungee", hint: "Biển hiệu", kind: "fun", weights: [400], css: '"Bungee", Arial, sans-serif' },
];

/**
 * The words as they must be drawn. "ế" can be stored as one letter or as e + ^ + ´ (names of folders on a Mac always are, and so is some
 * pasted text). Fonts carry the one-letter form; the loose accents came from another font or fell beside the letter.
 */
export const spoken = (text: string, upper?: boolean) => { const s = text.normalize("NFC"); return upper ? s.toLocaleUpperCase("vi") : s; };

/** "display" and "sans" are the two fonts of the original editor, still understood. */
const ALIAS: Record<string, string> = { display: "fraunces", sans: "be-vietnam-pro" };
export const fontInfo = (role: FontRole): FontInfo => FONTS.find((f) => f.id === (ALIAS[role] ?? role)) ?? FONTS[0];
/** The weight a font really has that is nearest to the one wanted. */
export const nearWeight = (role: FontRole, w: number): number => fontInfo(role).weights.reduce((a, b) => (Math.abs(b - w) < Math.abs(a - w) ? b : a));

export const fontShorthand = (role: FontRole, size: number, weight: number, italic?: boolean) =>
  `${italic ? "italic " : ""}${weight} ${size}px ${fontInfo(role).css}`;

const loadedKeys = new Set<string>();

/**
 * Canvas never triggers a font download by itself. Ask the browser to load the exact subset
 * (latin / latin-ext / vietnamese) that the text needs, then it is safe to draw.
 */
export async function ensureFont(role: FontRole, weight: number, italic: boolean | undefined, text: string): Promise<void> {
  const chars = Array.from(new Set(text.normalize("NFC"))).sort().join("");
  const key = `${role}|${weight}|${italic ? 1 : 0}|${chars}`;
  if (loadedKeys.has(key)) return;
  try { await document.fonts.load(fontShorthand(role, 32, weight, italic), chars || "Aa"); } catch { /* the next family in the stack is used */ }
  loadedKeys.add(key);
}

/* ───────────── fonts the user adds (kept in this browser) ───────────── */

const VIET = "ăâđêôơưĂÂĐÊÔƠƯáàảãạấầẩẫậắằẳẵặéèẻẽẹếềểễệíìỉĩịóòỏõọốồổỗộớờởỡợúùủũụứừửữựýỳỷỹỵẤẦẾỀỄỐỒỚỜỨỪỮỰỲỸ";
/** Which Vietnamese letters a font does not have: such a letter comes out exactly as wide as in whatever font is tried next. */
function missing(family: string): string {
  const c = document.createElement("canvas").getContext("2d")!;
  const w = (ch: string, next: string) => { c.font = `100px "${family}", ${next}`; return c.measureText(ch).width; };
  const alone = (ch: string, next: string) => { c.font = `100px ${next}`; return c.measureText(ch).width; };
  return Array.from(VIET).filter((ch) => ["serif", "sans-serif", "monospace", "cursive"].every((next) => Math.abs(w(ch, next) - alone(ch, next)) < 0.01)).join("");
}

async function register(name: string, data: Blob) {
  const face = new FontFace(name, await data.arrayBuffer());
  await face.load();
  document.fonts.add(face);
  const id = `u:${name}`, lacks = missing(name);
  if (!FONTS.some((f) => f.id === id)) FONTS.push({ id, name, hint: lacks ? "Thiếu dấu tiếng Việt" : "Đủ dấu tiếng Việt", kind: "mine", weights: [400], css: `"${name}", sans-serif`, lacks: lacks || undefined });
  loadedKeys.clear();
  return id;
}
export async function addUserFont(file: File): Promise<string> {
  const name = file.name.replace(/\.[^.]+$/, "").replace(/["\\]/g, "").slice(0, 60) || "Phông của tôi";
  const id = await register(name, file);                       // throws when it is not a font
  await set(`font:${name}`, file);
  return id;
}
export async function loadUserFonts() {
  for (const [k, v] of await entries<Blob>()) if (typeof k === "string" && k.startsWith("font:")) await register(k.slice(5), v).catch(() => {});
}
