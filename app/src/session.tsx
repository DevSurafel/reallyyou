import { Device, type DeviceEvent, type RelayTransport, ReallyYouError } from "@reallyyou/core";
import Constants from "expo-constants";
import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { AppState } from "react-native";
import { type Key, t } from "./i18n";
import { useNav } from "./nav";
import { type AppSigner, deleteKey, isDeviceSecure, openSigner, replaceSigner } from "./platform/keys";
import { enablePush, type PushState } from "./platform/push";
import { mark } from "./timing";
import { getSetting, setSetting, vault, wipe } from "./platform/vault";

interface Session {
  phase: "loading" | "new" | "ready";
  /** Changes with every device event, so that screens redraw. */
  version: number;
  device: Device; signer: AppSigner; online: boolean; push: PushState | null; simple: boolean; notice: string | null;
  setUp: () => Promise<Device>; setSimple: (v: boolean) => void; setNotice: (n: string | null) => void;
  turnOnPush: () => Promise<void>; setRelay: (url: string) => Promise<void>; erase: () => Promise<void>; setBiometricOnly: (on: boolean) => Promise<void>; nameOf: (linkId: string) => string;
}
const Ctx = createContext<Session | null>(null);
const DEFAULT_RELAY = String(Constants.expoConfig?.extra?.relayUrl ?? "");

/** Turns any failure into words. Nothing here can ever read as a confirmation. */
export function explain(e: unknown): string {
  if (Constants.expoConfig?.extra?.timing) console.log("[error]", String(e));
  const code = e instanceof ReallyYouError ? e.code : (e as { code?: string } | null)?.code;
  const map: Record<string, Key> = {
    relay: "error.relay", rate_limited: "error.relay", expired: "error.expired", CANCELLED: "error.cancelled", KEY_INVALIDATED: "error.keyGone", KEY_MISSING: "error.keyGone", SIGN: "error.sign", bad_message: "error.badCode", bad_encoding: "error.badCode", bad_key: "error.self",
  };
  return t(map[code ?? ""] ?? "error.generic");
}

export function SessionProvider({ children, relay }: { children: ReactNode; relay?: RelayTransport }) {
  const nav = useNav();
  const navRef = useRef(nav);
  navRef.current = nav;
  const [phase, setPhase] = useState<Session["phase"]>("loading");
  const [online, setOnline] = useState(true);
  const [push, setPush] = useState<PushState | null>(null);
  const [simple, setSimpleState] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [version, redraw] = useReducer((n: number) => n + 1, 0);
  const device = useRef<Device | null>(null);
  const signer = useRef<AppSigner | null>(null);

  const nameOf = useCallback((id: string) => device.current?.links.find((l) => l.id === id)?.name ?? t("receipt.unknown"), []);

  const onEvent = useCallback((e: DeviceEvent) => {
    const at = navRef.current.route.name;
    if (e.type === "link_added") {
      if (["offer", "scan", "paste", "home", "family"].includes(at)) navRef.current.go({ name: "code", id: e.linkId });
      else setNotice(t("notice.link_added", { name: nameOf(e.linkId) }));
    } else if (e.type === "incoming" && ["home", "contacts", "contact"].includes(at)) navRef.current.go({ name: "incoming", hash: e.hash });
    else if (e.type === "result") mark("answer verified");
    else if (e.type === "key_changed") setNotice(t("notice.key_changed", { name: nameOf(e.linkId) }));
    else if (e.type === "too_many_requests") setNotice(t("notice.too_many", { name: nameOf(e.linkId) }));
    else if (e.type === "impersonation_report") setNotice(t("notice.report", { name: nameOf(e.linkId) }));
    redraw();
  }, [nameOf]);

  const open = useCallback(async (s: AppSigner) => {
    const d = await Device.open({ signer: s, store: vault, relayUrl: (await getSetting("relay")) ?? DEFAULT_RELAY, ...(relay ? { relay } : {}) });
    d.subscribe(onEvent);
    signer.current = s;
    device.current = d;
    setPhase("ready");
    return d;
  }, [onEvent, relay]);

  useEffect(() => {
    void (async () => {
      setSimpleState((await getSetting("simple")) === "1");
      const s = await openSigner(false);
      if (s) await open(s);
      else setPhase("new");
    })().catch((e) => {
      setNotice(explain(e));
      setPhase("new");
    });
  }, [open]);

  // While the app is on screen it keeps one long request open, so checks arrive at once even without push.
  useEffect(() => {
    if (phase !== "ready") return;
    const d = device.current!;
    let stop = false, running = false;
    const loop = async () => {
      if (running) return;
      running = true;
      let pause = 1000;
      while (!stop && AppState.currentState !== "background") {
        try {
          await d.poll(20);
          setOnline(true);
          pause = 1000;
          await new Promise((r) => setTimeout(r, 50));
        } catch {
          if (stop) break;
          setOnline(false);
          await new Promise((r) => setTimeout(r, pause));
          pause = Math.min(pause * 2, 15_000);
        }
      }
      running = false;
    };
    void loop();
    const sub = AppState.addEventListener("change", (x) => x === "active" && void loop());
    return () => {
      stop = true;
      sub.remove();
    };
  }, [phase]);

  const turnOnPush = useCallback(async () => {
    setPush(await enablePush(device.current!, "Checks"));
  }, []);
  // Ask for notifications after the first person is added, when the reason is obvious. Later starts refresh the token.
  const hasLinks = phase === "ready" && device.current!.links.some((l) => l.status === "verified");
  useEffect(() => {
    if (hasLinks) void turnOnPush();
  }, [hasLinks, turnOnPush]);

  const value = useMemo<Session>(() => ({
    phase, online, push, simple, notice, nameOf, setNotice, turnOnPush,
    get device() { return device.current!; },
    get signer() { return signer.current!; },
    setUp: async () => {
      if (!isDeviceSecure()) throw Object.assign(new Error("no screen lock"), { code: "NO_LOCK" });
      return open((await openSigner(true))!);
    },
    setSimple: (v) => {
      setSimpleState(v);
      void setSetting("simple", v ? "1" : "0");
    },
    setRelay: async (url) => {
      await device.current!.useRelay(url);
      await setSetting("relay", url);
    },
    erase: async () => {
      const old = device.current;
      setPhase("new");
      device.current = null;
      await old?.close(); // otherwise a request in flight could write the contacts back
      await deleteKey();
      await wipe();
      void old?.retire(); // last, because it may have to wait for the network
    },
    setBiometricOnly: async (on) => {
      await device.current!.close();
      setPhase("loading");
      try {
        // Opening the old contacts with a new key marks them all unverified and tells them.
        await open(await replaceSigner(on ? "biometric" : "any"));
      } catch (e) {
        const s = await openSigner(false);
        if (s) await open(s);
        else setPhase("new");
        throw e;
      }
    },
    version,
  }), [phase, online, push, simple, notice, nameOf, turnOnPush, open, version]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
export function useSession(): Session {
  const s = useContext(Ctx);
  if (!s) throw new Error("SessionProvider is missing");
  return s;
}
/** Redraws every second, for countdowns and expiry. */
export function useTick(): number {
  const [n, set] = useState(() => Math.floor(Date.now() / 1000));
  useEffect(() => {
    const i = setInterval(() => set(Math.floor(Date.now() / 1000)), 1000);
    return () => clearInterval(i);
  }, []);
  return n;
}
