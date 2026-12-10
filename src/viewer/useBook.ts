import { create } from "zustand";
import type { Asset, Book } from "../data/types";

/** The part of the Studio's store that the reader uses; nothing here ever changes the book. */
export const useBook = create<{
  book: Book; assets: Record<string, Asset>; revision: number; changed: { spreads: number[]; cover: boolean; all: boolean };
  readerState: number; setReaderState(k: number): void; setMode(m: "read" | "edit"): void;
}>((set) => ({
  book: null as unknown as Book, assets: {}, revision: 0, changed: { spreads: [], cover: false, all: true },
  readerState: 0, setReaderState: (readerState) => set({ readerState }), setMode: () => {},
}));
export const goHome = () => {};
