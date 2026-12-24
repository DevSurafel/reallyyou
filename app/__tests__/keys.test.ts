import * as core from "@reallyyou/core";

const { ready, verifySignature } = core;

const mockItems = new Map<string, string>();
jest.mock("expo-secure-store", () => ({
  getItemAsync: async (k: string) => mockItems.get(k) ?? null,
  setItemAsync: async (k: string, v: string) => void mockItems.set(k, v),
  deleteItemAsync: async (k: string) => void mockItems.delete(k),
}));
jest.mock("../modules/reallyyou-keys", () => ({ __esModule: true, default: null }));
let mockEnvironment = "storeClient";
jest.mock("expo-constants", () => ({
  __esModule: true, default: { get executionEnvironment() { return mockEnvironment; } }, ExecutionEnvironment: { StoreClient: "storeClient", Bare: "bare", Standalone: "standalone" },
}));
const load = (environment: string): typeof import("../src/platform/keys") => {
  mockEnvironment = environment;
  let keys!: typeof import("../src/platform/keys");
  // One shared libsodium: extra copies would still be starting up when the test ends.
  jest.doMock("@reallyyou/core", () => core);
  jest.isolateModules(() => { keys = require("../src/platform/keys"); });
  return keys;
};
beforeEach(() => mockItems.clear());

test("Expo Go gets a labelled software key that survives a restart", async () => {
  await ready();
  const keys = load("storeClient");
  expect(keys.isPreview).toBe(true);
  expect(await keys.openSigner(false)).toBeNull();
  const s = (await keys.openSigner(true))!;
  expect(s.level).toBe("software");
  expect(verifySignature(s.publicKey, "hello", await s.sign("hello"))).toBe(true);
  expect((await load("storeClient").openSigner(false))!.publicKey).toEqual(s.publicKey);
  await keys.deleteKey();
  expect(await keys.openSigner(false)).toBeNull();
});
test.each(["bare", "standalone"])("a real build (%s) without the native module stops instead of using a software key", async (environment) => {
  const keys = load(environment);
  expect(keys.isPreview).toBe(false);
  expect(() => keys.isDeviceSecure()).toThrow(/missing/);
  await expect(keys.openSigner(true)).rejects.toThrow(/missing/);
  expect(mockItems.size).toBe(0);
});
