export function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

export function isJsonObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export class FmUnavailableError extends Error {
  constructor() {
    super("电台暂不可用");
    this.name = "FmUnavailableError";
  }
}

export class ApiError extends Error {
  constructor(message: string, public status: number, public code?: string) {
    super(message);
  }
}

export function apiErrorFields(body: unknown): { message?: string; code?: string } {
  if (!isJsonObject(body)) return {};
  const message = typeof body.error === "string" ? body.error : undefined;
  const code = typeof body.code === "string" ? body.code : undefined;
  return { message, code };
}

export function jsonRequest(method: string, body: unknown, options?: RequestInit): RequestInit {
  const headers = new Headers(options && options.headers);
  headers.set("content-type", "application/json");
  return { ...options, method, headers, body: JSON.stringify(body) };
}
