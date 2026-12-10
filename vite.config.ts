import { createHash } from "node:crypto";
import { defineConfig, type Plugin } from "vite";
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

// base "./": the same build works at any address (…github.io/<any name>/) or from any folder
export default defineConfig({
  base: "./",
  plugins: [react(), lockdown(), offline()],
  server: { host: "127.0.0.1", port: 5190 },
  build: { target: "es2022", chunkSizeWarningLimit: 4000, assetsInlineLimit: 0 },
});
