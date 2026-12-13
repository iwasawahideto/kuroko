import type { RunEvent, RunSnapshot } from '../../contracts'
import { KurokoError } from '../../errors'
import type { RunListFilter, RunStore } from '../../ports'

type Entry = { snapshot: Omit<RunSnapshot, 'events'>; events: RunEvent[] }

const withoutEvents = ({ events: _events, ...rest }: RunSnapshot): Omit<RunSnapshot, 'events'> =>
  structuredClone(rest)

/** プロセス内の Map に保存する RunStore。永続化しないため、テストとローカル実行専用 */
export function inMemoryStore(): RunStore {
  const runs = new Map<string, Entry>()

  const read = (entry: Entry): RunSnapshot =>
    structuredClone({ ...entry.snapshot, events: entry.events })

  return {
    async create(snapshot) {
      if (runs.has(snapshot.id)) {
        throw new KurokoError('version_conflict', `run "${snapshot.id}" already exists`)
      }
      if (snapshot.version !== 1) {
        throw new KurokoError(
          'version_conflict',
          `a new run must start at version 1, got ${snapshot.version}`,
        )
      }
      runs.set(snapshot.id, {
        snapshot: withoutEvents(snapshot),
        events: structuredClone(snapshot.events),
      })
    },

    async load(runId) {
      const entry = runs.get(runId)
      return entry ? read(entry) : null
    },

    async save(snapshot, { expectedVersion }) {
      const entry = runs.get(snapshot.id)
      if (!entry || entry.snapshot.version !== expectedVersion) {
        throw new KurokoError(
          'version_conflict',
          `run "${snapshot.id}" is at version ${entry?.snapshot.version ?? 'none'}, expected ${expectedVersion}`,
        )
      }
      if (snapshot.version !== expectedVersion + 1) {
        throw new KurokoError(
          'version_conflict',
          `snapshot.version must be ${expectedVersion + 1} when saving over version ${expectedVersion}`,
        )
      }
      entry.snapshot = withoutEvents(snapshot)
    },

    async appendEvent(runId, event) {
      const entry = runs.get(runId)
      if (!entry) throw new KurokoError('run_not_found', `run "${runId}" does not exist`)
      if (event.seq !== entry.events.length) {
        throw new KurokoError(
          'version_conflict',
          `run "${runId}" has ${entry.events.length} events, so the next seq must be ${entry.events.length}, got ${event.seq}`,
        )
      }
      entry.events.push(structuredClone(event))
    },

    async list(filter: RunListFilter = {}) {
      const since = filter.since === undefined ? undefined : Date.parse(filter.since)
      if (Number.isNaN(since)) {
        throw new KurokoError('invalid_input', `since must be a date-time, got "${filter.since}"`)
      }
      return [...runs.values()]
        .filter(({ snapshot }) => filter.status === undefined || snapshot.status === filter.status)
        .filter(({ snapshot }) => since === undefined || Date.parse(snapshot.updatedAt) >= since)
        .map(read)
    },
  }
}
