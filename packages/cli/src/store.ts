import {
  closeSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { KurokoError, type RunListFilter, type RunSnapshot, type RunStore } from '@kuroko/core'

const LOCK_TIMEOUT_MS = 5_000
const LOCK_STALE_MS = 30_000
const LOCK_RETRY_MS = 20

export const defaultStoreDir = (): string => join(tmpdir(), 'kuroko', 'runs')

const isErrno = (error: unknown, code: string): boolean =>
  (error as NodeJS.ErrnoException | undefined)?.code === code
export function fileRunStore(dir: string): RunStore {
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const pathOf = (runId: string) => join(dir, `${encodeURIComponent(runId)}.json`)

  const read = (runId: string): RunSnapshot | null => {
    try {
      return JSON.parse(readFileSync(pathOf(runId), 'utf8')) as RunSnapshot
    } catch (error) {
      if (isErrno(error, 'ENOENT')) return null
      throw error
    }
  }

  const write = (snapshot: RunSnapshot) => {
    const path = pathOf(snapshot.id)
    const temporary = `${path}.${process.pid}.tmp`
    writeFileSync(temporary, `${JSON.stringify(snapshot, null, 2)}\n`, { mode: 0o600 })
    renameSync(temporary, path)
  }

  const withLock = async <T>(runId: string, action: () => T): Promise<T> => {
    const lock = `${pathOf(runId)}.lock`
    const deadline = Date.now() + LOCK_TIMEOUT_MS
    for (;;) {
      try {
        closeSync(openSync(lock, 'wx'))
        break
      } catch (error) {
        if (!isErrno(error, 'EEXIST')) throw error
        const age = (() => {
          try {
            return Date.now() - statSync(lock).mtimeMs
          } catch {
            return 0
          }
        })()
        if (age > LOCK_STALE_MS) {
          rmSync(lock, { force: true })
          continue
        }
        if (Date.now() > deadline) {
          throw new KurokoError('version_conflict', `run "${runId}" is locked by another process`)
        }
        await sleep(LOCK_RETRY_MS)
      }
    }
    try {
      return action()
    } finally {
      rmSync(lock, { force: true })
    }
  }

  return {
    create: (snapshot) =>
      withLock(snapshot.id, () => {
        if (read(snapshot.id)) {
          throw new KurokoError('version_conflict', `run "${snapshot.id}" already exists`)
        }
        if (snapshot.version !== 1) {
          throw new KurokoError('version_conflict', 'a new run must start at version 1')
        }
        write(snapshot)
      }),

    load: async (runId) => read(runId),

    save: (snapshot, { expectedVersion }) =>
      withLock(snapshot.id, () => {
        const stored = read(snapshot.id)
        if (!stored || stored.version !== expectedVersion) {
          throw new KurokoError(
            'version_conflict',
            `run "${snapshot.id}" is not at version ${expectedVersion}`,
          )
        }
        if (snapshot.version !== expectedVersion + 1) {
          throw new KurokoError(
            'version_conflict',
            `snapshot.version must be ${expectedVersion + 1}`,
          )
        }
        write({ ...snapshot, events: stored.events })
      }),

    appendEvent: (runId, event) =>
      withLock(runId, () => {
        const stored = read(runId)
        if (!stored) throw new KurokoError('run_not_found', `run "${runId}" does not exist`)
        if (event.seq !== stored.events.length) {
          throw new KurokoError('version_conflict', `the next seq is ${stored.events.length}`)
        }
        write({ ...stored, events: [...stored.events, event] })
      }),

    list: async (filter: RunListFilter = {}) => {
      const since = filter.since === undefined ? undefined : Date.parse(filter.since)
      if (Number.isNaN(since)) {
        throw new KurokoError('invalid_input', `since must be a date-time, got "${filter.since}"`)
      }
      return readdirSync(dir)
        .filter((name) => name.endsWith('.json'))
        .map((name) => read(decodeURIComponent(name.slice(0, -'.json'.length))))
        .filter((run): run is RunSnapshot => run !== null)
        .filter((run) => filter.status === undefined || run.status === filter.status)
        .filter((run) => since === undefined || Date.parse(run.updatedAt) >= since)
        .sort((a, b) => a.id.localeCompare(b.id))
    },
  }
}
