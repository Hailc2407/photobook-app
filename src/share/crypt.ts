/** AES-GCM with a random 256-bit key that travels only in the link, after the "#" (which browsers never send to a server). */
type Bytes = Uint8Array<ArrayBuffer>;
export const toText = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
export const fromText = (s: string): Bytes => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
export const randomBytes = (n: number): Bytes => crypto.getRandomValues(new Uint8Array(n));
export const newKey = () => toText(randomBytes(32));
/** The key in whatever was pasted: a whole link or the key by itself. */
export const keyIn = (s: string) => /(?:^|[#?&]k=)([\w-]{43})(?![\w-])/.exec(s.trim())?.[1] ?? null;
export const openKey = (text: string) => crypto.subtle.importKey("raw", fromText(text), "AES-GCM", false, ["encrypt", "decrypt"]);

export async function seal(key: CryptoKey, data: ArrayBuffer): Promise<Blob> {
  const iv = randomBytes(12);
  return new Blob([iv, await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, data)]);
}
export async function unseal(key: CryptoKey, b: Bytes): Promise<Bytes> {
  return new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: b.subarray(0, 12) }, key, b.subarray(12)));
}
