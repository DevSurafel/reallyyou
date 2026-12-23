import type { Store } from "@reallyyou/core";

const memory = new Map<string, string>();
const get = (k: string): string | null => {
  try {
    return sessionStorage.getItem(k);
  } catch {
    return memory.get(k) ?? null;
  }
};
const set = (k: string, v: string): void => {
  memory.set(k, v);
  try {
    sessionStorage.setItem(k, v);
  } catch { /* storage blocked: kept in memory */ }
};
export const vault: Store = { load: async () => get("reallyyou.preview.state"), save: async (s) => set("reallyyou.preview.state", s) };
export const getSetting = async (n: string): Promise<string | null> => get(`reallyyou.preview.${n}`);
export const setSetting = async (n: string, v: string): Promise<void> => set(`reallyyou.preview.${n}`, v);
export const wipe = async (): Promise<void> => {
  memory.clear();
  try {
    sessionStorage.clear();
  } catch { /* nothing stored */ }
};
