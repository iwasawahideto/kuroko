import { randomUUID } from 'node:crypto'
import {
  linkSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { KurokoError, type RunListFilter, type RunSnapshot, type RunStore } from '@wasao/kuroko'
import { CliError } from './io'

const LOCK_RETRY_MS = 20

export type FileRunStoreOptions = { lockTimeoutMs?: number; staleMs?: number }

const isErrno = (error: unknown, code: string): boolean =>
  (error as NodeJS.ErrnoException | undefined)?.code === code

export const defaultStoreDir = (): string => {
  const uid = process.getuid?.()
  return join(tmpdir(), uid === undefined ? 'kuroko' : `kuroko-${uid}`, 'runs')
}

function ensurePrivateDir(dir: string): void {
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const uid = process.getuid?.()
  if (uid === undefined) return
  const stat = statSync(dir)
  if (stat.uid !== uid || (stat.mode & 0o077) !== 0) {
    throw new CliError(
      `保存先 ${dir} が自分だけの読み書きになっていません（所有者が別のユーザー、または group / other に権限がある）。` +
        '--store に自分だけが読み書きできるディレクトリを指定してください',
    )
  }
}

export function prepareStoreDir(store: string | undefined): string {
  if (store !== undefined) {
    ensurePrivateDir(store)
    return store
  }
  const dir = defaultStoreDir()
  ensurePrivateDir(dirname(dir))
  ensurePrivateDir(dir)
  return dir
}

const ageOf = (path: string): number | undefined => {
  try {
    return Date.now() - statSync(path).mtimeMs
  } catch (error) {
    if (isErrno(error, 'ENOENT')) return undefined
    throw error
  }
}

export function fileRunStore(dir: string, options: FileRunStoreOptions = {}): RunStore {
  const lockTimeoutMs = options.lockTimeoutMs ?? 5_000
  const staleMs = options.staleMs ?? 30_000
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

  const stealIfStale = (lock: string): boolean => {
    const age = ageOf(lock)
    if (age === undefined) return true
    if (age <= staleMs) return false
    const moved = `${lock}.${randomUUID()}.stale`
    try {
      renameSync(lock, moved)
    } catch (error) {
      if (isErrno(error, 'ENOENT')) return true
      throw error
    }
    try {
      if ((ageOf(moved) ?? 0) <= staleMs) linkSync(moved, lock)
    } catch (error) {
      if (!isErrno(error, 'EEXIST')) throw error
    } finally {
      rmSync(moved, { force: true })
    }
    return true
  }

  const acquire = async (runId: string, lock: string): Promise<string> => {
    const token = `${process.pid}:${randomUUID()}`
    const deadline = Date.now() + lockTimeoutMs
    for (;;) {
      try {
        writeFileSync(lock, token, { flag: 'wx', mode: 0o600 })
        return token
      } catch (error) {
        if (!isErrno(error, 'EEXIST')) throw error
      }
      if (stealIfStale(lock)) continue
      if (Date.now() > deadline) {
        throw new KurokoError('version_conflict', `run "${runId}" is locked by another process`)
      }
      await sleep(LOCK_RETRY_MS)
    }
  }

  const release = (lock: string, token: string) => {
    try {
      if (readFileSync(lock, 'utf8') === token) rmSync(lock, { force: true })
    } catch (error) {
      if (!isErrno(error, 'ENOENT')) throw error
    }
  }

  const withLock = async <T>(runId: string, action: () => T): Promise<T> => {
    const lock = `${pathOf(runId)}.lock`
    const token = await acquire(runId, lock)
    try {
      return action()
    } finally {
      release(lock, token)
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
