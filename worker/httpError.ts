/** An error that the Edge answers with this HTTP status (and optional machine-readable code). */
export class HttpError extends Error {
  readonly status: number
  readonly code: string | null
  constructor(status: number, message: string, code: string | null = null) {
    super(message)
    this.status = status
    this.code = code
  }
}
