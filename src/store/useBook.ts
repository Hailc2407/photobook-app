/**
 * One store, one open book. Books ("projects") are saved in this browser's database as you work; there is no server and no account.
 *   proj:<id>  the book and its photo list      meta:<id>  what the shelf shows      dirs:<id>  the photo folders
 *   cover:<id> picture of the cover             ver:<id>:… named versions            idb:<photo>:…  screen copies of the photos
 */
import { create } from "zustand";
import type { Asset, Book, Element, Sheet } from "../data/types";
import { PAGE_W, setPageHeight } from "../data/types";
import { isBookDoc } from "../data/validate";
import { renderToCanvas } from "../design/render";
import { images } from "../design/images";
import { del, delMany, entries, get as dbGet, keys as dbKeys, set as dbSet } from "./db";
import { fromFiles, importPhoto, listFolder, nameDir, photoKeys, type Incoming, type NamedDir } from "./photos";
import { readOriginal } from "./originals";
import { makeZip, readZip } from "./zip";

const HISTORY_LIMIT = 80;

export type Target = { kind: "spread"; index: number } | { kind: "cover"; side: "front" | "back" };
export interface Selection { target: Target; ids: string[] }
export interface VersionMeta { id: string; name: string; at: string }
export interface Project { id: string; book: Book; assets: Record<string, Asset>; updated: string }
export interface ProjectMeta { id: string; title: string; updated: string; pages: number; photos: number; w: number; h: number }
export interface PhotoDir { name: string; handle: FileSystemDirectoryHandle; ok: boolean }
export interface Importing { done: number; total: number }

const clone = <T,>(v: T): T => structuredClone(v);
export const sheetOf = (book: Book, t: Target): Sheet => (t.kind === "spread" ? book.spreads[t.index] : book.cover[t.side]);
export const newProjectId = () => `b${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;

interface State {
  screen: "home" | "new" | "loading" | "book";
  projectId: string | null;
  shelf: ProjectMeta[] | null;
  book: Book;
  assets: Record<string, Asset>;
  revision: number;
  changed: { spreads: number[]; cover: boolean; all: boolean };
  mode: "read" | "edit";
  readerState: number;
  selection: Selection | null;
  past: Book[]; future: Book[];
  versions: VersionMeta[];
  save: "saved" | "saving" | "error";
  dirs: PhotoDir[];
  importing: Importing | null;
  notice: { text: string; seq: number; book: Book; act?: { label: string; run(): void } } | null;
  /* actions */
  say(text: string, act?: { label: string; run(): void }): void;
  setMode(m: "read" | "edit"): void;
  setReaderState(k: number): void;
  select(sel: Selection | null): void;
  commit(mutate: (draft: Book) => void, touched: { spreads?: number[]; cover?: boolean; all?: boolean }, coalesceKey?: string): void;
  patchElement(t: Target, id: string, patch: Partial<Element>, coalesceKey?: string): void;
  /** Change several elements as one step. */
  patchMany(t: Target, patches: Record<string, Partial<Element>>, coalesceKey?: string): void;
  addElement(t: Target, el: Element): void;
  removeElements(t: Target, ids: string[]): void;
  undo(): void; redo(): void;
  replaceBook(b: Book): void;
  loadShelf(): Promise<void>;
  open(id: string, mode: "read" | "edit"): Promise<void>;
  create(p: Project, dirs: NamedDir[]): Promise<void>;
  remove(id: string): Promise<void>;
  duplicate(id: string): Promise<void>;
  flush(): Promise<void>;
  saveVersion(name: string): Promise<void>;
  restoreVersion(id: string): Promise<void>;
  deleteVersion(id: string): Promise<void>;
  addPhotos(list: Incoming[]): Promise<Asset[]>;
  addFolder(dir: FileSystemDirectoryHandle): Promise<void>;
  /** Look at the photo folders again (asks for permission when the browser wants that). */
  /** Ask again for the right to read the photo folders (the browser forgets it); must follow a click. */
  askRead(): Promise<void>;
  rescan(): Promise<void>;
  removePhotos(ids: string[]): void;
}

const EMPTY: Book = {
  schema: "photobook/1", id: "", title: "", subtitle: "", author: "", version: 1, updated: "", page: { w: 1200, h: 1600 }, pageCount: 2,
  style: { name: "", fonts: {}, palette: {}, paper: "#fff", ink: "#111", accent: "#b01e2b" },
  print: { trimMm: null, bleedMm: 3, safeMm: 8, gutterSafeMm: 12, dpi: 300, colorProfile: "sRGB", spineMm: null },
  themes: [], cover: { front: { bg: "#fff", elements: [] }, back: { bg: "#fff", elements: [] } }, spreads: [],
};

let lastCoalesce: { key: string; at: number } | null = null;
let saveTimer: ReturnType<typeof setTimeout> | undefined;
const coverTimers = new Map<string, number>();
let noticeSeq = 0;

/** Run `job` over the list, a few at a time (decoding photos is heavy; more at once only fights for memory). */
async function pool<T>(list: T[], n: number, job: (t: T) => Promise<void>) {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, list.length) }, async () => { while (i < list.length) await job(list[i++]); }));
}

export interface ImportReport { assets: Asset[]; failed: { name: string; why: string }[] }
export async function importAll(list: Incoming[], onProgress: (p: Importing) => void, idFor?: (i: Incoming) => string | undefined): Promise<ImportReport> {
  const out: (Asset | null)[] = list.map(() => null), failed: ImportReport["failed"] = [];
  let done = 0;
  onProgress({ done, total: list.length });
  await pool(list.map((inc, i) => ({ inc, i })), Math.min(3, navigator.hardwareConcurrency || 2), async ({ inc, i }) => {
    try { out[i] = await importPhoto(inc, idFor?.(inc)); } catch (e) { failed.push({ name: inc.name, why: e instanceof Error ? e.message : String(e) }); }
    onProgress({ done: ++done, total: list.length });
  });
  return { assets: out.filter((a): a is Asset => !!a), failed };
}
export const failNote = (f: ImportReport["failed"]) => (f.length ? `${f.length} ảnh không dùng được: ${f.slice(0, 3).map((x) => `${x.name} (${x.why})`).join(", ")}${f.length > 3 ? "…" : ""}` : "");

export const usedIds = (b: Book) => new Set([b.cover.front, b.cover.back, ...b.spreads].flatMap((s) => s.elements.flatMap((e) => (e.type === "image" ? [e.asset] : []))));

export const useBook = create<State>((set, get) => ({
  screen: "loading", projectId: null, shelf: null,
  book: EMPTY, assets: {}, revision: 0, changed: { spreads: [], cover: false, all: true },
  mode: "edit", readerState: 0, selection: null, past: [], future: [], versions: [],
  save: "saved", dirs: [], importing: null, notice: null,

  say(text, act) { set({ notice: { text, act, book: get().book, seq: ++noticeSeq } }); },
  setMode(m) {
    const { projectId } = get();
    set({ mode: m, selection: null });
    if (projectId) history.replaceState(null, "", `#/b/${projectId}${m === "edit" ? "/edit" : ""}`);
  },
  setReaderState: (k) => set({ readerState: k }),
  select: (selection) => set({ selection }),

  commit(mutate, touched, coalesceKey) {
    const { book, past } = get();
    const next: Book = { ...book, spreads: [...book.spreads], cover: { ...book.cover } };
    for (const i of touched.spreads ?? []) next.spreads[i] = clone(book.spreads[i]);
    if (touched.cover) next.cover = { front: clone(book.cover.front), back: clone(book.cover.back) };
    mutate(next);
    next.updated = new Date().toISOString();
    const now = performance.now();
    const coalesce = coalesceKey && lastCoalesce && lastCoalesce.key === coalesceKey && now - lastCoalesce.at < 900;
    lastCoalesce = coalesceKey ? { key: coalesceKey, at: now } : null;
    set((s) => ({
      book: next, past: coalesce ? s.past : [...past.slice(-HISTORY_LIMIT + 1), book], future: [], revision: s.revision + 1,
      changed: { spreads: touched.spreads ?? [], cover: !!touched.cover, all: !!touched.all },
    }));
    scheduleSave();
  },
  patchElement(t, id, patch, coalesceKey) {
    get().commit((b) => { const el = sheetOf(b, t).elements.find((e) => e.id === id); if (el) Object.assign(el, patch); }, touch(t), coalesceKey ?? `p:${id}`);
  },
  patchMany(t, patches, key) {
    get().commit((b) => { for (const e of sheetOf(b, t).elements) if (patches[e.id]) Object.assign(e, patches[e.id]); }, touch(t), key);
  },
  addElement(t, el) { get().commit((b) => { sheetOf(b, t).elements.push(el); }, touch(t)); },
  removeElements(t, ids) {
    get().commit((b) => { const s = sheetOf(b, t); s.elements = s.elements.filter((e) => !ids.includes(e.id)); }, touch(t));
    set({ selection: null });
  },
  undo() {
    const { past, book, future } = get();
    if (!past.length) return;
    show(past[past.length - 1], { past: past.slice(0, -1), future: [book, ...future] });
  },
  redo() {
    const { future, book, past } = get();
    if (!future.length) return;
    show(future[0], { future: future.slice(1), past: [...past, book] });
  },
  replaceBook(b) {
    show({ ...b, updated: new Date().toISOString() }, { past: [...get().past.slice(-HISTORY_LIMIT + 1), get().book], future: [] });
  },

  async loadShelf() {
    const rows = (await entries<ProjectMeta>()).filter(([k]) => typeof k === "string" && k.startsWith("meta:")).map(([, v]) => v);
    set({ shelf: rows.sort((a, b) => b.updated.localeCompare(a.updated)) });
  },

  async open(id, mode) {
    if (get().projectId === id && get().screen === "book") { if (get().mode !== mode) get().setMode(mode); return; }
    await get().flush();
    set({ screen: "loading" });
    const p = await dbGet<Project>(`proj:${id}`);
    if (!p || !isBookDoc(p.book)) { get().say("Không tìm thấy cuốn sách này trong trình duyệt."); location.hash = "#/"; return; }
    const dirs = await dbGet<{ name: string; handle: FileSystemDirectoryHandle }[]>(`dirs:${id}`) ?? [];
    const state = await Promise.all(dirs.map(async (d) => ({ ...d, ok: (await d.handle.queryPermission({ mode: "read" }).catch(() => "denied")) === "granted" })));
    setPageHeight(p.book.page.h);
    set((s) => ({ screen: "book", projectId: id, book: p.book, assets: p.assets, dirs: state, mode, readerState: 0, selection: null, past: [], future: [], save: "saved",
      revision: s.revision + 1, changed: { spreads: [], cover: false, all: true } }));
    void refreshVersions();
  },

  async create(p, dirs) {
    await writeProject(p);
    if (dirs.length) await dbSet(`dirs:${p.id}`, dirs);
    void navigator.storage?.persist?.().catch(() => {});          // ask the browser not to clear our data when the disk runs low
    location.hash = `#/b/${p.id}/edit`;
  },

  async remove(id) {
    const all = await entries<Project>();
    const mine = all.find(([k]) => k === `proj:${id}`)?.[1];
    // photos another book still uses stay
    const shared = new Set(all.filter(([k]) => typeof k === "string" && k.startsWith("proj:") && k !== `proj:${id}`).flatMap(([, v]) => Object.keys(v.assets)));
    const gone = mine ? Object.values(mine.assets).filter((a) => !shared.has(a.id)).flatMap(photoKeys) : [];
    const vers = all.map(([k]) => k).filter((k) => typeof k === "string" && k.startsWith(`ver:${id}:`));
    await delMany([`proj:${id}`, `meta:${id}`, `cover:${id}`, `dirs:${id}`, ...vers, ...gone]);
    await get().loadShelf();
  },
  async duplicate(id) {
    const p = await dbGet<Project>(`proj:${id}`);
    if (!p) return;
    const nid = newProjectId();
    await writeProject({ ...clone(p), id: nid, updated: new Date().toISOString(), book: { ...clone(p.book), id: nid, title: `${p.book.title} (bản sao)` } });
    const dirs = await dbGet(`dirs:${id}`); if (dirs) await dbSet(`dirs:${nid}`, dirs);
    const cover = await dbGet(`cover:${id}`); if (cover) await dbSet(`cover:${nid}`, cover);
    await get().loadShelf();
  },

  async flush() {
    clearTimeout(saveTimer); saveTimer = undefined;
    const { projectId, book, assets, screen } = get();
    if (!projectId || screen !== "book") return;
    try { await writeProject({ id: projectId, book, assets, updated: book.updated }); if (!saveTimer) set({ save: "saved" }); }
    catch { set({ save: "error" }); get().say("Không lưu được vào trình duyệt (bộ nhớ đầy?). Hãy “Xuất gói” ngay để giữ bản sao."); }
  },

  async saveVersion(name) {
    const { projectId, book } = get();
    await dbSet(`ver:${projectId}:${Date.now().toString(36)}`, { name, at: new Date().toISOString(), book });
    await refreshVersions();
  },
  async restoreVersion(id) { const v = await dbGet<{ book: Book }>(id); if (v) get().replaceBook(v.book); },
  async deleteVersion(id) { await del(id); await refreshVersions(); },

  async addPhotos(list) {
    const { projectId, assets } = get();
    const known = new Map(Object.values(assets).map((a) => [a.source, a]));
    const todo: Incoming[] = [], same: Asset[] = [];
    for (const inc of list) {
      const have = known.get(inc.path);
      if (have) {
        const f = inc.file ?? (await inc.handle!.getFile().catch(() => null));
        if (!f || (f.size === have.size && f.lastModified === have.mtime)) { same.push(have); if (inc.handle) await dbSet(`idb:${have.userKey}:handle`, inc.handle); continue; }
      }
      todo.push(inc);
    }
    if (!todo.length) return same;
    const r = await importAll(todo, (p) => set({ importing: p }), (i) => (i.folder ? known.get(i.path)?.id : undefined));   // a loose file of the same name is another photo, not a new copy
    set({ importing: null });
    if (get().projectId !== projectId) return [];
    set((s) => ({ assets: { ...s.assets, ...Object.fromEntries(r.assets.map((a) => [a.id, a])) }, revision: s.revision + 1, changed: { spreads: [], cover: false, all: true } }));
    r.assets.forEach((a) => Object.values(a.variants).forEach((v) => images.drop(v.url)));
    scheduleSave();
    get().say([r.assets.length ? `Đã thêm ${r.assets.length} ảnh.` : "", failNote(r.failed)].filter(Boolean).join(" "));
    return [...same, ...r.assets];
  },
  async addFolder(dir) {
    const named = await nameDir(dir, get().dirs), list = await listFolder(dir, named.name);
    const dirs = [...get().dirs.filter((d) => d.name !== named.name), { ...named, ok: true }];
    set({ dirs });
    await dbSet(`dirs:${get().projectId}`, dirs.map(({ name, handle }) => ({ name, handle })));
    if (!list.length) { get().say(`Không thấy ảnh nào trong thư mục “${dir.name}”.`); return; }
    await get().addPhotos(list);
  },
  async askRead() {
    const dirs = [...get().dirs];
    if (dirs.every((d) => d.ok)) return;
    for (const d of dirs) if (!d.ok) d.ok = (await d.handle.requestPermission({ mode: "read" }).catch(() => "denied")) === "granted";
    images.forgive();
    set({ dirs });
  },
  async rescan() {
    await get().askRead();
    const dirs = [...get().dirs];
    const before = Object.keys(get().assets).length;
    const list: Incoming[] = [];
    for (const d of dirs) if (d.ok) try { list.push(...(await listFolder(d.handle, d.name))); } catch { d.ok = false; get().say(`Không đọc được thư mục “${d.name}” (đã chuyển chỗ hoặc đổi tên?).`); }
    if (!list.length) return;
    await get().addPhotos(list);
    if (Object.keys(get().assets).length === before) get().say("Đã quét lại, không có ảnh mới.");
  },
  removePhotos(ids) {
    const used = usedIds(get().book);
    const gone = ids.filter((id) => !used.has(id));
    set((s) => ({ assets: Object.fromEntries(Object.entries(s.assets).filter(([id]) => !gone.includes(id))) }));
    scheduleSave();
  },
}));

const touch = (t: Target) => (t.kind === "spread" ? { spreads: [t.index] } : { cover: true });

/** After an undo, whatever was selected stays selected if it is still on the page. */
function stillThere(b: Book, sel: State["selection"]): State["selection"] {
  if (!sel || (sel.target.kind === "spread" && !b.spreads[sel.target.index])) return null;
  const on = sheetOf(b, sel.target).elements;
  return sel.ids.every((id) => on.some((e) => e.id === id)) ? sel : null;
}

function show(book: Book, hist: { past: Book[]; future: Book[] }) {
  setPageHeight(book.page.h);
  useBook.setState((s) => ({ book, ...hist, revision: s.revision + 1, changed: { spreads: [], cover: false, all: true }, selection: stillThere(book, s.selection) }));
  scheduleSave();
}

function scheduleSave() {
  useBook.setState({ save: "saving" });
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => void useBook.getState().flush(), 500);
}

async function writeProject(p: Project) {
  const meta: ProjectMeta = { id: p.id, title: p.book.title, updated: p.updated, pages: p.book.pageCount, photos: Object.keys(p.assets).length, w: p.book.page.w, h: p.book.page.h };
  await dbSet(`proj:${p.id}`, p);
  await dbSet(`meta:${p.id}`, meta);
  clearTimeout(coverTimers.get(p.id));
  coverTimers.set(p.id, window.setTimeout(() => void saveCover(p), 1200));
}
async function saveCover(p: Project) {
  const h = p.book.page.h, px = 320 / PAGE_W, c = document.createElement("canvas");
  await renderToCanvas(c, { sheet: p.book.cover.front, region: { x: 0, y: 0, w: PAGE_W, h }, px, assets: p.assets });
  const b = await new Promise<Blob | null>((r) => c.toBlob(r, "image/jpeg", 0.85));
  if (b) await dbSet(`cover:${p.id}`, b);
  if (useBook.getState().screen === "home") await useBook.getState().loadShelf();
}

async function refreshVersions() {
  const { projectId } = useBook.getState();
  const ks = (await dbKeys()).filter((k) => typeof k === "string" && k.startsWith(`ver:${projectId}:`));
  const rows = await Promise.all(ks.map(async (k) => ({ id: k, v: await dbGet<{ name: string; at: string }>(k) })));
  useBook.setState({ versions: rows.filter((r) => r.v).map((r) => ({ id: r.id, name: r.v!.name, at: r.v!.at })).sort((a, b) => b.at.localeCompare(a.at)) });
}

export const goHome = () => { location.hash = "#/"; };

/* ───────────── moving a book between computers: one .photobook file ───────────── */

export async function packProject(id: string, withOriginals: boolean): Promise<Blob> {
  await useBook.getState().flush();
  const p = await dbGet<Project>(`proj:${id}`);
  if (!p) throw new Error("Không tìm thấy cuốn sách.");

  async function* files(): AsyncGenerator<[string, Blob]> {
    yield ["project.json", new Blob([JSON.stringify({ format: "photobook-studio/1", book: p!.book, assets: p!.assets })], { type: "application/json" })];
    for (const a of Object.values(p!.assets)) {
      for (const s of ["thumb", "md", "xl"]) { const b = await dbGet<Blob>(`idb:${a.userKey}:${s}`); if (b) yield [`photos/${a.userKey}/${s}`, b]; }
      if (withOriginals) { const o = await readOriginal(a.userKey); if (o) yield [`photos/${a.userKey}/${o.kind === "converted" ? "full" : "orig"}`, o.blob]; }
    }
  }
  return makeZip(files());
}

export async function unpackProject(file: Blob): Promise<string> {
  const zip = await readZip(file);
  const json = zip.get("project.json");
  let doc: { format?: string; book?: Book; assets?: Record<string, Asset> } = {};
  try { doc = JSON.parse(await json!.text()); } catch { /* handled below */ }
  if (doc.format !== "photobook-studio/1" || !isBookDoc(doc.book) || !doc.assets) throw new Error("Tệp này không phải gói photobook.");
  const id = newProjectId();
  for (const [name, blob] of zip) {
    const m = /^photos\/([\w-]+)\/(thumb|md|xl|orig|full)$/.exec(name);
    if (m && doc.assets[m[1]]) await dbSet(`idb:${m[1]}:${m[2]}`, new Blob([await blob.arrayBuffer()], { type: m[2] === "orig" ? "" : "image/jpeg" }));
  }
  await writeProject({ id, book: { ...doc.book, id }, assets: doc.assets, updated: new Date().toISOString() });
  return id;
}

export const pickedFiles = (l: FileList | null) => fromFiles(l ?? []);

/* leaving or hiding the page: write any edit still waiting for its half-second delay */
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden" && saveTimer) void useBook.getState().flush(); });
addEventListener("beforeunload", (e) => { if (saveTimer) { void useBook.getState().flush(); e.preventDefault(); } });
