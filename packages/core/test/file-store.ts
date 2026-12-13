import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import {
  KurokoError,
  type RunEvent,
  type RunListFilter,
  type RunSnapshot,
  type RunStore,
} from '../src'

type Entry = { snapshot: Omit<RunSnapshot, 'events'>; events: RunEvent[] }

const withoutEvents = ({ events: _events, ...rest }: RunSnapshot): Omit<RunSnapshot, 'events'> =>
  rest

/** テスト専用。1 run を1つの JSON ファイルに置く。プロセスを跨いだ同時書き込みのロックは持たない */
export function fileStore(dir: string): RunStore {
  mkdirSync(dir, { recursive: true })
  const pathOf = (runId: string) => join(dir, `${encodeURIComponent(runId)}.json`)
  const read = (runId: string): Entry | null => {
    const path = pathOf(runId)
    return existsSync(path) ? (JSON.parse(readFileSync(path, 'utf8')) as Entry) : null
  }
  const write = (runId: string, entry: Entry) => {
    const path = pathOf(runId)
    const temporary = `${path}.${process.pid}.tmp`
    writeFileSync(temporary, JSON.stringify(entry, null, 2))
    renameSync(temporary, path)
  }
  const toSnapshot = (entry: Entry): RunSnapshot => ({ ...entry.snapshot, events: entry.events })

  return {
    async create(snapshot) {
      if (read(snapshot.id)) {
        throw new KurokoError('version_conflict', `run "${snapshot.id}" already exists`)
      }
      if (snapshot.version !== 1) {
        throw new KurokoError('version_conflict', `a new run must start at version 1`)
      }
      write(snapshot.id, { snapshot: withoutEvents(snapshot), events: snapshot.events })
    },

    async load(runId) {
      const entry = read(runId)
      return entry ? toSnapshot(entry) : null
    },

    async save(snapshot, { expectedVersion }) {
      const entry = read(snapshot.id)
      if (!entry || entry.snapshot.version !== expectedVersion) {
        throw new KurokoError(
          'version_conflict',
          `run "${snapshot.id}" is not at ${expectedVersion}`,
        )
      }
      if (snapshot.version !== expectedVersion + 1) {
        throw new KurokoError('version_conflict', `snapshot.version must be ${expectedVersion + 1}`)
      }
      write(snapshot.id, { snapshot: withoutEvents(snapshot), events: entry.events })
    },

    async appendEvent(runId, event) {
      const entry = read(runId)
      if (!entry) throw new KurokoError('run_not_found', `run "${runId}" does not exist`)
      if (event.seq !== entry.events.length) {
        throw new KurokoError('version_conflict', `the next seq is ${entry.events.length}`)
      }
      write(runId, { ...entry, events: [...entry.events, event] })
    },

    async list(filter: RunListFilter = {}) {
      const since = filter.since === undefined ? undefined : Date.parse(filter.since)
      if (Number.isNaN(since)) {
        throw new KurokoError('invalid_input', `since must be a date-time, got "${filter.since}"`)
      }
      return readdirSync(dir)
        .filter((name) => name.endsWith('.json'))
        .map((name) => JSON.parse(readFileSync(join(dir, name), 'utf8')) as Entry)
        .filter(({ snapshot }) => filter.status === undefined || snapshot.status === filter.status)
        .filter(({ snapshot }) => since === undefined || Date.parse(snapshot.updatedAt) >= since)
        .sort((a, b) => a.snapshot.id.localeCompare(b.snapshot.id))
        .map(toSnapshot)
    },
  }
}
