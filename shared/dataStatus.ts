// What the data job (scripts/build-data.ts) reports about each scheduled source, written to public/data/status.json
// on every hourly run and read by the app's map-info dialog. Live sources (bus positions, arrival times) are read on
// request and have no entry here.

export const SOURCES = ['stride-stops', 'mot-feed'] as const
export type DataSource = (typeof SOURCES)[number]

/**
 * `new`: this run fetched something new. `unchanged`: checked, nothing new. `warn`: checked, with a gap to note
 * (e.g. today's stops not published yet). `failed`: the check failed (the last successful data stays in place).
 */
export type SourceResult = 'new' | 'unchanged' | 'warn' | 'failed'

export interface SourceStatus {
  /** When this source was last checked (the last scheduled run that reached it). ISO time. */
  checked: string
  result: SourceResult
  /** When it last brought new data. Null until it has. */
  updated: string | null
}

export interface DataStatus {
  sources: Record<DataSource, SourceStatus>
}

export const STATUS_FILE = 'status.json'
