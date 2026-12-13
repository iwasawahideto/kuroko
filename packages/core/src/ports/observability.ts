export type LogFields = Record<string, unknown>

export interface Logger {
  debug(msg: string, fields?: LogFields): void
  info(msg: string, fields?: LogFields): void
  warn(msg: string, fields?: LogFields): void
  error(msg: string, fields?: LogFields): void
}

export interface Clock {
  now(): Date
  /** リトライ前の待機。未実装なら setTimeout で待つ */
  sleep?(ms: number): Promise<void>
}

export interface IdGenerator {
  next(): string
}

export interface Redactor {
  redact(text: string): string | Promise<string>
}
