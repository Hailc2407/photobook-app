/**
 * Turning a book into something other people can open: a folder for a web host, or a single HTML file.
 *
 *   index.html  app/  paper/      the reader: the same for every book, nothing private in it
 *   book/<random name>.bin        the photos, words and design, each file encrypted if the owner chose a lock
 *
 * The key is kept in this browser and in the link, never in the folder.
 */
import type { Asset, Book } from "../data/types";
import { get, set } from "../store/db";
import { readOriginal } from "../store/originals";
import { usedIds } from "../store/useBook";
import { newKey, openKey, randomBytes, seal } from "./crypt";
import { packFonts } from "./fonts";
import { MARK, START, type Start } from "./format";
import { bare } from "./photo";

export type Quality = "small" | "sharp" | "full";
export interface ShareRecord {
  key: string;
  /** File name of each piece, kept so that a later export only rewrites what changed. */
  names: Record<string, string>;
  /** What each file in the folder held when it was last written. */
  sigs: Record<string, string>;
  dir?: FileSystemDirectoryHandle;
  /** The owner chose to put this book on the web without a lock. */
  open?: boolean;
  /** Where the book was published, as the owner typed it. */
  site?: string;
}
export interface Step { done: number; total: number; text: string }
export interface ShareResult { photos: number; bytes: number; kept: number; noOriginal: string[] }

const recordKey = (project: string) => `share:${project}`;
export async function loadRecord(project: string): Promise<ShareRecord> {
  return (await get<ShareRecord>(recordKey(project))) ?? { key: newKey(), names: {}, sigs: {} };
}
export const saveRecord = (project: string, r: ShareRecord) => set(recordKey(project), r);

const PAPER = ["matte", "gloss", "newsprint", "coldpress", "laid", "felt", "cloth", "ep-front", "ep-back", "leaf1", "leaf2", "leaf3", "leaf4", "leaf5", "leaf6", "leaf7", "leaf8"];
const own = async (path: string) => { const r = await fetch(import.meta.env.BASE_URL + path); if (!r.ok) throw new Error(`Thiếu tệp ${path}. Hãy tải lại trang rồi thử lại.`); return r.blob(); };
const hex = (b: Uint8Array) => Array.from(b, (v) => v.toString(16).padStart(2, "0")).join("");

interface Piece { id: string; type: string; sig: string; text: string; read(): Promise<Blob | null> }

/** Photos with pixels beyond the largest screen copy, so worth sending whole. */
const hasMore = (a: Asset) => Math.max(a.w, a.h) > Math.max(a.variants.xl.w, a.variants.xl.h) * 1.1;

export function estimate(book: Book, assets: Record<string, Asset>, q: Quality): number {
  let n = 0;
  for (const id of usedIds(book)) {
    const a = assets[id];
    if (!a) continue;
    n += a.variants.thumb.bytes + a.variants.md.bytes + (q === "small" ? 0 : a.variants.xl.bytes);
    if (q === "full" && hasMore(a)) n += a.size * (/\.hei[cf]$/i.test(a.name) ? 2.2 : 1);
  }
  return n;
}

function pieces(used: Asset[], q: Quality): Piece[] {
  const out: Piece[] = [];
  for (const a of used) {
    for (const v of q === "small" ? (["thumb", "md"] as const) : (["thumb", "md", "xl"] as const))
      out.push({ id: `idb:${a.userKey}:${v}`, type: "image/jpeg", sig: `${a.mtime}:${a.size}:${a.variants[v].bytes}`, text: a.name, read: async () => (await get<Blob>(a.variants[v].url)) ?? null });
    if (q === "full" && hasMore(a))
      out.push({ id: `idb:${a.userKey}:full`, type: "image/jpeg", sig: `${a.mtime}:${a.size}:full`, text: a.name, read: async () => { const o = await readOriginal(a.userKey); return o && bare(o.blob); } });
  }
  return out;
}

/** The book without anything that is only of use to its maker: names of photos, folders, dates, notes. */
function tidy(book: Book, used: Asset[], q: Quality): Pick<Start, "book" | "assets"> {
  const b = structuredClone(book);
  b.id = "book";
  for (const s of [b.cover.front, b.cover.back, ...b.spreads]) { for (const e of s.elements) delete e.label; delete (s as { note?: string }).note; }
  const assets = Object.fromEntries(used.map((a) => {
    const v = { ...a.variants, ...(q === "small" ? { xl: a.variants.md } : {}) };
    return [a.id, { id: a.id, name: "", source: "", folder: "", w: a.w, h: a.h, orient: a.orient, size: 0, mtime: 0, date: null, variants: v, avg: a.avg, faces: [], focus: a.focus, userKey: a.userKey } satisfies Asset];
  }));
  return { book: b, assets };
}

/** Where the pieces go. `has` lets unchanged ones be left alone. */
export interface Sink { has(path: string): Promise<boolean>; write(path: string, b: Blob): Promise<void> }

export interface ShareJob {
  project: string; book: Book; assets: Record<string, Asset>; quality: Quality; locked: boolean;
  signal: AbortSignal; onStep(s: Step): void;
}

/** Everything in book/: the photos first, the list that names them last. */
async function writeBook(job: ShareJob, rec: ShareRecord, sink: Sink): Promise<ShareResult & { current: Set<string> }> {
  const { book, assets, quality } = job;
  const used = [...usedIds(book)].map((id) => assets[id]).filter((a): a is Asset => !!a);
  const key = job.locked ? await openKey(rec.key) : null;
  const list = pieces(used, quality), files: Start["files"] = {}, current = new Set<string>([START]), noOriginal: string[] = [];
  let bytes = 0, kept = 0;
  const pack = async (b: Blob) => (key ? seal(key, await b.arrayBuffer()) : b);
  const put = async (name: string, b: Blob) => { bytes += b.size; await sink.write(`book/${name}.bin`, b); };
  // open and locked copies have names of their own: switching rewrites every file, and no browser mixes the two from its cache
  const nameOf = (id: string) => (rec.names[job.locked ? id : `open:${id}`] ??= hex(randomBytes(16)));
  await saveRecord(job.project, rec);                                      // the key first: an export must never outlive its key

  const total = list.length + 2;
  for (const [i, p] of list.entries()) {
    job.signal.throwIfAborted();
    job.onStep({ done: i, total, text: p.text });
    const n = nameOf(p.id);
    if (rec.sigs[n] === p.sig && (await sink.has(`book/${n}.bin`))) kept++;
    else {
      delete rec.sigs[n];
      const b = await p.read().catch(() => null);
      if (!b) { if (p.id.endsWith(":full")) { noOriginal.push(p.text); continue; } throw new Error(`Không đọc được ảnh ${p.text}.`); }
      await put(n, await pack(b));
      rec.sigs[n] = p.sig;
    }
    files[p.id] = { n, t: p.type };
    current.add(n);
  }
  job.onStep({ done: list.length, total, text: "Phông chữ" });
  const { fonts, data } = await packFonts(book), fontFile = hex(randomBytes(16));
  current.add(fontFile);
  await put(fontFile, await pack(data));
  const start: Start = { v: 1, ...tidy(book, used, quality), files, fonts, fontFile };
  job.signal.throwIfAborted();
  await put(START, await pack(new Blob([JSON.stringify(start)])));
  return { photos: used.length, bytes, kept, noOriginal, current };
}

const head = (locked: boolean, csp: string) => `<!doctype html>
<html lang="vi" data-locked="${locked ? "yes" : "no"}">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="generator" content="${MARK}">
<meta name="robots" content="noindex, nofollow">
<meta name="referrer" content="no-referrer">
<meta name="theme-color" content="#14110f">
<title>Photobook</title>
`;

async function writeReader(sink: Sink, locked: boolean) {
  const js = await own("viewer/viewer.js"), css = await own("viewer/viewer.css");
  const v = hex(new Uint8Array(await crypto.subtle.digest("SHA-256", await new Blob([js, css]).arrayBuffer()))).slice(0, 10);
  await sink.write("app/viewer.js", js);
  await sink.write("app/viewer.css", css);
  for (const p of PAPER) await sink.write(`paper/${p}.webp`, await own(`paper/${p}.webp`));
  const csp = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; font-src blob: data:; connect-src 'self'; base-uri 'none'; form-action 'none'";
  await sink.write("index.html", new Blob([`${head(locked, csp)}<link rel="stylesheet" href="app/viewer.css?${v}">\n</head>\n<body><div id="root"></div><script src="app/viewer.js?${v}"></script></body>\n</html>\n`], { type: "text/html" }));
}

/** A folder on this computer, ready to be put on a web host. */
export async function toFolder(job: ShareJob, rec: ShareRecord, dir: FileSystemDirectoryHandle): Promise<ShareResult> {
  const sub = new Map<string, FileSystemDirectoryHandle>([["", dir]]);
  const at = async (path: string): Promise<[FileSystemDirectoryHandle, string]> => {
    const i = path.lastIndexOf("/"), d = i < 0 ? "" : path.slice(0, i);
    if (!sub.has(d)) sub.set(d, await dir.getDirectoryHandle(d, { create: true }));
    return [sub.get(d)!, path.slice(i + 1)];
  };
  const sink: Sink = {
    async has(path) { const [d, n] = await at(path); return d.getFileHandle(n).then(() => true, () => false); },
    async write(path, b) {
      const [d, n] = await at(path), w = await (await d.getFileHandle(n, { create: true })).createWritable();
      try { await w.write(b); await w.close(); } catch (e) { await w.abort().catch(() => {}); throw e; }
    },
  };
  await writeReader(sink, job.locked);
  const r = await writeBook(job, rec, sink);
  const bookDir = await dir.getDirectoryHandle("book"), old: string[] = [];
  for await (const h of bookDir.values()) { const m = /^([0-9a-f]{32})\.bin$/.exec(h.name); if (m && !r.current.has(m[1])) old.push(h.name); }
  for (const n of old) await bookDir.removeEntry(n);                       // only files an earlier export made
  for (const n of Object.keys(rec.sigs)) if (!r.current.has(n)) delete rec.sigs[n];
  await saveRecord(job.project, rec);
  return r;
}

/** The same folder as one .zip, for browsers that cannot write folders. */
export async function toZip(job: ShareJob, rec: ShareRecord, folder: string): Promise<ShareResult & { blob: Blob }> {
  const all: [string, Blob][] = [];
  const sink: Sink = { has: async () => false, write: async (p, b) => { all.push([`${folder}/${p}`, b]); } };
  const fresh = { ...rec, sigs: {} };                                      // nothing on disk is known to match
  await writeReader(sink, job.locked);
  const r = await writeBook(job, fresh, sink);
  const { makeZip } = await import("../store/zip");
  return { ...r, blob: await makeZip((async function* () { yield* all; })()) };
}

const base64 = (b: Blob) => new Promise<string>((ok, no) => { const f = new FileReader(); f.onload = () => ok((f.result as string).split(",")[1] ?? ""); f.onerror = () => no(f.error); f.readAsDataURL(b); });

/** One HTML file with everything inside. */
export async function toHtml(job: ShareJob, rec: ShareRecord): Promise<ShareResult & { blob: Blob }> {
  const csp = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src blob: data:; font-src blob: data:; connect-src blob: data:; base-uri 'none'; form-action 'none'";
  const js = (await (await own("viewer/viewer.js")).text()).replace(/<\/(script)/gi, "<\\/$1").replace(/<!--/g, "<\\!--");
  const css = (await (await own("viewer/viewer.css")).text()).replace(/<\/(style)/gi, "<\\/$1");
  const parts: BlobPart[] = [head(job.locked, csp), "<style>", css, "</style>\n</head>\n<body><div id=\"root\"></div>\n"];
  const embed = async (name: string, b: Blob) => { parts.push(new Blob([`<script type="text/plain" data-file="${name}">`, await base64(b), "</script>\n"])); };
  for (const p of PAPER) await embed(`paper/${p}`, await own(`paper/${p}.webp`));
  const r = await writeBook(job, { ...rec, sigs: {} }, { has: async () => false, write: (p, b) => embed(p.replace(/^book\/|\.bin$/g, ""), b) });
  parts.push("<script>", js, "</script>\n</body>\n</html>\n");
  return { ...r, blob: new Blob(parts, { type: "text/html" }) };
}
