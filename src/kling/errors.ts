/**
 * Error raised when the Kling API returns a non-zero service code or a transport
 * failure occurs. Carries the structured fields Kling returns so callers can map
 * service codes (e.g. 1101 = account in arrears) to actionable messages.
 */
export class KlingApiError extends Error {
  readonly httpStatus?: number;
  readonly serviceCode?: number;
  readonly requestId?: string;

  constructor(
    message: string,
    opts: { httpStatus?: number; serviceCode?: number; requestId?: string } = {},
  ) {
    super(message);
    this.name = "KlingApiError";
    this.httpStatus = opts.httpStatus;
    this.serviceCode = opts.serviceCode;
    this.requestId = opts.requestId;
  }
}

/**
 * Human-readable hints for Kling service codes (from the official error table).
 * Used to enrich error messages so an LLM/operator knows what to do next.
 */
const SERVICE_CODE_HINTS: Record<number, string> = {
  1000: "Authentication failed — check your Access Key / Secret Key.",
  1001: "Authorization header is empty.",
  1002: "Authorization is invalid — verify the JWT was generated correctly.",
  1003: "Authorization is not yet valid — check the token's nbf (not-before) time / clock skew.",
  1004: "Authorization has expired — the JWT lifetime elapsed; a fresh token is generated per request, so this usually means a clock-skew issue.",
  1100: "Account exception — verify your account configuration.",
  1101: "Account in arrears (postpaid) — recharge to continue.",
  1102: "Resource pack depleted or expired (prepaid) — purchase more or enable postpaid.",
  1103: "Unauthorized for the requested resource (API/model) — your account lacks access to this model or endpoint.",
  1200: "Invalid request parameters.",
  1201: "Invalid parameter value — check the message field for the offending key.",
  1202: "Invalid request method for this endpoint.",
  1203: "Requested resource does not exist (e.g. unknown model name).",
  1300: "A platform policy was triggered.",
  1301: "Content security policy triggered — adjust the prompt/input and retry.",
  1302: "Rate limit exceeded — slow down and retry later.",
  1303: "Concurrency / QPS exceeds your resource package limit — slow down or upgrade.",
  1304: "IP whitelist policy triggered — contact Kling support.",
  5000: "Kling internal server error — retry later.",
  5001: "Kling temporarily unavailable (maintenance) — retry later.",
  5002: "Kling internal timeout (backlog) — retry later.",
};

export function hintForServiceCode(code: number | undefined): string | undefined {
  return code === undefined ? undefined : SERVICE_CODE_HINTS[code];
}
