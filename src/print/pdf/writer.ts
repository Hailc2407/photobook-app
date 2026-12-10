/**
 * A small PDF writer built for big payloads. Objects are written in order and every binary payload (an original JPEG,
 * say) is kept as a Blob part, so a 500 MB book never has to sit in JavaScript memory: the browser stores the parts and
 * stitches them into one file at the end.
 */
const enc = new TextEncoder();

/** Number for a content stream: at most 4 decimals, never an exponent. */
export const num = (v: number): string => {
  if (!Number.isFinite(v) || Math.abs(v) < 5e-5) return "0";
  return v.toFixed(4).replace(/\.?0+$/, "");
};

/** A PDF text string: plain ASCII in parentheses, anything else as UTF-16BE hex (Vietnamese titles). */
export function pdfString(s: string): string {
  if (/^[\x20-\x7e]*$/.test(s)) return `(${s.replace(/[\\()]/g, "\\$&")})`;
  let hex = "FEFF";
  for (let i = 0; i < s.length; i++) hex += s.charCodeAt(i).toString(16).padStart(4, "0");
  return `<${hex}>`;
}

/** zlib/deflate, the form PDF's FlateDecode expects. */
export async function deflate(data: Uint8Array): Promise<Uint8Array> {
  const cs = new CompressionStream("deflate");
  const w = cs.writable.getWriter();
  void w.write(data as BufferSource).catch(() => {});
  void w.close().catch(() => {});
  return new Uint8Array(await new Response(cs.readable).arrayBuffer());
}

type Payload = Uint8Array | Blob;
const sizeOf = (d: Payload) => (d instanceof Blob ? d.size : d.length);

export interface PageSpec {
  w: number; h: number;                         // points
  content: Uint8Array;                          // content stream (uncompressed)
  xobjects: [string, number][];                 // resource name → object id
  gstates: [string, string][];                  // resource name → dictionary body
}

export class PdfWriter {
  private parts: BlobPart[] = [];
  private len = 0;
  private offsets: number[] = [];
  private n = 1;
  private pageIds: number[] = [];
  readonly pagesId: number;

  constructor() {
    this.raw(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37, 0x0a, 0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));   // %PDF-1.7 + binary marker
    this.pagesId = this.reserve();
  }

  get size() { return this.len; }
  get pages() { return this.pageIds.length; }

  reserve() { return this.n++; }

  private raw(c: string | Payload) {
    if (typeof c === "string") { const b = enc.encode(c); this.parts.push(b as BlobPart); this.len += b.length; }
    else { this.parts.push(c as BlobPart); this.len += sizeOf(c); }
  }

  /** Write object `id`. `dict` is the dictionary body (no << >>); `data` makes it a stream. */
  put(id: number, dict: string, data?: Payload): number {
    this.offsets[id] = this.len;
    if (data === undefined) { this.raw(`${id} 0 obj\n<< ${dict} >>\nendobj\n`); return id; }
    this.raw(`${id} 0 obj\n<< ${dict} /Length ${sizeOf(data)} >>\nstream\n`);
    this.raw(data);
    this.raw("\nendstream\nendobj\n");
    return id;
  }
  add(dict: string, data?: Payload): number { return this.put(this.reserve(), dict, data); }
  async addFlate(dict: string, data: Uint8Array): Promise<number> { return this.add(`${dict} /Filter /FlateDecode`, await deflate(data)); }

  async addPage(p: PageSpec): Promise<number> {
    const content = await this.addFlate("", p.content);
    const xo = p.xobjects.map(([k, id]) => `/${k} ${id} 0 R`).join(" ");
    const gs = p.gstates.map(([k, d]) => `/${k} << ${d} >>`).join(" ");
    const id = this.add(`/Type /Page /Parent ${this.pagesId} 0 R /MediaBox [0 0 ${num(p.w)} ${num(p.h)}] /Contents ${content} 0 R `
      + `/Resources << /XObject << ${xo} >> /ExtGState << ${gs} >> >> /Group << /S /Transparency /CS /DeviceRGB >>`);
    this.pageIds.push(id);
    return id;
  }

  finish(info: { title: string; author: string; subject: string; creator: string }): Blob {
    this.put(this.pagesId, `/Type /Pages /Kids [${this.pageIds.map((i) => `${i} 0 R`).join(" ")}] /Count ${this.pageIds.length}`);
    const d = new Date(), p2 = (v: number) => String(v).padStart(2, "0");
    const date = `D:${d.getUTCFullYear()}${p2(d.getUTCMonth() + 1)}${p2(d.getUTCDate())}${p2(d.getUTCHours())}${p2(d.getUTCMinutes())}${p2(d.getUTCSeconds())}Z`;
    const infoId = this.add(`/Title ${pdfString(info.title)} /Author ${pdfString(info.author)} /Subject ${pdfString(info.subject)} `
      + `/Creator ${pdfString(info.creator)} /Producer ${pdfString(info.creator)} /CreationDate (${date})`);
    const root = this.add(`/Type /Catalog /Pages ${this.pagesId} 0 R /PageLayout /SinglePage`);
    const xref = this.len;
    let x = `xref\n0 ${this.n}\n0000000000 65535 f \n`;
    for (let i = 1; i < this.n; i++) x += `${String(this.offsets[i]).padStart(10, "0")} 00000 n \n`;
    this.raw(`${x}trailer\n<< /Size ${this.n} /Root ${root} 0 R /Info ${infoId} 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
    return new Blob(this.parts, { type: "application/pdf" });
  }
}
