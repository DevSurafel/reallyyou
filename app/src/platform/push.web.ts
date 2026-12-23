export type PushState = "on" | "denied" | "unavailable";
export const enablePush = async (): Promise<PushState> => "unavailable";
