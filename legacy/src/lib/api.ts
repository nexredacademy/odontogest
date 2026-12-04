// In-memory ID Token store (never stored in localStorage/sessionStorage)
let currentIdToken: string | null = null;
let tokenProvider: (() => Promise<string | null>) | null = null;

export function setInMemoryToken(token: string | null) {
  currentIdToken = token;
}

export function setTokenProvider(provider: (() => Promise<string | null>) | null) {
  tokenProvider = provider;
}

export async function apiFetch<T = any>(
  path: string,
  options: RequestInit = {}
): Promise<T> {
  const token = tokenProvider ? await tokenProvider() : currentIdToken;
  const headers = new Headers(options.headers || {});
  if (!headers.has('Content-Type') && options.body && typeof options.body === 'string') {
    headers.set('Content-Type', 'application/json');
  }
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  const response = await fetch(path, {
    ...options,
    headers,
  });

  const contentType = response.headers.get('content-type') || '';
  const data = contentType.includes('application/json')
    ? await response.json()
    : await response.text();

  if (!response.ok) {
    const err = new Error(
      (data && typeof data === 'object' && 'error' in data ? data.error : null) ||
        `Error HTTP ${response.status}`
    ) as Error & { status?: number; payload?: any };
    err.status = response.status;
    err.payload = data;
    throw err;
  }

  return data as T;
}
