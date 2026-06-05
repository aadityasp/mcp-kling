import { SignJWT } from "jose";
import { KlingApiError, hintForServiceCode } from "./errors.js";

export interface KlingClientOptions {
  accessKey: string;
  secretKey: string;
  /** Defaults to https://api-singapore.klingai.com */
  baseUrl?: string;
  /** Per-request timeout in ms. Defaults to 60000. */
  timeoutMs?: number;
}

/** Standard Kling response envelope. */
interface KlingEnvelope<T> {
  code: number;
  message: string;
  request_id: string;
  data: T;
}

/** Common task fields returned by every create/query endpoint. */
export interface KlingTask {
  task_id: string;
  task_status: "submitted" | "processing" | "succeed" | "failed";
  task_status_msg?: string;
  task_info?: Record<string, unknown>;
  created_at?: number;
  updated_at?: number;
  task_result?: Record<string, unknown>;
}

export interface RequestOptions {
  body?: unknown;
  query?: Record<string, string | number | boolean | undefined>;
  signal?: AbortSignal;
}

const DEFAULT_BASE_URL = "https://api-singapore.klingai.com";

export class KlingClient {
  private readonly accessKey: string;
  private readonly secretKey: Uint8Array;
  readonly baseUrl: string;
  private readonly timeoutMs: number;

  constructor(opts: KlingClientOptions) {
    if (!opts.accessKey || !opts.secretKey) {
      throw new Error("KlingClient requires both accessKey and secretKey.");
    }
    this.accessKey = opts.accessKey;
    this.secretKey = new TextEncoder().encode(opts.secretKey);
    this.baseUrl = (opts.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, "");
    this.timeoutMs = opts.timeoutMs ?? 60_000;
  }

  /**
   * Generate a fresh JWT per request (HS256). Kling tokens are short-lived:
   * exp = now + 30min, nbf = now - 5s (to absorb minor clock skew).
   */
  private async generateToken(): Promise<string> {
    const now = Math.floor(Date.now() / 1000);
    return new SignJWT({})
      .setProtectedHeader({ alg: "HS256", typ: "JWT" })
      .setIssuer(this.accessKey)
      .setExpirationTime(now + 1800)
      .setNotBefore(now - 5)
      .sign(this.secretKey);
  }

  /**
   * Low-level request. Returns the `data` field on success (code === 0),
   * otherwise throws a KlingApiError enriched with a service-code hint.
   */
  async request<T = unknown>(
    method: "GET" | "POST" | "PUT" | "DELETE",
    path: string,
    opts: RequestOptions = {},
  ): Promise<T> {
    const url = new URL(this.baseUrl + path);
    if (opts.query) {
      for (const [k, v] of Object.entries(opts.query)) {
        if (v !== undefined) url.searchParams.set(k, String(v));
      }
    }

    const token = await this.generateToken();
    const headers: Record<string, string> = {
      Authorization: `Bearer ${token}`,
      Accept: "application/json",
    };
    if (opts.body !== undefined) headers["Content-Type"] = "application/json";

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    if (opts.signal) {
      opts.signal.addEventListener("abort", () => controller.abort(), { once: true });
    }

    let res: Response;
    try {
      res = await fetch(url, {
        method,
        headers,
        body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
        signal: controller.signal,
      });
    } catch (err) {
      clearTimeout(timer);
      if (controller.signal.aborted) {
        throw new KlingApiError(`Request to ${path} timed out after ${this.timeoutMs}ms.`);
      }
      throw new KlingApiError(
        `Network error calling Kling (${path}): ${err instanceof Error ? err.message : String(err)}`,
      );
    }
    clearTimeout(timer);

    const text = await res.text();
    let parsed: KlingEnvelope<T> | undefined;
    try {
      parsed = text ? (JSON.parse(text) as KlingEnvelope<T>) : undefined;
    } catch {
      // Non-JSON body (e.g. an HTML gateway error page).
    }

    if (!parsed) {
      throw new KlingApiError(
        `Kling returned a non-JSON response (HTTP ${res.status}) for ${path}: ${text.slice(0, 300)}`,
        { httpStatus: res.status },
      );
    }

    if (parsed.code !== 0 || !res.ok) {
      const hint = hintForServiceCode(parsed.code);
      const base = `Kling API error ${parsed.code} (HTTP ${res.status}): ${parsed.message || "unknown error"}`;
      throw new KlingApiError(hint ? `${base} — ${hint}` : base, {
        httpStatus: res.status,
        serviceCode: parsed.code,
        requestId: parsed.request_id,
      });
    }

    return parsed.data;
  }

  /** Create a task: POST a body and return the created task descriptor. */
  createTask(path: string, body: Record<string, unknown>): Promise<KlingTask> {
    // Strip undefined keys so we never send `"field": undefined`.
    const clean: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(body)) {
      if (v !== undefined) clean[k] = v;
    }
    return this.request<KlingTask>("POST", path, { body: clean });
  }

  /** Query a single task by its full path (id already substituted in). */
  queryTask(path: string): Promise<KlingTask> {
    return this.request<KlingTask>("GET", path);
  }

  /** Generic GET helper for list / account endpoints. */
  get<T = unknown>(path: string, query?: RequestOptions["query"]): Promise<T> {
    return this.request<T>("GET", path, { query });
  }
}
