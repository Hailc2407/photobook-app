import { get, set } from "./db";
import { heicToJpeg } from "./heic";

/** original: the file as it is on your disk · converted: a HEIC turned into a full-size JPEG. */
export interface Original { blob: Blob; kind: "original" | "converted" }

/**
 * The full-resolution file of a photo. In Chrome and Edge the app remembers *where* the file is (a handle to it in the folder that
 * was picked) and reads it when needed; other browsers cannot do that, so there the file itself is kept in this browser's storage.
 * Returns null when the folder may not be read right now (permission has to be given again) or the file has been moved.
 */
export async function readOriginal(key: string): Promise<Original | null> {
  const full = await get<Blob>(`idb:${key}:full`);
  if (full) return { blob: full, kind: "converted" };
  const kept = await get<Blob>(`idb:${key}:orig`);
  if (kept) return { blob: kept, kind: "original" };
  const handle = await get<FileSystemFileHandle>(`idb:${key}:handle`);
  if (!handle) return null;
  try {
    if ((await handle.queryPermission({ mode: "read" })) !== "granted") return null;
    const file = await handle.getFile();
    if (!/\.(heic|heif)$/i.test(file.name)) return { blob: file, kind: "original" };
    const jpeg = await heicToJpeg(file);
    await set(`idb:${key}:full`, jpeg).catch(() => {});           // converting is slow: keep it for next time when there is room
    return { blob: jpeg, kind: "converted" };
  } catch { return null; }
}
