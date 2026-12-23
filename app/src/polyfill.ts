// Hermes has no crypto.getRandomValues. expo-crypto provides the system generator. Must load before @reallyyou/core.
import { getRandomValues } from "expo-crypto";

const g = globalThis as unknown as { crypto?: { getRandomValues?: unknown } };
if (!g.crypto?.getRandomValues) Object.defineProperty(globalThis, "crypto", { value: { ...g.crypto, getRandomValues }, configurable: true });
