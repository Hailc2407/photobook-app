import { get as idbGet } from "../../store/db";
import { readOriginal } from "../../store/originals";
import type { Asset } from "../../data/types";

/** original: the file you gave us · converted: HEIC turned into a full-size JPEG · web: only the 2800 px web copy was available. */
export type SourceKind = "original" | "converted" | "web";
export interface Source { blob: Blob; kind: SourceKind }

async function isImage(b: Blob): Promise<boolean> {
  const h = new Uint8Array(await b.slice(0, 12).arrayBuffer());
  const jpeg = h[0] === 0xff && h[1] === 0xd8 && h[2] === 0xff;
  const png = h[0] === 0x89 && h[1] === 0x50 && h[2] === 0x4e && h[3] === 0x47;
  const webp = h[0] === 0x52 && h[1] === 0x49 && h[2] === 0x46 && h[3] === 0x46 && h[8] === 0x57 && h[9] === 0x45 && h[10] === 0x42 && h[11] === 0x50;
  return jpeg || png || webp;
}

/** The best file we can get for a photo: the original on disk, never a downsized copy unless nothing else can be read. */
export async function loadSource(a: Asset, signal: AbortSignal): Promise<Source> {
  const orig = await readOriginal(a.userKey);
  signal.throwIfAborted();
  if (orig && (await isImage(orig.blob))) return orig;
  const web = await idbGet<Blob>(a.variants.xl.url);
  if (!web) throw new Error(`Không đọc được ảnh ${a.name}`);
  return { blob: web, kind: "web" };
}
