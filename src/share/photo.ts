import { scanJpeg } from "../print/pdf/jpeg";

/** Where the picture itself ends. Phones add more pictures (and more position data) after it. */
function endOfPicture(b: Uint8Array): number {
  let p = 2;
  while (p + 4 <= b.length) {
    if (b[p] !== 0xff) return b.length;
    const m = b[p + 1];
    if (m === 0xff) { p++; continue; }
    if (m === 0xd9) return p + 2;
    p += 2 + ((b[p + 2] << 8) | b[p + 3]);
    if (m === 0xda) while (p + 1 < b.length && !(b[p] === 0xff && b[p + 1] !== 0 && b[p + 1] !== 0xff && !(b[p + 1] >= 0xd0 && b[p + 1] <= 0xd7))) p++;
  }
  return b.length;
}
/** An EXIF block that says which way up the picture is, and nothing else. */
const turn = (o: number) => new Uint8Array([0xff, 0xe1, 0, 34, 0x45, 0x78, 0x69, 0x66, 0, 0, 0x4d, 0x4d, 0, 42, 0, 0, 0, 8, 0, 1, 1, 0x12, 0, 3, 0, 0, 0, 1, 0, o, 0, 0, 0, 0, 0, 0]);

/** A photo ready to be given away: no place, date or camera data. A JPEG's picture data is copied untouched; other kinds become a fine JPEG. */
export async function bare(photo: Blob): Promise<Blob> {
  const j = await scanJpeg(photo);
  if (j) {
    const b = new Uint8Array(await j.clean.arrayBuffer()), body = b.subarray(2, endOfPicture(b));
    return new Blob([b.subarray(0, 2), ...(j.orientation > 1 ? [turn(j.orientation)] : []), body], { type: "image/jpeg" });
  }
  const bmp = await createImageBitmap(photo, { imageOrientation: "from-image" }), c = document.createElement("canvas");
  try {
    c.width = bmp.width; c.height = bmp.height;
    const g = c.getContext("2d")!;
    g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height); g.drawImage(bmp, 0, 0);
    const out = await new Promise<Blob | null>((r) => c.toBlob(r, "image/jpeg", 0.95));
    if (!out) throw new Error("trình duyệt không xử lý được ảnh này");
    return out;
  } finally { bmp.close(); c.width = c.height = 0; }
}
