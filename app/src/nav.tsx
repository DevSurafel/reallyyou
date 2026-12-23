import { createContext, type ReactNode, useContext, useEffect, useMemo, useState } from "react";
import { BackHandler, Platform } from "react-native";

export type Route =
  | { name: "home" } | { name: "contacts" } | { name: "contact"; id: string }
  | { name: "pair"; name0?: string; replaces?: string } | { name: "offer"; mode: "in_person" | "remote"; who: string; replaces?: string }
  | { name: "scan"; who: string; replaces?: string } | { name: "paste"; who: string; uri?: string; replaces?: string } | { name: "code"; id: string }
  | { name: "check"; id?: string } | { name: "result"; hash: string } | { name: "incoming"; hash?: string }
  | { name: "words"; id: string } | { name: "receipts" } | { name: "receipt"; hash: string }
  | { name: "settings" } | { name: "family" } | { name: "backup" };

interface Nav { route: Route; go: (r: Route) => void; replace: (r: Route) => void; back: () => void; home: () => void }
const Ctx = createContext<Nav | null>(null);

export function NavProvider({ children }: { children: ReactNode }) {
  const [stack, setStack] = useState<Route[]>([{ name: "home" }]);
  const nav = useMemo<Omit<Nav, "route">>(() => ({
    go: (r) => setStack((x) => [...x, r]),
    replace: (r) => setStack((x) => [...x.slice(0, Math.max(1, x.length - 1)), r]),
    back: () => setStack((x) => (x.length > 1 ? x.slice(0, -1) : x)),
    home: () => setStack([{ name: "home" }]),
  }), []);
  const deep = stack.length > 1;
  useEffect(() => {
    if (Platform.OS === "web") return;
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      if (deep) nav.back();
      return deep;
    });
    return () => sub.remove();
  }, [deep, nav]);
  const value = useMemo(() => ({ ...nav, route: stack.at(-1)! }), [nav, stack]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
export function useNav(): Nav {
  const n = useContext(Ctx);
  if (!n) throw new Error("NavProvider is missing");
  return n;
}
