/**
 * Book Engine — a real 3D hardcover: rounded boards with a cloth spine, pasted-down endpapers, a stack of
 * sheets with thickness, PBR paper, soft shadows, curling page turns and drag-to-turn.
 *
 * Ported from the MIT-licensed bundled runtime of HaichaoLihc/create-photo-flipbook-ui
 * (skills/create-photo-flipbook-ui/assets/3d-book/book.js), pinned to three r128 like the original.
 * What changed in the port:
 *   • no DOM UI of its own — it exposes an API and callbacks; the React layer owns every control;
 *   • page images are not files: each face is a texture fed by the Design Engine (setFaceCanvas), so what you
 *     edit is what you read, and only the faces near the reader need to exist at full resolution;
 *   • camera framing takes UI insets, resize is observed, everything is disposable.
 *
 * Face order (54 for a 50-page book): 0 cover outside · 1 front pastedown · 2…51 = pages 1…50 · 52 back pastedown · 53 back cover.
 * State k (0…N+1): number of leaves turned. 0 = closed front, k = spread k−1 open, N+1 = closed back.
 */
import * as THREE from "three";

/* eslint-disable @typescript-eslint/no-explicit-any */
type Leaf = any;

export interface PaperStock {
  id: string; name: string; spec: string; map: string | null; swatch?: string; base: string;
  bump: number; amt: number; rough: number; coat: number; coatRough: number; env: number; pt: number;
  curl: number; dur: number; lift: number; desat: number; tint: string; edge: string; snd: number; vol: number;
}

export const PAPER_STOCKS: PaperStock[] = [
  { id: "uncoated", name: "Giấy không tráng", spec: "300 gsm · vân hở", map: null, swatch: "leaf1", base: "#e6dbc9",
    bump: 0.0085, amt: 0.06, rough: 0.88, coat: 0, coatRough: 0.3, env: 0, pt: 0.0058,
    curl: 1, dur: 1, lift: 0, desat: 0, tint: "#ffffff", edge: "#ffffff", snd: 1, vol: 1 },
  { id: "matte", name: "Giấy mờ", spec: "200 gsm · mịn", map: "matte", base: "#efe9de",
    bump: 0.0016, amt: 0.012, rough: 0.58, coat: 0.2, coatRough: 0.45, env: 1.0, pt: 0.0042,
    curl: 1.15, dur: 0.95, lift: -0.008, desat: -0.03, tint: "#ffffff", edge: "#fffdf8", snd: 1.15, vol: 0.9 },
  { id: "gloss", name: "Giấy ảnh bóng", spec: "250 gsm · bóng cao", map: "gloss", base: "#f3efe8",
    bump: 0.0011, amt: 0, rough: 0.6, coat: 1, coatRough: 0.06, env: 1.25, pt: 0.0052,
    curl: 0.8, dur: 0.95, lift: -0.03, desat: -0.1, tint: "#ffffff", edge: "#ffffff", snd: 1.35, vol: 0.8 },
  { id: "newsprint", name: "Giấy báo", spec: "45 gsm · mỏng", map: "newsprint", base: "#d8d2c4",
    bump: 0.006, amt: 0.11, rough: 0.97, coat: 0, coatRough: 0.3, env: 0, pt: 0.0024,
    curl: 1.7, dur: 1.15, lift: 0.09, desat: 0.22, tint: "#ebe6da", edge: "#dcd5c5", snd: 1.25, vol: 1.15 },
  { id: "coldpress", name: "Giấy mỹ thuật", spec: "300 gsm · cotton", map: "coldpress", base: "#f1ece1",
    bump: 0.016, amt: 0.07, rough: 0.94, coat: 0, coatRough: 0.3, env: 0, pt: 0.0078,
    curl: 0.65, dur: 1.05, lift: 0.04, desat: 0.08, tint: "#fdfaf3", edge: "#fffcf5", snd: 0.8, vol: 1.1 },
  { id: "laid", name: "Giấy vân sọc", spec: "120 gsm · vân dọc", map: "laid", base: "#ebe1cc",
    bump: 0.009, amt: 0.07, rough: 0.9, coat: 0, coatRough: 0.3, env: 0, pt: 0.0034,
    curl: 1.3, dur: 1.05, lift: 0.03, desat: 0.05, tint: "#fbf5e6", edge: "#f8efdc", snd: 1.05, vol: 1 },
];

/** Looking straight down on the open book (a hair short of π/2 so the camera's up vector stays defined). */
export const STRAIGHT_VIEW = Math.PI / 2 - 0.002;
/** The default tilt: how high the camera sits above the table on a landscape / portrait window. */
export const DEFAULT_TILT = { wide: 1.0, tall: 1.2 };

export interface EngineOptions {
  container: HTMLElement;
  /** Page width / height. */
  pageAspect: number;
  /** Interior spreads N (26 for a 50-page book with pastedowns): faces = 2N + 2, states = 0…N+1. */
  spreadCount: number;
  /** URL prefix of the paper textures folder (…/paper/). */
  /** Address of a paper texture by name. */
  paperUrl(name: string): string;
  stock?: string;
  /** Colour of the cloth spine. */
  spineColor?: string;
  sound?: boolean;
  /** Start already open at this state (0…N+1) without animating. */
  initialState?: number;
  /** Camera angle above the table, radians (π/2 = straight down). Omit or null for the default tilt. */
  elevation?: number | null;
  /** Draw the 3D canvas at this many device pixels per CSS pixel instead of the screen's own density (supersampling). */
  pixelRatio?: number | null;
  /** Pages show the photo's own colours (no exposure gain, warm light or sheen) instead of the lit look of a book on a desk. */
  trueColor?: boolean;
  /** The on-screen size of a page changed (resize, camera angle, closed ↔ open): textures may want a different resolution. */
  onLayout?: () => void;
  reducedMotion?: boolean;
  placeholder?: (face: number) => string;
  onState?: (k: number) => void;
  onProgress?: (done: number, total: number) => void;
  onReady?: () => void;
  onError?: (message: string) => void;
  /** First interaction (used to hide the hint). */
  onInteract?: () => void;
}

export interface BookEngine {
  readonly max: number;                                   // N + 1
  readonly canvas: HTMLCanvasElement;
  getState(): number;
  next(): void; prev(): void; goTo(k: number): void;
  setFaceCanvas(face: number, source: HTMLCanvasElement): void;
  setStock(id: string): Promise<void>;
  setSound(on: boolean): void;
  setInsets(top: number, bottom: number): void;
  /** Frame one page of the open book (phones) or both (default). */
  setFocus(side: "both" | "left" | "right"): void;
  /** Camera angle above the table in radians (≥ STRAIGHT_VIEW means looking straight down); null = the default tilt. Eases there. */
  setElevation(rad: number | null): void;
  /** The angle the camera is easing to, radians. */
  getElevation(): number;
  /** Photo colours exactly as in the file (true) or lit like a book on a desk (false). */
  setTrueColor(on: boolean): void;
  /** Device pixels per CSS pixel the 3D canvas is drawn at; null follows the screen. */
  setPixelRatio(r: number | null): void;
  /** Width of one page on the canvas, in canvas pixels, once the camera has settled on the current state. */
  pagePixels(): number;
  /** Dev aid: the four corners of a page's top surface on the canvas, in canvas pixels (clockwise from top-left). */
  project(side: "left" | "right"): [number, number][];
  /** Dev aid: render now and return a copy of the canvas. */
  snapshot(): HTMLCanvasElement;
  /** Dev aid: try rendering constants without a rebuild. */
  tune(o: { lodRest?: number; faithGain?: number }): void;
  setInteractive(on: boolean): void;
  isBusy(): boolean;
  resize(): void;
  /** Dev aid: camera framing and leaf angles. */
  debug(): Record<string, unknown>;
  /** Dev aid: average milliseconds per fully-finished frame over n renders. */
  bench(n?: number): number;
  /** Dev aid: fast-forward animations and camera easing (for throttled or headless pages). */
  settle(ms?: number): void;
  dispose(): void;
}

export function createBookEngine(opts: EngineOptions): BookEngine {
  const PI = Math.PI;
  const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
  const smooth = (v: number) => { v = clamp(v, 0, 1); return v * v * (3 - 2 * v); };
  const reduceMotion = opts.reducedMotion ?? matchMedia("(prefers-reduced-motion: reduce)").matches;
  const stage = opts.container;
  const N = opts.spreadCount;

  // ---------- the physical book (1 unit = 10 cm) ----------
  const H = 2.0, W = H * opts.pageAspect;
  const OH = 0.03, JNT = 0.014;
  const BW = W + OH, BH = H + 2 * OH;
  const BBW = BW - JNT;
  const BT = 0.02, BEV = 0.0045, GROOVE = 0.062;
  let PT = 0.0058;
  const HUMP = 0.011, HUMP_S = 0.07, RUN = 0.22;
  const COLS = 48, ROWS = 22, DS = W / COLS;

  // faces: 0 cover, 1 front pastedown, 2..2N+1 pages, 2N pastedown?, see header. Page leaf i: front = 2i, back = 2i+1.
  const SPEC: any[] = [
    { kind: "board", outside: 0, inside: 1, paper: "ep-front" },
    ...Array.from({ length: N - 1 }, (_, i) => ({ kind: "page", front: 2 * i + 2, back: 2 * i + 3, paper: "leaf" + ((i % 8) + 1) })),
    { kind: "board", inside: 2 * N, outside: 2 * N + 1, paper: "ep-back" },
  ];
  const NL = SPEC.length;                                   // N + 1 leaves → states 0…NL

  let STK: PaperStock = PAPER_STOCKS.find((s) => s.id === (opts.stock ?? "matte")) ?? PAPER_STOCKS[0];
  PT = STK.pt;

  // ---------- renderer ----------
  let renderer: THREE.WebGLRenderer;
  try {
    renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
  } catch (e) {
    opts.onError?.("Trình duyệt này đã tắt WebGL nên không dựng được sách 3D.");
    throw e;
  }
  let pixelRatioWanted: number | null = opts.pixelRatio ?? null;
  const screenRatio = () => Math.min(window.devicePixelRatio || 1, 2);
  renderer.setPixelRatio(pixelRatioWanted ?? screenRatio());
  renderer.outputEncoding = THREE.sRGBEncoding;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.setClearColor(0x1b1916, 1);
  stage.appendChild(renderer.domElement);
  const canvas = renderer.domElement;
  canvas.tabIndex = 0;
  canvas.style.touchAction = "none";
  canvas.style.display = "block";
  const maxAniso = renderer.capabilities.getMaxAnisotropy();
  const lin = (hex: string) => new THREE.Color(hex).convertSRGBToLinear();

  const envMap = (() => {
    const c = document.createElement("canvas");
    c.width = 512; c.height = 256;
    const x = c.getContext("2d")!;
    const sky = x.createLinearGradient(0, 0, 0, 256);
    sky.addColorStop(0, "#1c1916"); sky.addColorStop(0.5, "#0d0c0b"); sky.addColorStop(1, "#060505");
    x.fillStyle = sky; x.fillRect(0, 0, 512, 256);
    x.fillStyle = "#f2e9da"; x.fillRect(74, 20, 110, 50);
    x.fillStyle = "#1a1714"; x.fillRect(126, 20, 5, 50); x.fillRect(74, 43, 110, 4);
    x.fillStyle = "#8a7f72"; x.fillRect(430, 22, 46, 26);
    const t = new THREE.CanvasTexture(c);
    t.mapping = THREE.EquirectangularReflectionMapping;
    t.encoding = THREE.sRGBEncoding;
    const pm = new THREE.PMREMGenerator(renderer);
    const rt = pm.fromEquirectangular(t);
    pm.dispose(); t.dispose();
    return rt.texture;
  })();
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 100);

  scene.add(new THREE.HemisphereLight(lin("#f3eee5"), lin("#3a332c"), 0.62));
  const key = new THREE.DirectionalLight(lin("#fff1dc"), 0.92);
  key.position.set(-2.7, 5.4, 2.3);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  Object.assign(key.shadow.camera, { left: -3, right: 3, top: 3, bottom: -3, near: 1, far: 14 });
  key.shadow.bias = -0.0004;
  key.shadow.normalBias = 0.012;
  scene.add(key, key.target);
  const fillLight = new THREE.DirectionalLight(lin("#d4dcf0"), 0.1);
  fillLight.position.set(3, 3, 1);
  scene.add(fillLight);

  // ---------- textures ----------
  const manager = new THREE.LoadingManager();
  const texLoader = new THREE.TextureLoader(manager);
  const failed: string[] = [];
  manager.onProgress = (_u, n, total) => opts.onProgress?.(n, total);
  manager.onError = (url) => failed.push(url);
  const disposables: { dispose(): void }[] = [];
  const track = <T extends { dispose(): void }>(o: T): T => { disposables.push(o); return o; };
  function tex(url: string, srgb: boolean, repeat?: [number, number]) {
    const t = track(texLoader.load(url));
    t.anisotropy = maxAniso;
    if (srgb) t.encoding = THREE.sRGBEncoding;
    if (repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(repeat[0], repeat[1]); }
    return t;
  }
  const paperUrl = opts.paperUrl;

  // One texture per face. It exists from the start (flat paper colour) and is replaced as the Design Engine renders.
  const FACES = 2 * N + 2;
  const faceTex: THREE.CanvasTexture[] = Array.from({ length: FACES }, (_, f) => {
    const c = document.createElement("canvas");
    c.width = c.height = 4;
    const g = c.getContext("2d")!;
    g.fillStyle = opts.placeholder?.(f) ?? "#e8e2d6"; g.fillRect(0, 0, 4, 4);
    const t = track(new THREE.CanvasTexture(c));
    t.encoding = THREE.sRGBEncoding;
    t.anisotropy = maxAniso;
    return t;
  });

  const coverMats: any[] = [];
  // Paper shader: the fibre height map lights the tooth and nudges the albedo, plus gutter ambient occlusion.
  function paperMaterial(o: any) {
    const M: any = o.physical ? THREE.MeshPhysicalMaterial : THREE.MeshStandardMaterial;
    const params: any = {
      color: o.color || new THREE.Color(1, 1, 1),
      roughness: o.roughness ?? 0.9, metalness: 0,
      bumpMap: o.bump, bumpScale: o.bumpScale ?? 0.02,
      side: o.side ?? THREE.FrontSide,
    };
    if (o.map) params.map = o.map;
    if (o.physical) Object.assign(params, { clearcoat: o.clearcoat ?? 0.3, clearcoatRoughness: o.clearcoatRoughness ?? 0.3 });
    const m = new M(params);
    const u = { uPaperAmt: { value: o.paperAmt ?? 0 }, uGutter: { value: 0 },
      uGroove: { value: o.groove ?? -1 }, uGrooveDir: { value: o.grooveDir ?? 1 } };
    const g = o.gutter || "";
    const grooved = o.groove != null;
    const wrapBlur = !!o.wrapBlur;
    const photo = !!o.photo;                                   // carries a photo/design: gets the true-colour gain (applyFaith)
    m.userData.u = u;
    if (photo) coverMats.push(m);
    m.onBeforeCompile = (sh: any) => {
      sh.uniforms.uPaperAmt = u.uPaperAmt;
      sh.uniforms.uGutter = u.uGutter;
      sh.uniforms.uGroove = u.uGroove;
      sh.uniforms.uGrooveDir = u.uGrooveDir;
      if (photo) sh.uniforms.uExpo = STOCK_U.uExpo;
      if (wrapBlur) {
        sh.vertexShader = sh.vertexShader
          .replace("#include <common>", "#include <common>\nattribute float aSide;\nvarying float vSide;")
          .replace("#include <begin_vertex>", "#include <begin_vertex>\nvSide = aSide;");
      }
      if (g === "vS") {
        sh.vertexShader = sh.vertexShader
          .replace("#include <common>", "#include <common>\nattribute float aS;\nvarying float vS;")
          .replace("#include <begin_vertex>", "#include <begin_vertex>\nvS = aS;");
      }
      sh.fragmentShader = sh.fragmentShader
        .replace("#include <common>", "#include <common>\nuniform float uPaperAmt;\nuniform float uGutter;\nuniform float uGroove;\nuniform float uGrooveDir;\n" + (photo ? "uniform vec3 uExpo;\n" : "") + (g === "vS" ? "varying float vS;" : "") + (wrapBlur ? "\nvarying float vSide;" : ""))
        .replace("#include <map_fragment>", `${wrapBlur ? `
          vec4 texelColor = mapTexelToLinear( texture2D( map, vUv, vSide * 6.0 ) );
          diffuseColor *= texelColor;` : "#include <map_fragment>"}
          ${photo ? "diffuseColor.rgb *= uExpo;" : ""}
          float paperH = texture2D( bumpMap, vUv ).r;
          diffuseColor.rgb *= 1.0 + uPaperAmt * ( paperH - 0.5 ) * 2.0;
          ${grooved ? `float gd = ( vUv.x - uGroove ) / 0.0028;
          float gr = ( vUv.x - uGroove - uGrooveDir * 0.0068 ) / 0.0045;
          diffuseColor.rgb *= 1.0 - 0.34 * exp( -gd * gd ) + 0.06 * exp( -gr * gr );` : ""}
          ${g ? `float gq = ${g};
          diffuseColor.rgb *= 1.0 - uGutter * ( 1.0 - smoothstep( 0.0, 0.2, gq ) ) * ( 0.6 + 0.4 * ( 1.0 - smoothstep( 0.0, 0.03, gq ) ) );` : ""}`);
      if (wrapBlur) {
        sh.fragmentShader = sh.fragmentShader.replace("#include <bumpmap_pars_fragment>",
          THREE.ShaderChunk.bumpmap_pars_fragment.replace(/bumpScale \* /g, "bumpScale * ( 1.0 - vSide ) * "));
      }
    };
    m.customProgramCacheKey = () => "paper|" + g + "|" + (o.physical ? 1 : 0) + "|" + (grooved ? 1 : 0) + (wrapBlur ? 1 : 0) + (photo ? "p" : "");
    return track(m);
  }

  const STOCK_U: any = {
    uPaperAmt: { value: 0.06 }, uRep: { value: new THREE.Vector2(1, 1) },
    uLift: { value: 0 }, uDesat: { value: 0 }, uTint: { value: new THREE.Color(1, 1, 1) },
    uExpo: { value: new THREE.Color(1, 1, 1) },                // per-channel gain on the photo before lighting (see applyFaith)
    uLodBias: { value: 0 },                                    // negative = sample a sharper mip level (see update())
  };
  function pageMaterial(map: THREE.Texture, bump: THREE.Texture, side: THREE.Side, lu: any) {
    const m = new THREE.MeshPhysicalMaterial({ map, bumpMap: bump, bumpScale: 0.0085, roughness: 0.88, metalness: 0, side,
      clearcoat: 0, clearcoatRoughness: 0.3, envMap, envMapIntensity: 0 } as any);
    m.onBeforeCompile = (sh: any) => {
      Object.assign(sh.uniforms, STOCK_U, lu);
      sh.vertexShader = sh.vertexShader
        .replace("#include <common>", "#include <common>\nattribute float aS;\nvarying float vS;")
        .replace("#include <begin_vertex>", "#include <begin_vertex>\nvS = aS;");
      sh.fragmentShader = sh.fragmentShader
        .replace("#include <common>", `#include <common>
          uniform float uPaperAmt; uniform float uGutter; uniform vec2 uRep; uniform vec2 uOff;
          uniform float uLift; uniform float uDesat; uniform vec3 uTint; uniform vec3 uExpo; uniform float uLodBias;
          varying float vS;
          vec2 paperUv( vec2 uv ) { return uv * uRep + uOff; }`)
        .replace("#include <bumpmap_pars_fragment>", THREE.ShaderChunk.bumpmap_pars_fragment
          .replace(/texture2D\( bumpMap, vUv/g, "texture2D( bumpMap, paperUv( vUv )")
          .replace("dFdx( vUv )", "dFdx( paperUv( vUv ) )")
          .replace("dFdy( vUv )", "dFdy( paperUv( vUv ) )"))
        .replace("#include <map_fragment>", `${THREE.ShaderChunk.map_fragment.replace("texture2D( map, vUv )", "texture2D( map, vUv, uLodBias )")}
          float lum = dot( diffuseColor.rgb, vec3( 0.2126, 0.7152, 0.0722 ) );
          diffuseColor.rgb = max( mix( diffuseColor.rgb, vec3( lum ), uDesat ), 0.0 );
          diffuseColor.rgb = max( diffuseColor.rgb * ( 1.0 - uLift ) + uLift * uTint, 0.0 ) * uTint * uExpo;
          float paperH = texture2D( bumpMap, paperUv( vUv ) ).r;
          diffuseColor.rgb *= 1.0 + uPaperAmt * ( paperH - 0.5 ) * 2.0;
          diffuseColor.rgb *= 1.0 - uGutter * ( 1.0 - smoothstep( 0.0, 0.2, vS ) ) * ( 0.6 + 0.4 * ( 1.0 - smoothstep( 0.0, 0.03, vS ) ) );`)
        .replace("#include <lights_fragment_maps>", "#include <lights_fragment_maps>\n\tiblIrradiance = vec3( 0.0 );");
    };
    m.customProgramCacheKey = () => "page";
    return track(m);
  }

  // ---------- scene graph ----------
  const bookRoot = new THREE.Group();
  const CASUAL_YAW = -0.018;                                // the book is not laid perfectly square — except when you look straight down
  bookRoot.rotation.y = CASUAL_YAW;
  const book = new THREE.Group();
  book.rotation.x = -PI / 2;
  bookRoot.add(book);
  scene.add(bookRoot);

  const feltTex = tex(paperUrl("felt"), false, [16, 16]);
  const desk = new THREE.Mesh(
    track(new THREE.PlaneGeometry(60, 60)),
    paperMaterial({ color: lin("#2c2824"), bump: feltTex, bumpScale: 0.03, paperAmt: 0.22, roughness: 1 }),
  );
  desk.rotation.x = -PI / 2;
  desk.receiveShadow = true;
  scene.add(desk);

  const contact = (() => {
    const c = document.createElement("canvas");
    c.width = 256; c.height = 256;
    const x = c.getContext("2d")!;
    x.shadowColor = "rgba(0,0,0,1)";
    x.shadowBlur = 22;
    x.shadowOffsetX = 1000;
    x.fillRect(28 - 1000, 28, 200, 200);
    const t = track(new THREE.CanvasTexture(c));
    const m = new THREE.Mesh(track(new THREE.PlaneGeometry(1, 1)),
      track(new THREE.MeshBasicMaterial({ map: t, color: 0x000000, transparent: true, opacity: 0.72, depthWrite: false })));
    m.position.z = 0.0008;
    book.add(m);
    return m;
  })();

  const EDGE_TINTS = ["#f6efe2", "#ece3d3", "#f9f2e6", "#e8dfcf", "#f3ebdd", "#e6dccb", "#f7f0e3", "#ebe2d2"];
  function rng(seed: number) {
    return () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  }

  function edgeMaterial(tint: string, map: THREE.Texture) {
    const m = new THREE.MeshStandardMaterial({ map, color: lin(tint), roughness: 0.96, side: THREE.DoubleSide });
    m.onBeforeCompile = (sh: any) => {
      sh.vertexShader = sh.vertexShader
        .replace("#include <common>", "#include <common>\nattribute float aT;\nvarying float vT;")
        .replace("#include <begin_vertex>", "#include <begin_vertex>\nvT = aT;");
      sh.fragmentShader = sh.fragmentShader
        .replace("#include <common>", "#include <common>\nvarying float vT;")
        .replace("#include <map_fragment>", `
          vec4 inkC = mapTexelToLinear( texture2D( map, vUv ) );
          float inkAmt = 0.34 * ( 1.0 - smoothstep( 0.05, 0.6, vT ) );
          diffuseColor.rgb *= mix( vec3( 1.0 ), inkC.rgb, inkAmt );
          diffuseColor.rgb *= mix( 1.04, 0.42, smoothstep( 0.45, 1.0, vT ) );`);
    };
    m.customProgramCacheKey = () => "edge";
    return track(m);
  }

  // ---------- boards ----------
  function smoothMerge(g: THREE.BufferGeometry) {
    const pos = g.attributes.position as THREE.BufferAttribute;
    const seen = new Map<string, number>(), verts: number[] = [], flat: number[] = [], index: number[] = [];
    const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
    for (let f = 0; f < pos.count; f += 3) {
      a.fromBufferAttribute(pos, f); b.fromBufferAttribute(pos, f + 1); c.fromBufferAttribute(pos, f + 2);
      const nz = Math.abs(b.clone().sub(a).cross(c.clone().sub(a)).normalize().z);
      const cap = nz > 0.9999 && (Math.abs(a.z) < 1e-5 || Math.abs(a.z - BT) < 1e-5) ? 1 : 0;
      for (let i = f; i < f + 3; i++) {
        const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
        const k = cap + ":" + Math.round(x * 1e5) + "," + Math.round(y * 1e5) + "," + Math.round(z * 1e5);
        let id = seen.get(k);
        if (id === undefined) { id = verts.length / 3; seen.set(k, id); verts.push(x, y, z); flat.push(cap); }
        index.push(id);
      }
    }
    const out = new THREE.BufferGeometry();
    out.setAttribute("position", new THREE.Float32BufferAttribute(verts, 3));
    out.setAttribute("aSide", new THREE.Float32BufferAttribute(flat.map((f) => 1 - f), 1));
    out.setIndex(index);
    return out;
  }
  function boardGeometry(outsideUp: boolean) {
    const x0 = BEV, x1 = BBW - BEV, y0 = -BH / 2 + BEV, y1 = BH / 2 - BEV, r = 0.006;
    const sh = new THREE.Shape();
    sh.moveTo(x0 + r, y0); sh.lineTo(x1 - r, y0); sh.quadraticCurveTo(x1, y0, x1, y0 + r);
    sh.lineTo(x1, y1 - r); sh.quadraticCurveTo(x1, y1, x1 - r, y1);
    sh.lineTo(x0 + r, y1); sh.quadraticCurveTo(x0, y1, x0, y1 - r);
    sh.lineTo(x0, y0 + r); sh.quadraticCurveTo(x0, y0, x0 + r, y0);
    let g: THREE.BufferGeometry = new THREE.ExtrudeGeometry(sh, { depth: BT - 2 * BEV, bevelEnabled: true, bevelThickness: BEV, bevelSize: BEV, bevelSegments: 5, curveSegments: 4 });
    g.translate(0, 0, BEV);
    g = smoothMerge(g);
    const p = g.attributes.position as THREE.BufferAttribute, uv = new Float32Array(p.count * 2);
    for (let i = 0; i < p.count; i++) {
      const u = clamp(p.getX(i) / BBW, 0, 1);
      uv[i * 2] = outsideUp ? u : 1 - u;
      uv[i * 2 + 1] = clamp((p.getY(i) + BH / 2) / BH, 0, 1);
    }
    g.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
    g.computeVertexNormals();
    return track(g);
  }
  function pastedownGeometry(onBottom: boolean) {
    const pw = W, ph = H;
    const g = new THREE.PlaneGeometry(pw, ph, 12, 1);
    if (onBottom) g.rotateY(PI);
    g.translate(0.004 + pw / 2, 0, onBottom ? -0.00035 : BT + 0.00035);
    const p = g.attributes.position as THREE.BufferAttribute, aS = new Float32Array(p.count);
    for (let i = 0; i < p.count; i++) aS[i] = p.getX(i) / BBW;
    g.setAttribute("aS", new THREE.BufferAttribute(aS, 1));
    return track(g);
  }

  const clothTex = tex(paperUrl("cloth"), false, [3, 46]);
  const clothMat = track(new THREE.MeshStandardMaterial({ color: lin(opts.spineColor ?? "#161514"), roughness: 0.82, bumpMap: clothTex, bumpScale: 0.012, side: THREE.DoubleSide }));

  function leafGeometry() {
    const front = new THREE.PlaneGeometry(W, H, COLS, ROWS);
    const n = (COLS + 1) * (ROWS + 1);
    const aS = new Float32Array(n);
    for (let iy = 0; iy <= ROWS; iy++) for (let ix = 0; ix <= COLS; ix++) aS[iy * (COLS + 1) + ix] = ix / COLS;
    front.setAttribute("aS", new THREE.BufferAttribute(aS, 1));
    (front.attributes.position as THREE.BufferAttribute).setUsage(THREE.DynamicDrawUsage);
    const back = new THREE.BufferGeometry();
    back.setIndex(front.index);
    back.setAttribute("position", front.attributes.position);
    back.setAttribute("normal", front.attributes.normal);
    back.setAttribute("aS", front.attributes.aS);
    const uv = (front.attributes.uv.array as Float32Array).slice();
    for (let k = 0; k < uv.length; k += 2) uv[k] = 1 - uv[k];
    back.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
    track(front); track(back);
    return { front, back };
  }

  const RIB_N = 2 * (COLS + 1) + (ROWS + 1);
  function ribbonGeometry() {
    const g = new THREE.BufferGeometry();
    const pos = new Float32Array(RIB_N * 2 * 3), uv = new Float32Array(RIB_N * 2 * 2), idx: number[] = [];
    const strip = (start: number, n: number) => { for (let a = 0; a < n - 1; a++) { const p = (start + a) * 2; idx.push(p, p + 1, p + 2, p + 1, p + 3, p + 2); } };
    strip(0, COLS + 1); strip(COLS + 1, COLS + 1); strip(2 * (COLS + 1), ROWS + 1);
    for (let v = 0; v < RIB_N; v++) { uv[v * 4] = 0; uv[v * 4 + 1] = 1; uv[v * 4 + 2] = 0; uv[v * 4 + 3] = 0; }
    const aT = new Float32Array(RIB_N * 2);
    for (let v = 0; v < RIB_N; v++) aT[v * 2 + 1] = 1;
    g.setIndex(idx);
    g.setAttribute("position", new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute("uv", new THREE.BufferAttribute(uv, 2).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute("aT", new THREE.BufferAttribute(aT, 1));
    return track(g);
  }

  const leaves: Leaf[] = SPEC.map((sp, i) => {
    const L: Leaf = { i, kind: sp.kind, t: 0, te: 0, target: 0, anim: null, dir: 1, dragging: false,
      peek: 0, peekTarget: 0, curl: 0, curlTarget: 0, grabY: -0.55, sig: "" };
    const paper = tex(paperUrl(sp.paper), false);
    if (sp.kind === "page") {
      const geo = leafGeometry();
      L.geo = geo.front;
      L.maps = [faceTex[sp.front], faceTex[sp.back]];
      L.sheet = paper;
      const ro = rng(77 + i * 53);
      L.tileOff = new THREE.Vector2(ro(), ro());
      L.lu = { uOff: { value: new THREE.Vector2(0, 0) }, uGutter: { value: 0 } };
      L.mats = [pageMaterial(L.maps[0], paper, THREE.FrontSide, L.lu), pageMaterial(L.maps[1], paper, THREE.BackSide, L.lu)];
      const rnd = rng(9001 + i * 131);
      L.ds = DS * (1 + (rnd() - 0.5) * 0.0032);
      L.dy = (rnd() - 0.5) * 0.0034;
      const amp = 0.004 + 0.017 * rnd(), k1 = 1.5 + 3 * rnd(), k2 = 5 + 6 * rnd(), ph1 = rnd() * 6.28, ph2 = rnd() * 6.28;
      L.wave = new Float32Array(ROWS + 1);
      for (let iy = 0; iy <= ROWS; iy++) {
        const yy = iy / ROWS;
        L.wave[iy] = amp * clamp(0.55 + 0.35 * Math.sin(yy * k1 * 6.28 + ph1) + 0.15 * Math.sin(yy * k2 * 6.28 + ph2), 0.1, 1);
      }
      L.meshes = [new THREE.Mesh(geo.front, L.mats[0]), new THREE.Mesh(geo.back, L.mats[1])];
      for (const m of L.meshes) { m.frustumCulled = false; m.receiveShadow = true; book.add(m); }
      const em = edgeMaterial(EDGE_TINTS[i % EDGE_TINTS.length], L.maps[0]);
      L.edgeBase = em.color.clone();
      L.rib = ribbonGeometry();
      L.edge = new THREE.Mesh(L.rib, em);
      L.edge.frustumCulled = false;
      L.edge.castShadow = L.edge.receiveShadow = true;
      book.add(L.edge);
    } else {
      const front = i === 0;
      const cover = paperMaterial({ map: faceTex[sp.outside], bump: paper, bumpScale: 0.003, paperAmt: 0.0,
        roughness: 0.46, physical: true, clearcoat: 0.38, clearcoatRoughness: 0.3,
        groove: front ? GROOVE / BBW : 1 - GROOVE / BBW, grooveDir: front ? 1 : -1, wrapBlur: true, photo: true });
      const mesh = new THREE.Mesh(boardGeometry(front), cover);
      mesh.castShadow = mesh.receiveShadow = true;
      const ep = paperMaterial({ map: faceTex[sp.inside], bump: paper, bumpScale: 0.0085, paperAmt: 0.06, roughness: 0.88, gutter: "vS" });
      const paste = new THREE.Mesh(pastedownGeometry(front), ep);
      paste.receiveShadow = true;
      L.group = new THREE.Group();
      L.group.add(mesh, paste);
      L.ep = ep;
      book.add(L.group);
    }
    return L;
  });

  const SPS = 14;
  const spineGeo = track(new THREE.PlaneGeometry(1, BH, SPS, 1));
  (spineGeo.attributes.position as THREE.BufferAttribute).setUsage(THREE.DynamicDrawUsage);
  const spine = new THREE.Mesh(spineGeo, clothMat);
  spine.frustumCulled = false;
  spine.castShadow = spine.receiveShadow = true;
  book.add(spine);

  // ---------- page kinematics ----------
  const phiR = new Float32Array(COLS), phiL = new Float32Array(COLS), gS = new Float32Array(COLS),
    prof = new Float32Array(COLS), humpD = new Float32Array(COLS), eShape = new Float32Array(COLS);
  const PEXP = 2.2;
  for (let ix = 0; ix < COLS; ix++) {
    const s = (ix + 0.5) * DS, u = s / RUN, q = s / HUMP_S;
    prof[ix] = u < 1 ? (PEXP * Math.pow(1 - u, PEXP - 1)) / RUN : 0;
    humpD[ix] = ((1 - q) * Math.exp(1 - q)) / HUMP_S;
    eShape[ix] = smooth((s - 0.8 * W) / (0.2 * W));
    gS[ix] = (s / W) * (s / W) - 0.33;
  }
  const riseF = (x: number) => { const u = clamp(Math.abs(x) / RUN, 0, 1); return 1 - Math.pow(1 - u, PEXP); };
  const humpF = (x: number) => { const q = Math.abs(x) / HUMP_S; return q * Math.exp(1 - q); };

  function deformPage(L: Leaf, hR: number, hL: number, BR: number, BL: number) {
    const t = L.te, sinT = Math.sin(PI * t);
    const AR = 0.88 * hR, AL = 0.88 * hL;
    const sig = [t, L.curl, L.grabY, AR, AL, BR, BL].map((v: number) => v.toFixed(5)).join();
    if (sig === L.sig) return;
    L.sig = sig;
    const h = hR + (hL - hR) * t;
    const z0 = BT + 0.12 * h;
    const moving = t > 1e-4 && t < 1 - 1e-4;
    for (let ix = 0; ix < COLS; ix++) {
      phiR[ix] = AR * prof[ix] + BR * humpD[ix];
      phiL[ix] = PI - (AL * prof[ix] + BL * humpD[ix]);
    }
    const pos = L.geo.attributes.position.array as Float32Array;
    const floorAt = (x: number) => x > 0 ? BT + 0.12 * hR + AR * riseF(x) + BR * humpF(x) - PT
                                         : BT + 0.12 * hL + AL * riseF(x) + BL * humpF(x) - PT;
    for (let iy = 0; iy <= ROWS; iy++) {
      const y = H / 2 - (iy * H) / ROWS + L.dy;
      const prox = 1 - Math.abs(y - L.grabY) / H;
      const cr = L.curl * (0.5 + prox * prox) * sinT;
      const wv = L.wave[iy];
      let x = 0, z = z0;
      let k = iy * (COLS + 1) * 3;
      for (let ix = 0; ix <= COLS; ix++, k += 3) {
        let zz = z;
        if (moving) zz = Math.max(zz, floorAt(x));
        pos[k] = x; pos[k + 1] = y; pos[k + 2] = zz;
        if (ix === COLS) break;
        const e = wv * eShape[ix];
        const phi = (1 - t) * (phiR[ix] + e) + t * (phiL[ix] - e) + cr * gS[ix];
        x += L.ds * Math.cos(phi);
        z += L.ds * Math.sin(phi);
      }
    }
    L.geo.attributes.position.needsUpdate = true;
    L.geo.computeVertexNormals();

    const nrm = L.geo.attributes.normal.array as Float32Array;
    const rp = L.rib.attributes.position.array as Float32Array, ru = L.rib.attributes.uv.array as Float32Array;
    const up = t < 0.5;
    const sg = up ? -1 : 1;
    L.edge.material.map = L.maps[up ? 0 : 1];
    let w = 0, wu = 0;
    const put = (k: number) => {
      const k3 = k * 3, px = pos[k3], py = pos[k3 + 1], pz = pos[k3 + 2];
      rp[w++] = px; rp[w++] = py; rp[w++] = pz;
      rp[w++] = px + sg * nrm[k3] * PT; rp[w++] = py + sg * nrm[k3 + 1] * PT; rp[w++] = pz + sg * nrm[k3 + 2] * PT;
      const ix = k % (COLS + 1), iy = (k - ix) / (COLS + 1);
      let u = clamp(ix / COLS, 0.004, 0.996);
      if (!up) u = 1 - u;
      const v = clamp(1 - iy / ROWS, 0.004, 0.996);
      ru[wu] = u; ru[wu + 1] = v; ru[wu + 2] = u; ru[wu + 3] = v;
      wu += 4;
    };
    for (let ix = 0; ix <= COLS; ix++) put(ix);
    for (let ix = 0; ix <= COLS; ix++) put(ROWS * (COLS + 1) + ix);
    for (let iy = 0; iy <= ROWS; iy++) put(iy * (COLS + 1) + COLS);
    L.rib.attributes.position.needsUpdate = true;
    L.rib.attributes.uv.needsUpdate = true;
    L.rib.computeVertexNormals();
  }

  // ---------- state ----------
  const easeInOutSine = (p: number) => -(Math.cos(PI * p) - 1) / 2;
  const easeInOutCubic = (p: number) => (p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2);
  const easeOutCubic = (p: number) => 1 - Math.pow(1 - p, 3);
  const spreadIndex = () => leaves.reduce((n: number, L: Leaf) => n + (L.target === 1 ? 1 : 0), 0);
  let needsRender = true;
  let interacted = false;
  let interactive = true;
  let disposed = false;

  function turn(L: Leaf, to: number, o: any = {}) {
    if (L.target === to && !L.anim && L.t === to) return;
    L.t = L.te; L.peek = 0; L.peekTarget = 0;
    const dist = Math.abs(to - L.t);
    if (dist < 1e-4) { L.t = to; L.target = to; L.anim = null; return; }
    L.dir = to > L.t ? 1 : -1;
    L.target = to;
    if (o.grabY != null) L.grabY = o.grabY;
    const board = L.kind === "board";
    let dur = o.dur ?? (board ? 1.25 : 1.05 * STK.dur) * (0.25 + 0.75 * dist);
    if (reduceMotion) dur = Math.min(dur, 0.35);
    L.anim = { from: L.t, to, start: performance.now(), delay: o.delay || 0, dur,
      ease: o.ease || (board ? easeInOutCubic : easeInOutSine), sounded: !!o.silent };
    notifyState();
  }
  const topRight = () => { const L = leaves.find((l: Leaf) => l.target === 0); return L && !L.anim && !L.dragging ? L : null; };
  const topLeft = () => { let L: Leaf = null; for (const l of leaves) if (l.target === 1) L = l; return L && !L.anim && !L.dragging ? L : null; };
  function next(grabY?: number) { const L = leaves.find((l: Leaf) => l.target === 0); if (L && !L.dragging) { turn(L, 1, { grabY: grabY ?? -0.6 }); noteInteraction(); } }
  function prev(grabY?: number) { let L: Leaf = null; for (const l of leaves) if (l.target === 1) L = l; if (L && !L.dragging) { turn(L, 0, { grabY: grabY ?? -0.6 }); noteInteraction(); } }
  function goTo(k: number) {
    k = clamp(Math.round(k), 0, NL);
    const cur = spreadIndex();
    const stag = reduceMotion ? 0 : 0.11;
    if (k > cur) for (let j = cur; j < k; j++) turn(leaves[j], 1, { delay: (j - cur) * stag, dur: leaves[j].kind === "board" ? 1.0 : 0.8, grabY: -0.5 });
    if (k < cur) for (let j = cur - 1; j >= k; j--) turn(leaves[j], 0, { delay: (cur - 1 - j) * stag, dur: leaves[j].kind === "board" ? 1.0 : 0.8, grabY: -0.5 });
    noteInteraction();
  }

  // ---------- sound: synthesised paper, no files ----------
  let soundOn = opts.sound ?? true;
  let actx: AudioContext | null = null;
  function audio() {
    if (!soundOn) return null;
    try {
      if (!actx) actx = new (window.AudioContext || (window as any).webkitAudioContext)();
      if (actx.state === "suspended") void actx.resume();
      return actx;
    } catch { return null; }
  }
  function noiseBuffer(ctx: AudioContext, dur: number, brown: boolean) {
    const n = Math.floor(ctx.sampleRate * dur), buf = ctx.createBuffer(1, n, ctx.sampleRate), d = buf.getChannelData(0);
    let b = 0;
    for (let i = 0; i < n; i++) {
      const w = Math.random() * 2 - 1;
      b = 0.97 * b + 0.03 * w;
      d[i] = brown ? b * 3 : w * 0.45 + b * 2 + (Math.random() < 0.003 ? (Math.random() * 2 - 1) * 2.5 : 0);
    }
    return buf;
  }
  function rustle(vol: number, dur: number, plain?: boolean) {
    const ctx = audio(); if (!ctx) return;
    const f = plain ? 1 : STK.snd;
    vol *= plain ? 1 : STK.vol;
    const t0 = ctx.currentTime;
    const src = ctx.createBufferSource(); src.buffer = noiseBuffer(ctx, dur, false);
    const hp = ctx.createBiquadFilter(); hp.type = "highpass"; hp.frequency.value = 380;
    const bp = ctx.createBiquadFilter(); bp.type = "bandpass"; bp.Q.value = 0.8;
    bp.frequency.setValueAtTime(1000 * f, t0);
    bp.frequency.exponentialRampToValueAtTime(3400 * f, t0 + dur * 0.4);
    bp.frequency.exponentialRampToValueAtTime(1500 * f, t0 + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(0.16 * vol, t0 + 0.06);
    g.gain.exponentialRampToValueAtTime(0.05 * vol, t0 + dur * 0.6);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    src.connect(hp).connect(bp).connect(g).connect(ctx.destination);
    src.start(t0);
  }
  function thump(vol: number) {
    const ctx = audio(); if (!ctx) return;
    const t0 = ctx.currentTime;
    const src = ctx.createBufferSource(); src.buffer = noiseBuffer(ctx, 0.2, true);
    const lp = ctx.createBiquadFilter(); lp.type = "lowpass"; lp.frequency.value = 260;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(0.5 * vol, t0 + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.18);
    src.connect(lp).connect(g).connect(ctx.destination);
    src.start(t0);
  }

  // ---------- per-frame update ----------
  // el: camera angle above the table (eases towards elT); az/elJ: the small mouse-follow sway on top of it.
  const cam = { off: 0, az: 0, azT: 0, elJ: 0, elJT: 0, el: 0, elT: 0, still: 0 };
  let elevation: number | null = opts.elevation ?? null;      // null → default tilt for this window shape
  const tiltFor = (aspect: number) => (aspect < 0.85 ? DEFAULT_TILT.tall : DEFAULT_TILT.wide);
  const wantEl = () => clamp(elevation ?? tiltFor(vw / vh), 0.2, STRAIGHT_VIEW);
  const isStraight = () => cam.elT > STRAIGHT_VIEW - 0.1;
  let fitW = 0;
  let insetTop = 0, insetBottom = 0;
  let focus: "both" | "left" | "right" = "both";
  let lodRest = -0.5;
  let zTopR = 0, zTopL = 0;                                  // height of the two page stacks (book units), for projecting pages

  function update(dt: number, now: number) {
    let busy = false;
    for (const L of leaves) {
      if (L.anim) {
        busy = true;
        const a = L.anim, e = (now - a.start) / 1000 - a.delay;
        if (e >= 0) {
          if (!a.sounded) { a.sounded = true; L.kind === "board" ? rustle(0.35, 0.45, true) : rustle(0.7, 0.55); }
          const p = Math.min(1, e / a.dur);
          L.t = a.from + (a.to - a.from) * a.ease(p);
          if (L.kind === "page") {
            const pp = L.dir > 0 ? L.t : 1 - L.t;
            L.curlTarget = L.dir * 2.3 * STK.curl * (0.55 - pp);
          }
          if (p >= 1) {
            L.t = a.to; L.anim = null; L.curlTarget = 0;
            L.kind === "board" ? thump(0.8) : rustle(0.25, 0.14);
          }
        }
      }
      const pk = L.peek + (L.peekTarget - L.peek) * Math.min(1, dt * 9);
      if (Math.abs(pk - L.peek) > 1e-5) busy = true;
      L.peek = pk;
      const c = L.curl + (L.curlTarget - L.curl) * Math.min(1, dt * 8);
      if (Math.abs(c - L.curl) > 1e-5) busy = true;
      L.curl = c;
      const atRest = !L.anim && !L.dragging;
      const side = L.t < 0.5 ? 1 : -1;
      L.te = clamp(L.t + (atRest ? side * L.peek : 0), 0, 1);
    }

    // at rest, ask the GPU for a slightly sharper mip level than it would pick (a page in motion keeps the smooth default)
    STOCK_U.uLodBias.value = leaves.some((L: Leaf) => L.anim || L.dragging) ? 0 : lodRest;
    const te = leaves.map((L: Leaf) => L.te);
    const BR = HUMP * te[0], BL = HUMP * (1 - te[NL - 1]);
    const jOpen = JNT * te[0] * (1 - te[NL - 1]);
    let pagesR = 0, pagesL = 0;
    for (let i = 1; i < NL - 1; i++) { pagesR += PT * (1 - te[i]); pagesL += PT * te[i]; }
    zTopR = BT * (1 - te[NL - 1]) + pagesR;
    zTopL = BT * te[0] + pagesL;
    for (const L of leaves) {
      const i = L.i;
      if (L.kind === "page") {
        let hR = PT / 2, hL = PT / 2;
        for (let j = i + 1; j < NL - 1; j++) hR += PT * (1 - te[j]);
        for (let j = 1; j < i; j++) hL += PT * te[j];
        deformPage(L, hR, hL, BR, BL);
        const s = Math.sin(PI * L.te);
        L.lu.uGutter.value = 0.36 * Math.pow(1 - s, 3);
        const moving = L.te > 1e-4 && L.te < 1 - 1e-4;
        L.meshes[0].castShadow = L.meshes[1].castShadow = moving;
      } else {
        let zR: number, zL: number;
        if (i === 0) { zR = BT * (1 - te[NL - 1]) + pagesR + 0.0006; zL = 0; }
        else { zR = 0; zL = BT * te[0] + pagesL + 0.0006; }
        const zh = zR + (zL + BT - zR) * L.te;
        L.hx = i === 0 ? -jOpen : jOpen;
        L.group.position.set(L.hx, 0, zh);
        L.group.rotation.y = -PI * L.te;
        L.ep.userData.u.uGutter.value = 0.3 * Math.pow(1 - Math.sin(PI * L.te), 3);
        L.hinge = zh;
      }
    }

    {
      const f = leaves[0], b = leaves[NL - 1];
      const a0 = PI * f.te, a9 = PI * b.te;
      const F = [f.hx + BEV * Math.cos(a0) - BT * Math.sin(a0), f.hinge + BEV * Math.sin(a0) + BT * Math.cos(a0)];
      const B = [b.hx + BEV * Math.cos(a9), b.hinge + BEV * Math.sin(a9)];
      const dx = B[0] - F[0], dz = B[1] - F[1], len = Math.hypot(dx, dz);
      const nx = len > 1e-6 ? dz / len : -1, nz = len > 1e-6 ? -dx / len : 0;
      const bulge = 0.34 * len;
      const C = [(F[0] + B[0]) / 2 + nx * bulge, Math.max(0.0006, (F[1] + B[1]) / 2 + nz * bulge)];
      F[1] = Math.max(0.0006, F[1]); B[1] = Math.max(0.0006, B[1]);
      const p = spineGeo.attributes.position.array as Float32Array;
      for (let row = 0; row <= 1; row++) {
        const y = row === 0 ? BH / 2 : -BH / 2;
        for (let s = 0; s <= SPS; s++) {
          const u = s / SPS, w0 = (1 - u) * (1 - u), w1 = 2 * u * (1 - u), w2 = u * u;
          const k = (row * (SPS + 1) + s) * 3;
          p[k] = w0 * F[0] + w1 * C[0] + w2 * B[0];
          p[k + 1] = y;
          p[k + 2] = w0 * F[1] + w1 * C[1] + w2 * B[1];
        }
      }
      spineGeo.attributes.position.needsUpdate = true;
      spineGeo.computeVertexNormals();
      spine.visible = len > 0.001;
    }

    const xmin = -BW * te[0], xmax = BW * (1 - te[NL - 1]);
    contact.position.x = (xmin + xmax) / 2;
    contact.scale.set(xmax - xmin + 0.34, BH + 0.34, 1);

    const k = spreadIndex();
    const held = leaves.some((L: Leaf) => L.dragging);
    let offT = held ? (k === 0 ? -BW / 2 : k === NL ? BW / 2 : 0) : -(xmin + xmax) / 2;
    let wT = held ? (k === 0 || k === NL ? BW : 2 * BW) : xmax - xmin;
    if (focus !== "both" && k > 0 && k < NL) { wT = BW * 1.04; offT = focus === "right" ? -BW / 2 : BW / 2; }
    const r = Math.min(1, dt * 3.2);
    const prevOff = cam.off, prevW = fitW, prevEl = cam.el, prevStill = cam.still;
    cam.off += (offT - cam.off) * r;
    fitW += (wT - fitW) * r;
    // looking straight down: no sway, and the book lies square to the screen
    cam.elT = wantEl();
    cam.el += (cam.elT - cam.el) * Math.min(1, dt * 4.5);
    if (Math.abs(cam.elT - cam.el) < 2e-4) cam.el = cam.elT;
    cam.still += ((isStraight() ? 1 : 0) - cam.still) * Math.min(1, dt * 4.5);
    if (Math.abs(cam.still - (isStraight() ? 1 : 0)) < 2e-3) cam.still = isStraight() ? 1 : 0;
    const faithT = trueColor ? 1 : 0;
    if (Math.abs(faithT - faith) > 1e-3) { faith += (faithT - faith) * Math.min(1, dt * 4); if (Math.abs(faithT - faith) < 2e-3) faith = faithT; applyFaith(); busy = true; }
    const sway = 1 - cam.still;
    cam.az += (cam.azT * sway - cam.az) * Math.min(1, dt * 3);
    cam.elJ += (cam.elJT * sway - cam.elJ) * Math.min(1, dt * 3);
    if (Math.abs(cam.off - prevOff) > 1e-5 || Math.abs(fitW - prevW) > 1e-5 || Math.abs(cam.azT * sway - cam.az) > 1e-5 || Math.abs(cam.elJT * sway - cam.elJ) > 1e-5
      || cam.el !== prevEl || cam.still !== prevStill) busy = true;
    bookRoot.position.x = cam.off;
    bookRoot.rotation.y = CASUAL_YAW * sway;
    placeCamera();
    return busy;
  }

  let vw = 1, vh = 1;
  const vTan = () => Math.tan((camera.fov * PI) / 360);
  /**
   * Camera distance that frames `fw` units of book width at angle `el` between the top bar and the dock.
   * `still` (0…1, 1 = looking straight down) frames tighter: that view is for reading, so the page gets every pixel it can.
   */
  function distFor(fw: number, el: number, still: number) {
    const aspect = vw / vh, vt = vTan();
    // (the 90 px of air around the book would eat a short screen, a phone held sideways: there it is at most 14% of the height)
    const usable = clamp((vh - insetTop - insetBottom - Math.min(90 - 62 * still, vh * 0.14)) / vh, 0.4, 0.92);
    // a low camera sits close to the book's near edge, which then looks wider than its centre: leave room for that (not needed at the default tilt)
    const near = (BH / 2) * Math.cos(el) * clamp((0.95 - el) / 0.35, 0, 1);
    const dW = (fw / 2 + 0.16 - 0.09 * still) / (vt * aspect) + near;
    const dH = ((BH * Math.sin(el) + 0.12 - 0.06 * still) / 2) / (vt * usable);
    return Math.max(dW, dH) * (1.08 - 0.045 * still);
  }
  function placeCamera() {
    const el = Math.min(STRAIGHT_VIEW, cam.el + cam.elJ);
    const dist = distFor(fitW, el, cam.still);
    camera.position.set(Math.sin(cam.az) * Math.cos(el) * dist, Math.sin(el) * dist, Math.cos(cam.az) * Math.cos(el) * dist);
    camera.lookAt(0, 0.04, 0);
  }
  /** The width the camera frames in the current state once it has stopped moving. */
  function settledFit() {
    const k = spreadIndex();
    if (k === 0 || k === NL) return BW;
    return focus !== "both" ? BW * 1.04 : 2 * BW;
  }
  function pagePixels() {
    const d = distFor(settledFit(), wantEl(), wantEl() > STRAIGHT_VIEW - 0.1 ? 1 : 0);
    return (W * (vh / 2)) / (d * vTan()) * renderer.getPixelRatio();
  }
  let layoutTimer = 0;
  const layoutChanged = () => {
    if (!opts.onLayout) return;
    clearTimeout(layoutTimer);
    layoutTimer = window.setTimeout(() => { if (!disposed) opts.onLayout?.(); }, 120);
  };

  function resize() {
    if (disposed) return;
    vw = stage.clientWidth || window.innerWidth;
    vh = stage.clientHeight || window.innerHeight;
    // supersampling never goes below the screen's own density, and keeps the canvas under ~12 megapixels
    renderer.setPixelRatio(pixelRatioWanted == null ? screenRatio() : Math.max(screenRatio(), Math.min(pixelRatioWanted, Math.sqrt(12e6 / Math.max(1, vw * vh)))));
    renderer.setSize(vw, vh, false);
    canvas.style.width = "100%"; canvas.style.height = "100%";
    camera.aspect = vw / vh;
    // lift the frame so the book sits between the top bar and the bottom dock
    camera.setViewOffset(vw, vh, 0, Math.round((insetTop - insetBottom) / 2 * -1) + (vh < 600 ? 10 : 14), vw, vh);
    camera.updateProjectionMatrix();
    needsRender = true;
    layoutChanged();
  }
  const ro = new ResizeObserver(resize);
  ro.observe(stage);

  // ---------- pointer ----------
  const ray = new THREE.Raycaster(), ndc = new THREE.Vector2();
  const deskPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -0.06);
  function pick(e: PointerEvent) {
    const r = canvas.getBoundingClientRect();
    ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ndc, camera);
    const hit = new THREE.Vector3();
    if (!ray.ray.intersectPlane(deskPlane, hit)) return null;
    return book.worldToLocal(hit);
  }
  const onBook = (p: THREE.Vector3 | null) => !!p && Math.abs(p.y) <= BH / 2 && Math.abs(p.x) <= BW;
  let drag: any = null, peekLeaf: Leaf = null;

  function setPeek(L: Leaf | null, grabY?: number, side?: number) {
    if (peekLeaf && peekLeaf !== L) { peekLeaf.peekTarget = 0; peekLeaf.curlTarget = 0; }
    peekLeaf = L;
    if (!L) return;
    L.peekTarget = L.kind === "board" ? 0.022 : 0.04;
    L.grabY = clamp(grabY ?? 0, -H / 2, H / 2);
    if (L.kind === "page") L.curlTarget = (side ?? 1) * 2.4 * Math.min(1.3, STK.curl);
  }

  const onDown = (e: PointerEvent) => {
    if (!interactive) return;
    if (e.button !== 0 && e.pointerType === "mouse") return;
    const p = pick(e);
    if (!p || !onBook(p)) return;
    const side = p.x >= 0 ? 1 : -1;
    const L = side > 0 ? topRight() : topLeft();
    if (!L) return;
    setPeek(null);
    L.t = L.te; L.peek = 0; L.peekTarget = 0;
    L.grabY = clamp(p.y, -H / 2, H / 2);
    L.dir = side;
    drag = { L, side, x0: p.x, sx: e.clientX, sy: e.clientY, moved: false, lastT: L.t, lastTime: performance.now(), vel: 0 };
    canvas.setPointerCapture(e.pointerId);
    canvas.style.cursor = "grabbing";
  };
  const onMove = (e: PointerEvent) => {
    if (!interactive) return;
    const p = pick(e);
    if (e.pointerType === "mouse" && !drag && !isStraight()) {
      cam.azT = ((e.clientX / vw) - 0.5) * 0.05;
      cam.elJT = ((e.clientY / vh) - 0.5) * -0.03;
    }
    if (drag) {
      const { L, side } = drag;
      if (!drag.moved && Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy) > 6) {
        drag.moved = true; L.dragging = true; noteInteraction();
        L.kind === "board" ? rustle(0.3, 0.4, true) : rustle(0.55, 0.5);
      }
      if (!drag.moved || !p) return;
      const t = side > 0 ? clamp((drag.x0 - p.x) / (drag.x0 + W), 0, 1) : 1 - clamp((p.x - drag.x0) / (W - drag.x0), 0, 1);
      const now = performance.now(), dtm = Math.max(1, now - drag.lastTime);
      drag.vel = 0.7 * drag.vel + 0.3 * (((t - drag.lastT) / dtm) * 1000);
      drag.lastT = t; drag.lastTime = now;
      L.t = t;
      L.grabY = clamp(p.y, -H / 2, H / 2);
      if (L.kind === "page") L.curlTarget = side * 1.15 * STK.curl;
      needsRender = true;
      return;
    }
    if (p && onBook(p)) {
      const nearR = p.x > W - 0.34, nearL = p.x < -W + 0.34;
      const L = nearR ? topRight() : nearL ? topLeft() : null;
      setPeek(L, p.y, nearR ? 1 : -1);
      canvas.style.cursor = (p.x >= 0 ? topRight() : topLeft()) ? "grab" : "default";
    } else {
      setPeek(null);
      canvas.style.cursor = "default";
    }
    needsRender = true;
  };
  const endDrag = (e: PointerEvent) => {
    if (!drag) return;
    const { L, side, moved } = drag;
    L.dragging = false;
    canvas.style.cursor = "grab";
    if (!moved) {
      const p = pick(e);
      turn(L, side > 0 ? 1 : 0, { grabY: p ? clamp(p.y, -H / 2, H / 2) : -0.6 });
      noteInteraction();
    } else {
      const proj = L.t + drag.vel * 0.14;
      const to = side > 0 ? (proj > 0.45 ? 1 : 0) : (proj < 0.55 ? 0 : 1);
      L.target = side > 0 ? 0 : 1;
      turn(L, to, { ease: easeOutCubic, dur: (L.kind === "board" ? 0.5 : 0.35) + 0.75 * Math.abs(to - L.t), silent: true });
    }
    drag = null;
  };
  const onLeave = () => { if (!drag) { setPeek(null); cam.azT = 0; cam.elJT = 0; } };
  canvas.addEventListener("pointerdown", onDown);
  canvas.addEventListener("pointermove", onMove);
  canvas.addEventListener("pointerup", endDrag);
  canvas.addEventListener("pointercancel", endDrag);
  canvas.addEventListener("pointerleave", onLeave);

  // ---------- paper stock ----------
  const stockTex: Record<string, any> = {};
  function loadStock(st: PaperStock): Promise<void> {
    return new Promise((done) => {
      if (!st.map) return done();
      let t = stockTex[st.id];
      if (t && t.ready) return done();
      if (!t) {
        t = stockTex[st.id] = track(texLoader.load(paperUrl(st.map), () => { t.ready = true; (t.waiting || []).forEach((f: () => void) => f()); t.waiting = null; }));
        t.wrapS = t.wrapT = THREE.RepeatWrapping;
        t.anisotropy = maxAniso;
        t.waiting = [];
      }
      t.waiting.push(done);
    });
  }
  function applyStock(st: PaperStock) {
    STK = st;
    PT = st.pt;
    const tiled = !!st.map;
    STOCK_U.uPaperAmt.value = st.amt;
    STOCK_U.uRep.value.set(tiled ? 1.5 : 1, tiled ? 2 : 1);
    STOCK_U.uLift.value = st.lift;
    STOCK_U.uDesat.value = st.desat;
    STOCK_U.uTint.value.copy(lin(st.tint));
    const edge = lin(st.edge);
    for (const L of leaves) {
      if (L.kind !== "page") continue;
      for (const m of L.mats) {
        m.bumpMap = tiled ? stockTex[st.id] : L.sheet;
        m.bumpScale = st.bump;
        m.roughness = st.rough;
        m.clearcoat = st.coat;
        m.clearcoatRoughness = st.coatRough;
        m.envMapIntensity = st.env;
        m.needsUpdate = true;
      }
      L.lu.uOff.value.copy(tiled ? L.tileOff : new THREE.Vector2(0, 0));
      L.edge.material.color.copy(L.edgeBase).multiply(edge);
      L.edge.material.roughness = st.coat > 0.5 ? 0.7 : 0.96;
      L.sig = "";
    }
    applyFaith();
    needsRender = true;
  }
  /**
   * Photo fidelity. The lights add up to ×1.37 / ×1.26 / ×1.10 (R/G/B) on a page lying flat, and the satin finish adds a
   * specular veil, so photos came out brighter, warmer and flatter than the files. At fidelity 1 the photo is multiplied by the
   * inverse of the lights' gain (a flat page then shows exactly its own colours) and the reflections are almost off.
   * Shading still happens: gutter shadow, curl, cast shadows. Fidelity 0 is the old look.
   */
  const flatGain = (() => {
    const c = new THREE.Color(0, 0, 0);
    scene.traverse((o: any) => {
      if (o.isHemisphereLight) c.add(o.color.clone().multiplyScalar(o.intensity));
      else if (o.isDirectionalLight) c.add(o.color.clone().multiplyScalar(o.intensity * Math.max(0, o.position.clone().normalize().y)));
    });
    return c;
  })();
  let trueColor = opts.trueColor ?? false;
  let gainTrim = 0.956;                                        // measured: the real flat-page gain is ~4% under the computed one
  let faith = 0;
  const FAITH_SPEC = 0.9;
  function applyFaith() {
    STOCK_U.uExpo.value.setRGB(1 + faith * (1 / (flatGain.r * gainTrim) - 1), 1 + faith * (1 / (flatGain.g * gainTrim) - 1), 1 + faith * (1 / (flatGain.b * gainTrim) - 1));
    const k = 1 - FAITH_SPEC * faith;
    for (const L of leaves) {
      if (L.kind !== "page") continue;
      for (const m of L.mats) { m.reflectivity = 0.5 * k; m.clearcoat = STK.coat * k; m.envMapIntensity = STK.env * k; }
    }
    // the hardcover keeps most of its laminated gloss (it is a finish, not a veil over a photo), but its colours are corrected too
    for (const m of coverMats) { m.reflectivity = 0.5 * (1 - 0.45 * faith); m.clearcoat = 0.38 * (1 - 0.45 * faith); }
    needsRender = true;
  }
  let stockReq = 0;
  async function setStock(id: string) {
    const st = PAPER_STOCKS.find((s) => s.id === id) ?? PAPER_STOCKS[0];
    const req = ++stockReq;
    await loadStock(st);
    if (req !== stockReq || disposed) return;
    applyStock(st);
    rustle(0.45, 0.4);
    const L = topRight();
    if (L && L.kind === "page") {
      setPeek(L, -0.6, 1);
      setTimeout(() => { if (peekLeaf === L) setPeek(null); }, 520);
    }
  }

  // ---------- state notifications ----------
  let lastK = -1;
  function notifyState() {
    const k = spreadIndex();
    if (k === lastK) return;
    lastK = k;
    stage.dataset.state = String(k);
    opts.onState?.(k);
    needsRender = true;
  }
  function noteInteraction() {
    if (interacted) return;
    interacted = true;
    opts.onInteract?.();
  }

  // ---------- boot + loop ----------
  let raf = 0, last = performance.now();
  function loop(now: number) {
    if (disposed) return;
    raf = requestAnimationFrame(loop);
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    const busy = update(dt, now);
    if (busy || needsRender) { renderer.render(scene, camera); needsRender = false; }
  }

  manager.onLoad = () => {
    needsRender = true;
    if (failed.length) opts.onError?.(`${failed.length} tệp giấy/vải không tải được.`);
    opts.onReady?.();
  };
  void (async () => {
    await loadStock(STK);
    applyStock(STK);
  })();
  const k0 = clamp(Math.round(opts.initialState ?? 0), 0, NL);
  leaves.forEach((L: Leaf, i: number) => { L.t = L.te = L.target = i < k0 ? 1 : 0; });
  notifyState();
  update(0, performance.now());
  cam.off = k0 === 0 ? -BW / 2 : k0 === NL ? BW / 2 : 0;
  fitW = k0 === 0 || k0 === NL ? BW : 2 * BW;
  resize();
  cam.el = cam.elT = wantEl();                              // start at the wanted angle: only later changes ease
  cam.still = isStraight() ? 1 : 0;
  raf = requestAnimationFrame(loop);

  return {
    max: NL,
    canvas,
    getState: spreadIndex,
    next: () => next(), prev: () => prev(), goTo,
    setFaceCanvas(face, source) {
      const t = faceTex[face];
      if (!t) return;
      const old = t.image as HTMLCanvasElement | undefined;
      if (old && (old.width !== source.width || old.height !== source.height)) t.dispose();
      t.image = source;
      t.needsUpdate = true;
      needsRender = true;
    },
    setStock,
    setSound(on) { soundOn = on; if (on) rustle(0.4, 0.3); },
    setInsets(top, bottom) { insetTop = top; insetBottom = bottom; resize(); },
    setFocus(side) { if (focus !== side) { focus = side; layoutChanged(); } needsRender = true; },
    setElevation(rad) {
      const next = rad == null ? null : clamp(rad, 0.2, STRAIGHT_VIEW);
      if (next === elevation) return;
      elevation = next;
      if (next !== null && next > STRAIGHT_VIEW - 0.1) { cam.azT = 0; cam.elJT = 0; }
      needsRender = true;
      layoutChanged();
    },
    getElevation: wantEl,
    tune(o) { if (o.lodRest !== undefined) lodRest = o.lodRest; if (o.faithGain !== undefined) { gainTrim = o.faithGain; applyFaith(); } needsRender = true; },
    setTrueColor(on) { trueColor = on; needsRender = true; },
    setPixelRatio(r) {
      const next = r == null ? null : clamp(r, 0.5, 4);
      if (next === pixelRatioWanted) return;
      pixelRatioWanted = next;
      resize();
    },
    pagePixels,
    project(side) {
      book.updateWorldMatrix(true, false);
      camera.updateMatrixWorld();
      const z = side === "right" ? zTopR : zTopL, x0 = side === "right" ? 0 : -W, x1 = side === "right" ? W : 0;
      const v = new THREE.Vector3();
      return ([[x0, H / 2], [x1, H / 2], [x1, -H / 2], [x0, -H / 2]] as [number, number][]).map(([x, y]) => {
        v.set(x, y, z);
        book.localToWorld(v);
        v.project(camera);
        return [(v.x * 0.5 + 0.5) * canvas.width, (-v.y * 0.5 + 0.5) * canvas.height] as [number, number];
      });
    },
    snapshot() {
      renderer.render(scene, camera);
      const c = document.createElement("canvas");
      c.width = canvas.width; c.height = canvas.height;
      c.getContext("2d")!.drawImage(canvas, 0, 0);
      return c;
    },
    setInteractive(on) { interactive = on; if (!on) { setPeek(null); canvas.style.cursor = "default"; } },
    isBusy: () => leaves.some((L: Leaf) => L.anim || L.dragging),
    resize,
    settle(ms = 4000) {
      const t = performance.now() + ms;
      for (let i = 0; i < (ms < 1500 ? 1 : 90); i++) update(0.05, t);
      needsRender = true;
    },
    bench(n = 20) {
      const gl = renderer.getContext();
      gl.finish();
      const t0 = performance.now();
      for (let i = 0; i < n; i++) { renderer.render(scene, camera); gl.finish(); }
      return (performance.now() - t0) / n;
    },
    debug: () => ({ pixelRatio: renderer.getPixelRatio(), canvasPx: [canvas.width, canvas.height], maxAniso, cam: { ...cam }, elevation: wantEl(), pagePx: pagePixels(), fitW, vw, vh, insetTop, insetBottom, te0: leaves[0].te, teLast: leaves[NL - 1].te, k: spreadIndex(), dist: camera.position.length(), pos: camera.position.toArray(), BW, W }),
    dispose() {
      disposed = true;
      clearTimeout(layoutTimer);
      cancelAnimationFrame(raf);
      ro.disconnect();
      canvas.removeEventListener("pointerdown", onDown);
      canvas.removeEventListener("pointermove", onMove);
      canvas.removeEventListener("pointerup", endDrag);
      canvas.removeEventListener("pointercancel", endDrag);
      canvas.removeEventListener("pointerleave", onLeave);
      disposables.forEach((d) => { try { d.dispose(); } catch { /* already gone */ } });
      envMap.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      canvas.remove();
      void actx?.close();
    },
  };
}
