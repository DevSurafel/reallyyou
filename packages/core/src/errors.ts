export type ErrorCode =
  | "bad_encoding" | "bad_message" | "bad_version" | "bad_signature" | "bad_field" | "decrypt_failed"
  | "expired" | "not_yet_valid" | "replayed" | "wrong_link" | "wrong_request" | "link_not_verified"
  | "commitment_mismatch" | "bad_key" | "relay" | "not_found" | "rate_limited" | "too_large";

/** Every verification failure throws one of these. Callers must treat any throw as "not confirmed". */
export class ReallyYouError extends Error {
  constructor(readonly code: ErrorCode, message: string) {
    super(message);
    this.name = "ReallyYouError";
  }
}
export const fail = (code: ErrorCode, message: string): never => {
  throw new ReallyYouError(code, message);
};
