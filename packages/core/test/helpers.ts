import { expect } from 'vitest'
import type { ZodType } from 'zod'
import type { Clock, LogFields, Logger } from '../src'

export const expectValid = <T>(schema: ZodType<T>, value: unknown): T => {
  const result = schema.safeParse(value)
  if (!result.success) throw new Error(JSON.stringify(result.error.issues, null, 2))
  return result.data
}

export const expectInvalid = (schema: ZodType, value: unknown, path?: (string | number)[]) => {
  const result = schema.safeParse(value)
  expect(result.success).toBe(false)
  if (path && !result.success) {
    expect(result.error.issues.map((issue) => issue.path)).toContainEqual(path)
  }
}

export type LogEntry = {
  level: 'debug' | 'info' | 'warn' | 'error'
  msg: string
  fields?: LogFields
}

export const createFakeLogger = (): Logger & { entries: LogEntry[] } => {
  const entries: LogEntry[] = []
  const at =
    (level: LogEntry['level']) =>
    (msg: string, fields?: LogFields): void => {
      entries.push(fields === undefined ? { level, msg } : { level, msg, fields })
    }
  return { entries, debug: at('debug'), info: at('info'), warn: at('warn'), error: at('error') }
}

export const createFakeClock = (
  start = new Date('2026-12-15T00:00:00Z'),
): Clock & {
  sleeps: number[]
} => {
  let now = start.getTime()
  const sleeps: number[] = []
  return {
    sleeps,
    now: () => new Date(now),
    sleep: async (ms) => {
      sleeps.push(ms)
      now += ms
    },
  }
}

const CODE_WORDS: readonly RegExp[] = [
  /\b(?:K|F|G|A|Q|R|C|U|AC|DT|SC|PH|PR|OOS|CR)-?\d{1,4}\b/g,
  /[\w./-]{1,200}\.[A-Za-z]{1,5}:\d{1,6}/g,
  /\b[a-z]{1,40}[A-Z][A-Za-z]{0,40}\b/g,
  /\b[A-Za-z]{1,40}_[A-Za-z_]{1,40}\b/g,
  /`/g,
]

export const codeWordsIn = (text: string): string[] =>
  CODE_WORDS.flatMap((pattern) => [...text.matchAll(pattern)].map((match) => match[0]))
