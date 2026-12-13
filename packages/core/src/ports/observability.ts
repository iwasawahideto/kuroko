export type LogFields = Record<string, unknown>

export interface Logger {
  debug(msg: string, fields?: LogFields): void
  info(msg: string, fields?: LogFields): void
  warn(msg: string, fields?: LogFields): void
  error(msg: string, fields?: LogFields): void
}

export interface Clock {
  now(): Date
}

export interface IdGenerator {
  next(): string
}

/** 保存・ログ・モデル送信の前に PII を除去する */
export interface Redactor {
  redact(text: string): string | Promise<string>
}
