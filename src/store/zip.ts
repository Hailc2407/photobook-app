/** A small zip reader/writer (files stored uncompressed: photos do not shrink further). Pieces stay as Blobs, so memory use is low. */
const TABLE = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
async function crc32(b: Blob): Promise<number> {
  let c = 0xffffffff;
  for (let at = 0; at < b.size; at += 1 << 22) for (const v of new Uint8Array(await b.slice(at, at + (1 << 22)).arrayBuffer())) c = TABLE[(c ^ v) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function fields(size: number, list: [number, 2 | 4, number][]): Uint8Array<ArrayBuffer> {
  const u = new Uint8Array(size), d = new DataView(u.buffer);
  for (const [at, w, v] of list) if (w === 2) d.setUint16(at, v, true); else d.setUint32(at, v, true);
  return u;
}

export async function makeZip(files: AsyncIterable<[string, Blob]>): Promise<Blob> {
  const parts: BlobPart[] = [], dir: BlobPart[] = [];
  let at = 0, dirSize = 0, n = 0;
  for await (const [name, blob] of files) {
    const nm = new TextEncoder().encode(name), crc = await crc32(blob);
    if (at + blob.size > 0xfff00000) throw new Error("Gói lớn hơn 4 GB. Hãy tắt “kèm ảnh gốc” rồi thử lại.");
    parts.push(fields(30, [[0, 4, 0x04034b50], [4, 2, 20], [6, 2, 0x800], [12, 2, 0x21], [14, 4, crc], [18, 4, blob.size], [22, 4, blob.size], [26, 2, nm.length]]), nm, blob);
    dir.push(fields(46, [[0, 4, 0x02014b50], [4, 2, 20], [6, 2, 20], [8, 2, 0x800], [14, 2, 0x21], [16, 4, crc], [20, 4, blob.size], [24, 4, blob.size], [28, 2, nm.length], [42, 4, at]]), nm);
    at += 30 + nm.length + blob.size; dirSize += 46 + nm.length; n++;
  }
  if (n > 65000) throw new Error("Quá nhiều ảnh cho một gói.");
  return new Blob([...parts, ...dir, fields(22, [[0, 4, 0x06054b50], [8, 2, n], [10, 2, n], [12, 4, dirSize], [16, 4, at]])], { type: "application/zip" });
}

export async function readZip(zip: Blob): Promise<Map<string, Blob>> {
  const bad = () => new Error("Tệp này không phải gói photobook, hoặc đã hỏng.");
  const tail = new DataView(await zip.slice(Math.max(0, zip.size - 66000)).arrayBuffer());
  let e = tail.byteLength - 22;
  while (e >= 0 && tail.getUint32(e, true) !== 0x06054b50) e--;
  if (e < 0) throw bad();
  const n = tail.getUint16(e + 10, true), size = tail.getUint32(e + 12, true), start = tail.getUint32(e + 16, true);
  const d = new DataView(await zip.slice(start, start + size).arrayBuffer());
  const out = new Map<string, Blob>();
  for (let i = 0, p = 0; i < n; i++) {
    if (p + 46 > d.byteLength || d.getUint32(p, true) !== 0x02014b50 || d.getUint16(p + 10, true) !== 0) throw bad();
    const len = d.getUint32(p + 24, true), nl = d.getUint16(p + 28, true), skip = d.getUint16(p + 30, true) + d.getUint16(p + 32, true), at = d.getUint32(p + 42, true);
    const name = new TextDecoder().decode(new Uint8Array(d.buffer, p + 46, nl));
    const lh = new DataView(await zip.slice(at, at + 30).arrayBuffer());
    const from = at + 30 + lh.getUint16(26, true) + lh.getUint16(28, true);
    out.set(name, zip.slice(from, from + len));
    p += 46 + nl + skip;
  }
  return out;
}
