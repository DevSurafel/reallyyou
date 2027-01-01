import { type Device, ready, SoftwareSigner, verifyReceipt } from "@reallyyou/core";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { Router } from "../src/App";
import { NavProvider } from "../src/nav";
import { SessionProvider } from "../src/session";
import { fakeRelay, otherPhone } from "../src/testing";

const mockState: { signer: unknown; state: string | null; secure: boolean; cancel: boolean; noKey: boolean } = { signer: null, state: null, secure: true, cancel: false, noKey: false };
jest.mock("../src/platform/keys", () => ({
  isPreview: false,
  isDeviceSecure: () => mockState.secure,
  deleteKey: async () => { mockState.signer = null; },
  openSigner: async (create: boolean) => {
    if (!mockState.signer && create) {
      const s = jest.requireActual("@reallyyou/core").SoftwareSigner.generate() as SoftwareSigner;
      mockState.signer = { reason: "", level: "tee", lock: "any", publicKey: s.publicKey, sign: async (m: string) => {
        if (mockState.cancel) throw Object.assign(new Error("cancelled"), { code: "CANCELLED" });
        return s.sign(m);
      } };
    }
    return mockState.signer;
  },
  canLockToBiometrics: () => true,
  replaceSigner: async (lock: string) => {
    if (mockState.noKey) throw new Error("the keystore refused");
    const s = jest.requireActual("@reallyyou/core").SoftwareSigner.generate() as SoftwareSigner;
    return (mockState.signer = { reason: "", level: "tee", lock, publicKey: s.publicKey, sign: async (m: string) => s.sign(m) });
  },
}));
jest.mock("../src/platform/vault", () => ({
  vault: { load: async () => mockState.state, save: async (s: string) => { mockState.state = s; } },
  getSetting: async (n: string) => (n === "relay" ? "https://relay.test" : null), setSetting: async () => undefined, wipe: async () => { mockState.state = null; },
}));
jest.mock("../src/platform/push", () => ({ enablePush: async () => "unavailable" }));
jest.mock("../src/platform/files", () => ({ shareText: jest.fn(), sharePdf: jest.fn(), print: jest.fn(), pickText: jest.fn() }));
let mockUri = "";
jest.mock("react-native-qrcode-svg", () => ({ __esModule: true, default: ({ value }: { value: string }) => { mockUri = value; return null; } }));
jest.mock("expo-camera", () => ({ CameraView: () => null, useCameraPermissions: () => [{ granted: true }, jest.fn()] }));

const frame = { frame: { x: 0, y: 0, width: 400, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } };
const press = async (what: string | RegExp) => fireEvent.press(await screen.findByText(what));
let relay: ReturnType<typeof fakeRelay>, mum: Device;

async function start() {
  await render(<SafeAreaProvider initialMetrics={frame}><NavProvider><SessionProvider relay={relay}><Router /></SessionProvider></NavProvider></SafeAreaProvider>);
}
/** Sets up the app and pairs it with "Mum" by QR code. */
async function paired() {
  await start();
  await press("Set up this phone");
  await press("Add a person");
  await fireEvent.changeText(await screen.findByLabelText("Their name"), "Mum");
  mockUri = "";
  await press("Show my code");
  await waitFor(() => expect(mockUri).toMatch(/^reallyyou:/));
  await mum.acceptOffer(mockUri, "Alice");
  await screen.findByText("Safety code", {}, { timeout: 4000 });
  await mum.poll();
  await screen.findByText(mum.links[0]!.safetyCode);
  await mum.confirmSafetyCode(mum.links[0]!.id, true);
  await press("Yes, the same");
}
beforeAll(() => ready());
beforeEach(async () => {
  Object.assign(mockState, { signer: null, state: null, secure: true, cancel: false, noKey: false });
  relay = fakeRelay();
  mum = await otherPhone(relay);
});

async function askForRent() {
  await press("Check someone");
  await press("Money");
  await fireEvent.changeText(screen.getByLabelText("How much?"), "25,000");
  await fireEvent.changeText(screen.getByLabelText("Currency (3 letters)"), "etb");
  await fireEvent.changeText(screen.getByLabelText("Who gets it? (account or name)"), "account ending 4471");
  await press("Ask Mum's phone");
  await screen.findByText(/Asking Mum/);
  await mum.poll();
  return mum.incoming[0]!;
}

test("needs a screen lock before it creates a key", async () => {
  mockState.secure = false;
  await start();
  await press("Set up this phone");
  await screen.findByText(/First set a screen lock/);
  expect(mockState.signer).toBeNull();
});

test("a confirmed check shows the exact request and keeps a valid receipt", async () => {
  await paired();
  const asked = await askForRent();
  expect(asked.request.fields).toEqual({ amount: "25000", currency: "ETB", payee: "account ending 4471" });
  screen.getByText(/Do not send money or codes while you wait/);
  await mum.answer(asked.hash, "yes");
  await screen.findByText(/Mum confirmed this exact request/, {}, { timeout: 4000 });
  screen.getByText("25,000 ETB");
  await press("Open the receipt");
  await screen.findByText("account ending 4471");
  expect(verifyReceipt(JSON.parse(mockState.state!).receipts[0]).answer).toBe("yes");
});

test("a denial is a clear stop", async () => {
  await paired();
  const asked = await askForRent();
  await mum.answer(asked.hash, "no");
  await screen.findByText(/Mum says this is NOT them/, {}, { timeout: 4000 });
  screen.getByText(/Hang up/);
});

test("silence becomes 'no answer', never yes", async () => {
  await paired();
  await askForRent();
  const real = Date.now;
  Date.now = () => real() + 601_000;
  try {
    await screen.findByText(/This is not a yes/, {}, { timeout: 4000 });
    expect(screen.queryByText(/confirmed/)).toBeNull();
  } finally {
    Date.now = real;
  }
});

test("no connection is not a confirmation", async () => {
  await paired();
  relay.down = true;
  await press("Check someone");
  await press("Is it really them, right now?");
  await press("Ask Mum's phone");
  await screen.findByText(/The check was not sent/);
});

test("rejects a bad amount before sending", async () => {
  await paired();
  await press("Check someone");
  await press("Money");
  await press("Ask Mum's phone");
  await screen.findByText(/Fill in the amount/);
  await fireEvent.changeText(screen.getByLabelText("How much?"), "lots");
  await fireEvent.changeText(screen.getByLabelText("Who gets it? (account or name)"), "x");
  await press("Ask Mum's phone");
  await screen.findByText(/Use a plain number/);
});

test("answers an incoming request, and cancelling the prompt sends nothing", async () => {
  await paired();
  const c = await mum.check(mum.links[0]!.id, { type: "money_transfer", channel: "phone_call", fields: { amount: "900", currency: "USD", payee: "Bob" } });
  await screen.findByText("Are you asking Mum to send 900 USD to Bob?", {}, { timeout: 4000 });
  mockState.cancel = true;
  await press("Yes, that's me");
  await screen.findByText(/Cancelled. Nothing was sent/);
  await mum.poll();
  expect(mum.checks[0]!.status).toBe("waiting");
  mockState.cancel = false;
  await press("No, that's NOT me");
  await screen.findByText(/You said no/);
  await mum.poll();
  expect(mum.checks.find((x) => x.hash === c.hash)!.status).toBe("denied");
  await press("Someone keeps pretending to be me");
  await screen.findByText("Mum has been told.");
});

test("a newer request does not replace the one on screen", async () => {
  await paired();
  const id = mum.links[0]!.id;
  await mum.check(id, { type: "money_transfer", fields: { amount: "1", currency: "USD", payee: "First" } });
  await screen.findByText(/to First\?/, {}, { timeout: 4000 });
  await mum.check(id, { type: "money_transfer", fields: { amount: "9999", currency: "USD", payee: "Second" } });
  await act(async () => { await new Promise((r) => setTimeout(r, 400)); });
  screen.getByText(/to First\?/);
  expect(screen.queryByText(/to Second\?/)).toBeNull();
});

test("offline words: the app never shows the expected words", async () => {
  await paired();
  await press("People");
  await press("Mum");
  await press("No internet? Use words");
  const theirs = mum.myWords(mum.links[0]!.id).words;
  expect(screen.queryByText(new RegExp(theirs.join("\\s")))).toBeNull();
  await fireEvent.changeText(screen.getByLabelText("Type the words you hear"), theirs.join(" "));
  await press("Compare");
  await screen.findByText(/The words match/);
  await fireEvent.changeText(screen.getByLabelText("Type the words you hear"), "wrong wrong wrong");
  await press("Compare");
  await screen.findByText(/do NOT match/);
});

test("a changed key blocks checks until pairing again", async () => {
  await paired();
  const fresh = await otherPhone(relay);
  await fresh.restoreBackup(...(({ file, phrase }) => [file, phrase] as const)(mum.exportBackup()));
  await screen.findByText(/Mum's phone or key has changed/, {}, { timeout: 4000 });
  await press("People");
  await press("Mum");
  await screen.findByText(/cannot confirm anything for Mum/);
  expect(screen.queryByText("Check with Mum")).toBeNull();
});

test("simple mode leaves two big buttons", async () => {
  await paired();
  await press("Settings");
  await press("Simple mode (two big buttons)");
  await press(/Back/);
  screen.getByText("Check someone");
  screen.getByText("Someone is checking me");
  expect(screen.queryByText("People")).toBeNull();
  expect(screen.queryByText("Add a person")).toBeNull();
});

test("face or fingerprint only: a new key, and everyone is told", async () => {
  await paired();
  const before = mockState.signer;
  await press("Settings");
  await press("Face or fingerprint only");
  expect(mockState.signer).toBe(before); // the switch alone changes nothing
  await press("Use face or fingerprint only");
  await screen.findByText(/The PIN cannot answer for you/);
  expect(mockState.signer).toMatchObject({ lock: "biometric" });
  await mum.poll();
  expect(mum.links[0]!.status).toBe("key_changed");
  expect(JSON.parse(mockState.state!).links[0].status).toBe("key_changed");
});

test("a keystore that refuses a new key leaves the old one in use", async () => {
  await paired();
  mockState.noKey = true;
  await press("Settings");
  await press("Face or fingerprint only");
  await press("Use face or fingerprint only");
  await screen.findByText(/Something went wrong/);
  await press(/Back/);
  await press("People");
  await screen.findByText("Paired in person");
});

test("erasing removes the contacts for good", async () => {
  await paired();
  await press("Settings");
  await press("Erase everything on this phone");
  await press("Tap again to erase. This cannot be undone.");
  await screen.findByText("Is it really them?");
  await act(async () => { await new Promise((r) => setTimeout(r, 300)); });
  expect(mockState.state).toBeNull();
  expect(mockState.signer).toBeNull();
});
