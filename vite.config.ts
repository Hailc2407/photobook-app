import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { build, defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";

/**
 * The browser itself enforces the promise made on the home page: with this policy the page may only load its own files and
 * may not send anything anywhere (connect-src, form-action and img-src all stop at this site). Built site only: the dev server
 * needs inline scripts for hot reload.
 */
const CSP = [
  "default-src 'self'", "script-src 'self' 'wasm-unsafe-eval'", "style-src 'self' 'unsafe-inline'", "img-src 'self' blob: data:", "font-src 'self' blob: data:",
  "connect-src 'self' blob: data:", "worker-src 'self' blob:", "object-src 'none'", "base-uri 'none'", "form-action 'none'",
].join("; ");
const lockdown = (): Plugin => ({
  name: "lockdown", apply: "build",
  transformIndexHtml: () => [{ tag: "meta", attrs: { "http-equiv": "Content-Security-Policy", content: CSP }, injectTo: "head-prepend" }],
});

/** Service worker: keeps the app's own files so it opens offline. Photos never pass through it. */
const offline = (): Plugin => ({
  name: "offline", apply: "build",
  generateBundle(_o, bundle) {
    // the old .woff fonts and the big HEIC decoder are fetched when first needed
    const files = Object.keys(bundle).filter((f) => !/\.woff$|heic/i.test(f) && f !== "index.html").sort();
    const version = createHash("sha1").update(files.join()).digest("hex").slice(0, 12);
    const extra = ["icon.svg", "manifest.webmanifest", ...["matte", "leaf1", "leaf2", "leaf3", "leaf4", "leaf5", "leaf6", "leaf7", "leaf8", "ep-front", "ep-back", "felt", "cloth"].map((n) => `paper/${n}.webp`)];
    this.emitFile({
      type: "asset", fileName: "sw.js",
      source: `const C="photobook-studio-${version}",F=${JSON.stringify(["./", ...files, ...extra])};
addEventListener("install",e=>e.waitUntil(caches.open(C).then(c=>Promise.allSettled(F.map(f=>c.add(f)))).then(()=>skipWaiting())));
addEventListener("activate",e=>e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(n=>n.startsWith("photobook-studio-")&&n!==C).map(n=>caches.delete(n)))).then(()=>clients.claim())));
addEventListener("fetch",e=>{const r=e.request,u=new URL(r.url);if(r.method!=="GET"||u.origin!==location.origin)return;
if(r.mode==="navigate")return e.respondWith(fetch(r).then(x=>{if(x.ok){const y=x.clone();caches.open(C).then(c=>c.put("./",y))}return x}).catch(()=>caches.open(C).then(c=>c.match("./"))));
e.respondWith(caches.open(C).then(async c=>{const h=await c.match(r);if(h)return h;const x=await fetch(r);if(x.ok)c.put(r,x.clone());return x}))});
`,
    });
  },
});

/**
 * The page a shared book is read with (src/viewer): one script and one stylesheet, which the Studio copies into every book it exports.
 * It is the Studio's own reader with the parts that need this browser's database swapped for ones that read the book's files.
 */
const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));
const SWAP: Record<string, string> = Object.fromEntries([
  ["store/db.ts", "viewer/db.ts"], ["store/useBook.ts", "viewer/useBook.ts"], ["store/heic.ts", "viewer/none.tsx"], ["print/PdfDialog.tsx", "viewer/none.tsx"], ["share/ShareDialog.tsx", "viewer/none.tsx"],
].map(([a, b]) => [here(`./src/${a}`), here(`./src/${b}`)]));
async function buildViewer(): Promise<Record<string, string>> {
  const env = process.env.NODE_ENV;
  process.env.NODE_ENV = "production";                                     // the dev server runs as "development", which React's production build cannot use
  const out = await build({
    configFile: false, logLevel: "warn", publicDir: false, base: "./",
    plugins: [{
      name: "swap", enforce: "pre",
      async resolveId(id, from, o) { const r = from ? await this.resolve(id, from, { ...o, skipSelf: true }) : null; return r && SWAP[r.id] ? SWAP[r.id] : null; },
    }, react()],
    define: { __VIEWER__: "true", "process.env.NODE_ENV": '"production"' },
    build: { write: false, target: "es2022", lib: { entry: here("./src/viewer/main.tsx"), formats: ["iife"], name: "PhotobookViewer", fileName: () => "viewer.js", cssFileName: "viewer" } },
  }).finally(() => { process.env.NODE_ENV = env; });
  const files: Record<string, string> = {};
  for (const o of (Array.isArray(out) ? out : [out]) as { output: ({ type: "chunk"; fileName: string; code: string } | { type: "asset"; fileName: string; source: string | Uint8Array })[] }[])
    for (const f of o.output) files[f.fileName] = f.type === "chunk" ? f.code : String(f.source);
  return files;
}
let building: Promise<Record<string, string>> | null = null;
const viewer = (): Plugin => ({
  name: "viewer",
  configureServer(server) {
    server.middlewares.use((req, res, next) => {
      const m = /^\/viewer\/(viewer\.(?:js|css))$/.exec((req.url ?? "").split("?")[0]);
      if (!m) return next();
      (building ??= buildViewer().finally(() => { building = null; })).then((f) => { res.setHeader("content-type", m[1].endsWith("js") ? "text/javascript" : "text/css"); res.end(f[m[1]]); }, next);
    });
  },
  async generateBundle() { for (const [n, source] of Object.entries(await buildViewer())) this.emitFile({ type: "asset", fileName: `viewer/${n}`, source }); },
});

// base "./": the same build works at any address (…github.io/<any name>/) or from any folder
export default defineConfig({
  base: "./",
  plugins: [react(), viewer(), lockdown(), offline()],
  define: { __VIEWER__: "false" },
  server: { host: "127.0.0.1", port: 5190 },
  build: { target: "es2022", chunkSizeWarningLimit: 4000, assetsInlineLimit: 0 },
});
