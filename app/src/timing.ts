import Constants from "expo-constants";

let start = 0;
/** Logs step times on test builds made with REALLYYOU_TIMING=1. Does nothing otherwise. */
export function mark(step: "tap" | "relay accepted" | "answer verified"): void {
  if (!Constants.expoConfig?.extra?.timing) return;
  if (step === "tap") start = Date.now();
  else console.log(`[timing] ${step}: ${Date.now() - start} ms after tap`);
}
