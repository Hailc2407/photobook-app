import type { Asset, Book } from "../data/types";

export interface SharedFont { family: string; weight: string; style: string; range?: string; from: number; size: number; user?: boolean }
/** book/start.bin: everything but the photos. */
export interface Start {
  v: 1; book: Book; assets: Record<string, Asset>;
  /** Which file holds what: "idb:<photo>:<size>" → file name. */
  files: Record<string, { n: string; t: string }>;
  fonts: SharedFont[]; fontFile: string;
}
export const START = "start";
/** Written into every book page; the publishing script looks for it, so that it never replaces a page that is not a book. */
export const MARK = "photobook-studio-book";
