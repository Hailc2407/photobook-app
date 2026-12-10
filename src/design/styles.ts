import type { Book, Element, Sheet, StyleTokens } from "../data/types";

/** A starting look: colours, two fonts and how photos are laid on the page. Everything can be changed afterwards. */
export interface StylePreset {
  id: string; name: string;
  paper: string; ink: string; accent: string;
  /** Endpapers (inside of the covers) and the back cover. */
  end: string; spine: string;
  display: string; sans: string; weight: number;
  /** bleed: edge to edge · gap: thin gaps · margin: white margins · mix: mostly bleed, a framed page now and then */
  look: "bleed" | "gap" | "margin" | "mix";
  extra: string[];
}

export const STYLES: StylePreset[] = [
  { id: "ivory", name: "Giấy ngà", paper: "#F3EEE4", ink: "#23201C", accent: "#B01E2B", end: "#2B2622", spine: "#2B2622", display: "fraunces", sans: "be-vietnam-pro", weight: 300, look: "mix", extra: ["#E9E1D1", "#FBF8F1", "#B8925A"] },
  { id: "clean", name: "Trắng tối giản", paper: "#FFFFFF", ink: "#161616", accent: "#161616", end: "#E6E6E4", spine: "#D8D8D4", display: "montserrat", sans: "montserrat", weight: 300, look: "margin", extra: ["#F4F4F2", "#8A8A86"] },
  { id: "night", name: "Đêm", paper: "#101216", ink: "#F4EFE6", accent: "#D8B36A", end: "#050607", spine: "#0A0A0C", display: "playfair-display", sans: "be-vietnam-pro", weight: 400, look: "bleed", extra: ["#1B1F27", "#8B8F99"] },
  { id: "blush", name: "Hồng phấn", paper: "#FAEDEA", ink: "#4A2A2E", accent: "#C4646F", end: "#D98C93", spine: "#C4646F", display: "dancing-script", sans: "quicksand", weight: 700, look: "gap", extra: ["#F3D5D0", "#FFF8F6"] },
  { id: "sea", name: "Biển", paper: "#EDF4F5", ink: "#12303A", accent: "#1E7A8C", end: "#12404C", spine: "#12404C", display: "lora", sans: "be-vietnam-pro", weight: 400, look: "mix", extra: ["#CFE3E6", "#F2B872"] },
  { id: "forest", name: "Rừng", paper: "#F0F1E8", ink: "#26301F", accent: "#5E7A3E", end: "#2E3A2D", spine: "#2E3A2D", display: "cormorant-garamond", sans: "be-vietnam-pro", weight: 400, look: "mix", extra: ["#DDE2CC", "#B8925A"] },
  { id: "pop", name: "Rực rỡ", paper: "#FFF6DD", ink: "#1D1A3A", accent: "#FF5A36", end: "#3B2FB5", spine: "#FF5A36", display: "bungee", sans: "quicksand", weight: 400, look: "gap", extra: ["#FFD24A", "#24B39B", "#3B2FB5"] },
  { id: "kraft", name: "Sổ tay", paper: "#DCC7A5", ink: "#3A2616", accent: "#7A3E1D", end: "#6B4A2E", spine: "#4A2F1B", display: "patrick-hand", sans: "patrick-hand", weight: 400, look: "margin", extra: ["#F2E6CF", "#FFFFFF"] },
];

export const tokensOf = (s: StylePreset): StyleTokens => ({
  name: s.name, fonts: { display: s.display, sans: s.sans },
  palette: Object.fromEntries([s.paper, s.ink, s.accent, s.end, ...s.extra, "#FFFFFF", "#111111"].map((c, i) => [`c${i}`, c])),
  paper: s.paper, ink: s.ink, accent: s.accent, spine: s.spine,
});

const eq = (a: string | undefined, b: string) => !!a && a.toLowerCase() === b.toLowerCase();

/** Change the look of a whole book: what still has the old look's colours and fonts follows; what was chosen by hand stays. */
export function restyle(book: Book, s: StylePreset): Book {
  const old = book.style;
  const swap = (c: string | undefined): string | undefined => (eq(c, old.paper) ? s.paper : eq(c, old.ink) ? s.ink : eq(c, old.accent) ? s.accent : eq(c, old.palette.c3 ?? "") ? s.end : c);
  const el = (e: Element): Element => {
    if (e.type === "text") return { ...e, color: swap(e.color)!, font: e.font === old.fonts.display ? s.display : e.font === old.fonts.sans ? s.sans : e.font, weight: e.font === old.fonts.display ? s.weight : e.weight };
    if (e.type === "shape") return { ...e, fill: swap(e.fill), stroke: swap(e.stroke) };
    return e;
  };
  const sheet = <T extends Sheet>(x: T): T => ({ ...x, bg: swap(x.bg)!, bgRight: swap(x.bgRight), elements: x.elements.map(el) });
  return {
    ...book, style: tokensOf(s), spreads: book.spreads.map(sheet), cover: { front: sheet(book.cover.front), back: sheet(book.cover.back) },
    themes: book.themes.map((t) => ({ ...t, accent: s.accent, paper: s.paper, ink: s.ink })),
  };
}
