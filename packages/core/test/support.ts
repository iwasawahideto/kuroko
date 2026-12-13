import type { Clock, LogFields, Logger } from '../src'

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
