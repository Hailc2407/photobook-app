/** CSS colour → 0…1 RGBA. Hex and rgb()/rgba() are parsed exactly; anything else (names, hsl()) is read back from a canvas. */
export interface RGBA { r: number; g: number; b: number; a: number }

let probe: CanvasRenderingContext2D | null = null;

export function parseColor(css: string): RGBA {
  const s = css.trim().toLowerCase();
  let m = /^#([0-9a-f]{3,8})$/.exec(s);
  if (m) {
    let h = m[1];
    if (h.length === 3 || h.length === 4) h = Array.from(h).map((c) => c + c).join("");
    if (h.length === 6 || h.length === 8) {
      const v = (i: number) => parseInt(h.slice(i, i + 2), 16) / 255;
      return { r: v(0), g: v(2), b: v(4), a: h.length === 8 ? v(6) : 1 };
    }
  }
  m = /^rgba?\(([^)]+)\)$/.exec(s);
  if (m) {
    const p = m[1].split(/[\s,/]+/).filter(Boolean);
    if (p.length >= 3) {
      const ch = (t: string) => (t.endsWith("%") ? parseFloat(t) / 100 : parseFloat(t) / 255);
      const al = p[3] === undefined ? 1 : p[3].endsWith("%") ? parseFloat(p[3]) / 100 : parseFloat(p[3]);
      if (![ch(p[0]), ch(p[1]), ch(p[2]), al].some(Number.isNaN)) return { r: clamp(ch(p[0])), g: clamp(ch(p[1])), b: clamp(ch(p[2])), a: clamp(al) };
    }
  }
  probe ??= document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
  probe.clearRect(0, 0, 1, 1);
  probe.fillStyle = "#000";
  probe.fillStyle = css;
  probe.fillRect(0, 0, 1, 1);
  const d = probe.getImageData(0, 0, 1, 1).data;
  return { r: d[0] / 255, g: d[1] / 255, b: d[2] / 255, a: d[3] / 255 };
}

const clamp = (v: number) => Math.min(1, Math.max(0, v));
