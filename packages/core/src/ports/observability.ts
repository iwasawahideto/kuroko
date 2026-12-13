export type LogFields = Record<string, unknown>

export interface Logger {
  debug(msg: string, fields?: LogFields): void
  info(msg: string, fields?: LogFields): void
  warn(msg: string, fields?: LogFields): void
  error(msg: string, fields?: LogFields): void
}

export interface Clock {
  now(): Date
  /** リトライ前の待機。未実装なら setTimeout で待つ。signal を無視する実装でも、中断時にコアは待たずに抜ける */
  sleep?(ms: number, signal?: AbortSignal): Promise<void>
}

export interface IdGenerator {
  next(): string
}

export interface Redactor {
  redact(text: string): string | Promise<string>
}
