/**
 * Photos: from a folder on this computer into the app. Nothing is uploaded. Three smaller copies are made here for the screen
 * (thumb / md / xl, kept in this browser's database); the original stays where it is and is only read, never changed.
 */
import type { Asset } from "../data/types";
import { set } from "./db";
import { heicToJpeg, isHeic } from "./heic";

export interface Incoming { path: string; name: string; folder: string; handle?: FileSystemFileHandle; file?: File }

export const canPickFolder = typeof window !== "undefined" && "showDirectoryPicker" in window;
const PHOTO = /\.(jpe?g|png|webp|avif|gif|bmp|heic|heif)$/i;

/** Every photo in a folder and its sub-folders. */
export async function listFolder(dir: FileSystemDirectoryHandle, prefix = dir.name, depth = 0): Promise<Incoming[]> {
  const out: Incoming[] = [];
  const subs: [FileSystemDirectoryHandle, string][] = [];
  for await (const h of dir.values()) {
    if (h.name.startsWith(".") || h.name.startsWith("$")) continue;
    if (h.kind === "directory") { if (depth < 5) subs.push([h, `${prefix}/${h.name}`]); }
    else if (PHOTO.test(h.name)) out.push({ path: `${prefix}/${h.name}`, name: h.name, folder: prefix, handle: h });
  }
  for (const [d, p] of subs) out.push(...(await listFolder(d, p, depth + 1)));
  return out;
}

/** A picked folder under a name of its own: two different folders may both be called "Ảnh", and their photos must not be mixed up. */
export interface NamedDir { name: string; handle: FileSystemDirectoryHandle }
export async function nameDir(handle: FileSystemDirectoryHandle, others: NamedDir[]): Promise<NamedDir> {
  for (const o of others) if (await o.handle.isSameEntry(handle).catch(() => false)) return { name: o.name, handle };
  let name = handle.name;
  for (let k = 2; others.some((o) => o.name === name); k++) name = `${handle.name} (${k})`;
  return { name, handle };
}

export function fromFiles(files: Iterable<File>): Incoming[] {
  return [...files].filter((f) => PHOTO.test(f.name) || f.type.startsWith("image/")).map((f) => {
    const path = f.webkitRelativePath || f.name, cut = path.lastIndexOf("/");
    return { path, name: f.name, folder: cut > 0 ? path.slice(0, cut) : "", file: f };
  });
}

/** Loose photos and folders (still to be listed) dropped on the window. Must be called during the drop event itself. */
export async function fromDrop(dt: DataTransfer): Promise<{ photos: Incoming[]; dirs: FileSystemDirectoryHandle[] }> {
  const items = [...dt.items].filter((i) => i.kind === "file");
  const files = [...dt.files];
  if (items.length && "getAsFileSystemHandle" in items[0]) {
    const handles = await Promise.all(items.map((i) => i.getAsFileSystemHandle().catch(() => null)));
    if (handles.every(Boolean)) {
      const photos: Incoming[] = [], dirs: FileSystemDirectoryHandle[] = [];
      for (const h of handles) {
        if (h!.kind === "directory") dirs.push(h as FileSystemDirectoryHandle);
        else if (PHOTO.test(h!.name)) photos.push({ path: h!.name, name: h!.name, folder: "", handle: h as FileSystemFileHandle });
      }
      return { photos, dirs };
    }
  }
  return { photos: fromFiles(files), dirs: [] };
}

const byName = new Intl.Collator("vi", { numeric: true, sensitivity: "base" });
export const naturally = (a: string, b: string) => byName.compare(a, b);

/** DateTimeOriginal from an EXIF (TIFF) block that starts at `t`. */
function tiffDate(v: DataView, t: number): string | null {
  const le = v.getUint16(t) === 0x4949;
  const find = (o: number, want: number): number | null => {          // → where that entry's value is
    const n = v.getUint16(o, le);
    for (let i = 0; i < n; i++) { const e = o + 2 + i * 12; if (v.getUint16(e, le) === want) return e + 8; }
    return null;
  };
  const sub = find(t + v.getUint32(t + 4, le), 0x8769);
  const hit = sub && find(t + v.getUint32(sub, le), 0x9003);
  if (!hit) return null;
  const at = t + v.getUint32(hit, le);
  let s = "";
  for (let i = 0; i < 19; i++) s += String.fromCharCode(v.getUint8(at + i));
  const m = /^(\d{4}):(\d\d):(\d\d) (\d\d:\d\d:\d\d)$/.exec(s);
  return m && m[1] !== "0000" ? `${m[1]}-${m[2]}-${m[3]}T${m[4]}` : null;
}

/** Capture time from the photo's own data (JPEG or HEIC), as local ISO text; null when there is none. */
async function exifDate(file: Blob): Promise<string | null> {
  try {
    // JPEG keeps it at the very start; a HEIC may keep it anywhere, most often near the start
    for (const size of [256 * 1024, 4 * 1024 * 1024]) {
      const u = new Uint8Array(await file.slice(0, size).arrayBuffer()), v = new DataView(u.buffer);
      for (let i = 0; i < u.length - 16; i++) {
        if (u[i] !== 0x45 || u[i + 1] !== 0x78 || u[i + 2] !== 0x69 || u[i + 3] !== 0x66 || u[i + 4] || u[i + 5]) continue;      // "Exif\0\0"
        const order = v.getUint32(i + 6);
        if (order === 0x4d4d002a || order === 0x49492a00) return tiffDate(v, i + 6);
      }
      if (u[0] === 0xff && u[1] === 0xd8) return null;
    }
  } catch { /* not a file we can read dates from */ }
  return null;
}

const localIso = (ms: number) => new Date(ms - new Date(ms).getTimezoneOffset() * 60000).toISOString().slice(0, 19);

async function decode(file: File): Promise<{ bmp: ImageBitmap; jpeg?: Blob }> {
  const open = (b: Blob) => createImageBitmap(b, { imageOrientation: "from-image" });
  try { return { bmp: await open(file) }; }
  catch {
    if (!(await isHeic(file))) throw new Error("không đọc được tệp ảnh này");
    let jpeg: Blob;
    try { jpeg = await heicToJpeg(file); } catch { throw new Error("không đổi được ảnh HEIC này"); }
    return { bmp: await open(jpeg), jpeg };
  }
}

const SIZES = [["xl", 2400, 0.86], ["md", 1400, 0.84], ["thumb", 480, 0.8]] as const;

/** Read one photo and prepare its screen copies. `id`: refresh an existing photo instead of making a new one. */
export async function importPhoto(inc: Incoming, id = `p${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`): Promise<Asset> {
  const file = inc.file ?? (await inc.handle!.getFile());
  if (!file.size) throw new Error("tệp rỗng");
  const { bmp, jpeg } = await decode(file);
  try {
    if (bmp.width * bmp.height > 180e6) throw new Error("ảnh quá lớn (trên 180 megapixel)");
    const variants = {} as Asset["variants"];
    let src: CanvasImageSource = bmp;
    for (const [name, edge, q] of SIZES) {
      const s = Math.min(1, edge / Math.max(bmp.width, bmp.height));
      const c = document.createElement("canvas");
      c.width = Math.max(1, Math.round(bmp.width * s)); c.height = Math.max(1, Math.round(bmp.height * s));
      const g = c.getContext("2d")!;
      g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height);
      g.imageSmoothingQuality = "high";
      g.drawImage(src, 0, 0, c.width, c.height);
      const blob = await new Promise<Blob | null>((r) => c.toBlob(r, "image/jpeg", q));
      if (!blob) throw new Error("trình duyệt không xử lý được ảnh này");
      await set(`idb:${id}:${name}`, blob);
      variants[name] = { url: `idb:${id}:${name}`, w: c.width, h: c.height, bytes: blob.size };
      src = c;                                                     // each copy is made from the one before: much faster
    }
    const one = document.createElement("canvas"); one.width = one.height = 1;
    const og = one.getContext("2d")!; og.drawImage(src, 0, 0, 1, 1);
    const avg = "#" + [...og.getImageData(0, 0, 1, 1).data.slice(0, 3)].map((v) => v.toString(16).padStart(2, "0")).join("");
    if (inc.handle) await set(`idb:${id}:handle`, inc.handle);
    else { await set(`idb:${id}:orig`, jpeg ? null : file); if (jpeg) await set(`idb:${id}:full`, jpeg); }
    return {
      id, name: file.name, source: inc.path, folder: inc.folder, w: bmp.width, h: bmp.height, size: file.size, mtime: file.lastModified,
      date: (await exifDate(file)) ?? localIso(file.lastModified), variants, avg, faces: [],
      focus: { x: 0.5, y: bmp.height > bmp.width ? 0.42 : 0.46 }, userKey: id,
    };
  } catch (e) {
    if (e instanceof DOMException && e.name === "QuotaExceededError") throw new Error("bộ nhớ dành cho trình duyệt đã đầy");
    throw e;
  } finally { bmp.close(); }
}

export const photoKeys = (a: Asset) => ["thumb", "md", "xl", "orig", "full", "handle"].map((k) => `idb:${a.userKey}:${k}`);
