import { randomUUID } from 'node:crypto'
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import type { RunSnapshot } from '../../contracts'
import { KurokoError } from '../../errors'
import type { RunListFilter, RunStore } from '../../ports'

const LOCK_TIMEOUT_MS = 5_000
const LOCK_STALE_MS = 30_000
const LOCK_RETRY_MS = 20
const RUN_FILE_SUFFIX = '.json'

export type FileRunStoreOptions = { dir: string }

const isErrno = (error: unknown, code: string): boolean =>
  (error as { code?: unknown } | null)?.code === code

const ignoreMissing =
  <T>(fallback: T) =>
  (error: unknown): T => {
    if (isErrno(error, 'ENOENT')) return fallback
    throw error
  }

const readRun = (path: string): Promise<RunSnapshot | null> =>
  readFile(path, 'utf8')
    .then((text) => JSON.parse(text) as RunSnapshot)
    .catch(ignoreMissing(null))

const ageOf = (path: string): Promise<number | undefined> =>
  stat(path)
    .then((stats) => Date.now() - stats.mtimeMs)
    .catch(ignoreMissing(undefined))

const createExclusive = async (path: string, content: string): Promise<boolean> => {
  try {
    await writeFile(path, content, { flag: 'wx', mode: 0o600 })
    return true
  } catch (error) {
    if (isErrno(error, 'EEXIST')) return false
    throw error
  }
}

const queues = new Map<string, Promise<void>>()

const serialize = <T>(key: string, task: () => Promise<T>): Promise<T> => {
  const result = (queues.get(key) ?? Promise.resolve()).then(task)
  const tail = result.then(
    () => undefined,
    () => undefined,
  )
  queues.set(key, tail)
  void tail.then(() => {
    if (queues.get(key) === tail) queues.delete(key)
  })
  return result
}

const removeIfStale = async (path: string): Promise<boolean> => {
  const age = await ageOf(path)
  if (age === undefined) return true
  if (age <= LOCK_STALE_MS) return false
  await rm(path, { force: true })
  return true
}

const stealIfStale = async (lock: string): Promise<boolean> => {
  const age = await ageOf(lock)
  if (age === undefined) return true
  if (age <= LOCK_STALE_MS) return false
  const steal = `${lock}.steal`
  if (!(await createExclusive(steal, ''))) return removeIfStale(steal)
  try {
    return await removeIfStale(lock)
  } finally {
    await rm(steal, { force: true })
  }
}

const acquire = async (runId: string, lock: string): Promise<string> => {
  const token = randomUUID()
  const deadline = Date.now() + LOCK_TIMEOUT_MS
  for (;;) {
    if (await createExclusive(lock, token)) return token
    if (await stealIfStale(lock)) continue
    if (Date.now() > deadline) {
      throw new KurokoError('version_conflict', `run "${runId}" is locked by another writer`)
    }
    await sleep(LOCK_RETRY_MS)
  }
}

const release = async (lock: string, token: string) => {
  const held = await readFile(lock, 'utf8').catch(ignoreMissing(undefined))
  if (held === token) await rm(lock, { force: true })
}

/** 1 run を1つの JSON ファイル（`<encodeURIComponent(runId)>.json`）に置く RunStore。書き込みはロックファイルで不可分にする。Node 専用 */
export function createFileRunStore(options: FileRunStoreOptions): RunStore {
  const dir = resolve(options.dir)
  const pathOf = (runId: string) => join(dir, `${encodeURIComponent(runId)}${RUN_FILE_SUFFIX}`)

  const read = async (runId: string): Promise<RunSnapshot | null> => {
    const run = await readRun(pathOf(runId))
    return run?.id === runId ? run : null
  }

  const write = async (snapshot: RunSnapshot) => {
    const path = pathOf(snapshot.id)
    const temporary = `${path}.${randomUUID()}.tmp`
    try {
      await writeFile(temporary, `${JSON.stringify(snapshot, null, 2)}\n`, { mode: 0o600 })
      await rename(temporary, path)
    } catch (error) {
      await rm(temporary, { force: true }).catch(() => undefined)
      throw error
    }
  }

  const withLock = <T>(runId: string, action: () => Promise<T>): Promise<T> => {
    const lock = `${pathOf(runId)}.lock`
    return serialize(lock, async () => {
      await mkdir(dir, { recursive: true, mode: 0o700 })
      const token = await acquire(runId, lock)
      try {
        return await action()
      } finally {
        await release(lock, token)
      }
    })
  }

  return {
    create: (snapshot) =>
      withLock(snapshot.id, async () => {
        if (await readRun(pathOf(snapshot.id))) {
          throw new KurokoError('version_conflict', `run "${snapshot.id}" already exists`)
        }
        if (snapshot.version !== 1) {
          throw new KurokoError(
            'version_conflict',
            `a new run must start at version 1, got ${snapshot.version}`,
          )
        }
        await write(snapshot)
      }),

    load: read,

    save: (snapshot, { expectedVersion }) =>
      withLock(snapshot.id, async () => {
        const stored = await read(snapshot.id)
        if (!stored || stored.version !== expectedVersion) {
          throw new KurokoError(
            'version_conflict',
            `run "${snapshot.id}" is at version ${stored?.version ?? 'none'}, expected ${expectedVersion}`,
          )
        }
        if (snapshot.version !== expectedVersion + 1) {
          throw new KurokoError(
            'version_conflict',
            `snapshot.version must be ${expectedVersion + 1} when saving over version ${expectedVersion}`,
          )
        }
        await write({ ...snapshot, events: stored.events })
      }),

    appendEvent: (runId, event) =>
      withLock(runId, async () => {
        const stored = await read(runId)
        if (!stored) throw new KurokoError('run_not_found', `run "${runId}" does not exist`)
        if (event.seq !== stored.events.length) {
          throw new KurokoError(
            'version_conflict',
            `run "${runId}" has ${stored.events.length} events, so the next seq must be ${stored.events.length}, got ${event.seq}`,
          )
        }
        await write({ ...stored, events: [...stored.events, event] })
      }),

    async list(filter: RunListFilter = {}) {
      const since = filter.since === undefined ? undefined : Date.parse(filter.since)
      if (Number.isNaN(since)) {
        throw new KurokoError('invalid_input', `since must be a date-time, got "${filter.since}"`)
      }
      const names = await readdir(dir).catch(ignoreMissing<string[]>([]))
      const runs = await Promise.all(
        names
          .filter((name) => name.endsWith(RUN_FILE_SUFFIX))
          .map((name) => readRun(join(dir, name))),
      )
      return runs
        .filter((run): run is RunSnapshot => run !== null)
        .filter((run) => filter.status === undefined || run.status === filter.status)
        .filter((run) => since === undefined || Date.parse(run.updatedAt) >= since)
        .sort((a, b) => a.id.localeCompare(b.id))
    },
  }
}
