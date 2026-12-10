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

export interface FontInfo { id: string; name: string; hint: string; weights: number[]; css: string }

/** Built-in fonts: all OFL, served with the app (nothing is fetched from elsewhere), all with Vietnamese letters. */
export const FONTS: FontInfo[] = [
  { id: "fraunces", name: "Fraunces", hint: "Có chân, mềm", weights: [300, 400, 600, 800], css: '"Fraunces", Georgia, serif' },
  { id: "playfair-display", name: "Playfair Display", hint: "Có chân, sang", weights: [400, 600, 800], css: '"Playfair Display", Georgia, serif' },
  { id: "lora", name: "Lora", hint: "Có chân, dễ đọc", weights: [400, 600], css: '"Lora", Georgia, serif' },
  { id: "cormorant-garamond", name: "Cormorant Garamond", hint: "Có chân, mảnh", weights: [300, 400, 600], css: '"Cormorant Garamond", Georgia, serif' },
  { id: "be-vietnam-pro", name: "Be Vietnam Pro", hint: "Không chân", weights: [300, 400, 500, 600, 700], css: '"Be Vietnam Pro", Arial, sans-serif' },
  { id: "montserrat", name: "Montserrat", hint: "Không chân, đậm", weights: [300, 400, 600, 800], css: '"Montserrat", Arial, sans-serif' },
  { id: "quicksand", name: "Quicksand", hint: "Không chân, tròn", weights: [400, 600], css: '"Quicksand", Arial, sans-serif' },
  { id: "oswald", name: "Oswald", hint: "Không chân, hẹp", weights: [300, 400, 600], css: '"Oswald", Arial, sans-serif' },
  { id: "dancing-script", name: "Dancing Script", hint: "Viết tay", weights: [400, 700], css: '"Dancing Script", cursive' },
  { id: "great-vibes", name: "Great Vibes", hint: "Chữ ký", weights: [400], css: '"Great Vibes", cursive' },
  { id: "pacifico", name: "Pacifico", hint: "Cọ tròn", weights: [400], css: '"Pacifico", cursive' },
  { id: "patrick-hand", name: "Patrick Hand", hint: "Bút bi", weights: [400], css: '"Patrick Hand", cursive' },
  { id: "bungee", name: "Bungee", hint: "Biển hiệu", weights: [400], css: '"Bungee", Arial, sans-serif' },
];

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
  const chars = Array.from(new Set(text)).sort().join("");
  const key = `${role}|${weight}|${italic ? 1 : 0}|${chars}`;
  if (loadedKeys.has(key)) return;
  try { await document.fonts.load(fontShorthand(role, 32, weight, italic), chars || "Aa"); } catch { /* the next family in the stack is used */ }
  loadedKeys.add(key);
}

/* ───────────── fonts the user adds (kept in this browser) ───────────── */

async function register(name: string, data: Blob) {
  const face = new FontFace(name, await data.arrayBuffer());
  await face.load();
  document.fonts.add(face);
  const id = `u:${name}`;
  if (!FONTS.some((f) => f.id === id)) FONTS.push({ id, name, hint: "Phông của bạn", weights: [400], css: `"${name}", sans-serif` });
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
