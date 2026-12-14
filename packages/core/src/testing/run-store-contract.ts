import { type RunEvent, type RunSnapshot, RunSnapshot as RunSnapshotSchema } from '../contracts'
import { isKurokoError, type KurokoErrorCode } from '../errors'
import type { RunStore } from '../ports'

export interface RunStoreContractOptions {
  describe: (name: string, body: () => void) => unknown
  it: (name: string, test: () => Promise<void>) => unknown
  name?: string
}

/** 有効な RunSnapshot（id: 'run-1'・version: 1・status: 'awaiting_human'・seq 0 のイベント1件）に patch を浅く重ねて返す */
export function createRunSnapshot(patch: Partial<RunSnapshot> = {}): RunSnapshot {
  return {
    schemaVersion: '1',
    id: 'run-1',
    version: 1,
    status: 'awaiting_human',
    input: { source: { kind: 'support_ticket', id: 'TCK-1042' }, attachments: [] },
    inputHash: 'sha256:abc',
    gate: {
      schemaVersion: '1',
      id: 'gate-1',
      runId: 'run-1',
      kind: 'decision',
      blocking: true,
      title: '文字コードの方針',
      contextSummary: '文字コードを決めると実装が確定します',
      question: 'CSV の文字コードをどうしますか？',
      options: [
        {
          id: 'A',
          label: 'UTF-8 (BOM 付き)',
          consequences: '既存処理の変更が小さい',
          recommended: true,
        },
        { id: 'B', label: 'Shift_JIS', consequences: '絵文字が失われる', recommended: false },
      ],
      evidence: ['F1'],
    },
    decisions: [],
    events: [
      {
        schemaVersion: '1',
        seq: 0,
        runId: 'run-1',
        at: '2026-12-01T00:00:00.000Z',
        type: 'run_started',
        payload: {},
        inputHash: 'sha256:abc',
      },
    ],
    attempts: { intake: 1, pm: 1, critic: 1 },
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:01.000Z',
    ...patch,
  }
}

const event = (seq: number, runId = 'run-1'): RunEvent => ({
  schemaVersion: '1',
  seq,
  runId,
  at: '2026-12-01T00:00:02.000Z',
  type: 'stage_started',
  payload: { stage: 'drafting' },
})

const show = (value: unknown): string => JSON.stringify(value) ?? String(value)

const isDeepEqual = (a: unknown, b: unknown): boolean => {
  if (Object.is(a, b)) return true
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false
  if (Array.isArray(a) || Array.isArray(b)) {
    return (
      Array.isArray(a) &&
      Array.isArray(b) &&
      a.length === b.length &&
      a.every((item, i) => isDeepEqual(item, b[i]))
    )
  }
  const definedKeys = (value: object) =>
    Object.entries(value)
      .filter(([, v]) => v !== undefined)
      .map(([key]) => key)
  const keys = definedKeys(a)
  return (
    keys.length === definedKeys(b).length &&
    keys.every((key) =>
      isDeepEqual((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key]),
    )
  )
}

const assertEqual = (actual: unknown, expected: unknown, what: string): void => {
  if (!isDeepEqual(actual, expected)) {
    throw new Error(`${what}\n  expected: ${show(expected)}\n  received: ${show(actual)}`)
  }
}

const assertRejects = async (
  promise: Promise<unknown>,
  code: KurokoErrorCode,
  what: string,
): Promise<void> => {
  let resolved = false
  try {
    await promise
    resolved = true
  } catch (error) {
    if (!isKurokoError(error) || error.code !== code) {
      const received = isKurokoError(error) ? `KurokoError('${error.code}')` : String(error)
      throw new Error(`${what}\n  expected: KurokoError('${code}')\n  received: ${received}`)
    }
  }
  if (resolved) throw new Error(`${what}\n  expected: KurokoError('${code}')\n  received: resolved`)
}

const seqs = (snapshot: RunSnapshot | null) => snapshot?.events.map((e) => e.seq)

/** RunStore の契約を検査するテスト群を、渡された describe / it で登録する。createStore はテストごとに空の store を返すこと */
export function describeRunStoreContract(
  createStore: () => RunStore | Promise<RunStore>,
  options: RunStoreContractOptions,
): void {
  const { describe, it } = options
  const title =
    options.name === undefined ? 'RunStore contract' : `RunStore contract: ${options.name}`

  describe(title, () => {
    it('creates a run and loads it back with its initial events', async () => {
      const store = await createStore()
      await store.create(createRunSnapshot())
      const loaded = await store.load('run-1')
      assertEqual(loaded, createRunSnapshot(), 'load() must return the created snapshot')
      assertEqual(
        RunSnapshotSchema.safeParse(loaded).success,
        true,
        'load() must return a valid RunSnapshot',
      )
    })

    it('returns null for an unknown run', async () => {
      const store = await createStore()
      assertEqual(await store.load('missing'), null, 'load() of an unknown run')
    })

    it('rejects a second create with the same id as version_conflict', async () => {
      const store = await createStore()
      await store.create(createRunSnapshot())
      await assertRejects(
        store.create(createRunSnapshot()),
        'version_conflict',
        'create() with an existing id',
      )
    })

    it('rejects a create whose version is not 1 as version_conflict', async () => {
      const store = await createStore()
      await assertRejects(
        store.create(createRunSnapshot({ version: 2 })),
        'version_conflict',
        'create() with version 2',
      )
      assertEqual(await store.load('run-1'), null, 'a rejected create() must not store the run')
    })

    it('saves only when the stored version matches expectedVersion', async () => {
      const store = await createStore()
      await store.create(createRunSnapshot())
      await store.save(createRunSnapshot({ version: 2, status: 'drafting' }), {
        expectedVersion: 1,
      })
      const saved = await store.load('run-1')
      assertEqual(
        [saved?.version, saved?.status],
        [2, 'drafting'],
        'version and status after save()',
      )

      await assertRejects(
        store.save(createRunSnapshot({ version: 2, status: 'critiquing' }), { expectedVersion: 1 }),
        'version_conflict',
        'save() with a stale expectedVersion',
      )
      const kept = await store.load('run-1')
      assertEqual(
        [kept?.version, kept?.status],
        [2, 'drafting'],
        'a rejected save() must keep the stored snapshot',
      )
    })

    it('rejects a save whose version is not expectedVersion + 1', async () => {
      const store = await createStore()
      await store.create(createRunSnapshot())
      await assertRejects(
        store.save(createRunSnapshot({ version: 3 }), { expectedVersion: 1 }),
        'version_conflict',
        'save() of version 3 over version 1',
      )
    })

    it('rejects a save for a run that was never created', async () => {
      const store = await createStore()
      await assertRejects(
        store.save(createRunSnapshot({ version: 2 }), { expectedVersion: 1 }),
        'version_conflict',
        'save() of an unknown run',
      )
    })

    it('appends events without changing the version', async () => {
      const store = await createStore()
      await store.create(createRunSnapshot())
      await store.appendEvent('run-1', event(1))
      await store.appendEvent('run-1', event(2))
      const loaded = await store.load('run-1')
      assertEqual(loaded?.version, 1, 'appendEvent() must not change the version')
      assertEqual(seqs(loaded), [0, 1, 2], 'event seqs after appendEvent()')
    })

    it('ignores snapshot.events on save and keeps the appended events', async () => {
      const store = await createStore()
      await store.create(createRunSnapshot())
      await store.appendEvent('run-1', event(1))
      await store.save(createRunSnapshot({ version: 2, events: [] }), { expectedVersion: 1 })
      await store.appendEvent('run-1', event(2))
      assertEqual(
        seqs(await store.load('run-1')),
        [0, 1, 2],
        'save() must not overwrite the appended events',
      )
    })

    it('rejects an event whose seq is not the next one as version_conflict', async () => {
      const store = await createStore()
      await store.create(createRunSnapshot())
      await assertRejects(
        store.appendEvent('run-1', event(0)),
        'version_conflict',
        'appendEvent() of a duplicate seq',
      )
      await assertRejects(
        store.appendEvent('run-1', event(2)),
        'version_conflict',
        'appendEvent() that skips a seq',
      )
      assertEqual(seqs(await store.load('run-1')), [0], 'rejected events must not be appended')
    })

    it('rejects appending to an unknown run', async () => {
      const store = await createStore()
      await assertRejects(
        store.appendEvent('missing', event(0, 'missing')),
        'run_not_found',
        'appendEvent() to an unknown run',
      )
    })

    it('does not share objects with the caller', async () => {
      const store = await createStore()
      const original = createRunSnapshot()
      await store.create(original)
      original.status = 'failed'
      original.events.push(event(9))
      const loaded = await store.load('run-1')
      assertEqual(loaded?.status, 'awaiting_human', 'mutating the created snapshot must not leak')
      assertEqual(loaded?.events.length, 1, 'mutating the created events must not leak')
      loaded?.decisions.push({} as never)
      assertEqual(
        (await store.load('run-1'))?.decisions,
        [],
        'mutating a loaded snapshot must not leak',
      )
    })

    it('lists runs filtered by status and updatedAt', async () => {
      const store = await createStore()
      await store.create(createRunSnapshot())
      await store.create(
        createRunSnapshot({
          id: 'run-2',
          status: 'completed',
          updatedAt: '2026-12-03T00:00:00.000Z',
        }),
      )
      const ids = (runs: RunSnapshot[]) => runs.map((r) => r.id)
      assertEqual(ids(await store.list()), ['run-1', 'run-2'], 'list()')
      assertEqual(
        ids(await store.list({ status: 'completed' })),
        ['run-2'],
        "list({ status: 'completed' })",
      )
      assertEqual(
        ids(await store.list({ since: '2026-12-02T00:00:00+09:00' })),
        ['run-2'],
        "list({ since: '2026-12-02T00:00:00+09:00' })",
      )
    })

    it('rejects a since that is not a date-time as invalid_input', async () => {
      const store = await createStore()
      await assertRejects(
        store.list({ since: 'yesterday' }),
        'invalid_input',
        "list({ since: 'yesterday' })",
      )
    })
  })
}
