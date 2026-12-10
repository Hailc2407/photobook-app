/**
 * The single source of truth for the photobook.
 *
 * Reader (3D), editor (2D canvas) and the future print/PDF renderer all consume this one document.
 * Coordinates are design units, independent of any screen or paper size:
 *   one page  = book.page.w × book.page.h   (w is always 1200; h follows the book's format)
 *   one spread = 2·page.w × page.h           (the left page spans x∈[0,w], the right x∈[w,2w])
 * Elements may cross the gutter. Anything meant to bleed simply overshoots the page rectangle;
 * the print renderer extends edge-touching images into the bleed (see print/spec.ts).
 */

/** A chapter of the book ("theme" in the code). */
export type ThemeId = string;

/* ───────────── assets ───────────── */

export interface AssetVariant { url: string; w: number; h: number; bytes: number }
export interface AssetFace { x: number; y: number; w: number; h: number; q: number }   // normalised 0..1

export interface Asset {
  id: string;
  name: string;
  /** Path inside the folder that was picked ("Trip/day 1/IMG_1.jpg"), or just the file name. Also how a rescan recognises a photo. */
  source: string;
  /** Folder it came from, used to group the photo tray and to propose chapters. "" = loose files. */
  folder: string;
  w: number; h: number;                         // pixels of the oriented original
  orient?: number;
  size: number; mtime: number;                  // of the original file
  date: string | null;                          // EXIF capture time when there is one, else the file's date
  variants: { thumb: AssetVariant; md: AssetVariant; xl: AssetVariant };
  avg: string;
  faces: AssetFace[];
  focus: { x: number; y: number };
  cutout?: { url: string; w: number; h: number };
  /** Key of the photo's records in this browser's database. */
  userKey: string;
}

/* ───────────── elements ───────────── */

export type Mask =
  | { kind: "rect" }
  | { kind: "round"; r: number }
  | { kind: "ellipse" }
  | { kind: "arch" }          // flat bottom, semicircular top
  | { kind: "pill" }
  | { kind: "heart" } | { kind: "hex" } | { kind: "diamond" } | { kind: "star" };

/** Crop is expressed against the photo, not the frame, so it survives any resize. */
export interface Crop { fx: number; fy: number; zoom: number }   // focal point (0..1) and zoom ≥ 1 over cover-fit

export interface Shadow { blur: number; dx: number; dy: number; color: string }
export type Blend = "normal" | "multiply" | "screen" | "overlay" | "soft-light" | "darken" | "lighten";
/** Id of a font in design/fonts.ts (built in), or "u:<family>" for a font file the user added. */
export type FontRole = string;
/** Non-destructive photo adjustments, each -1…1 (0 = untouched); fade, vignette and mono are 0…1. */
export interface Adjust { light?: number; contrast?: number; color?: number; warm?: number; fade?: number; vignette?: number; mono?: number }

interface ElementBase {
  id: string;
  x: number; y: number; w: number; h: number;   // spread space (cover sheets: page space)
  z: number;
  rot?: number;                                  // degrees, about the element centre
  opacity?: number;
  blend?: Blend;
  locked?: boolean;
  label?: string;                                // human name shown in the layer list
}

export interface ImageEl extends ElementBase {
  type: "image";
  asset: string;
  crop: Crop;
  mask?: Mask;
  /** Draw the transparent cut-out of the asset instead of the full photo. */
  cutout?: boolean;
  shadow?: Shadow;
  /** Tint the photo toward a colour (0..1) for duotone-like treatments; reversible. */
  tint?: { color: string; amount: number };
  adjust?: Adjust;
  flipX?: boolean;
  /** A line around the photo, following its shape. */
  border?: { color: string; w: number };
}

export interface TextEl extends ElementBase {
  type: "text";
  text: string;
  font: FontRole;
  size: number;                                  // design units
  weight: number;
  italic?: boolean;
  color: string;
  align: "left" | "center" | "right";
  track?: number;                                // letter-spacing in em
  leading?: number;                              // line-height multiplier
  upper?: boolean;
  /** Hollow lettering: stroke only. */
  outline?: { color: string; w: number };
  shadow?: Shadow;
  /** A patch of colour behind the words. */
  plate?: { color: string; r: number };
  /** True when the wording is a suggestion or a blank the owner should fill in. */
  placeholder?: boolean;
}

export interface ShapeEl extends ElementBase {
  type: "shape";
  shape: "rect" | "round" | "ellipse" | "arch" | "line" | "heart" | "hex" | "diamond" | "star";
  fill?: string;
  /** Linear gradient from one edge to the opposite one (a scrim that keeps lettering legible on a photo). */
  grad?: { from: string; to: string; dir: "down" | "up" | "right" | "left" };
  stroke?: string;
  strokeW?: number;
}

export type Element = ImageEl | TextEl | ShapeEl;

/* ───────────── structure ───────────── */

/** A drawable surface: a book cover (page space) or a spread (spread space). */
export interface Sheet { bg: string; bgRight?: string; elements: Element[] }

export type PageRef = number | "endpaper";
export type SpreadRole =
  | "opener" | "hero" | "collage" | "diptych" | "quiet" | "event" | "intimate" | "detail" | "group" | "closing";

export interface Spread extends Sheet {
  id: string;
  themeId: ThemeId;
  left: PageRef;                                 // 1-based page numbers; "endpaper" = pastedown inside a board
  right: PageRef;
  role: SpreadRole;
  note?: string;                                 // the design intent, shown in the editor and sequence plan
}

export interface Theme {
  id: ThemeId;
  index: number;                                 // 1…, in book order
  title: string;
  kicker: string;                                // short factual line (place · time)
  pages: [number, number];                       // inclusive page range; recomputed whenever pages are added or removed
  accent: string;
  paper: string;
  ink: string;
}

export interface PrintSpec {
  trimMm: [number, number] | null;               // not decided yet → null
  bleedMm: number;
  safeMm: number;
  gutterSafeMm: number;
  dpi: number;
  colorProfile: string;
  spineMm: number | null;
}

export interface StyleTokens {
  name: string;
  fonts: Record<FontRole, string>;
  palette: Record<string, string>;
  /** Colours new pages and new lettering start from. */
  paper: string; ink: string; accent: string;
  /** Colour of the cloth spine of the 3D book. */
  spine?: string;
}

export interface Book {
  schema: "photobook/1";
  id: string;
  title: string;
  subtitle: string;
  author: string;
  version: number;
  updated: string;
  page: { w: number; h: number };
  pageCount: number;                             // always even: pages come in pairs (a sheet has two faces)
  style: StyleTokens;
  print: PrintSpec;
  themes: Theme[];
  cover: { front: Sheet; back: Sheet };
  spreads: Spread[];
}

/* ───────────── helpers ───────────── */

export const PAGE_W = 1200;
/** Height of a page in design units. Set when a book is opened (a live binding: importers always read the current value). */
export let PAGE_H = 1600;
export const setPageHeight = (h: number) => { PAGE_H = h; };

/** Faces of the 3D book, in physical order: cover, pastedown, every page, pastedown, back cover (2·spreads + 2). */
export const faceCount = (spreads: number) => 2 * spreads + 2;
export const faceOfPage = (page: number) => page + 1;
export const faceOfSpreadSide = (spreadIndex: number, side: "left" | "right") => 2 * spreadIndex + (side === "left" ? 1 : 2);
