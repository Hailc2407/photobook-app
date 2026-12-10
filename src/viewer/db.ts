/** In a shared book "the database" is the book's own files. Same functions as store/db.ts. */
let read: (key: string) => Promise<unknown> = async () => undefined;
export const readFrom = (fn: typeof read) => { read = fn; };
export const get = async <T,>(key: string) => (await read(key)) as T | undefined;
export const getMany = <T,>(ks: string[]) => Promise.all(ks.map((k) => get<T>(k)));
export const set = async (_k: string, _v: unknown) => {};
export const del = async (_k: string) => {};
export const delMany = async (_k: string[]) => {};
export const keys = async () => [] as string[];
export const entries = async <T,>() => [] as [string, T][];
