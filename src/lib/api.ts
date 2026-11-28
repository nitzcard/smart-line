export class ApiError extends Error {
  readonly status: number
  /** Machine-readable reason from the server (e.g. `zoom-in`), translated by the UI. */
  readonly code: string | null
  constructor(message: string, status: number, code: string | null) {
    super(message)
    this.status = status
    this.code = code
  }
}

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, init)
  const data: unknown = await res.json().catch(() => ({}))
  if (!res.ok) {
    const body = (data ?? {}) as { error?: string; code?: string | null }
    throw new ApiError(body.error ?? `HTTP ${res.status}`, res.status, body.code ?? null)
  }
  return data as T
}

export const postJson = <T>(path: string, body: unknown, signal?: AbortSignal) =>
  api<T>(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal })

export const isAbort = (e: unknown) => e instanceof DOMException && e.name === 'AbortError'
