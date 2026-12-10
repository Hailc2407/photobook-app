/** iPhone photos (HEIC). Safari opens them by itself; elsewhere a decoder (libheif, WebAssembly) is loaded the first time one shows up. */
const BRANDS = ["heic", "heix", "hevc", "hevx", "heim", "heis", "mif1", "msf1"];

export async function isHeic(file: Blob & { name?: string }): Promise<boolean> {
  if (/\.(heic|heif)$/i.test(file.name ?? "") || /image\/(heic|heif)/i.test(file.type)) return true;
  const head = new Uint8Array(await file.slice(0, 16).arrayBuffer());
  return String.fromCharCode(...head.slice(4, 8)) === "ftyp" && BRANDS.includes(String.fromCharCode(...head.slice(8, 12)));
}

export async function heicToJpeg(file: Blob): Promise<Blob> {
  const { heicTo } = await import("heic-to/csp");
  return heicTo({ blob: file, type: "image/jpeg", quality: 0.95 });
}
