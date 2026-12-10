/** Browser-side API client. Every request goes through the same-origin /api proxy. */

export type ApiErrorBody = { error: { code: string; message: string; details: unknown } };

export class ApiError extends Error {
  status: number;
  code: string;
  details: unknown;

  constructor(status: number, code: string, message: string, details: unknown) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

async function parse<T>(res: Response): Promise<T> {
  if (res.status === 204) return undefined as T;
  const text = await res.text();
  let data: unknown;
  try {
    data = text ? JSON.parse(text) : undefined;
  } catch {
    // A proxy or platform error page (HTML) rather than the API's JSON: keep the status, which is what matters.
    data = undefined;
    if (res.ok) throw new ApiError(502, "bad_response", "Máy chủ trả về dữ liệu không đọc được.", null);
  }
  if (!res.ok) {
    const err = (data as ApiErrorBody | undefined)?.error;
    const fallback = res.status >= 500 ? "Máy chủ đang gặp lỗi. Thử lại sau ít phút." : "Đã có lỗi xảy ra.";
    throw new ApiError(res.status, err?.code ?? "http_error", err?.message ?? fallback, err?.details);
  }
  return data as T;
}

/** Reads give up after this long, so a request that never answers becomes an error with a retry, not a page that
 * loads forever. Callers that pass their own signal keep control of cancellation. */
const READ_TIMEOUT_MS = 20_000;

export async function apiGet<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, { credentials: "same-origin", signal: AbortSignal.timeout(READ_TIMEOUT_MS), ...init });
  } catch (e) {
    if (e instanceof DOMException && e.name === "TimeoutError") {
      throw new ApiError(0, "timeout", "Máy chủ phản hồi quá lâu. Thử lại sau ít phút.", null);
    }
    if (e instanceof DOMException && e.name === "AbortError") throw e;
    throw new ApiError(0, "network", "Không kết nối được máy chủ. Kiểm tra mạng và thử lại.", null);
  }
  return parse<T>(res);
}

/** Worth retrying by itself: no answer, a timeout, rate limiting or a server-side failure. Never a 4xx refusal. */
export function isTransient(e: unknown): boolean {
  return e instanceof ApiError ? e.status === 0 || e.status === 408 || e.status === 429 || e.status >= 500 : true;
}

export async function apiSend<T>(
  method: "POST" | "PUT" | "PATCH" | "DELETE",
  path: string,
  body?: unknown,
  init?: RequestInit,
): Promise<T> {
  const isForm = body instanceof FormData;
  let res: Response;
  try {
    res = await fetch(path, {
      method,
      credentials: "same-origin",
      headers: {
        "X-Requested-With": "conexus",
        ...(body !== undefined && !isForm ? { "Content-Type": "application/json" } : {}),
      },
      body: body === undefined ? undefined : isForm ? body : JSON.stringify(body),
      ...init,
    });
  } catch (e) {
    if (e instanceof DOMException && e.name === "AbortError") throw e;
    throw new ApiError(0, "network", "Không kết nối được máy chủ. Kiểm tra mạng và thử lại.", null);
  }
  return parse<T>(res);
}

export const fetcher = <T>(path: string) => apiGet<T>(path);

export function qs(params: Record<string, string | number | boolean | string[] | undefined | null>): string {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null || v === "" || v === false) continue;
    if (Array.isArray(v)) v.forEach((x) => sp.append(k, x));
    else sp.set(k, String(v));
  }
  const s = sp.toString();
  return s ? `?${s}` : "";
}
