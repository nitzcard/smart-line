import type { EdgeErrorCode } from '../shared/edge.ts'

/** An error that the Edge answers with this HTTP status (and optional code, which the client reads: shared/edge.ts). */
export class HttpError extends Error {
  readonly status: number
  readonly code: EdgeErrorCode | null
  constructor(status: number, message: string, code: EdgeErrorCode | null = null) {
    super(message)
    this.status = status
    this.code = code
  }
}
