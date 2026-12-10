/**
 * Reading a JPEG without decoding it. A PDF can hold a JPEG's compressed data as it is (DCTDecode), so the pixels in the PDF
 * are exactly the pixels in the file: no new compression, no resizing. We only look at the headers to learn the size,
 * colour profile and rotation, and cut the metadata (EXIF with its GPS position, thumbnails, XMP, comments) out of the copy
 * that goes into the PDF. The entropy-coded image data is copied byte for byte.
 */
export interface JpegInfo {
  width: number; height: number;          // as stored (before the EXIF rotation)
  comps: number;
  orientation: number;                    // EXIF 1…8
  icc: Uint8Array | null;
  /** The file without metadata segments, as a Blob that shares the original's bytes. */
  clean: Blob;
}

const HEAD = 2 << 20;                     // everything before the first scan fits in the first 2 MB

export async function scanJpeg(blob: Blob): Promise<JpegInfo | null> {
  const b = new Uint8Array(await blob.slice(0, Math.min(blob.size, HEAD)).arrayBuffer());
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return null;
  let width = 0, height = 0, comps = 0, orientation = 1, sos = -1, sof = false;
  const iccChunks: { seq: number; data: Uint8Array }[] = [];
  const keep: Uint8Array[] = [];
  let p = 2;
  while (p + 4 <= b.length) {
    if (b[p] !== 0xff) { p++; continue; }
    const m = b[p + 1];
    if (m === 0xff) { p++; continue; }
    if (m === 0x00 || m === 0x01 || (m >= 0xd0 && m <= 0xd8)) { p += 2; continue; }
    if (m === 0xd9) break;
    const len = (b[p + 2] << 8) | b[p + 3];
    const end = p + 2 + len;
    if (len < 2 || end > b.length) return null;
    if (m === 0xda) { sos = p; break; }
    const isSof = m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc;
    if (isSof) {
      if (m > 0xc2 || b[p + 4] !== 8) return null;                  // lossless / arithmetic / 12-bit: let the browser decode it
      height = (b[p + 5] << 8) | b[p + 6]; width = (b[p + 7] << 8) | b[p + 8]; comps = b[p + 9]; sof = true;
    }
    if (m === 0xe1 && tag(b, p + 4, "Exif\0\0")) orientation = exifOrientation(b, p + 10, end) ?? 1;
    if (m === 0xe2 && tag(b, p + 4, "ICC_PROFILE\0") && len > 16) iccChunks.push({ seq: b[p + 16], data: b.slice(p + 18, end) });
    const drop = (m >= 0xe1 && m <= 0xed) || m === 0xef || m === 0xfe;      // APP1…APP13, APP15, COM; APP0 and the Adobe marker (APP14) stay
    if (!drop) keep.push(b.slice(p, end));
    p = end;
  }
  if (!sof || sos < 0 || !width || !height) return null;
  iccChunks.sort((x, y) => x.seq - y.seq);
  let icc: Uint8Array | null = null;
  if (iccChunks.length) {
    icc = new Uint8Array(iccChunks.reduce((n, c) => n + c.data.length, 0));
    let o = 0;
    for (const c of iccChunks) { icc.set(c.data, o); o += c.data.length; }
  }
  const clean = new Blob([new Uint8Array([0xff, 0xd8]) as BlobPart, ...(keep as BlobPart[]), blob.slice(sos)], { type: "image/jpeg" });
  return { width, height, comps, orientation: orientation >= 1 && orientation <= 8 ? orientation : 1, icc, clean };
}

function tag(b: Uint8Array, at: number, s: string) {
  for (let i = 0; i < s.length; i++) if (b[at + i] !== s.charCodeAt(i)) return false;
  return true;
}

function exifOrientation(b: Uint8Array, t: number, end: number): number | null {
  if (t + 8 > end) return null;
  const le = b[t] === 0x49;
  const u16 = (o: number) => (le ? b[o] | (b[o + 1] << 8) : (b[o] << 8) | b[o + 1]);
  const u32 = (o: number) => (le ? (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0 : ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0);
  const ifd = t + u32(t + 4);
  if (ifd + 2 > end) return null;
  const n = u16(ifd);
  for (let i = 0; i < n; i++) {
    const e = ifd + 2 + i * 12;
    if (e + 12 > end) return null;
    if (u16(e) === 0x0112) return u16(e + 8);
  }
  return null;
}

/** Whether an ICC profile can stand in for the JPEG's colour space (number of components must agree). */
export function iccFits(icc: Uint8Array, comps: number): boolean {
  if (icc.length < 128) return false;
  const space = String.fromCharCode(icc[16], icc[17], icc[18], icc[19]);
  return (comps === 3 && space === "RGB ") || (comps === 1 && space === "GRAY");
}
