import type { ApiErrorPayload, ApiMeta } from '../types/domain';

export class ApiRequestError extends Error {
  status: number;
  code: string;
  fields?: Record<string, string>;
  requestId: string;

  constructor(status: number, payload: ApiErrorPayload) {
    super(payload.message);
    this.status = status;
    this.code = payload.code;
    this.fields = payload.fields;
    this.requestId = payload.request_id;
  }
}

// Held strictly in JS memory (never localStorage or sessionStorage)
let inMemoryToken: string | null = null;
let inMemoryCsrf: string | null = null;

export function setAuthTokens(accessToken: string | null, csrfToken: string | null) {
  if (accessToken !== null) inMemoryToken = accessToken;
  if (csrfToken !== null) inMemoryCsrf = csrfToken;
}

export function clearAuthTokens() {
  inMemoryToken = null;
  inMemoryCsrf = null;
}

export function generateIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `idem_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

interface RequestOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  body?: unknown;
  idempotencyKey?: string;
  signal?: AbortSignal;
}

export interface ApiSuccessResult<T> {
  data: T;
  meta?: ApiMeta;
  requestId: string;
}

export async function apiRequest<T>(path: string, opts: RequestOptions = {}): Promise<ApiSuccessResult<T>> {
  const method = opts.method ?? 'GET';
  const headers: Record<string, string> = {
    'X-Requested-With': 'XMLHttpRequest',
  };

  if (opts.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  if (inMemoryToken) {
    headers['Authorization'] = `Bearer ${inMemoryToken}`;
  }
  if (inMemoryCsrf && method !== 'GET') {
    headers['X-CSRF-Token'] = inMemoryCsrf;
  }
  if (opts.idempotencyKey) {
    headers['Idempotency-Key'] = opts.idempotencyKey;
  }

  const response = await fetch(`/api/v1${path}`, {
    method,
    headers,
    credentials: 'include',
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    signal: opts.signal,
  });

  const requestId = response.headers.get('X-Request-Id') ?? 'unknown';
  let parsed: { ok?: boolean; data?: T; meta?: ApiMeta; error?: ApiErrorPayload };
  try {
    parsed = await response.json();
  } catch {
    throw new ApiRequestError(response.status, {
      code: 'INVALID_RESPONSE',
      message: 'Server returned an unreadable response.',
      request_id: requestId,
    });
  }

  if (!response.ok || !parsed.ok) {
    const errPayload: ApiErrorPayload = parsed.error ?? {
      code: 'HTTP_ERROR',
      message: `Request failed with status ${response.status}.`,
      request_id: requestId,
    };
    throw new ApiRequestError(response.status, errPayload);
  }

  return {
    data: parsed.data as T,
    meta: parsed.meta,
    requestId,
  };
}

export async function downloadAuthenticatedFile(path: string, fallbackFilename: string): Promise<string> {
  const headers: Record<string, string> = {
    'X-Requested-With': 'XMLHttpRequest',
  };
  if (inMemoryToken) {
    headers['Authorization'] = `Bearer ${inMemoryToken}`;
  }

  const response = await fetch(`/api/v1${path}`, {
    method: 'GET',
    headers,
    credentials: 'include',
  });
  const requestId = response.headers.get('X-Request-Id') ?? 'unknown';

  if (!response.ok) {
    let errPayload: ApiErrorPayload = {
      code: 'DOWNLOAD_FAILED',
      message: `Download failed with status ${response.status}.`,
      request_id: requestId,
    };
    try {
      const parsed = await response.json();
      if (parsed?.error) errPayload = parsed.error;
    } catch {
      // Keep default error payload
    }
    throw new ApiRequestError(response.status, errPayload);
  }

  const blob = await response.blob();
  const disposition = response.headers.get('Content-Disposition') ?? '';
  const match = disposition.match(/filename="?([^"]+)"?/i);
  const filename = match?.[1] || fallbackFilename;

  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return requestId;
}

