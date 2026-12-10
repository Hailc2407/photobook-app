/**
 * Everything the app keeps lives in this browser: one IndexedDB database of our own. (GitHub Pages sites of one account share
 * an origin, so the default database name of idb-keyval would be shared with them.)
 */
import { createStore, del as d, delMany as dm, entries as en, get as g, getMany as gm, keys as k, set as s } from "idb-keyval";

const store = createStore("photobook-studio", "kv");
export const get = <T,>(key: string) => g<T>(key, store);
export const getMany = <T,>(ks: string[]) => gm<T>(ks, store);
export const set = (key: string, v: unknown) => s(key, v, store);
export const del = (key: string) => d(key, store);
export const delMany = (ks: string[]) => dm(ks, store);
export const keys = () => k<string>(store);
export const entries = <T,>() => en<string, T>(store);
